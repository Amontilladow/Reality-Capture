using M4OS.WorkforceAgent.Core.Api;

namespace M4OS.WorkforceAgent.Core.Activity;

/// <summary>One look at the PC: the foreground process, its window title (null unless titles are on), the time since
/// the last keyboard or mouse input (only the duration; input itself is never read) and whether the session is locked.</summary>
public sealed record Observation(string Application, string? WindowTitle, TimeSpan Idle, bool Locked);

/// <summary>
/// Turns samples into segments. A segment is a run of consecutive samples with the same application and the same
/// ACTIVE/IDLE state; when either changes the segment is closed and returned. A change of window title alone does
/// not close a segment (the first title seen is kept). A locked session is recorded as IDLE in the pseudo
/// application "locked". Gaps between samples (sleep, hibernate, the agent not running) are not counted, and very
/// long segments are cut every <see cref="MaxSegmentLength"/> so that little is lost if the PC loses power.
/// </summary>
public sealed class ActivityTracker
{
    public const string LockedApplication = "locked";
    public const string UnknownApplication = "unknown";
    public const int MaxApplicationLength = 260;
    public const int MaxTitleLength = 512;

    private readonly Func<Guid> _newId;
    private OpenSegment? _open;

    public ActivityTracker(Func<Guid>? newId = null) { _newId = newId ?? new Func<Guid>(Guid.NewGuid); }

    /// <summary>No input for this long = IDLE (5 minutes).</summary>
    public TimeSpan IdleThreshold { get; init; } = TimeSpan.FromMinutes(5);

    public TimeSpan MaxSegmentLength { get; init; } = TimeSpan.FromMinutes(10);

    /// <summary>A longer pause between two samples closes the segment at the last sample.</summary>
    public TimeSpan GapThreshold { get; set; } = TimeSpan.FromMinutes(1);

    public string? CurrentApplication => _open?.Application;
    public string? CurrentActivityType => _open?.ActivityType;

    public IReadOnlyList<ActivityItem> Sample(DateTimeOffset now, Observation observation, bool includeTitle)
    {
        var closed = new List<ActivityItem>();
        var type = observation.Locked || observation.Idle >= IdleThreshold ? ActivityTypes.Idle : ActivityTypes.Active;
        var app = observation.Locked ? LockedApplication : NormalizeApplication(observation.Application);
        var title = includeTitle && !observation.Locked ? NormalizeTitle(observation.WindowTitle) : null;

        if (_open is { } open)
        {
            if (now < open.LastSeenAt || now - open.LastSeenAt > GapThreshold)
            {
                // Sleep, hibernate, a stopped process or a clock change: the gap is not counted.
                Close(open, open.LastSeenAt, includeTitle, closed);
                _open = null;
            }
            else if (!string.Equals(open.Application, app, StringComparison.OrdinalIgnoreCase) || open.ActivityType != type)
            {
                var boundary = now;
                if (type == ActivityTypes.Idle && !observation.Locked && open.ActivityType == ActivityTypes.Active)
                {
                    // The user really stopped at the last input, not when the 5-minute threshold was reached.
                    var lastInput = now - observation.Idle;
                    boundary = lastInput > open.StartedAt ? lastInput : open.StartedAt;
                }
                Close(open, boundary, includeTitle, closed);
                _open = new OpenSegment(app, type, title, boundary, now);
                return closed;
            }
            else if (now - open.StartedAt >= MaxSegmentLength)
            {
                Close(open, now, includeTitle, closed);
                _open = new OpenSegment(app, type, title, now, now);
                return closed;
            }
            else
            {
                open.LastSeenAt = now;
                open.WindowTitle ??= title;
                return closed;
            }
        }

        _open = new OpenSegment(app, type, title, now, now);
        return closed;
    }

    /// <summary>Closes the open segment (shutdown, sign-out).</summary>
    public IReadOnlyList<ActivityItem> Stop(DateTimeOffset now, bool includeTitle)
    {
        var closed = new List<ActivityItem>();
        if (_open is { } open)
        {
            var end = now < open.LastSeenAt || now - open.LastSeenAt > GapThreshold ? open.LastSeenAt : now;
            Close(open, end, includeTitle, closed);
            _open = null;
        }
        return closed;
    }

    /// <summary>Forgets the open segment without reporting it (the PC was revoked).</summary>
    public void Discard() => _open = null;

    private void Close(OpenSegment open, DateTimeOffset end, bool includeTitle, List<ActivityItem> into)
    {
        if (end <= open.StartedAt) return;   // nothing measurable
        into.Add(new ActivityItem
        {
            ClientEventId = _newId().ToString(),
            ApplicationNameRaw = open.Application,
            ActivityType = open.ActivityType,
            WindowTitle = includeTitle ? open.WindowTitle : null,
            StartedAt = WireTime.Format(open.StartedAt),
            EndedAt = WireTime.Format(end),
        });
    }

    private static string NormalizeApplication(string? app)
    {
        var a = app?.Trim();
        if (string.IsNullOrEmpty(a)) return UnknownApplication;
        return a.Length <= MaxApplicationLength ? a : a[..MaxApplicationLength];
    }

    private static string? NormalizeTitle(string? title)
    {
        var t = title?.Trim();
        if (string.IsNullOrEmpty(t)) return null;
        return t.Length <= MaxTitleLength ? t : t[..MaxTitleLength];
    }

    private sealed class OpenSegment
    {
        public OpenSegment(string application, string activityType, string? windowTitle, DateTimeOffset startedAt, DateTimeOffset lastSeenAt)
        {
            Application = application;
            ActivityType = activityType;
            WindowTitle = windowTitle;
            StartedAt = startedAt;
            LastSeenAt = lastSeenAt;
        }

        public string Application { get; }
        public string ActivityType { get; }
        public string? WindowTitle { get; set; }
        public DateTimeOffset StartedAt { get; }
        public DateTimeOffset LastSeenAt { get; set; }
    }
}
