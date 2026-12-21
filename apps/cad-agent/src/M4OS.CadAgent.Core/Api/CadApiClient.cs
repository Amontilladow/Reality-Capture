using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace M4OS.CadAgent.Core.Api;

public interface ICadApi
{
    Task<EnrollResponse> EnrollAsync(EnrollRequest request, CancellationToken ct);
    Task<Directives> HeartbeatAsync(HeartbeatRequest request, CancellationToken ct);
    Task<ClaimedJob?> ClaimAsync(bool idle, CancellationToken ct);
    Task<ProgressResponse> ProgressAsync(string jobId, string leaseToken, string? status, IDictionary<string, object?>? detail, CancellationToken ct);
    Task<List<UploadSlot>> UploadUrlsAsync(string jobId, string leaseToken, IEnumerable<string> files, CancellationToken ct);
    Task<CompleteResponse> CompleteAsync(string jobId, string leaseToken, IEnumerable<OutputFile> outputs, string? autocadVersion, string? qcToolSha256, IDictionary<string, object?> execution, CancellationToken ct);
    Task<FailResponse> FailAsync(string jobId, string leaseToken, string reason, string message, bool retryable, IDictionary<string, object?>? execution, CancellationToken ct);
    Task DownloadAsync(string url, string destination, CancellationToken ct);
    Task UploadAsync(UploadSlot slot, string path, CancellationToken ct);
}

/// <summary>An answer from M4OS with its error code (e.g. CAD_LEASE_LOST, CAD_AGENT_REVOKED).</summary>
public sealed class CadApiException : Exception
{
    public CadApiException(HttpStatusCode status, string? code, string message) : base(message) { Status = status; Code = code; }
    public HttpStatusCode Status { get; }
    public string? Code { get; }
    public bool LeaseLost => Code == "CAD_LEASE_LOST";
    public bool Revoked => Code is "CAD_AGENT_REVOKED" or "CAD_AGENT_TOKEN_INVALID";
    /// <summary>Worth retrying: server errors, throttling. 4xx answers are final.</summary>
    public bool Transient => (int)Status >= 500 || Status == HttpStatusCode.TooManyRequests || Status == HttpStatusCode.RequestTimeout;
}

/// <summary>
/// HTTPS client for the M4OS CAD agent API. All calls are outbound from the workstation. Transient failures
/// (network, 5xx, 429) are retried with backoff; anything else is returned as CadApiException.
/// File transfers go straight to Cloudflare R2 with the short-lived presigned URLs the server issues; the
/// device token is never sent to R2.
/// </summary>
public sealed class CadApiClient : ICadApi
{
    private readonly HttpClient _http;
    private readonly HttpClient _files;
    private readonly string _base;
    private readonly Func<string?> _token;
    private readonly int _maxAttempts;
    private readonly Func<int, TimeSpan> _delay;

