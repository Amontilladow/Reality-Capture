using System.Net;
using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;
using M4OS.WorkforceAgent.Core.Platform;

namespace M4OS.WorkforceAgent.Core;

public enum HostExit { Stopped, NotEnrolled, Revoked, TokenInvalid }

public enum ScreenshotOutcome { Uploaded, Disabled, SkippedLocked, SkippedIdle, NoImage, Refused }

/// <summary>
/// The background loop. Every sampleSeconds: read the foreground app and idle time and close a segment when either
/// changes. Every flushSeconds: send queued segments. Every 5 minutes: heartbeat and obey the returned config. When
/// the company turned screenshots on: one capture per interval (+0..20% jitter), skipped while locked or idle.
/// A revoked or unknown device token stops everything and deletes the token. Other failures back off (max 15 min).
/// </summary>
public sealed class AgentHost : IDisposable
{
    public static readonly TimeSpan HeartbeatInterval = TimeSpan.FromMinutes(5);
    public static readonly TimeSpan HeartbeatRetryBase = TimeSpan.FromSeconds(30);
    public static readonly TimeSpan IdleThreshold = TimeSpan.FromMinutes(5);
    public static readonly TimeSpan ShutdownFlushTimeout = TimeSpan.FromSeconds(5);
    public const int MaxBatch = 500;
    public const int MaxBatchesPerFlush = 10;
    public const int ScreenshotMaxLongSide = 1920;
    public const int ScreenshotQuality = 70;
    public const int ScreenshotMaxBytes = 10 * 1024 * 1024;

    private readonly LocalConfig _config;
    private readonly Action<LocalConfig>? _saveConfig;
    private readonly IWorkforceApi _api;
    private readonly ICredentialStore _credentials;
    private readonly IForegroundWindowProbe _window;
    private readonly IIdleProbe _idle;
    private readonly ISessionState _session;
    private readonly IScreenCapture _capture;
    private readonly IClock _clock;
    private readonly ActivityQueue _queue;
    private readonly ILog _log;
    private readonly Func<double> _random;
    private readonly ActivityTracker _tracker = new() { IdleThreshold = IdleThreshold };
    private readonly object _sampleGate = new();

    private CaptureConfig _settings;
    private DateTimeOffset _nextHeartbeat;
    private DateTimeOffset _nextFlush;
    private DateTimeOffset? _nextScreenshot;
    private int _heartbeatFailures;
    private int _flushFailures;
    private volatile bool _stopped;

    public AgentHost(LocalConfig config, Action<LocalConfig>? saveConfig, IWorkforceApi api, ICredentialStore credentials,
                     IForegroundWindowProbe window, IIdleProbe idle, ISessionState session, IScreenCapture capture,
                     IClock clock, ActivityQueue queue, ILog log, Func<double>? random = null)
    {
        _config = config; _saveConfig = saveConfig; _api = api; _credentials = credentials; _window = window; _idle = idle;
        _session = session; _capture = capture; _clock = clock; _queue = queue; _log = log;
        _random = random ?? new Func<double>(Random.Shared.NextDouble);
        _settings = config.Capture.Normalized();
        var now = clock.UtcNow;
        _nextHeartbeat = now;                       // first heartbeat straight away: fresh config
        _nextFlush = now + FlushInterval;
        ScheduleScreenshots(now);
        _session.LockChanged += OnLockChanged;
        _session.SessionEnding += OnSessionEnding;
    }

    public CaptureConfig Settings => _settings;
    public ActivityQueue Queue => _queue;
    public DateTimeOffset? NextScreenshotAt => _nextScreenshot;
    public DateTimeOffset NextFlushAt => _nextFlush;
    public DateTimeOffset NextHeartbeatAt => _nextHeartbeat;
    public TimeSpan SampleInterval => TimeSpan.FromSeconds(_settings.SampleSeconds);
    private TimeSpan FlushInterval => TimeSpan.FromSeconds(_settings.FlushSeconds);

