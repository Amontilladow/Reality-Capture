using System.Net;
using M4OS.WorkforceAgent.Core.Activity;
using M4OS.WorkforceAgent.Core.Api;

namespace M4OS.WorkforceAgent.Core;

public static class Enrollment
{
    /// <summary>
    /// POST /enroll with the single-use code, then store the token (DPAPI, this Windows user), the device id and the
    /// capture settings. Anything queued for an earlier enrollment is discarded so it cannot be credited to the wrong person.
    /// </summary>
    public static async Task<EnrollResponse> EnrollAsync(string code, string? server, LocalConfig config, AgentPaths paths,
        ICredentialStore credentials, Func<string, IWorkforceApi> apiFactory, ILog log, CancellationToken ct)
    {
        var normalized = code.Trim().ToUpperInvariant();
        if (normalized.Length == 0) throw new ArgumentException("--code is required (a super admin creates one in M4OS > Workforce > Devices).");
        if (!string.IsNullOrWhiteSpace(server)) config.ServerUrl = LocalConfig.NormalizeServerUrl(server);

        var api = apiFactory(config.ServerUrl);
        EnrollResponse result;
        try
        {
            result = await api.EnrollAsync(new EnrollRequest
            {
                Code = normalized,
                Hostname = AgentInfo.MachineName,
                AgentVersion = AgentInfo.Version,
                OsVersion = AgentInfo.OsVersion,
            }, ct);
        }
        finally
        {
            (api as IDisposable)?.Dispose();
        }
        if (string.IsNullOrWhiteSpace(result.Token))
            throw new WorkforceApiException(HttpStatusCode.OK, "BAD_RESPONSE", "M4OS answered without a device token.");

        credentials.Write(result.Token);
        config.DeviceId = result.DeviceId;
        config.EmployeeName = result.EmployeeName;
        config.EnrolledAt = WireTime.Format(DateTimeOffset.UtcNow);
        config.Capture = result.Config.Normalized();
        config.Save(paths.ConfigFile);
        new ActivityQueue(paths.QueueFile).Clear();
        log.Info($"Enrolled this PC as device {result.DeviceId}. The device token is stored encrypted for this Windows user.");
        return result;
    }
}
