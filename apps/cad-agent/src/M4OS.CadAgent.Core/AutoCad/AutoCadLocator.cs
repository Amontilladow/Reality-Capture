using System.Runtime.Versioning;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace M4OS.CadAgent.Core.AutoCad;

public sealed record AutoCadInstall(string Product, string Version, string InstallDir, string AccoreconsolePath, string? AcadExePath)
{
    /// <summary>e.g. 2025, from "AutoCAD 2025" or the folder name. 0 when unknown.</summary>
    public int Year => int.TryParse(Regex.Match(Product + " " + InstallDir, @"20\d\d").Value, out var y) ? y : 0;
}

/// <summary>
/// Finds installed AutoCAD products and their accoreconsole.exe. Reads the documented registry keys
/// (HKLM\SOFTWARE\Autodesk\AutoCAD\Rxx.x\ACAD-xxxx:xxx, value AcadLocation), then falls back to the usual
/// Program Files folders. Read-only: nothing on the workstation is changed.
/// </summary>
public static class AutoCadLocator
{
    public static IReadOnlyList<AutoCadInstall> FindAll(Func<string, bool>? fileExists = null)
    {
        fileExists ??= File.Exists;
        var found = new Dictionary<string, AutoCadInstall>(StringComparer.OrdinalIgnoreCase);
        if (OperatingSystem.IsWindows())
        {
            foreach (var i in FromRegistry(fileExists)) found.TryAdd(i.AccoreconsolePath, i);
        }
        foreach (var root in ProgramFilesRoots())
        {
            var autodesk = Path.Combine(root, "Autodesk");
            if (!Directory.Exists(autodesk)) continue;
            foreach (var dir in Directory.GetDirectories(autodesk, "AutoCAD*"))
            {
                var console = Path.Combine(dir, "accoreconsole.exe");
                if (!fileExists(console)) continue;
                var name = Path.GetFileName(dir);
                var acad = Path.Combine(dir, "acad.exe");
                found.TryAdd(console, new AutoCadInstall(name, Regex.Match(name, @"20\d\d").Value, dir, console, fileExists(acad) ? acad : null));
            }
        }
        return found.Values.OrderByDescending(i => i.Year).ToList();
    }

    /// <summary>Explicit path first, then the preferred product, then the newest.</summary>
    public static AutoCadInstall? Choose(IReadOnlyList<AutoCadInstall> all, string? preferred, string? explicitConsolePath, Func<string, bool>? fileExists = null)
    {
        fileExists ??= File.Exists;
        if (!string.IsNullOrWhiteSpace(explicitConsolePath) && fileExists(explicitConsolePath))
        {
            var dir = Path.GetDirectoryName(explicitConsolePath)!;
            var match = all.FirstOrDefault(i => string.Equals(i.AccoreconsolePath, explicitConsolePath, StringComparison.OrdinalIgnoreCase));
            return match ?? new AutoCadInstall(Path.GetFileName(dir), Regex.Match(dir, @"20\d\d").Value, dir, explicitConsolePath, null);
        }
        if (!string.IsNullOrWhiteSpace(preferred))
        {
            var p = all.FirstOrDefault(i => i.Product.Contains(preferred, StringComparison.OrdinalIgnoreCase)
                                         || i.InstallDir.Contains(preferred, StringComparison.OrdinalIgnoreCase));
            if (p is not null) return p;
        }
        return all.FirstOrDefault();
    }

    private static IEnumerable<string> ProgramFilesRoots()
    {
        var roots = new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetEnvironmentVariable("ProgramW6432") };
        return roots.Where(r => !string.IsNullOrEmpty(r)).Distinct(StringComparer.OrdinalIgnoreCase)!;
    }

    [SupportedOSPlatform("windows")]
    private static IEnumerable<AutoCadInstall> FromRegistry(Func<string, bool> fileExists)
    {
        var list = new List<AutoCadInstall>();
        using var root = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Autodesk\AutoCAD");
        if (root is null) return list;
        foreach (var release in root.GetSubKeyNames().Where(n => n.StartsWith('R')))
        {
            using var relKey = root.OpenSubKey(release);
            if (relKey is null) continue;
            foreach (var productKeyName in relKey.GetSubKeyNames().Where(n => n.StartsWith("ACAD-", StringComparison.OrdinalIgnoreCase)))
            {
                using var product = relKey.OpenSubKey(productKeyName);
                var location = product?.GetValue("AcadLocation") as string;
                if (string.IsNullOrWhiteSpace(location)) continue;
                var console = Path.Combine(location, "accoreconsole.exe");
                if (!fileExists(console)) continue;
                var name = product?.GetValue("ProductName") as string ?? Path.GetFileName(location.TrimEnd('\\'));
                var acad = Path.Combine(location, "acad.exe");
                list.Add(new AutoCadInstall(name, release, location, console, fileExists(acad) ? acad : null));
            }
        }
        return list;
    }
}
