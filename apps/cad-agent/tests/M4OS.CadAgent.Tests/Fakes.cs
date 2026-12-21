using System.Net;
using System.Text;
using M4OS.CadAgent.Core;
using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;
using M4OS.CadAgent.Core.Platform;

namespace M4OS.CadAgent.Tests;

public static class Fixture
{
    public static string ErrPath => Path.Combine(AppContext.BaseDirectory, "Fixtures", "CONVERSION_DRAFT.err");
    public static byte[] Err => File.ReadAllBytes(ErrPath);

    public static string TempDir()
    {
        var d = Path.Combine(Path.GetTempPath(), "m4os-cad-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(d);
        return d;
    }
}

/// <summary>Records every API call and answers like the M4OS server would.</summary>
public sealed class FakeApi : ICadApi
{
    public List<string> Calls { get; } = new();
    public List<string> Statuses { get; } = new();
    public List<(string Reason, string Message, bool Retryable)> Failures { get; } = new();
    public List<OutputFile> Completed { get; } = new();
    public Dictionary<string, byte[]> Uploaded { get; } = new();
    public byte[] InputBytes { get; set; } = Encoding.ASCII.GetBytes("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n");
    public Func<string?, Exception?> OnProgress { get; set; } = _ => null;
    public Func<Exception?> OnHeartbeat { get; set; } = () => null;
    public Directives Directives { get; set; } = new();
    public Queue<ClaimedJob?> Claims { get; } = new();

    public Task<EnrollResponse> EnrollAsync(EnrollRequest request, CancellationToken ct) => Task.FromResult(new EnrollResponse("agent-1", "cad_token", Directives));

    public Task<Directives> HeartbeatAsync(HeartbeatRequest request, CancellationToken ct)
    {
        Calls.Add("heartbeat");
        LastHeartbeat = request;
        if (OnHeartbeat() is { } ex) throw ex;
        return Task.FromResult(Directives);
    }
    public HeartbeatRequest? LastHeartbeat { get; private set; }

    public Task<ClaimedJob?> ClaimAsync(bool idle, CancellationToken ct) { Calls.Add($"claim:{idle}"); return Task.FromResult(Claims.Count > 0 ? Claims.Dequeue() : null); }

    public Task<ProgressResponse> ProgressAsync(string jobId, string leaseToken, string? status, IDictionary<string, object?>? detail, CancellationToken ct)
    {
        Calls.Add($"progress:{status ?? "renew"}");
        if (OnProgress(status) is { } ex) throw ex;
        if (status is not null) Statuses.Add(status);
        return Task.FromResult(new ProgressResponse(status ?? "RENEWED", DateTime.UtcNow.AddMinutes(2).ToString("O")));
    }

    public Task<List<UploadSlot>> UploadUrlsAsync(string jobId, string leaseToken, IEnumerable<string> files, CancellationToken ct) =>
        Task.FromResult(files.Select(f => new UploadSlot(f, $"co/cad-jobs/p/{jobId}/a1/{f}", $"https://r2.example/put/{f}", "application/octet-stream")).ToList());

    public Task<CompleteResponse> CompleteAsync(string jobId, string leaseToken, IEnumerable<OutputFile> outputs, string? autocadVersion, string? qcToolSha256, IDictionary<string, object?> execution, CancellationToken ct)
    {
        Calls.Add("complete");
        Completed.AddRange(outputs);
        return Task.FromResult(new CompleteResponse("REVIEW_REQUIRED", 104, true));
    }

    public Task<FailResponse> FailAsync(string jobId, string leaseToken, string reason, string message, bool retryable, IDictionary<string, object?>? execution, CancellationToken ct)
    {
        Calls.Add($"fail:{reason}");
        Failures.Add((reason, message, retryable));
        return Task.FromResult(new FailResponse(retryable ? "WAITING" : "FAILED", retryable));
    }

    public Task DownloadAsync(string url, string destination, CancellationToken ct) { Calls.Add("download"); File.WriteAllBytes(destination, InputBytes); return Task.CompletedTask; }

