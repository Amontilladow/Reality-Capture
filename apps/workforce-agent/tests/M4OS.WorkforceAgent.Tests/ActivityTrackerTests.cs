using System.Text.Json;
using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;
using Xunit;

namespace M4OS.WorkforceAgent.Tests;

public class ActivityTrackerTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 21, 6, 0, 0, TimeSpan.Zero);
    private static DateTimeOffset At(int seconds) => T0.AddSeconds(seconds);
    private static Observation Obs(string app, string? title = null, int idleSeconds = 0, bool locked = false) =>
        new(app, title, TimeSpan.FromSeconds(idleSeconds), locked);

    [Fact]
    public void An_application_change_closes_the_segment()
    {
        var t = new ActivityTracker();
        Assert.Empty(t.Sample(At(0), Obs("acad.exe"), false));
        Assert.Empty(t.Sample(At(10), Obs("acad.exe"), false));
        var closed = t.Sample(At(20), Obs("chrome.exe"), false);

        var item = Assert.Single(closed);
        Assert.Equal("acad.exe", item.ApplicationNameRaw);
        Assert.Equal(ActivityTypes.Active, item.ActivityType);
        Assert.Equal("2026-12-21T06:00:00.000Z", item.StartedAt);
        Assert.Equal("2026-12-21T06:00:20.000Z", item.EndedAt);
        Assert.True(Guid.TryParse(item.ClientEventId, out _));
        Assert.Equal("chrome.exe", t.CurrentApplication);
    }

    [Fact]
    public void Switching_to_idle_and_back_closes_segments_at_the_last_input()
    {
        var t = new ActivityTracker();
        var closed = new List<ActivityItem>();
        // Active until t=200, then no input; the 5-minute threshold is reached at t=500; input again at t=520.
        for (var s = 0; s <= 510; s += 10)
            closed.AddRange(t.Sample(At(s), Obs("acad.exe", idleSeconds: Math.Max(0, s - 200)), false));
        closed.AddRange(t.Sample(At(520), Obs("acad.exe", idleSeconds: 0), false));

        Assert.Equal(2, closed.Count);
        Assert.Equal(ActivityTypes.Active, closed[0].ActivityType);
        Assert.Equal("2026-12-21T06:00:00.000Z", closed[0].StartedAt);
        Assert.Equal("2026-12-21T06:03:20.000Z", closed[0].EndedAt);   // t=200, the last input
        Assert.Equal(ActivityTypes.Idle, closed[1].ActivityType);
        Assert.Equal("acad.exe", closed[1].ApplicationNameRaw);
        Assert.Equal("2026-12-21T06:03:20.000Z", closed[1].StartedAt);
        Assert.Equal("2026-12-21T06:08:40.000Z", closed[1].EndedAt);   // t=520
        Assert.Equal(ActivityTypes.Active, t.CurrentActivityType);
    }

    [Fact]
    public void A_window_title_change_alone_does_not_close_the_segment()
    {
        var t = new ActivityTracker();
        Assert.Empty(t.Sample(At(0), Obs("acad.exe", "A-101.dwg"), true));
        Assert.Empty(t.Sample(At(10), Obs("acad.exe", "A-102.dwg"), true));
        Assert.Empty(t.Sample(At(20), Obs("acad.exe", "A-103.dwg"), true));
        var item = Assert.Single(t.Sample(At(30), Obs("excel.exe", "Budget.xlsx"), true));
        Assert.Equal("acad.exe", item.ApplicationNameRaw);
        Assert.Equal("A-101.dwg", item.WindowTitle);
        Assert.Equal("2026-12-21T06:00:30.000Z", item.EndedAt);
    }

    [Fact]
    public void Window_titles_are_dropped_when_titles_are_off()
    {
        var t = new ActivityTracker();
        t.Sample(At(0), Obs("acad.exe", "Confidential tender.dwg"), false);
        var item = Assert.Single(t.Sample(At(10), Obs("chrome.exe", "Bank"), false));
        Assert.Null(item.WindowTitle);
        var json = JsonSerializer.Serialize(item, WorkforceApiClient.Wire);
        Assert.DoesNotContain("windowTitle", json);
        Assert.DoesNotContain("Confidential", json);
    }

    [Fact]
    public void A_title_held_from_when_titles_were_on_is_not_sent_after_they_are_turned_off()
    {
        var t = new ActivityTracker();
        t.Sample(At(0), Obs("acad.exe", "Secret.dwg"), true);
        var item = Assert.Single(t.Sample(At(10), Obs("chrome.exe", "x"), false));
        Assert.Null(item.WindowTitle);
    }

    [Fact]
    public void A_locked_session_is_idle_time_in_the_pseudo_application_locked()
    {
        var t = new ActivityTracker();
        t.Sample(At(0), Obs("acad.exe", "A.dwg"), true);
        var first = Assert.Single(t.Sample(At(30), Obs("acad.exe", "A.dwg", locked: true), true));
        Assert.Equal("acad.exe", first.ApplicationNameRaw);
        Assert.Equal(ActivityTypes.Active, first.ActivityType);

        Assert.Empty(t.Sample(At(40), Obs("acad.exe", "A.dwg", locked: true), true));
        var locked = Assert.Single(t.Sample(At(50), Obs("acad.exe", "A.dwg"), true));
        Assert.Equal(ActivityTracker.LockedApplication, locked.ApplicationNameRaw);
        Assert.Equal(ActivityTypes.Idle, locked.ActivityType);
        Assert.Null(locked.WindowTitle);
        Assert.Equal("2026-12-21T06:00:30.000Z", locked.StartedAt);
        Assert.Equal("2026-12-21T06:00:50.000Z", locked.EndedAt);
    }

    [Fact]
    public void A_gap_between_samples_is_not_counted()
    {
        var t = new ActivityTracker { GapThreshold = TimeSpan.FromMinutes(1) };
        t.Sample(At(0), Obs("acad.exe"), false);
        t.Sample(At(10), Obs("acad.exe"), false);
        var item = Assert.Single(t.Sample(At(3600), Obs("acad.exe"), false));   // the laptop slept for an hour
        Assert.Equal("2026-12-21T06:00:10.000Z", item.EndedAt);
    }

    [Fact]
    public void A_long_segment_is_cut_so_little_is_lost_on_power_loss()
    {
        var t = new ActivityTracker { MaxSegmentLength = TimeSpan.FromMinutes(10) };
        var closed = new List<ActivityItem>();
        for (var s = 0; s <= 1200; s += 10) closed.AddRange(t.Sample(At(s), Obs("revit.exe"), false));
        Assert.Equal(2, closed.Count);
        Assert.All(closed, c => Assert.Equal("revit.exe", c.ApplicationNameRaw));
        Assert.Equal(closed[0].EndedAt, closed[1].StartedAt);
    }

    [Fact]
    public void Stop_closes_the_open_segment()
    {
        var t = new ActivityTracker();
        t.Sample(At(0), Obs("acad.exe"), false);
        t.Sample(At(10), Obs("acad.exe"), false);
        var item = Assert.Single(t.Stop(At(15), false));
        Assert.Equal("2026-12-21T06:00:15.000Z", item.EndedAt);
        Assert.Empty(t.Stop(At(20), false));
    }

    [Fact]
    public void Times_are_iso_8601_utc_with_z()
    {
        Assert.Equal("2026-12-21T02:00:00.123Z", WireTime.Format(new DateTimeOffset(2026, 12, 21, 6, 0, 0, 123, TimeSpan.FromHours(4))));
    }
}
