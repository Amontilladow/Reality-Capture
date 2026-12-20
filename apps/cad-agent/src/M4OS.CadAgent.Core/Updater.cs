using System.Diagnostics;
using M4OS.CadAgent.Core.Api;

namespace M4OS.CadAgent.Core;

public interface IUpdater
{
    /// <summary>True when the new installer was started and this process should exit.</summary>
    Task<bool> ApplyAsync(UpdateDirective update, CancellationToken ct);
}

/// <summary>
/// Controlled updates: M4OS offers a version only when an administrator sets CAD_AGENT_LATEST_VERSION, its
/// installer URL and SHA-256. The agent downloads it, refuses it unless the SHA-256 matches exactly, and only
/// then starts the per-user installer silently. The installer restarts the agent.
/// </summary>
public sealed class InstallerUpdater : IUpdater
{
    private readonly ILog _log;
    private readonly HttpClient _http;
    public InstallerUpdater(ILog log, HttpMessageHandler? handler = null)
    {
        _log = log;
        _http = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        _http.Timeout = TimeSpan.FromMinutes(10);
    }

    public async Task<bool> ApplyAsync(UpdateDirective update, CancellationToken ct)
    {
        if (!Uri.TryCreate(update.Url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps) { _log.Warn("Update refused: not an https URL."); return false; }
        var file = Path.Combine(Path.GetTempPath(), $"M4OS-CadAgent-Setup-{update.Version}.exe");
        try
        {
            await using (var s = await _http.GetStreamAsync(uri, ct))
            await using (var f = File.Create(file)) await s.CopyToAsync(f, ct);
            var sha = Hashing.Sha256File(file);
            if (!string.Equals(sha, update.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                _log.Warn($"Update {update.Version} refused: SHA-256 {sha} does not match the approved {update.Sha256}.");
                File.Delete(file);
                return false;
            }
            _log.Info($"Starting update to {update.Version}.");
            Process.Start(new ProcessStartInfo(file, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS") { UseShellExecute = false });
            return true;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _log.Warn($"Update {update.Version} failed: {ex.Message}");
            return false;
        }
    }
}
