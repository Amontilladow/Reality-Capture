using System.Net;
using M4OS.CadAgent.Core;
using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.AutoCad;
using M4OS.CadAgent.Core.Execution;
using M4OS.CadAgent.Core.State;
using Xunit;

namespace M4OS.CadAgent.Tests;

public class JobExecutorTests
{
    private readonly string _root = Fixture.TempDir();
    private readonly AgentPaths _paths;
    private readonly AgentConfig _config;
    private readonly FakeApi _api = new();
    private readonly FakeAutoCad _acad;
    private readonly string _fas;
    private static readonly AutoCadInstall Install = new("AutoCAD 2025", "R25.0", @"C:\Program Files\Autodesk\AutoCAD 2025", @"C:\Program Files\Autodesk\AutoCAD 2025\accoreconsole.exe", null);

    public JobExecutorTests()
    {
        _paths = new AgentPaths(Path.Combine(_root, "data"));
        _fas = Path.Combine(_root, "qc", "DRM_CPDQC_V2.3.fas");
        Directory.CreateDirectory(Path.GetDirectoryName(_fas)!);
        File.WriteAllBytes(_fas, new byte[] { 1, 2, 3, 4 });
        var reports = Path.Combine(_root, "temp");
        _config = new AgentConfig { QcToolPath = _fas, QcReportDirectory = reports };
        _acad = new FakeAutoCad(reports);
    }

    private ClaimedJob Job(string? sha = "auto", string? approved = null, int timeout = 600) => new()
    {
        JobId = "job-1", LeaseToken = "lease-1", Attempt = 1, MaxAttempts = 3, SourceFilename = "KHALIFA CITY-SE45_01-C8-1-F1.dxf",
        SourceSha256 = sha == "auto" ? Hashing.Sha256(_api.InputBytes) : sha, InputUrl = "https://r2.example/get/in.dxf",
        TimeoutSeconds = timeout, LeaseRenewSeconds = 30, LeaseSeconds = 120, ApprovedQcToolSha256 = approved,
    };

    private JobExecutor Executor(AutoCadInstall? install = null, bool noInstall = false) =>
        new(_api, _config, _paths, new LocalStateStore(_paths.StateFile), noInstall ? null : install ?? Install, Hashing.Sha256File(_fas), _acad, new MemoryLog());

    [Fact]
    public async Task Happy_path_converts_runs_official_qc_uploads_and_completes_with_the_original_err()
    {
        var status = await Executor().RunAsync(Job(), CancellationToken.None);

        Assert.Equal("REVIEW_REQUIRED", status);
        Assert.Equal(new[] { "CONVERTING", "RUNNING_QC", "UPLOADING" }, _api.Statuses);
        Assert.Equal(2, _acad.Runs.Count);
        Assert.Contains("/isolate", _acad.Runs[0]);
        var names = _api.Completed.Select(o => o.Name).ToHashSet();
        Assert.Contains("KHALIFA CITY-SE45_01-C8-1-F1.dwg", names);
        Assert.Contains("KHALIFA CITY-SE45_01-C8-1-F1.err", names);
        Assert.Contains("console-convert.log", names);
        Assert.Contains("console-qc.log", names);
        Assert.Contains("agent-job.log", names);
        Assert.Contains("metadata.json", names);
        // The .err that reaches M4OS is byte-identical to what the official tool wrote.
        Assert.Equal(Fixture.Err, _api.Uploaded["KHALIFA CITY-SE45_01-C8-1-F1.err"]);
        Assert.Equal(Hashing.Sha256(Fixture.Err), _api.Completed.Single(o => o.Kind == "err").Sha256);
        Assert.Equal("AC1032", System.Text.Encoding.ASCII.GetString(_api.Uploaded["KHALIFA CITY-SE45_01-C8-1-F1.dwg"], 0, 6));
        Assert.Contains("M4OS_REOPEN_OK", System.Text.Encoding.UTF8.GetString(_api.Uploaded["console-qc.log"]));
        Assert.Null(new LocalStateStore(_paths.StateFile).Read());   // nothing left to recover
        Assert.DoesNotContain(_api.Calls, c => c.StartsWith("fail"));
    }

    [Fact]
    public async Task Refuses_an_input_whose_sha256_does_not_match_and_never_starts_AutoCAD()
    {
        await Executor().RunAsync(Job(sha: new string('0', 64)), CancellationToken.None);
        Assert.Equal(FailureReason.InputHashMismatch, _api.Failures.Single().Reason);
        Assert.Empty(_acad.Runs);
    }

    [Fact]
    public async Task No_dwg_from_Core_Console_is_a_final_failure_with_the_reason()
    {
        _acad.CreateDwg = false;
        await Executor().RunAsync(Job(), CancellationToken.None);
        var f = _api.Failures.Single();
        Assert.Equal(FailureReason.DwgNotCreated, f.Reason);
        Assert.False(f.Retryable);
    }

