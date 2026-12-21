using System.Net;
using System.Text;
using M4OS.WorkforceAgent.Core;
using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;
using M4OS.WorkforceAgent.Core.Platform;

namespace M4OS.WorkforceAgent.Tests;

public static class Temp
{
    public static string Dir()
    {
        var d = Path.Combine(Path.GetTempPath(), "m4os-workforce-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(d);
        return d;
    }
}

public sealed class FakeClock : IClock
{
    public DateTimeOffset UtcNow { get; set; } = new(2026, 12, 21, 6, 0, 0, TimeSpan.Zero);
    public void Advance(TimeSpan by) => UtcNow += by;
    public Task Delay(TimeSpan delay, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        UtcNow += delay;
        return Task.CompletedTask;
    }
}

/// <summary>Always "has" a title, so tests prove the agent itself drops it when titles are off.</summary>
public sealed class FakeWindow : IForegroundWindowProbe
{
    public string App { get; set; } = "acad.exe";
    public string? Title { get; set; } = "Level 03 - Slab.dwg";
    public List<bool> Requests { get; } = new();
    public ForegroundApp? Read(bool includeTitle) { Requests.Add(includeTitle); return new ForegroundApp(App, Title); }
}

public sealed class FakeIdle : IIdleProbe
{
    public TimeSpan Idle { get; set; } = TimeSpan.Zero;
    public TimeSpan IdleTime() => Idle;
}

public sealed class FakeSession : ISessionState
{
    public bool IsLocked { get; private set; }
    public event Action<bool>? LockChanged;
    public event Action? SessionEnding;
    public void SetLocked(bool locked) { IsLocked = locked; LockChanged?.Invoke(locked); }
    public void End() => SessionEnding?.Invoke();
}

public sealed class FakeCapture : IScreenCapture
{
    public int Calls { get; private set; }
    public (int MaxLongSide, int Quality, int MaxBytes)? LastArgs { get; private set; }
    public byte[]? Result { get; set; } = new byte[] { 0xFF, 0xD8, 0xFF, 0xE0, 0x01, 0x02, 0xFF, 0xD9 };
    public byte[]? CaptureJpeg(int maxLongSide, int quality, int maxBytes) { Calls++; LastArgs = (maxLongSide, quality, maxBytes); return Result; }
}

/// <summary>Answers like the M4OS server would, and records every call.</summary>
public sealed class FakeApi : IWorkforceApi
{
    public List<string> Calls { get; } = new();
    public CaptureConfig Config { get; set; } = new();
    public Func<Exception?> OnHeartbeat { get; set; } = () => null;
    public Func<ActivitiesRequest, Exception?> OnActivities { get; set; } = _ => null;
    public Func<Exception?> OnUploadUrl { get; set; } = () => null;
    public List<ActivitiesRequest> SentActivities { get; } = new();
    public List<(string Url, byte[] Bytes)> Uploads { get; } = new();
    public List<ScreenshotRequest> Screenshots { get; } = new();
    public UploadUrlResponse Slot { get; set; } = new() { UploadUrl = "https://r2.example/put/shot-1?sig=abc", StorageKey = "co/workforce/shot-1.jpg" };

    public Task<EnrollResponse> EnrollAsync(EnrollRequest request, CancellationToken ct)
    {
        Calls.Add("enroll");
        return Task.FromResult(new EnrollResponse { Token = "wfa_fake", DeviceId = "dev-1", Config = Config });
    }

    public Task<CaptureConfig> HeartbeatAsync(HeartbeatRequest request, CancellationToken ct)
    {
        Calls.Add("heartbeat");
        if (OnHeartbeat() is { } ex) throw ex;
        return Task.FromResult(Config);
    }

    public Task<ActivitiesResponse> SendActivitiesAsync(ActivitiesRequest request, CancellationToken ct)
    {
        Calls.Add("activities");
        if (OnActivities(request) is { } ex) throw ex;
        SentActivities.Add(request);
        return Task.FromResult(new ActivitiesResponse { Inserted = request.Activities.Count });
    }

    public Task<UploadUrlResponse> CreateScreenshotUploadUrlAsync(CancellationToken ct)
    {
        Calls.Add("upload-url");
        if (OnUploadUrl() is { } ex) throw ex;
        return Task.FromResult(Slot);
    }

    public Task UploadScreenshotAsync(string uploadUrl, byte[] jpeg, CancellationToken ct)
    {
        Calls.Add("put");
        Uploads.Add((uploadUrl, jpeg));
        return Task.CompletedTask;
    }

    public Task RecordScreenshotAsync(ScreenshotRequest request, CancellationToken ct)
    {
        Calls.Add("screenshots");
        Screenshots.Add(request);
        return Task.CompletedTask;
    }
}

public sealed record CapturedRequest(HttpMethod Method, Uri Uri, string? Authorization, string? ContentType, byte[] Body)
{
    public string Text => Encoding.UTF8.GetString(Body);
}

public sealed class StubHandler : HttpMessageHandler
{
    private readonly Func<HttpRequestMessage, HttpResponseMessage> _respond;
    public List<CapturedRequest> Requests { get; } = new();
    public StubHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) { _respond = respond; }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? Array.Empty<byte>() : await request.Content.ReadAsByteArrayAsync(ct);
        Requests.Add(new CapturedRequest(request.Method, request.RequestUri!, request.Headers.Authorization?.ToString(),
            request.Content?.Headers.ContentType?.MediaType, body));
        return _respond(request);
    }

    public static HttpResponseMessage Json(HttpStatusCode code, string body) =>
        new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    public static HttpResponseMessage Data(string dataJson) => Json(HttpStatusCode.OK, $"{{\"data\":{dataJson},\"error\":null}}");

    public static HttpResponseMessage Error(HttpStatusCode code, string errorCode) =>
        Json(code, $"{{\"data\":null,\"error\":{{\"code\":\"{errorCode}\",\"message\":\"{errorCode}\"}}}}");
}

/// <summary>An AgentHost wired to fakes, with the server answering <see cref="CaptureConfig"/> on heartbeat.</summary>
public sealed class Rig
{
    public Rig(CaptureConfig? capture = null, double random = 0.5, bool enrolled = true)
    {
        Root = Temp.Dir();
        Paths = new AgentPaths(Path.Combine(Root, "data"));
        var settings = capture ?? new CaptureConfig();
        Config = new LocalConfig { Capture = settings, DeviceId = "dev-1" };
        Api.Config = settings;
        if (enrolled) Credentials.Write("wfa_test");
        Queue = new ActivityQueue(Paths.QueueFile, log: Log);
        Host = new AgentHost(Config, c => { Saved.Add(c.Capture); c.Save(Paths.ConfigFile); }, Api, Credentials, Window, Idle, Session, Capture,
            Clock, Queue, Log, () => random);
    }

    public string Root { get; }
    public AgentPaths Paths { get; }
    public LocalConfig Config { get; }
    public FakeApi Api { get; } = new();
    public MemoryCredentialStore Credentials { get; } = new();
    public FakeWindow Window { get; } = new();
    public FakeIdle Idle { get; } = new();
    public FakeSession Session { get; } = new();
    public FakeCapture Capture { get; } = new();
    public FakeClock Clock { get; } = new();
    public MemoryLog Log { get; } = new();
    public ActivityQueue Queue { get; }
    public AgentHost Host { get; }
    public List<CaptureConfig> Saved { get; } = new();

    /// <summary>Advance the clock and run one loop pass.</summary>
    public async Task<HostExit?> TickAfter(TimeSpan by)
    {
        Clock.Advance(by);
        return await Host.TickAsync(CancellationToken.None);
    }
}
