using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace M4OS.WorkforceAgent.Core.Platform;

/// <summary>GetForegroundWindow + GetWindowThreadProcessId + the process image name; GetWindowText only when titles are on.</summary>
public sealed class WindowsForegroundWindowProbe : IForegroundWindowProbe
{
    private const int MaxTitleChars = 1024;

    public ForegroundApp? Read(bool includeTitle)
    {
        var hwnd = GetForegroundWindow();
        if (hwnd == IntPtr.Zero) return null;
        GetWindowThreadProcessId(hwnd, out var pid);
        if (pid == 0) return null;

        string name;
        try
        {
            using var process = Process.GetProcessById((int)pid);
            name = process.ProcessName + ".exe";
        }
        catch (ArgumentException) { return null; }            // exited meanwhile
        catch (InvalidOperationException) { return null; }

        string? title = null;
        if (includeTitle)
        {
            var length = GetWindowTextLength(hwnd);
            if (length > 0)
            {
                var buffer = new char[Math.Min(length, MaxTitleChars) + 1];
                var copied = GetWindowText(hwnd, buffer, buffer.Length);
                if (copied > 0) title = new string(buffer, 0, Math.Min(copied, buffer.Length));
            }
        }
        return new ForegroundApp(name, title);
    }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
    [DllImport("user32.dll", EntryPoint = "GetWindowTextLengthW", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", EntryPoint = "GetWindowTextW", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, [Out] char[] text, int maxCount);
}

/// <summary>GetLastInputInfo compared with the tick count: only the elapsed time is used.</summary>
public sealed class WindowsIdleProbe : IIdleProbe
{
    public TimeSpan IdleTime()
    {
        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>() };
        if (!GetLastInputInfo(ref info)) return TimeSpan.Zero;
        // dwTime is the 32-bit tick count; compare with the low 32 bits of TickCount64 so wrap-around is harmless.
        var now = unchecked((uint)Environment.TickCount64);
        var elapsed = unchecked(now - info.dwTime);
        return TimeSpan.FromMilliseconds(elapsed);
    }

    [StructLayout(LayoutKind.Sequential)] private struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    [DllImport("user32.dll")] private static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
}

/// <summary>
/// Lock / unlock from SystemEvents.SessionSwitch (SystemEvents runs its own hidden window thread). Switching to
/// another user or disconnecting a remote session counts as locked. Assumed unlocked at start (the agent starts at
/// sign-in); if it starts on a locked screen the idle time makes it IDLE within 5 minutes anyway.
/// </summary>
public sealed class WindowsSessionState : ISessionState, IDisposable
{
    private volatile bool _locked;

    public WindowsSessionState()
    {
        SystemEvents.SessionSwitch += OnSessionSwitch;
        SystemEvents.SessionEnding += OnSessionEnding;
    }

    public bool IsLocked => _locked;
    public event Action<bool>? LockChanged;
    public event Action? SessionEnding;

    private void OnSessionSwitch(object? sender, SessionSwitchEventArgs e)
    {
        bool? locked = e.Reason switch
        {
            SessionSwitchReason.SessionLock or SessionSwitchReason.ConsoleDisconnect or SessionSwitchReason.RemoteDisconnect => true,
            SessionSwitchReason.SessionUnlock or SessionSwitchReason.ConsoleConnect or SessionSwitchReason.RemoteConnect or SessionSwitchReason.SessionLogon => false,
            _ => null,
        };
        if (locked is not bool value || value == _locked) return;
        _locked = value;
        LockChanged?.Invoke(value);
    }

    private void OnSessionEnding(object? sender, SessionEndingEventArgs e) => SessionEnding?.Invoke();

    public void Dispose()
    {
        SystemEvents.SessionSwitch -= OnSessionSwitch;
        SystemEvents.SessionEnding -= OnSessionEnding;
    }
}
