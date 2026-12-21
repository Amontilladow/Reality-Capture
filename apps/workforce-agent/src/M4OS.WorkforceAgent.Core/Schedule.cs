namespace M4OS.WorkforceAgent.Core;

public static class Schedule
{
    public static readonly TimeSpan MaxBackoff = TimeSpan.FromMinutes(15);

    /// <summary>Screenshots are taken up to 20% after the interval, so their times are not predictable.</summary>
    public const double ScreenshotJitter = 0.2;

    /// <summary>Exponential backoff: base, 2x base, 4x base ... never more than 15 minutes.</summary>
    public static TimeSpan Backoff(TimeSpan baseDelay, int failures)
    {
        if (failures <= 1) return baseDelay < MaxBackoff ? baseDelay : MaxBackoff;
        var factor = Math.Pow(2, Math.Min(failures - 1, 20));
        var ms = Math.Min(MaxBackoff.TotalMilliseconds, baseDelay.TotalMilliseconds * factor);
        return TimeSpan.FromMilliseconds(ms);
    }

    /// <summary>Delay until the next screenshot: interval .. interval + 20%.</summary>
    public static TimeSpan NextScreenshotDelay(int intervalMinutes, double random01)
    {
        var interval = TimeSpan.FromMinutes(intervalMinutes);
        return interval + interval * (Math.Clamp(random01, 0, 1) * ScreenshotJitter);
    }

    /// <summary>The first screenshot after start: 2 to 5 minutes, never later than one interval.</summary>
    public static TimeSpan FirstScreenshotDelay(int intervalMinutes, double random01)
    {
        var delay = TimeSpan.FromMinutes(2 + 3 * Math.Clamp(random01, 0, 1));
        var interval = TimeSpan.FromMinutes(intervalMinutes);
        return delay < interval ? delay : interval;
    }
}