    public async Task<HostExit> RunAsync(CancellationToken ct)
    {
        if (string.IsNullOrEmpty(_credentials.Read()))
        {
            _stopped = true;
            _log.Warn("Not enrolled. Run: M4OS.WorkforceAgent.exe enroll --code <CODE>");
            return HostExit.NotEnrolled;
        }
        _log.Info($"M4OS Workforce Agent {AgentInfo.Version} starting (screenshots {(_settings.ScreenshotEnabled ? "on" : "off")}, window titles {(_settings.WindowTitleEnabled ? "on" : "off")}).");
        while (!ct.IsCancellationRequested)
        {
            HostExit? exit = null;
            try { exit = await TickAsync(ct); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception ex) { _log.Warn($"Agent loop error: {ex.GetType().Name}: {ex.Message}"); }
            if (exit is { } stop) return Stop(stop);
            try { await _clock.Delay(SampleInterval, ct); }
            catch (OperationCanceledException) { break; }
        }
        await ShutdownAsync();
        return HostExit.Stopped;
    }

    public void Dispose()
    {
        _stopped = true;
        _session.LockChanged -= OnLockChanged;
        _session.SessionEnding -= OnSessionEnding;
    }

    /// <summary>One pass of the loop: sample, then whatever is due. Returns a HostExit when the token was refused.</summary>
    public async Task<HostExit?> TickAsync(CancellationToken ct)
    {
        try
        {
            var now = _clock.UtcNow;
            SampleNow(now);
            if (now >= _nextHeartbeat) await HeartbeatStepAsync(now, ct);
            if (now >= _nextFlush) await FlushStepAsync(now, ct);
            if (_nextScreenshot is { } due && now >= due) await ScreenshotStepAsync(now, ct);
            return null;
        }
        catch (WorkforceApiException ex) when (ex.IsAuthFailure)
        {
            return ex.Revoked ? HostExit.Revoked : HostExit.TokenInvalid;
        }
    }

    // ---- activity -------------------------------------------------------------------------------------------------

    private void SampleNow(DateTimeOffset now)
    {
        if (_stopped) return;
        try
        {
            var settings = _settings;
            IReadOnlyList<ActivityItem> closed;
            lock (_sampleGate)
            {
                var sample = TimeSpan.FromSeconds(settings.SampleSeconds);
                _tracker.GapThreshold = sample * 3 > TimeSpan.FromMinutes(1) ? sample * 3 : TimeSpan.FromMinutes(1);
                var locked = _session.IsLocked;
                var foreground = locked ? null : _window.Read(settings.WindowTitleEnabled);
                var idle = locked ? TimeSpan.Zero : _idle.IdleTime();
                // No foreground window for a moment (task switching): keep the current application.
                var current = _tracker.CurrentApplication == ActivityTracker.LockedApplication ? null : _tracker.CurrentApplication;
                var app = foreground?.ProcessName ?? current ?? ActivityTracker.UnknownApplication;
                closed = _tracker.Sample(now, new Observation(app, foreground?.WindowTitle, idle, locked), settings.WindowTitleEnabled);
            }
            if (closed.Count > 0) _queue.Append(closed);
        }
        catch (Exception ex)
        {
            _log.Warn($"Sampling failed: {ex.GetType().Name}: {ex.Message}");
        }
    }

    private void OnLockChanged(bool locked)
    {
        // Close the running segment at the moment of the lock / unlock, not at the next sample.
        SampleNow(_clock.UtcNow);
    }

    private void OnSessionEnding()
    {
        if (_stopped) return;
        try
        {
            IReadOnlyList<ActivityItem> closed;
            lock (_sampleGate) closed = _tracker.Stop(_clock.UtcNow, _settings.WindowTitleEnabled);
            _queue.Append(closed);
        }
        catch (Exception ex)
        {
            _log.Warn($"Could not save the last activity at sign-out: {ex.GetType().Name}");
        }
    }

