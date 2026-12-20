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
WizardStyle=modern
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

; Enrollment and the first start of the agent run from the Code section (ssPostInstall), so the employee sees
; whether enrollment worked and the agent never starts before it is enrolled.

[Messages]
FinishedLabel=The M4OS CAD Agent is installed and running.%n%nIn M4OS open GIS preparation > CAD workstations. This computer should show as Online within a minute.

[Code]
// The wizard asks for the enrollment code (from M4OS: GIS preparation > CAD workstations > Create enrollment code)
// and the location of the official QC tool, so no command line is needed. A silent install by IT passes
// /CODE=XXXX-XXXX-XXXX-XXXX and optionally /QCTOOL= and /SERVER= instead.
var
  ConnectPage: TInputQueryWizardPage;
  QcPage: TInputFileWizardPage;
  EnrollOk: Boolean;

function ParamCode(): String;
begin
  Result := Trim(ExpandConstant('{param:CODE|}'));
end;

function EnrollCode(): String;
begin
  Result := ParamCode();
  if (Result = '') and (ConnectPage <> nil) then
    Result := Uppercase(Trim(ConnectPage.Values[0]));
end;

function QcToolPath(): String;
begin
  Result := Trim(ExpandConstant('{param:QCTOOL|}'));
  if (Result = '') and (QcPage <> nil) then Result := Trim(QcPage.Values[0]);
  if Result = '' then Result := 'C:\M4OS\QC\DRM_CPDQC_V2.3.fas';
end;

function ServerUrl(): String;
begin
  Result := ExpandConstant('{param:SERVER|https://api.m4os.com/api/v1}');
end;

procedure InitializeWizard();
begin
  ConnectPage := CreateInputQueryPage(wpLicense,
    'Connect this workstation to M4OS',
    'Enter the enrollment code created in M4OS.',
    'In M4OS open GIS preparation > CAD workstations and press "Create enrollment code". ' +
    'The code is single-use and valid for 24 hours. It looks like K7Q2-9MXA-4TRB-H3ZP.');
  ConnectPage.Add('Enrollment code:', False);
  ConnectPage.Values[0] := ParamCode();

  QcPage := CreateInputFilePage(ConnectPage.ID,
    'Official QC tool',
    'Where is the official DRM QC tool on this computer?',
    'Choose the approved DRM_CPDQC_V2.3.fas file. It stays where it is and is never changed.');
  QcPage.Add('QC tool file:', 'AutoLISP compiled files (*.fas)|*.fas|All files|*.*', '.fas');
  QcPage.Values[0] := QcToolPath();
end;

function AlreadyEnrolled(): Boolean;
begin
  Result := FileExists(ExpandConstant('{localappdata}\M4OS\CadAgent\device.bin'));
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := ((PageID = ConnectPage.ID) or (PageID = QcPage.ID)) and ((ParamCode() <> '') or AlreadyEnrolled());
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  code: String;
begin
  Result := True;
  if WizardSilent() then Exit;
  if CurPageID = ConnectPage.ID then
  begin
    code := Uppercase(Trim(ConnectPage.Values[0]));
    if Length(code) < 16 then
    begin
      MsgBox('Please enter the enrollment code shown in M4OS (for example K7Q2-9MXA-4TRB-H3ZP).', mbError, MB_OK);
      Result := False;
    end;
  end
  else if CurPageID = QcPage.ID then
  begin
    if not FileExists(Trim(QcPage.Values[0])) then
    begin
      MsgBox('The QC tool file was not found. Choose the approved DRM_CPDQC_V2.3.fas file.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  rc: Integer;
  code: String;
begin
  if CurStep <> ssPostInstall then Exit;
  code := EnrollCode();
  if code <> '' then
  begin
  EnrollOk := Exec(ExpandConstant('{app}\M4OS.CadAgent.exe'),
    'enroll --code "' + code + '" --server "' + ServerUrl() + '" --qc-tool "' + QcToolPath() + '"',
    '', SW_HIDE, ewWaitUntilTerminated, rc) and (rc = 0);
  if (not EnrollOk) and (not WizardSilent()) then
    MsgBox('The agent was installed, but this workstation could not be connected to M4OS.' + #13#10 + #13#10 +
      'The code may be wrong, used already or older than 24 hours, or the computer may be offline. ' +
      'Create a new code in M4OS and run this setup again.' + #13#10 + #13#10 +
      'Details are in ' + ExpandConstant('{localappdata}') + '\M4OS\CadAgent\logs', mbError, MB_OK);
  end;
  // Start the agent now (it also starts at every sign-in). An update or reinstall needs no code.
  Exec(ExpandConstant('{app}\M4OS.CadAgent.exe'), 'run', '', SW_HIDE, ewNoWait, rc);
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo,
  MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := 'Install for: ' + GetUserNameString + NewLine +
    'Enrollment code: ' + EnrollCode() + NewLine +
    'QC tool: ' + QcToolPath() + NewLine + NewLine +
    'After setup the agent starts now and at every sign-in. It runs CAD jobs only when this computer is idle.';
end;
