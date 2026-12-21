using System.Text;

namespace M4OS.CadAgent.Core.AutoCad;

/// <summary>
/// Writes the AutoCAD script files (.scr) Core Console runs. A script is typed input: one command or answer
/// per line. File dialogs are switched off so every command reads its answers from the script.
/// </summary>
public static class ScriptBuilder
{
    /// <summary>
    /// Open DXF (via /i, or DXFIN) then SAVEAS format 2018 = AC1032. Nothing else changes in the drawing.
    /// </summary>
    public static string Convert(string outputDwgPath, ConvertStrategy strategy, string? inputDxfForDxfIn = null)
    {
        var sb = new StringBuilder();
        Preamble(sb);
        if (strategy == ConvertStrategy.DxfIn)
        {
            if (inputDxfForDxfIn is null) throw new ArgumentNullException(nameof(inputDxfForDxfIn));
            sb.AppendLine("_.DXFIN");
            sb.AppendLine(Quote(inputDxfForDxfIn));
        }
        sb.AppendLine("_.SAVEAS");
        sb.AppendLine("2018");                    // file format prompt: AutoCAD 2018 drawing (AC1032)
        sb.AppendLine(Quote(outputDwgPath));
        return sb.ToString();
    }

    /// <summary>
    /// Load the official QC tool unchanged and run its command on the opened DWG. The drawing is not saved
    /// afterwards, so the markers the tool draws never reach the delivered DWG.
    /// </summary>
    public static string Qc(string qcToolPath, string qcCommand, IEnumerable<string> extraInput)
    {
        if (string.IsNullOrWhiteSpace(qcCommand) || qcCommand.Contains('\n')) throw new ArgumentException("QC command must be one word.", nameof(qcCommand));
        var sb = new StringBuilder();
        Preamble(sb);
        var folder = Lisp(WindowsDirectoryName(qcToolPath));
        // Trust the QC tool's folder for this session (Core Console requires trusted locations for loading code).
        sb.AppendLine($"(setvar \"TRUSTEDPATHS\" (strcat (getvar \"TRUSTEDPATHS\") \";{folder}\"))");
        sb.AppendLine($"(load \"{Lisp(qcToolPath)}\")");
        sb.AppendLine(qcCommand.Trim());
        foreach (var line in extraInput) sb.AppendLine(line);
        return sb.ToString();
    }

    private static void Preamble(StringBuilder sb)
    {
        sb.AppendLine("_.CMDECHO 1");
        sb.AppendLine("_.FILEDIA 0");
        sb.AppendLine("_.CMDDIA 0");
    }

    /// <summary>Folder of a Windows path, independent of the OS this code is tested on.</summary>
    public static string WindowsDirectoryName(string path)
    {
        var i = path.LastIndexOfAny(new[] { '\\', '/' });
        return i > 0 ? path[..i] : path;
    }

    /// <summary>Command-line file names are quoted so spaces survive.</summary>
    public static string Quote(string path) => "\"" + path.Replace("\"", "") + "\"";

    /// <summary>AutoLISP strings: forward slashes avoid backslash escaping.</summary>
    public static string Lisp(string path) => path.Replace('\\', '/').Replace("\"", "");
}
