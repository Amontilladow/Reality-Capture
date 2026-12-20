; M4OS CAD Agent - per-user installer (Inno Setup 6). No administrator rights needed:
; installs to %LOCALAPPDATA%\Programs\M4OS CAD Agent and starts at sign-in via HKCU\...\Run.
; Build: iscc /DAppVersion=0.1.0 /DPublishDir=..\publish M4OS.CadAgent.iss
#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef PublishDir
  #define PublishDir "..\publish"
#endif

[Setup]
AppId={{6B0C8C3E-4D7A-4B83-9C0B-1F6E2D9A0C41}
AppName=M4OS CAD Agent
AppVersion={#AppVersion}
AppPublisher=M4 Contracting
DefaultDirName={localappdata}\Programs\M4OS CAD Agent
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=M4OS-CadAgent-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
CloseApplications=yes
RestartApplications=no
UninstallDisplayName=M4OS CAD Agent
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible
; The employee accepts the end-user agreement before installing (silent installs by IT accept it on their behalf with /SUPPRESSMSGBOXES).
LicenseFile=EULA.txt

[Files]
Source: "{#PublishDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "..\poc\*"; DestDir: "{app}\poc"; Flags: ignoreversion
Source: "EULA.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "PRIVACY.txt"; DestDir: "{app}"; Flags: ignoreversion

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "M4OS CAD Agent"; ValueData: """{app}\M4OS.CadAgent.exe"" run"; Flags: uninsdeletevalue

[Run]
; Enroll when the installer is given /CODE=XXXX-XXXX-XXXX-XXXX (and optionally /SERVER= and /QCTOOL=).
Filename: "{app}\M4OS.CadAgent.exe"; Parameters: "enroll --code ""{param:CODE}"" --server ""{param:SERVER|https://api.m4os.com/api/v1}"" --qc-tool ""{param:QCTOOL|C:\M4OS\QC\DRM_CPDQC_V2.3.fas}"""; Flags: runhidden waituntilterminated; Check: HasCode
Filename: "{app}\M4OS.CadAgent.exe"; Parameters: "run"; Flags: nowait runhidden

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/IM M4OS.CadAgent.exe /F"; Flags: runhidden; RunOnceId: "StopAgent"

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\M4OS\CadAgent\work"

[Code]
function HasCode(): Boolean;
begin
  Result := ExpandConstant('{param:CODE|}') <> '';
end;
