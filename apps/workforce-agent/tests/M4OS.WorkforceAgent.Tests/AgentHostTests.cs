using System.Net;
using M4OS.WorkforceAgent.Core;
using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;
using Xunit;

namespace M4OS.WorkforceAgent.Tests;

public class AgentHostTests
{
    private static readonly TimeSpan Sample = TimeSpan.FromSeconds(10);

    private static ActivityItem Item(string id) => new()
    {
        ClientEventId = id, ApplicationNameRaw = "acad.exe", ActivityType = ActivityTypes.Active,
        StartedAt = "2026-12-21T06:00:00.000Z", EndedAt = "2026-12-21T06:00:10.000Z",
    };

    [Fact]
    public async Task Window_titles_are_not_read_or_queued_when_the_company_has_them_off()
    {
        var rig = new Rig(new CaptureConfig { WindowTitleEnabled = false });
        rig.Window.Title = "Tender - confidential.dwg";
        await rig.Host.TickAsync(CancellationToken.None);
        await rig.TickAfter(Sample);
        rig.Window.App = "chrome.exe";
        await rig.TickAfter(Sample);

        var item = Assert.Single(rig.Queue.Peek(10));
        Assert.Equal("acad.exe", item.ApplicationNameRaw);
        Assert.Null(item.WindowTitle);
        Assert.All(rig.Window.Requests, asked => Assert.False(asked));
        Assert.DoesNotContain("confidential", File.ReadAllText(rig.Paths.QueueFile));
    }

    [Fact]
    public async Task Window_titles_are_queued_when_the_company_has_them_on()
    {
        var rig = new Rig(new CaptureConfig { WindowTitleEnabled = true });
        await rig.Host.TickAsync(CancellationToken.None);
        rig.Window.App = "chrome.exe";
        await rig.TickAfter(Sample);
        Assert.Equal("Level 03 - Slab.dwg", Assert.Single(rig.Queue.Peek(10)).WindowTitle);
        Assert.Contains(true, rig.Window.Requests);
    }

    [Fact]
    public async Task Flush_removes_items_only_after_a_successful_send()
    {
        var rig = new Rig();
        rig.Queue.Append(new[] { Item("a"), Item("b") });
        rig.Api.OnActivities = _ => new HttpRequestException("offline");

        await Assert.ThrowsAsync<HttpRequestException>(() => rig.Host.FlushAsync(CancellationToken.None));
        Assert.Equal(2, rig.Queue.Count);

        rig.Api.OnActivities = _ => new WorkforceApiException(HttpStatusCode.ServiceUnavailable, null, "down");
        await Assert.ThrowsAsync<WorkforceApiException>(() => rig.Host.FlushAsync(CancellationToken.None));
        Assert.Equal(2, new ActivityQueue(rig.Paths.QueueFile).Count);   // still on disk

        // An item queued while the request is in flight is not removed with the batch.
        rig.Api.OnActivities = _ => { rig.Queue.Append(new[] { Item("c") }); return null; };
        Assert.Equal(2, await rig.Host.FlushAsync(CancellationToken.None));
        Assert.Equal(new[] { "a", "b" }, rig.Api.SentActivities.Single().Activities.Select(a => a.ClientEventId));
        Assert.Equal("c", Assert.Single(rig.Queue.Peek(10)).ClientEventId);
    }

    [Fact]
    public async Task Flush_sends_in_batches_of_at_most_500()
    {
        var rig = new Rig();
        rig.Queue.Append(Enumerable.Range(0, 1203).Select(i => Item($"id-{i}")));
        Assert.Equal(1203, await rig.Host.FlushAsync(CancellationToken.None));
        Assert.Equal(new[] { 500, 500, 203 }, rig.Api.SentActivities.Select(r => r.Activities.Count));
        Assert.Equal(0, rig.Queue.Count);
    }

    [Fact]
    public async Task A_failed_flush_in_the_loop_keeps_items_and_backs_off()
    {
        var rig = new Rig(new CaptureConfig { FlushSeconds = 60 });
        rig.Queue.Append(new[] { Item("a") });
        rig.Api.OnActivities = _ => new HttpRequestException("offline");

        Assert.Null(await rig.TickAfter(TimeSpan.FromSeconds(60)));
        Assert.Equal(1, rig.Queue.Count);
        var firstRetry = rig.Host.NextFlushAt - rig.Clock.UtcNow;
        Assert.Null(await rig.TickAfter(firstRetry));
        var secondRetry = rig.Host.NextFlushAt - rig.Clock.UtcNow;
        Assert.True(secondRetry > firstRetry, "the retry interval grows");
        Assert.True(secondRetry <= Schedule.MaxBackoff);
        Assert.Contains(rig.Log.Lines, l => l.Contains("Sending activity failed"));

        rig.Api.OnActivities = _ => null;
        await rig.TickAfter(secondRetry);
        Assert.Equal(0, rig.Queue.Count);
    }

