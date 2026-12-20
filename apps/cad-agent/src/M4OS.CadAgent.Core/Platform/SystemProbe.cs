using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;

namespace M4OS.CadAgent.Core.Platform;

/// <summary>
/// The only things the agent measures about the workstation: CPU load, free memory, free disk, and whether the
/// keyboard/mouse have been idle for N minutes (a yes/no computed here; the input itself is never read, logged
/// or sent). No screenshots, window titles, application lists or activity records exist in this agent.
/// </summary>
public interface ISystemProbe
{
    int CpuLoadPct();
    int MemoryAvailableMb();
    long FreeDiskMb(string path);
    TimeSpan IdleTime();
    /// <summary>Whether a process with this image name runs in the current session (used only for the local
    /// "skip while my AutoCAD is open" option; the result is not reported).</summary>
    bool IsProcessRunning(string imageName);
    DateTime LocalNow { get; }
}

[SupportedOSPlatform("windows")]
public sealed class WindowsSystemProbe : ISystemProbe
{
    private long _lastIdle, _lastTotal;

    public DateTime LocalNow => DateTime.Now;

    public int CpuLoadPct()
    {
        if (!GetSystemTimes(out var idle, out var kernel, out var user)) return 0;
        long i = idle.ToLong(), total = kernel.ToLong() + user.ToLong();
        long di = i - _lastIdle, dt = total - _lastTotal;
        _lastIdle = i; _lastTotal = total;
        if (dt <= 0) return 0;
        return (int)Math.Clamp(100 - di * 100 / dt, 0, 100);
    }

    public int MemoryAvailableMb()
    {
        var m = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        return GlobalMemoryStatusEx(ref m) ? (int)(m.ullAvailPhys / (1024 * 1024)) : 0;
    }

    public long FreeDiskMb(string path)
    {
        try { return new DriveInfo(Path.GetPathRoot(Path.GetFullPath(path))!).AvailableFreeSpace / (1024 * 1024); }
        catch (Exception) { return 0; }
    }

    public TimeSpan IdleTime()
    {
        var info = new LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf<LASTINPUTINFO>() };
        if (!GetLastInputInfo(ref info)) return TimeSpan.Zero;
        return TimeSpan.FromMilliseconds(unchecked((uint)Environment.TickCount - info.dwTime));
    }

    public bool IsProcessRunning(string imageName)
    {
        var session = Process.GetCurrentProcess().SessionId;
        return Process.GetProcessesByName(imageName).Any(p => { try { return p.SessionId == session; } finally { p.Dispose(); } });
    }

    [StructLayout(LayoutKind.Sequential)] private struct FILETIME { public uint Low; public uint High; public long ToLong() => ((long)High << 32) | Low; }
    [StructLayout(LayoutKind.Sequential)] private struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MEMORYSTATUSEX
    {
        public uint dwLength, dwMemoryLoad;
        public ulong ullTotalPhys, ullAvailPhys, ullTotalPageFile, ullAvailPageFile, ullTotalVirtual, ullAvailVirtual, ullAvailExtendedVirtual;
    }
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetSystemTimes(out FILETIME idle, out FILETIME kernel, out FILETIME user);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX buffer);
    [DllImport("user32.dll")] private static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
}
