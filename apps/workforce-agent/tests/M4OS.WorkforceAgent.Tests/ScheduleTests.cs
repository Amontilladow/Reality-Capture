using M4OS.WorkforceAgent.Core;
using Xunit;

namespace M4OS.WorkforceAgent.Tests;

public class ScheduleTests
{
    [Theory]
    [InlineData(5)]
    [InlineData(30)]
    [InlineData(240)]
    public void Screenshot_jitter_stays_within_zero_to_twenty_percent(int minutes)
    {
        var interval = TimeSpan.FromMinutes(minutes);
        Assert.Equal(interval, Schedule.NextScreenshotDelay(minutes, 0));
        Assert.True(Schedule.NextScreenshotDelay(minutes, 1) <= interval * 1.2 + TimeSpan.FromMilliseconds(1));
        var random = new Random(42);
        var seen = new HashSet<long>();
        for (var i = 0; i < 1000; i++)
        {
            var d = Schedule.NextScreenshotDelay(minutes, random.NextDouble());
            Assert.InRange(d, interval, interval * 1.2 + TimeSpan.FromMilliseconds(1));
            seen.Add((long)d.TotalSeconds);
        }
        Assert.True(seen.Count > 10, "captures must not fall at one predictable time");
        // Out-of-range random values are clamped.
        Assert.InRange(Schedule.NextScreenshotDelay(minutes, 7), interval, interval * 1.2 + TimeSpan.FromMilliseconds(1));
    }

    [Fact]
    public void The_first_screenshot_comes_a_few_minutes_after_start()
    {
        Assert.InRange(Schedule.FirstScreenshotDelay(30, 0), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(5));
        Assert.InRange(Schedule.FirstScreenshotDelay(30, 0.999), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(5));
        Assert.True(Schedule.FirstScreenshotDelay(5, 0.999) <= TimeSpan.FromMinutes(5));
    }

    [Fact]
    public void Backoff_doubles_and_is_capped_at_fifteen_minutes()
    {
        var b = TimeSpan.FromSeconds(60);
        Assert.Equal(TimeSpan.FromSeconds(60), Schedule.Backoff(b, 1));
        Assert.Equal(TimeSpan.FromSeconds(120), Schedule.Backoff(b, 2));
        Assert.Equal(TimeSpan.FromSeconds(240), Schedule.Backoff(b, 3));
        Assert.Equal(TimeSpan.FromMinutes(15), Schedule.Backoff(b, 10));
        Assert.Equal(TimeSpan.FromMinutes(15), Schedule.Backoff(b, 1000));
    }
}
