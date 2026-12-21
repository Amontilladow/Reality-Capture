using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;

namespace M4OS.CadAgent.Core;

public interface ICredentialStore
{
    string? Read();
    void Write(string token);
    void Delete();
}

/// <summary>
/// The device token, encrypted with Windows DPAPI for the signed-in user (DataProtectionScope.CurrentUser),
/// so it is unreadable to other accounts and on other machines. The server only knows its SHA-256.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class DpapiCredentialStore : ICredentialStore
{
    private static readonly byte[] Entropy = Encoding.UTF8.GetBytes("M4OS.CadAgent.DeviceToken.v1");
    private readonly string _path;
    public DpapiCredentialStore(string path) { _path = path; }

    public string? Read()
    {
        if (!File.Exists(_path)) return null;
        try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(_path), Entropy, DataProtectionScope.CurrentUser)); }
        catch (CryptographicException) { return null; }
    }

    public void Write(string token)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        File.WriteAllBytes(_path, ProtectedData.Protect(Encoding.UTF8.GetBytes(token), Entropy, DataProtectionScope.CurrentUser));
    }

    public void Delete() { if (File.Exists(_path)) File.Delete(_path); }
}

/// <summary>In-memory store for tests and the offline POC command.</summary>
public sealed class MemoryCredentialStore : ICredentialStore
{
    private string? _token;
    public string? Read() => _token;
    public void Write(string token) => _token = token;
    public void Delete() => _token = null;
}
