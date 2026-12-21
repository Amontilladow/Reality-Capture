namespace M4OS.WorkforceAgent.Core.Platform;

/// <summary>The foreground window's process image name (e.g. acad.exe) and, only when asked, its title.</summary>
public sealed record ForegroundApp(string ProcessName, string? WindowTitle);

public interface IForegroundWindowProbe
{
    /// <summary>Null when there is no foreground window. The title is read only when <paramref name="includeTitle"/> is true.</summary>
    ForegroundApp? Read(bool includeTitle);
}

public interface IIdleProbe
{
    /// <summary>Time since the last keyboard or mouse input in this session (GetLastInputInfo). The input itself is never read.</summary>
    TimeSpan IdleTime();
}

public interface ISessionState
{
    bool IsLocked { get; }
    /// <summary>Raised (on another thread) when the workstation is locked (true) or unlocked (false).</summary>
    event Action<bool>? LockChanged;
    /// <summary>Raised when Windows is signing out or shutting down.</summary>
    event Action? SessionEnding;
}

public interface IScreenCapture
{
    /// <summary>All monitors as one JPEG, scaled so the longest side is at most <paramref name="maxLongSide"/>, never larger
    /// than <paramref name="maxBytes"/>; null when the screen cannot be captured. Kept in memory only.</summary>
    byte[]? CaptureJpeg(int maxLongSide, int quality, int maxBytes);
}