    public Task UploadAsync(UploadSlot slot, string path, CancellationToken ct) { Calls.Add($"upload:{slot.Name}"); Uploaded[slot.Name] = File.ReadAllBytes(path); return Task.CompletedTask; }
}

/// <summary>
/// Stands in for accoreconsole.exe: reads the script it was given and produces what AutoCAD would (a DWG with
/// the requested header, an .err in the report folder), or misbehaves on demand.
/// </summary>
public sealed class FakeAutoCad : IProcessRunner
{
    private readonly string _reportDir;
    public FakeAutoCad(string reportDir) { _reportDir = reportDir; }
    public string DwgHeader { get; set; } = "AC1032";
    public bool CreateDwg { get; set; } = true;
    public bool WriteErr { get; set; } = true;
    public int ExitCode { get; set; }
    public bool TimeOut { get; set; }
    public TimeSpan Delay { get; set; } = TimeSpan.Zero;
    public List<IReadOnlyList<string>> Runs { get; } = new();

    public async Task<ProcessResult> RunAsync(string exe, IReadOnlyList<string> args, string workingDir, TimeSpan timeout, Action<int>? onStarted, CancellationToken ct)
    {
        Runs.Add(args);
        onStarted?.Invoke(4242);
        if (Delay > TimeSpan.Zero) await Task.Delay(Delay, ct);
        if (TimeOut) return new ProcessResult(-1, "", timeout, true, false);
        var script = File.ReadAllText(args[args.ToList().IndexOf("/s") + 1]);
        var output = new StringBuilder("Redirect stdout (file: C:\\Users\\x\\AppData\\Local\\Temp\\accc1.tmp).\r\nAutoCAD Core Engine Console\r\n");
        if (script.Contains("_.SAVEAS"))
        {
            var lines = script.Split('\n').Select(l => l.Trim()).ToList();
            var target = lines[lines.IndexOf("2018") + 1].Trim('"');
            if (CreateDwg) File.WriteAllBytes(target, Encoding.ASCII.GetBytes(DwgHeader).Concat(new byte[512]).ToArray());
            output.Append("Command: _.SAVEAS\r\nM4OS_SAVEAS_DONE\r\n");
        }
        else
        {
            var drawing = args[args.ToList().IndexOf("/i") + 1];
            output.Append($"M4OS_REOPEN_OK {Path.GetFileName(drawing)}\r\n");
            if (WriteErr) File.WriteAllBytes(Path.Combine(_reportDir, Path.GetFileNameWithoutExtension(drawing) + ".err"), Fixture.Err);
        }
        // Real Core Console output is UTF-16LE.
        var bytes = Encoding.Unicode.GetBytes(output.ToString());
        return new ProcessResult(ExitCode, ConsoleText.Decode(bytes), TimeSpan.FromSeconds(1.5), false, false);
    }
}

public sealed class FakeProbe : ISystemProbe
{
    public int Cpu { get; set; } = 10;
    public int Memory { get; set; } = 8000;
    public TimeSpan Idle { get; set; } = TimeSpan.FromMinutes(30);
    public bool AcadRunning { get; set; }
    public DateTime Now { get; set; } = new(2026, 12, 21, 10, 0, 0);   // Monday 10:00
    public int CpuLoadPct() => Cpu;
    public int MemoryAvailableMb() => Memory;
    public long FreeDiskMb(string path) => 100_000;
    public TimeSpan IdleTime() => Idle;
    public bool IsProcessRunning(string imageName) => AcadRunning && imageName == "acad";
    public DateTime LocalNow => Now;
}

public sealed class StubHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, HttpResponseMessage> _respond;
    public List<HttpRequestMessage> Requests { get; } = new();
    public StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) { _respond = respond; }
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) { Requests.Add(request); return Task.FromResult(_respond(request)); }
    public static HttpResponseMessage Json(HttpStatusCode code, string body) => new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
}