    [Fact]
    public async Task Screenshots_disabled_by_the_company_are_skipped_quietly()
    {
        var rig = new Rig(new CaptureConfig { ScreenshotEnabled = true, ScreenshotIntervalMinutes = 10 });
        rig.Api.OnUploadUrl = () => new WorkforceApiException(HttpStatusCode.Forbidden, ErrorCodes.ScreenshotsDisabled, "Screenshots are off.");

        var outcome = await rig.Host.CaptureScreenshotAsync(CancellationToken.None);

        Assert.Equal(ScreenshotOutcome.Disabled, outcome);
        Assert.Equal(0, rig.Capture.Calls);
        Assert.False(rig.Host.Settings.ScreenshotEnabled);
        Assert.Null(rig.Host.NextScreenshotAt);
        Assert.DoesNotContain(rig.Log.Lines, l => l.StartsWith("WARN") || l.StartsWith("ERROR"));

        // The next heartbeat decides again.
        await rig.Host.HeartbeatAsync(CancellationToken.None);
        Assert.True(rig.Host.Settings.ScreenshotEnabled);
        Assert.NotNull(rig.Host.NextScreenshotAt);
    }

    [Fact]
    public async Task A_screenshot_is_captured_uploaded_and_recorded()
    {
        var rig = new Rig(new CaptureConfig { ScreenshotEnabled = true, ScreenshotIntervalMinutes = 10 });
        Assert.Equal(ScreenshotOutcome.Uploaded, await rig.Host.CaptureScreenshotAsync(CancellationToken.None));
        Assert.Equal((1920, 70, 10 * 1024 * 1024), rig.Capture.LastArgs);
        var upload = Assert.Single(rig.Api.Uploads);
        Assert.Equal(rig.Api.Slot.UploadUrl, upload.Url);
        Assert.Equal(rig.Capture.Result, upload.Bytes);
        var record = Assert.Single(rig.Api.Screenshots);
        Assert.Equal(rig.Api.Slot.StorageKey, record.StorageKey);
        Assert.Equal("2026-12-21T06:00:00.000Z", record.CapturedAt);
        Assert.Equal(new[] { "upload-url", "put", "screenshots" }, rig.Api.Calls);
    }

    [Fact]
    public async Task No_screenshot_while_locked_or_idle()
    {
        var rig = new Rig(new CaptureConfig { ScreenshotEnabled = true });
        rig.Session.SetLocked(true);
        Assert.Equal(ScreenshotOutcome.SkippedLocked, await rig.Host.CaptureScreenshotAsync(CancellationToken.None));
        rig.Session.SetLocked(false);
        rig.Idle.Idle = TimeSpan.FromMinutes(6);
        Assert.Equal(ScreenshotOutcome.SkippedIdle, await rig.Host.CaptureScreenshotAsync(CancellationToken.None));
        Assert.Equal(0, rig.Capture.Calls);
        Assert.DoesNotContain("upload-url", rig.Api.Calls);
    }

    [Fact]
    public async Task Screenshots_follow_the_interval_with_jitter_in_the_loop()
    {
        var rig = new Rig(new CaptureConfig { ScreenshotEnabled = true, ScreenshotIntervalMinutes = 10 }, random: 0.5);
        var first = rig.Host.NextScreenshotAt!.Value - rig.Clock.UtcNow;
        Assert.InRange(first, TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(5));
        await rig.TickAfter(first);
        Assert.Single(rig.Api.Uploads);
        var next = rig.Host.NextScreenshotAt!.Value - rig.Clock.UtcNow;
        Assert.Equal(TimeSpan.FromMinutes(11), next);   // 10 min + 0.5 x 20%
    }

    [Fact]
    public async Task Screenshots_off_means_no_capture_at_all()
    {
        var rig = new Rig(new CaptureConfig { ScreenshotEnabled = false });
        Assert.Null(rig.Host.NextScreenshotAt);
        for (var i = 0; i < 400; i++) await rig.TickAfter(Sample);
        Assert.Equal(0, rig.Capture.Calls);
        Assert.DoesNotContain("upload-url", rig.Api.Calls);
    }

