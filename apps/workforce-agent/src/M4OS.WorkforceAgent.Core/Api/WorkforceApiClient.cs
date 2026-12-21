using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace M4OS.WorkforceAgent.Core.Api;

public interface IWorkforceApi
{
    Task<EnrollResponse> EnrollAsync(EnrollRequest request, CancellationToken ct);
    Task<CaptureConfig> HeartbeatAsync(HeartbeatRequest request, CancellationToken ct);
    Task<ActivitiesResponse> SendActivitiesAsync(ActivitiesRequest request, CancellationToken ct);
    Task<UploadUrlResponse> CreateScreenshotUploadUrlAsync(CancellationToken ct);
    /// <summary>PUT the JPEG to the presigned URL. The device token is never sent there.</summary>
    Task UploadScreenshotAsync(string uploadUrl, byte[] jpeg, CancellationToken ct);
    Task RecordScreenshotAsync(ScreenshotRequest request, CancellationToken ct);
}

/// <summary>An error answer from M4OS with its code (e.g. WORKFORCE_AGENT_REVOKED, SCREENSHOTS_DISABLED).</summary>
public sealed class WorkforceApiException : Exception
{
    public WorkforceApiException(HttpStatusCode status, string? code, string message) : base(message) { Status = status; Code = code; }
    public HttpStatusCode Status { get; }
    public string? Code { get; }
    public bool Revoked => Code == ErrorCodes.Revoked;
    /// <summary>The device token is gone, unknown or revoked: stop capturing for good.</summary>
    public bool IsAuthFailure => Code is ErrorCodes.Revoked or ErrorCodes.TokenInvalid or ErrorCodes.TokenMissing;
    public bool ScreenshotsDisabled => Code == ErrorCodes.ScreenshotsDisabled;
}

/// <summary>
/// HTTPS client for the M4OS workforce agent API. Every call is outbound from the PC and carries the device token
/// (Bearer wfa_...) except enroll. Screenshot bytes go straight to storage with the short-lived presigned URL the
/// server issues, with no Authorization header. Retrying and backing off is the caller's job (AgentHost).
/// </summary>
public sealed class WorkforceApiClient : IWorkforceApi, IDisposable
{
    public static readonly TimeSpan ApiTimeout = TimeSpan.FromSeconds(30);
    public static readonly TimeSpan UploadTimeout = TimeSpan.FromMinutes(2);

    private readonly HttpClient _http;
    private readonly HttpClient _files;
    private readonly Func<string?> _token;

    public WorkforceApiClient(string serverUrl, Func<string?> token, HttpMessageHandler? handler = null)
    {
        BaseUrl = BuildBaseUrl(serverUrl);
        _token = token;
        _http = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        _http.Timeout = ApiTimeout;
        _http.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("M4OS-WorkforceAgent", AgentInfo.Version));
        _files = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        _files.Timeout = UploadTimeout;
    }

    public string BaseUrl { get; }

    /// <summary>{server}/api/v1/workforce-agent/v1; a server given with /api/v1 already is not doubled.</summary>
    public static string BuildBaseUrl(string serverUrl)
    {
        var s = serverUrl.Trim().TrimEnd('/');
        if (!s.EndsWith("/api/v1", StringComparison.OrdinalIgnoreCase)) s += "/api/v1";
        return s + "/workforce-agent/v1";
    }

    public Task<EnrollResponse> EnrollAsync(EnrollRequest request, CancellationToken ct) =>
        PostAsync<EnrollRequest, EnrollResponse>("enroll", request, ct, auth: false);

    public Task<CaptureConfig> HeartbeatAsync(HeartbeatRequest request, CancellationToken ct) =>
        PostAsync<HeartbeatRequest, CaptureConfig>("heartbeat", request, ct);

    public Task<ActivitiesResponse> SendActivitiesAsync(ActivitiesRequest request, CancellationToken ct) =>
        PostAsync<ActivitiesRequest, ActivitiesResponse>("activities", request, ct);

    public Task<UploadUrlResponse> CreateScreenshotUploadUrlAsync(CancellationToken ct) =>
        PostAsync<EmptyBody, UploadUrlResponse>("screenshots/upload-url", new EmptyBody(), ct);

    public async Task RecordScreenshotAsync(ScreenshotRequest request, CancellationToken ct) =>
        await SendAsync("screenshots", request, ct, auth: true);

    public async Task UploadScreenshotAsync(string uploadUrl, byte[] jpeg, CancellationToken ct)
    {
        using var content = new ByteArrayContent(jpeg);
        content.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        using var req = new HttpRequestMessage(HttpMethod.Put, uploadUrl) { Content = content };
        using var res = await _files.SendAsync(req, ct);
        if (!res.IsSuccessStatusCode)
            throw new WorkforceApiException(res.StatusCode, "UPLOAD_FAILED", $"Screenshot upload answered {(int)res.StatusCode}.");
    }

    private async Task<TRes> PostAsync<TReq, TRes>(string path, TReq body, CancellationToken ct, bool auth = true)
    {
        var data = await SendAsync(path, body, ct, auth)
                   ?? throw new WorkforceApiException(HttpStatusCode.OK, "BAD_RESPONSE", "M4OS answered without data.");
        return data.Deserialize<TRes>(Wire)
               ?? throw new WorkforceApiException(HttpStatusCode.OK, "BAD_RESPONSE", "M4OS answered with empty data.");
    }

    private async Task<JsonNode?> SendAsync<TReq>(string path, TReq body, CancellationToken ct, bool auth)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{BaseUrl}/{path}") { Content = JsonContent.Create(body, options: Wire) };
        if (auth)
        {
            var token = _token();
            if (string.IsNullOrEmpty(token))
                throw new WorkforceApiException(HttpStatusCode.Unauthorized, ErrorCodes.TokenMissing, "This PC is not enrolled (no device token).");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        }
        using var res = await _http.SendAsync(req, ct);
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode) throw ErrorFrom(res.StatusCode, text);
        if (string.IsNullOrWhiteSpace(text)) return null;
        try
        {
            return JsonNode.Parse(text) is JsonObject root ? root["data"] : null;
        }
        catch (JsonException)
        {
            throw new WorkforceApiException(res.StatusCode, "BAD_RESPONSE", "M4OS answered with invalid JSON.");
        }
    }

    internal static WorkforceApiException ErrorFrom(HttpStatusCode status, string body)
    {
        string? code = null;
        var message = $"M4OS answered {(int)status}.";
        try
        {
            if (JsonNode.Parse(body) is JsonObject root)
            {
                var err = root["error"] as JsonObject ?? root;
                if (err["code"] is JsonValue c && c.TryGetValue<string>(out var cs)) code = cs;
                var msg = err["message"];
                if (msg is JsonValue v && v.TryGetValue<string>(out var s)) message = s;
                else if (msg is JsonArray a) message = string.Join(" ", a.Select(x => x?.ToString()));
            }
        }
        catch (JsonException) { }
        return new WorkforceApiException(status, code, message);
    }

    public void Dispose()
    {
        _http.Dispose();
        _files.Dispose();
    }

    public static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };
}