    private async Task FlushStepAsync(DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            await FlushAsync(ct);
            _flushFailures = 0;
            _nextFlush = now + FlushInterval;
        }
        catch (Exception ex) when (Recoverable(ex, ct))
        {
            _flushFailures++;
            var wait = Schedule.Backoff(FlushInterval, _flushFailures);
            _nextFlush = now + wait;
            _log.Warn($"Sending activity failed ({Describe(ex)}); {_queue.Count} item(s) kept, next try in {wait.TotalSeconds:0} s.");
        }
    }

    /// <summary>Sends queued segments in batches of 500. Items are removed only after M4OS answered 2xx for them.</summary>
    public async Task<int> FlushAsync(CancellationToken ct)
    {
        var sent = 0;
        for (var i = 0; i < MaxBatchesPerFlush; i++)
        {
            var batch = _queue.Peek(MaxBatch);
            if (batch.Count == 0) break;
            try
            {
                await _api.SendActivitiesAsync(new ActivitiesRequest { Activities = batch }, ct);
            }
            catch (WorkforceApiException ex) when ((ex.Status is HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity) && !ex.IsAuthFailure)
            {
                // M4OS will never accept this batch as it is; keeping it would block every later item.
                _queue.Remove(batch.Select(b => b.ClientEventId));
                _log.Error($"M4OS refused {batch.Count} activity item(s) ({ex.Code ?? ((int)ex.Status).ToString()}): {ex.Message}. They were dropped.");
                continue;
            }
            _queue.Remove(batch.Select(b => b.ClientEventId));
            sent += batch.Count;
            if (batch.Count < MaxBatch) break;
        }
        return sent;
    }

    // ---- heartbeat ------------------------------------------------------------------------------------------------

    private async Task HeartbeatStepAsync(DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            await HeartbeatAsync(ct);
            _heartbeatFailures = 0;
            _nextHeartbeat = now + HeartbeatInterval;
        }
        catch (Exception ex) when (Recoverable(ex, ct))
        {
            _heartbeatFailures++;
            var wait = Schedule.Backoff(HeartbeatRetryBase, _heartbeatFailures);
            _nextHeartbeat = now + wait;
            _log.Warn($"Heartbeat failed ({Describe(ex)}); next try in {wait.TotalSeconds:0} s.");
        }
    }

    /// <summary>POST /heartbeat and replace the capture settings with the answer.</summary>
    public async Task HeartbeatAsync(CancellationToken ct)
    {
        var fresh = (await _api.HeartbeatAsync(new HeartbeatRequest { AgentVersion = AgentInfo.Version }, ct)).Normalized();
        ApplySettings(fresh, _clock.UtcNow);
    }

    private void ApplySettings(CaptureConfig fresh, DateTimeOffset now)
    {
        var previous = _settings;
        _settings = fresh;
        if (fresh != _config.Capture)
        {
            _config.Capture = fresh;
            try { _saveConfig?.Invoke(_config); }
            catch (Exception ex) { _log.Warn($"Could not save config.json: {ex.GetType().Name}: {ex.Message}"); }
        }
        if (previous.ScreenshotEnabled != fresh.ScreenshotEnabled || previous.ScreenshotIntervalMinutes != fresh.ScreenshotIntervalMinutes)
            _log.Info(fresh.ScreenshotEnabled ? $"Screenshots are on, about every {fresh.ScreenshotIntervalMinutes} min." : "Screenshots are off.");
        if (previous.WindowTitleEnabled != fresh.WindowTitleEnabled)
            _log.Info(fresh.WindowTitleEnabled ? "Window titles are on." : "Window titles are off.");
        if (fresh.FlushSeconds < previous.FlushSeconds && _nextFlush > now + FlushInterval) _nextFlush = now + FlushInterval;
        ScheduleScreenshots(now);
    }

    // ---- screenshots ----------------------------------------------------------------------------------------------

    private void ScheduleScreenshots(DateTimeOffset now)
    {
        if (!_settings.ScreenshotEnabled) { _nextScreenshot = null; return; }
        var latest = now + Schedule.NextScreenshotDelay(_settings.ScreenshotIntervalMinutes, 1);
        if (_nextScreenshot is null) _nextScreenshot = now + Schedule.FirstScreenshotDelay(_settings.ScreenshotIntervalMinutes, _random());
        else if (_nextScreenshot > latest) _nextScreenshot = now + Schedule.NextScreenshotDelay(_settings.ScreenshotIntervalMinutes, _random());   // interval shortened
    }

    private async Task ScreenshotStepAsync(DateTimeOffset now, CancellationToken ct)
    {
        try
        {
            var outcome = await CaptureScreenshotAsync(ct);
            if (outcome == ScreenshotOutcome.Uploaded) _log.Info("Screenshot sent.");
        }
        catch (Exception ex) when (Recoverable(ex, ct))
        {
            _log.Warn($"Screenshot failed ({Describe(ex)}).");
        }
        finally
        {
            _nextScreenshot = _settings.ScreenshotEnabled
                ? now + Schedule.NextScreenshotDelay(_settings.ScreenshotIntervalMinutes, _random())
                : null;
        }
    }

    /// <summary>
    /// One screenshot: skipped while locked or idle; asks M4OS for an upload URL (403 SCREENSHOTS_DISABLED = the
    /// company turned screenshots off: quiet skip until the next heartbeat), captures every monitor, PUTs the JPEG
    /// to the presigned URL and records it. The image only ever exists in memory.
    /// </summary>
    public async Task<ScreenshotOutcome> CaptureScreenshotAsync(CancellationToken ct)
    {
        if (!_settings.ScreenshotEnabled) return ScreenshotOutcome.Disabled;
        if (_session.IsLocked) return ScreenshotOutcome.SkippedLocked;
        if (_idle.IdleTime() >= IdleThreshold) return ScreenshotOutcome.SkippedIdle;

        UploadUrlResponse slot;
        try
        {
            slot = await _api.CreateScreenshotUploadUrlAsync(ct);
        }
        catch (WorkforceApiException ex) when (ex.ScreenshotsDisabled)
        {
            _settings = _settings with { ScreenshotEnabled = false };
            _nextScreenshot = null;
            return ScreenshotOutcome.Disabled;
        }
        if (!Uri.TryCreate(slot.UploadUrl, UriKind.Absolute, out var uploadUri) || uploadUri.Scheme != Uri.UriSchemeHttps || string.IsNullOrEmpty(slot.StorageKey))
        {
            _log.Warn("Screenshot skipped: M4OS did not return an https upload address.");
            return ScreenshotOutcome.Refused;
        }

        var capturedAt = _clock.UtcNow;
        var jpeg = _capture.CaptureJpeg(ScreenshotMaxLongSide, ScreenshotQuality, ScreenshotMaxBytes);
        if (jpeg is null || jpeg.Length == 0 || jpeg.Length > ScreenshotMaxBytes) return ScreenshotOutcome.NoImage;

        await _api.UploadScreenshotAsync(slot.UploadUrl, jpeg, ct);
        await _api.RecordScreenshotAsync(new ScreenshotRequest { StorageKey = slot.StorageKey, CapturedAt = WireTime.Format(capturedAt) }, ct);
        return ScreenshotOutcome.Uploaded;
    }

    // ---- stopping -------------------------------------------------------------------------------------------------

    private HostExit Stop(HostExit exit)
    {
        _stopped = true;
        lock (_sampleGate) _tracker.Discard();
        try { _credentials.Delete(); }
        catch (Exception ex) { _log.Error("Could not delete the device token", ex); }
        if (exit == HostExit.Revoked)
        {
            try { _queue.Clear(); } catch (IOException) { }
            _log.Warn("This PC was revoked in M4OS. Capture stopped and the device token was deleted.");
        }
        else
        {
            _log.Warn("M4OS did not accept this PC's device token. Capture stopped and the token was deleted; enroll again with a new code from M4OS > Workforce > Devices.");
        }
        return exit;
    }

    private async Task ShutdownAsync()
    {
        _stopped = true;
        try
        {
            IReadOnlyList<ActivityItem> closed;
            lock (_sampleGate) closed = _tracker.Stop(_clock.UtcNow, _settings.WindowTitleEnabled);
            _queue.Append(closed);
            using var cts = new CancellationTokenSource(ShutdownFlushTimeout);
            await FlushAsync(cts.Token);
        }
        catch (Exception ex)
        {
            _log.Info($"Final send skipped ({Describe(ex)}); {_queue.Count} item(s) kept for the next start.");
        }
        _log.Info("M4OS Workforce Agent stopped.");
    }

    private static bool Recoverable(Exception ex, CancellationToken ct) =>
        ex is not WorkforceApiException { IsAuthFailure: true } && !(ex is OperationCanceledException && ct.IsCancellationRequested);

    private static string Describe(Exception ex) => ex is WorkforceApiException api
        ? $"{(int)api.Status} {api.Code}: {api.Message}"
        : $"{ex.GetType().Name}: {ex.Message}";
}