    [Fact]
    public async Task A_revoked_pc_stops_and_deletes_its_token_and_queue()
    {
        var rig = new Rig();
        rig.Queue.Append(new[] { Item("a") });
        rig.Api.OnHeartbeat = () => new WorkforceApiException(HttpStatusCode.Unauthorized, ErrorCodes.Revoked, "revoked");
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));

        var exit = await rig.Host.RunAsync(cts.Token);

        Assert.Equal(HostExit.Revoked, exit);
        Assert.Null(rig.Credentials.Read());
        Assert.Equal(0, rig.Queue.Count);
        Assert.False(File.Exists(rig.Paths.QueueFile));
        Assert.Equal(new[] { "heartbeat" }, rig.Api.Calls);   // nothing else after the refusal
    }

    [Fact]
    public async Task An_invalid_token_stops_and_deletes_the_token()
    {
        var rig = new Rig();
        rig.Api.OnHeartbeat = () => new WorkforceApiException(HttpStatusCode.Unauthorized, ErrorCodes.TokenInvalid, "invalid");
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        Assert.Equal(HostExit.TokenInvalid, await rig.Host.RunAsync(cts.Token));
        Assert.Null(rig.Credentials.Read());
    }

    [Fact]
    public async Task A_revocation_seen_while_flushing_also_stops()
    {
        var rig = new Rig();
        rig.Queue.Append(new[] { Item("a") });
        rig.Api.OnActivities = _ => new WorkforceApiException(HttpStatusCode.Unauthorized, ErrorCodes.Revoked, "revoked");
        await rig.Host.TickAsync(CancellationToken.None);   // heartbeat ok
        Assert.Equal(HostExit.Revoked, await rig.TickAfter(TimeSpan.FromSeconds(60)));
    }

    [Fact]
    public async Task An_unenrolled_pc_does_not_call_m4os()
    {
        var rig = new Rig(enrolled: false);
        Assert.Equal(HostExit.NotEnrolled, await rig.Host.RunAsync(CancellationToken.None));
        Assert.Empty(rig.Api.Calls);
    }

    [Fact]
    public async Task Other_errors_are_logged_and_the_agent_keeps_running()
    {
        var rig = new Rig();
        rig.Api.OnHeartbeat = () => new HttpRequestException("no route");
        Assert.Null(await rig.Host.TickAsync(CancellationToken.None));
        Assert.True(rig.Host.NextHeartbeatAt > rig.Clock.UtcNow);
        Assert.Equal("wfa_test", rig.Credentials.Read());
        Assert.Contains(rig.Log.Lines, l => l.Contains("Heartbeat failed"));
    }

    [Fact]
    public async Task Locking_the_pc_closes_the_segment_at_once_and_records_locked_time()
    {
        var rig = new Rig();
        await rig.Host.TickAsync(CancellationToken.None);
        rig.Clock.Advance(TimeSpan.FromSeconds(25));
        rig.Session.SetLocked(true);

        var active = Assert.Single(rig.Queue.Peek(10));
        Assert.Equal("acad.exe", active.ApplicationNameRaw);
        Assert.Equal("2026-12-21T06:00:25.000Z", active.EndedAt);

        await rig.TickAfter(Sample);
        await rig.TickAfter(Sample);
        Assert.Equal(1, rig.Queue.Count);
        Assert.Single(rig.Window.Requests);                   // the window is not read while locked

        rig.Clock.Advance(TimeSpan.FromSeconds(5));
        rig.Session.SetLocked(false);
        var locked = rig.Queue.Peek(10)[1];
        Assert.Equal(ActivityTracker.LockedApplication, locked.ApplicationNameRaw);
        Assert.Equal(ActivityTypes.Idle, locked.ActivityType);
        Assert.Equal("2026-12-21T06:00:25.000Z", locked.StartedAt);
        Assert.Equal("2026-12-21T06:00:50.000Z", locked.EndedAt);
    }

    [Fact]
    public async Task The_heartbeat_replaces_and_saves_the_config()
    {
        var rig = new Rig(new CaptureConfig { SampleSeconds = 10 });
        rig.Api.Config = new CaptureConfig { ScreenshotEnabled = true, ScreenshotIntervalMinutes = 1, WindowTitleEnabled = true, SampleSeconds = 30, FlushSeconds = 120 };
        await rig.Host.TickAsync(CancellationToken.None);

        Assert.Equal(5, rig.Host.Settings.ScreenshotIntervalMinutes);   // clamped to the contract's 5..240
        Assert.Equal(TimeSpan.FromSeconds(30), rig.Host.SampleInterval);
        Assert.True(rig.Host.Settings.WindowTitleEnabled);
        Assert.Equal(rig.Host.Settings, Assert.Single(rig.Saved));
        Assert.Equal(rig.Host.Settings, LocalConfig.Load(rig.Paths.ConfigFile).Capture);
        Assert.Equal(rig.Clock.UtcNow + AgentHost.HeartbeatInterval, rig.Host.NextHeartbeatAt);
    }

    [Fact]
    public async Task Sign_out_saves_the_open_segment()
    {
        var rig = new Rig();
        await rig.Host.TickAsync(CancellationToken.None);
        rig.Clock.Advance(TimeSpan.FromSeconds(20));
        rig.Session.End();
        var item = Assert.Single(rig.Queue.Peek(10));
        Assert.Equal("2026-12-21T06:00:20.000Z", item.EndedAt);
        Assert.Single(new ActivityQueue(rig.Paths.QueueFile).Peek(10));   // on disk before Windows ends the process
    }

    [Fact]
    public async Task After_a_revocation_lock_events_record_nothing()
    {
        var rig = new Rig();
        rig.Api.OnHeartbeat = () => new WorkforceApiException(HttpStatusCode.Unauthorized, ErrorCodes.Revoked, "revoked");
        Assert.Equal(HostExit.Revoked, await rig.Host.RunAsync(CancellationToken.None));
        rig.Session.SetLocked(true);
        rig.Session.SetLocked(false);
        rig.Session.End();
        Assert.Equal(0, rig.Queue.Count);
    }
}
