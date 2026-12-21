using System.Text.Json;
using System.Text.Json.Serialization;
using M4OS.WorkforceAgent.Core.Api;

namespace M4OS.WorkforceAgent.Core;

/// <summary>
/// Local state, stored as config.json in the agent's data folder: the server, the device id M4OS gave at enrollment
/// and the last capture settings M4OS sent (so an offline restart still obeys them). Nothing here is a secret: the
/// device token is kept separately under Windows DPAPI (see DpapiCredentialStore).
/// </summary>
public sealed class LocalConfig
{
    public const string DefaultServerUrl = "https://api.m4os.com";

    /// <summary>M4OS server, e.g. https://api.m4os.com (the API path /api/v1/workforce-agent/v1 is added by the client).</summary>
    public string ServerUrl { get; set; } = DefaultServerUrl;

    public string? DeviceId { get; set; }
    public string? EmployeeName { get; set; }
    public string? EnrolledAt { get; set; }

    /// <summary>The capture settings from the last enroll or heartbeat answer.</summary>
    public CaptureConfig Capture { get; set; } = new();

    public static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static LocalConfig Load(string path)
    {
        if (!File.Exists(path)) return new LocalConfig();
        try { return JsonSerializer.Deserialize<LocalConfig>(File.ReadAllText(path), Json) ?? new LocalConfig(); }
        catch (JsonException) { return new LocalConfig(); }
    }

    public void Save(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var tmp = path + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(this, Json));
        File.Move(tmp, path, overwrite: true);
    }

    /// <summary>Accepts "https://api.m4os.com" or "https://api.m4os.com/api/v1"; refuses anything that is not http(s).</summary>
    public static string NormalizeServerUrl(string server)
    {
        var trimmed = server.Trim().TrimEnd('/');
        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri) || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp))
            throw new ArgumentException($"--server must be an https address such as {DefaultServerUrl}.");
        return trimmed;
    }
}

/// <summary>Per-user locations. The agent runs in the signed-in user's session and needs no admin rights.</summary>
public sealed class AgentPaths
{
    public AgentPaths(string dataRoot) { DataRoot = dataRoot; }

    public static AgentPaths Default() =>
        new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "M4OS", "WorkforceAgent"));

    public string DataRoot { get; }
    public string ConfigFile => Path.Combine(DataRoot, "config.json");
    public string CredentialFile => Path.Combine(DataRoot, "device.bin");
    public string QueueFile => Path.Combine(DataRoot, "queue.jsonl");
    public string LogDir => Path.Combine(DataRoot, "logs");
}
