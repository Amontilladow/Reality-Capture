using System.Runtime.InteropServices;
using System.Text.Json;
using M4OS.WorkforceAgent.Core;
using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;
using M4OS.WorkforceAgent.Core.Platform;

namespace M4OS.WorkforceAgent;

/// <summary>
/// M4OS.WorkforceAgent.exe [run]                       background agent (started at sign-in by the installer)
/// M4OS.WorkforceAgent.exe enroll --code CODE [--server URL]
/// M4OS.WorkforceAgent.exe status                      enrollment, server, capture settings, queued items
/// M4OS.WorkforceAgent.exe unenroll                    delete the device token and local queue for this user
/// Exit codes: 0 ok, 1 error, 2 not enrolled, 3 token revoked or refused, 4 enrollment code refused, 64 usage.
/// </summary>
public static class Program
{
    public static async Task<int> Main(string[] args)
    {
        AttachConsole(-1);   // WinExe: print to the console it was started from, if any
        EnablePerMonitorDpiAwareness();
        var paths = AgentPaths.Default();
        Directory.CreateDirectory(paths.DataRoot);
        var command = args.FirstOrDefault()?.ToLowerInvariant() ?? "run";
        var log = new FileLog(paths.LogDir, echoToConsole: command != "run");
        var config = LocalConfig.Load(paths.ConfigFile);
        var credentials = new DpapiCredentialStore(paths.CredentialFile);
        try
        {
            return command switch
            {
                "run" => await RunAsync(config, paths, credentials, log),
                "enroll" => await EnrollAsync(args, config, paths, credentials, log),
                "status" => Status(config, paths, credentials),
                "unenroll" => Unenroll(config, paths, credentials, log),
                _ => Usage(),
            };
        }
        catch (WorkforceApiException ex) when (ex.Code == ErrorCodes.EnrollmentCodeInvalid)
        {
            log.Error("The enrollment code was refused: it is wrong, used already or expired. Ask the super admin for a new code (M4OS > Workforce > Devices).");
            return 4;
        }
        catch (Exception ex)
        {
            log.Error($"Command {command} failed", ex);
            return 1;
        }
    }

    private static async Task<int> RunAsync(LocalConfig config, AgentPaths paths, ICredentialStore credentials, ILog log)
    {
        using var single = new Mutex(true, @"Local\M4OS.WorkforceAgent", out var first);
        if (!first) { log.Info("Another copy of the workforce agent is already running in this session."); return 0; }

        // Not disposed on purpose: ProcessExit can fire after Main returns.
        var cts = new CancellationTokenSource();
        var finished = new ManualResetEventSlim(false);
        Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
        {
            cts.Cancel();
            finished.Wait(AgentHost.ShutdownFlushTimeout + TimeSpan.FromSeconds(1));   // let the last segment be saved
        };

        using var api = new WorkforceApiClient(config.ServerUrl, credentials.Read);
        using var session = new WindowsSessionState();
        var queue = new ActivityQueue(paths.QueueFile, log: log);
        using var host = new AgentHost(config, c => c.Save(paths.ConfigFile), api, credentials,
            new WindowsForegroundWindowProbe(), new WindowsIdleProbe(), session, new WindowsScreenCapture(),
            new SystemClock(), queue, log);
        HostExit exit;
        try { exit = await host.RunAsync(cts.Token); }
        finally { finished.Set(); }
        return exit switch
        {
            HostExit.Stopped => 0,
            HostExit.NotEnrolled => 2,
            HostExit.Revoked or HostExit.TokenInvalid => 3,
            _ => 1,
        };
    }

    private static async Task<int> EnrollAsync(string[] args, LocalConfig config, AgentPaths paths, ICredentialStore credentials, ILog log)
    {
        var code = Arg(args, "--code") ?? throw new ArgumentException("--code is required (a super admin creates one in M4OS > Workforce > Devices).");
        var result = await Enrollment.EnrollAsync(code, Arg(args, "--server"), config, paths, credentials,
            server => new WorkforceApiClient(server, () => null), log, CancellationToken.None);
        log.Info(string.IsNullOrEmpty(result.EmployeeName)
            ? "This PC is connected to M4OS."
            : $"This PC is connected to M4OS for {result.EmployeeName}.");
        return 0;
    }

    private static int Status(LocalConfig config, AgentPaths paths, ICredentialStore credentials)
    {
        var enrolled = !string.IsNullOrEmpty(credentials.Read());
        var report = new
        {
            agentVersion = AgentInfo.Version,
            os = AgentInfo.OsVersion,
            enrolled,
            server = config.ServerUrl,
            deviceId = config.DeviceId,
            employeeName = config.EmployeeName,
            enrolledAt = config.EnrolledAt,
            capture = config.Capture,
            queuedActivities = new ActivityQueue(paths.QueueFile).Count,
            dataFolder = paths.DataRoot,
            privacyNotice = Path.Combine(AppContext.BaseDirectory, "PRIVACY.txt"),
        };
        Console.WriteLine(JsonSerializer.Serialize(report, LocalConfig.Json));
        return enrolled ? 0 : 2;
    }

    private static int Unenroll(LocalConfig config, AgentPaths paths, ICredentialStore credentials, ILog log)
    {
        credentials.Delete();
        new ActivityQueue(paths.QueueFile).Clear();
        config.DeviceId = null;
        config.EmployeeName = null;
        config.EnrolledAt = null;
        config.Save(paths.ConfigFile);
        log.Info("The device token and unsent activity were deleted for this Windows user. A running agent stops at its next call to M4OS. Ask the super admin to revoke this PC in M4OS > Workforce > Devices as well.");
        return 0;
    }

    private static int Usage()
    {
        Console.WriteLine("Usage: M4OS.WorkforceAgent.exe [run | enroll --code CODE [--server URL] | status | unenroll]");
        return 64;
    }

    private static string? Arg(string[] args, string name)
    {
        var i = Array.FindIndex(args, a => a.Equals(name, StringComparison.OrdinalIgnoreCase));
        return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
    }

    /// <summary>The manifest already declares per-monitor V2; this is a fallback if it was stripped. Fails harmlessly otherwise.</summary>
    private static void EnablePerMonitorDpiAwareness()
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }   // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
        catch (EntryPointNotFoundException) { }
    }

    [DllImport("kernel32.dll")] private static extern bool AttachConsole(int processId);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
