using M4OS.CadAgent.Core.Api;
using M4OS.CadAgent.Core.Platform;

namespace M4OS.CadAgent.Core.Scheduling;

public sealed record Readiness(bool AutoCadFound, bool QcToolFound, string? QcToolSha256, string? ApprovedQcToolSha256)
{
    public bool QcToolApproved => ApprovedQcToolSha256 is null || string.Equals(QcToolSha256, ApprovedQcToolSha256, StringComparison.OrdinalIgnoreCase);
}

public sealed record Availability(string State, string Reason, bool Idle, int CpuLoadPct, int MemoryAvailableMb)
{
    public bool CanTakeJob => State == "AVAILABLE";
}

/// <summary>
/// Conservative scheduling decided on the workstation: never with a job already running, never outside the
/// configured working hours, never when memory is short or the CPU is busy, never when paused locally.
/// "Idle" is a yes/no the server uses to prefer idle workstations; how idle is never sent.
/// </summary>
public static class AvailabilityEvaluator
{
    public static Availability Evaluate(AgentPolicy policy, Readiness ready, ISystemProbe probe, bool runningJob, bool pausedLocally, bool skipWhenAutoCadOpen)
    {
        var cpu = probe.CpuLoadPct();
        var mem = probe.MemoryAvailableMb();
        var idle = policy.IdleMinutes <= 0 || probe.IdleTime() >= TimeSpan.FromMinutes(policy.IdleMinutes);
        Availability A(string state, string reason) => new(state, reason, idle, cpu, mem);

        if (!ready.AutoCadFound) return A("UNHEALTHY", "AUTOCAD_NOT_FOUND");
        if (!ready.QcToolFound) return A("UNHEALTHY", "QC_TOOL_MISSING");
        if (!ready.QcToolApproved) return A("UNHEALTHY", "QC_TOOL_HASH_MISMATCH");
        if (runningJob) return A("BUSY", "RUNNING_JOB");
        if (pausedLocally) return A("UNAVAILABLE", "PAUSED_LOCALLY");
        if (!WithinWorkingTime(policy, probe.LocalNow)) return A("UNAVAILABLE", "OUTSIDE_HOURS");
        if (mem < policy.MinFreeMemoryMb) return A("UNAVAILABLE", "LOW_MEMORY");
        if (cpu > policy.MaxCpuLoadPct) return A("UNAVAILABLE", "HIGH_CPU");
        // Local-only privacy-preserving option: reported as a generic pause, never as "AutoCAD is open".
        if (skipWhenAutoCadOpen && probe.IsProcessRunning("acad")) return A("UNAVAILABLE", "PAUSED_LOCALLY");
        return A("AVAILABLE", "OK");
    }

    public static bool WithinWorkingTime(AgentPolicy policy, DateTime localNow)
    {
        if (policy.WorkingDays.Length > 0 && !policy.WorkingDays.Contains((int)localNow.DayOfWeek)) return false;
        if (string.IsNullOrEmpty(policy.WorkingHoursStart) || string.IsNullOrEmpty(policy.WorkingHoursEnd)) return true;
        if (!TimeOnly.TryParse(policy.WorkingHoursStart, out var start) || !TimeOnly.TryParse(policy.WorkingHoursEnd, out var end)) return true;
        var now = TimeOnly.FromDateTime(localNow);
        return start <= end ? now >= start && now < end : now >= start || now < end;   // overnight windows, e.g. 18:00-07:00
    }
}