    public CadApiClient(string serverUrl, Func<string?> token, HttpMessageHandler? handler = null, int maxAttempts = 5, Func<int, TimeSpan>? delay = null)
    {
        _base = serverUrl.TrimEnd('/') + "/cad-agent/v1";
        _token = token;
        _http = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        _http.Timeout = TimeSpan.FromSeconds(60);
        _http.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("M4OS-CadAgent", AgentInfo.Version));
        _files = handler is null ? new HttpClient() : new HttpClient(handler, disposeHandler: false);
        _files.Timeout = TimeSpan.FromMinutes(30);
        _maxAttempts = maxAttempts;
        _delay = delay ?? (n => TimeSpan.FromSeconds(Math.Min(60, Math.Pow(2, n))));
    }

    public Task<EnrollResponse> EnrollAsync(EnrollRequest request, CancellationToken ct) => PostAsync<EnrollResponse>("enroll", request, ct, auth: false);
    public Task<Directives> HeartbeatAsync(HeartbeatRequest request, CancellationToken ct) => PostAsync<Directives>("heartbeat", request, ct);

    public async Task<ClaimedJob?> ClaimAsync(bool idle, CancellationToken ct) =>
        (await PostAsync<ClaimResponse>("jobs/claim", new { idle }, ct)).Job;

    public Task<ProgressResponse> ProgressAsync(string jobId, string leaseToken, string? status, IDictionary<string, object?>? detail, CancellationToken ct) =>
        PostAsync<ProgressResponse>($"jobs/{jobId}/progress", new { leaseToken, status, detail }, ct);

    public async Task<List<UploadSlot>> UploadUrlsAsync(string jobId, string leaseToken, IEnumerable<string> files, CancellationToken ct) =>
        (await PostAsync<UploadUrlsResponse>($"jobs/{jobId}/upload-urls", new { leaseToken, files = files.ToArray() }, ct)).Files;

    public Task<CompleteResponse> CompleteAsync(string jobId, string leaseToken, IEnumerable<OutputFile> outputs, string? autocadVersion, string? qcToolSha256, IDictionary<string, object?> execution, CancellationToken ct) =>
        PostAsync<CompleteResponse>($"jobs/{jobId}/complete", new { leaseToken, outputs = outputs.ToArray(), autocadVersion, qcToolSha256, execution }, ct);

    public Task<FailResponse> FailAsync(string jobId, string leaseToken, string reason, string message, bool retryable, IDictionary<string, object?>? execution, CancellationToken ct) =>
        PostAsync<FailResponse>($"jobs/{jobId}/fail", new { leaseToken, reason, message = Truncate(message, 2000), retryable, execution }, ct);

    public async Task DownloadAsync(string url, string destination, CancellationToken ct)
    {
        await WithRetry(async () =>
        {
            using var res = await _files.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!res.IsSuccessStatusCode) throw new CadApiException(res.StatusCode, "DOWNLOAD_FAILED", $"Input download answered {(int)res.StatusCode}.");
            await using var file = File.Create(destination);
            await res.Content.CopyToAsync(file, ct);
            return true;
        }, ct);
    }

    public async Task UploadAsync(UploadSlot slot, string path, CancellationToken ct)
    {
        await WithRetry(async () =>
        {
            await using var stream = File.OpenRead(path);
            using var content = new StreamContent(stream);
            // Must equal the content type the URL was signed with, or R2 refuses the signature.
            content.Headers.ContentType = MediaTypeHeaderValue.Parse(slot.ContentType);
            using var res = await _files.PutAsync(slot.UploadUrl, content, ct);
            if (!res.IsSuccessStatusCode) throw new CadApiException(res.StatusCode, "UPLOAD_FAILED", $"Upload of {slot.Name} answered {(int)res.StatusCode}.");
            return true;
        }, ct);
    }

    private async Task<T> PostAsync<T>(string path, object body, CancellationToken ct, bool auth = true)
    {
        return await WithRetry(async () =>
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"{_base}/{path}") { Content = JsonContent.Create(body, options: Wire) };
            if (auth)
            {
                var token = _token() ?? throw new CadApiException(HttpStatusCode.Unauthorized, "CAD_AGENT_TOKEN_MISSING", "This workstation is not enrolled.");
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            }
            using var res = await _http.SendAsync(req, ct);
            var text = await res.Content.ReadAsStringAsync(ct);
            if (!res.IsSuccessStatusCode) throw ErrorFrom(res.StatusCode, text);
            var data = JsonNode.Parse(text)?["data"] ?? throw new CadApiException(res.StatusCode, "BAD_RESPONSE", "M4OS answered without data.");
            return data.Deserialize<T>(Wire) ?? throw new CadApiException(res.StatusCode, "BAD_RESPONSE", "M4OS answered with empty data.");
        }, ct);
    }

    private async Task<T> WithRetry<T>(Func<Task<T>> action, CancellationToken ct)
    {
        for (var attempt = 1; ; attempt++)
        {
            try { return await action(); }
            catch (Exception ex) when (attempt < _maxAttempts && !ct.IsCancellationRequested && IsTransient(ex))
            {
                await Task.Delay(_delay(attempt), ct);
            }
        }
    }

    private static bool IsTransient(Exception ex) => ex switch
    {
        CadApiException api => api.Transient,
        HttpRequestException => true,
        TaskCanceledException => true,   // HttpClient timeout (the caller's own cancellation is excluded above)
        IOException => true,
        _ => false,
    };

    internal static CadApiException ErrorFrom(HttpStatusCode status, string body)
    {
        string? code = null;
        var message = $"M4OS answered {(int)status}.";
        try
        {
            var node = JsonNode.Parse(body);
            var err = node?["error"] ?? node;
            code = err?["code"]?.GetValue<string>();
            var msg = err?["message"];
            if (msg is JsonValue v && v.TryGetValue<string>(out var s)) message = s;
            else if (msg is JsonArray a) message = string.Join(" ", a.Select(x => x?.ToString()));
        }
        catch (JsonException) { }
        return new CadApiException(status, code, message);
    }

    private static string Truncate(string s, int n) => s.Length <= n ? s : s[..n];

    public static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };
}
