using System.Diagnostics;
using System.Text;

namespace M4OS.CadAgent.Core.AutoCad;

public sealed record ProcessResult(int ExitCode, string Output, TimeSpan Duration, bool TimedOut, bool Cancelled);

public interface IProcessRunner
{
    Task<ProcessResult> RunAsync(string exe, IReadOnlyList<string> args, string workingDir, TimeSpan timeout, Action<int>? onStarted, CancellationToken ct);
}

/// <summary>
/// Starts a process at below-normal priority (so the employee's own work keeps priority), captures its
/// output and kills the whole process tree on timeout or cancellation.
/// </summary>
public sealed class ProcessRunner : IProcessRunner
{
    public async Task<ProcessResult> RunAsync(string exe, IReadOnlyList<string> args, string workingDir, TimeSpan timeout, Action<int>? onStarted, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(exe)
        {
            WorkingDirectory = workingDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        var sw = Stopwatch.StartNew();
        using var p = new Process { StartInfo = psi };
        var buffer = new MemoryStream();
        p.Start();
        try { p.PriorityClass = ProcessPriorityClass.BelowNormal; } catch (InvalidOperationException) { } catch (System.ComponentModel.Win32Exception) { }
        onStarted?.Invoke(p.Id);
        p.StandardInput.Close();   // nothing is typed interactively: a prompt the script did not answer ends the run instead of hanging
        var copyOut = p.StandardOutput.BaseStream.CopyToAsync(buffer);
        var errText = p.StandardError.ReadToEndAsync();

        using var timeoutCts = new CancellationTokenSource(timeout);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, timeoutCts.Token);
        bool timedOut = false, cancelled = false;
        try
        {
            await p.WaitForExitAsync(linked.Token);
        }
        catch (OperationCanceledException)
        {
            timedOut = timeoutCts.IsCancellationRequested && !ct.IsCancellationRequested;
            cancelled = ct.IsCancellationRequested;
            try { p.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
            await p.WaitForExitAsync(CancellationToken.None);
        }
        try { await copyOut; } catch (IOException) { }
        var output = ConsoleText.Decode(buffer.ToArray()) + (await errText);
        return new ProcessResult(p.HasExited ? p.ExitCode : -1, output, sw.Elapsed, timedOut, cancelled);
    }
}

public static class ConsoleText
{
    /// <summary>
    /// accoreconsole writes UTF-16LE when its output is redirected; other tools write ANSI/UTF-8. Detect by the
    /// share of zero bytes so the log is readable either way.
    /// </summary>
    public static string Decode(byte[] bytes)
    {
        if (bytes.Length == 0) return "";
        if (bytes.Length >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE) return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
        var sample = Math.Min(bytes.Length, 4000);
        var zeros = 0;
        for (var i = 1; i < sample; i += 2) if (bytes[i] == 0) zeros++;
        return zeros > sample / 4 ? Encoding.Unicode.GetString(bytes).Replace("\0", "") : Encoding.UTF8.GetString(bytes);
    }
}