    [Fact]
    public async Task A_dwg_in_the_wrong_format_is_refused()
    {
        _acad.DwgHeader = "AC1027";
        await Executor().RunAsync(Job(), CancellationToken.None);
        Assert.Equal(FailureReason.DwgWrongFormat, _api.Failures.Single().Reason);
    }

    [Fact]
    public async Task An_AutoCAD_crash_is_retryable()
    {
        _acad.CreateDwg = false;
        _acad.ExitCode = -1073741819;
        await Executor().RunAsync(Job(), CancellationToken.None);
        var f = _api.Failures.Single();
        Assert.Equal(FailureReason.AutoCadCrashed, f.Reason);
        Assert.True(f.Retryable);
    }

    [Fact]
    public async Task No_err_from_the_official_tool_is_reported_and_never_replaced_by_another_check()
    {
        _acad.WriteErr = false;
        await Executor().RunAsync(Job(), CancellationToken.None);
        Assert.Equal(FailureReason.QcReportMissing, _api.Failures.Single().Reason);
        Assert.DoesNotContain(_api.Calls, c => c == "complete");
    }

    [Fact]
    public async Task A_timeout_is_reported_as_TIMEOUT_and_retryable()
    {
        _acad.TimeOut = true;
        await Executor().RunAsync(Job(), CancellationToken.None);
        var f = _api.Failures.Single();
        Assert.Equal(FailureReason.Timeout, f.Reason);
        Assert.True(f.Retryable);
    }

    [Fact]
    public async Task A_workstation_without_Core_Console_or_with_an_unapproved_QC_tool_is_not_ready()
    {
        await Executor(noInstall: true).RunAsync(Job(), CancellationToken.None);
        await Executor().RunAsync(Job(approved: new string('a', 64)), CancellationToken.None);
        Assert.All(_api.Failures, f => Assert.Equal(FailureReason.AgentNotReady, f.Reason));
        Assert.Equal(2, _api.Failures.Count);
        Assert.Empty(_acad.Runs);
    }

    [Fact]
    public async Task When_M4OS_takes_the_job_back_the_agent_stops_without_reporting_a_failure()
    {
        _api.OnProgress = s => s == "RUNNING_QC" ? new CadApiException(HttpStatusCode.Conflict, "CAD_LEASE_LOST", "lost") : null;
        var status = await Executor().RunAsync(Job(), CancellationToken.None);
        Assert.Equal("ABANDONED", status);
        Assert.Single(_acad.Runs);                                      // QC never started
        Assert.DoesNotContain(_api.Calls, c => c.StartsWith("fail") || c == "complete");
        Assert.Null(new LocalStateStore(_paths.StateFile).Read());
    }

    [Fact]
    public async Task A_lost_lease_during_a_long_AutoCAD_run_kills_the_run()
    {
        _acad.Delay = TimeSpan.FromSeconds(30);
        _api.OnProgress = s => s is null ? new CadApiException(HttpStatusCode.Conflict, "CAD_LEASE_LOST", "lost") : null;
        var job = Job() with { LeaseRenewSeconds = 5 };
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var status = await Executor().RunAsync(job, CancellationToken.None);
        Assert.Equal("ABANDONED", status);
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(20), $"took {sw.Elapsed}");
    }

    [Fact]
    public async Task Shutting_the_agent_down_mid_job_reports_AGENT_RESTARTED_so_the_job_is_requeued()
    {
        _acad.Delay = TimeSpan.FromSeconds(30);
        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
        var status = await Executor().RunAsync(Job(), cts.Token);
        Assert.Equal("INTERRUPTED", status);
        Assert.Equal(FailureReason.AgentRestarted, _api.Failures.Single().Reason);
    }

    [Fact]
    public void Old_job_folders_are_removed_after_the_retention_period()
    {
        var work = Path.Combine(_root, "work");
        var old = Directory.CreateDirectory(Path.Combine(work, "old-a1"));
        var fresh = Directory.CreateDirectory(Path.Combine(work, "new-a1"));
        Directory.SetLastWriteTimeUtc(old.FullName, DateTime.UtcNow.AddHours(-30));
        Assert.Equal(1, JobExecutor.CleanOldWorkDirs(work, TimeSpan.FromHours(24), DateTime.UtcNow));
        Assert.False(old.Exists && Directory.Exists(old.FullName));
        Assert.True(Directory.Exists(fresh.FullName));
    }

    [Theory]
    [InlineData("a/b\\..\\c.dxf", "c.dxf")]
    [InlineData("KHALIFA CITY-SE45_01-C8-1-F1.dxf", "KHALIFA CITY-SE45_01-C8-1-F1.dxf")]
    public void Input_file_names_cannot_escape_the_job_folder(string given, string expected)
    {
        var safe = JobExecutor.SafeFileName(given);
        Assert.DoesNotContain("..", safe.Replace(".dxf", ""));
        Assert.EndsWith(expected[^5..], safe);
    }
}
