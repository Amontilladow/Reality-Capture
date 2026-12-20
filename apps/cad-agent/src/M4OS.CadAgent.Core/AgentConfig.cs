using System.Text.Json;
using System.Text.Json.Serialization;

namespace M4OS.CadAgent.Core;

/// <summary>
/// Local configuration, stored as agent.json in the agent's data folder. Written by the installer and by
/// "M4OS.CadAgent.exe enroll"; IT can edit it. Nothing here is a secret: the device token is kept separately
/// under Windows DPAPI (see DpapiCredentialStore).
/// </summary>
public sealed class AgentConfig
{
    /// <summary>M4OS API base, e.g. https://api.m4os.com/api/v1</summary>
    public string ServerUrl { get; set; } = "https://api.m4os.com/api/v1";

    /// <summary>Full path of the official, approved DRM_CPDQC_V2.3.fas. Never modified, decompiled or copied elsewhere.</summary>
    public string QcToolPath { get; set; } = @"C:\M4OS\QC\DRM_CPDQC_V2.3.fas";

    /// <summary>The command the official tool defines after it is loaded (confirm in the pilot, Step 3 of the POC kit).</summary>
    public string QcCommand { get; set; } = "QC";

    /// <summary>Answers the QC command asks for on the command line, one per line, if any (found in the pilot).</summary>
    public List<string> QcExtraInput { get; set; } = new();

    /// <summary>Folder where the official tool writes its .err report (c:\temp for QC v2.3).</summary>
    public string QcReportDirectory { get; set; } = @"C:\temp";

    /// <summary>Where isolated job folders are created. Default: %LOCALAPPDATA%\M4OS\CadAgent\work</summary>
    public string? WorkRoot { get; set; }

    /// <summary>Optional: force a specific AutoCAD release folder, e.g. "AutoCAD 2025". Empty = newest installed.</summary>
    public string? PreferredAutoCad { get; set; }

    /// <summary>Optional: explicit accoreconsole.exe path when the registry lookup is not enough.</summary>
    public string? AccoreconsolePath { get; set; }

    /// <summary>Open = accoreconsole /i input.dxf. DxfIn = start empty and DXFIN (fallback if /i refuses DXF).</summary>
    public ConvertStrategy ConvertStrategy { get; set; } = ConvertStrategy.Open;

    /// <summary>CoreConsole (default) or HiddenFullAutoCad (approved fallback when the QC tool needs dialogs or ActiveX).</summary>
    public QcEngine QcEngine { get; set; } = QcEngine.CoreConsole;

    /// <summary>Run Core Console with /isolate so it never changes the employee's own AutoCAD profile.</summary>
    public bool IsolateProfile { get; set; } = true;

    public string ConsoleLanguage { get; set; } = "en-US";

    /// <summary>Keep finished job folders this many hours for troubleshooting, then delete them.</summary>
    public int KeepWorkDirsHours { get; set; } = 24;

    /// <summary>Never take a job while the employee's own AutoCAD (acad.exe) is open. Checked locally, never reported.</summary>
    public bool SkipWhenAutoCadOpen { get; set; }

    public static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter() },
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static AgentConfig Load(string path)
    {
        if (!File.Exists(path)) return new AgentConfig();
        return JsonSerializer.Deserialize<AgentConfig>(File.ReadAllText(path), Json) ?? new AgentConfig();
    }

    public void Save(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, JsonSerializer.Serialize(this, Json));
    }

    public string ResolveWorkRoot(AgentPaths paths) => string.IsNullOrWhiteSpace(WorkRoot) ? paths.WorkRoot : WorkRoot!;
}

public enum ConvertStrategy { Open, DxfIn }
public enum QcEngine { CoreConsole, HiddenFullAutoCad }

/// <summary>Per-user locations. The agent runs in the signed-in user's session and needs no admin rights.</summary>
public sealed class AgentPaths
{
    public AgentPaths(string dataRoot) { DataRoot = dataRoot; }

    public static AgentPaths Default() =>
        new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "M4OS", "CadAgent"));

    public string DataRoot { get; }
    public string ConfigFile => Path.Combine(DataRoot, "agent.json");
    public string CredentialFile => Path.Combine(DataRoot, "device.bin");
    public string StateFile => Path.Combine(DataRoot, "state.json");
    public string PauseFlag => Path.Combine(DataRoot, "paused");
    public string LogDir => Path.Combine(DataRoot, "logs");
    public string WorkRoot => Path.Combine(DataRoot, "work");
}
