; M4OS Workforce Agent - per-user installer (Inno Setup 6). No administrator rights needed:
; installs to %LOCALAPPDATA%\Programs\M4OS Workforce Agent and starts at sign-in via HKCU\...\Run.
; Run it as the employee who uses the PC. Build: iscc /DAppVersion=0.1.0 /DPublishDir=..\publish M4OS.WorkforceAgent.iss
#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef PublishDir
  #define PublishDir "..\publish"
#endif

[Setup]
AppId={{C3E7A9D2-5B41-4F6C-8E2A-7D9B1F04A6E3}
AppName=M4OS Workforce Agent
AppVersion={#AppVersion}
AppPublisher=M4 Contracting
DefaultDirName={localappdata}\Programs\M4OS Workforce Agent
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=M4OS-WorkforceAgent-Setup-{#AppVersion}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
; The running agent has no window, so setup stops it itself (PrepareToInstall) instead of using Restart Manager.
CloseApplications=no
RestartApplications=no
UninstallDisplayName=M4OS Workforce Agent
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible
; The employee reads what is captured, and who sees it, before installing.
InfoBeforeFile=PRIVACY.txt

[Files]
Source: "{#PublishDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "PRIVACY.txt"; DestDir: "{app}"; Flags: ignoreversion

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "M4OS Workforce Agent"; ValueData: """{app}\M4OS.WorkforceAgent.exe"" run"; Flags: uninsdeletevalue

[UninstallDelete]
; The device token, unsent activity and logs of this Windows user.
Type: filesandordirs; Name: "{localappdata}\M4OS\WorkforceAgent"

; Enrollment and the first start of the agent run from the Code section (ssPostInstall), so the employee sees
; whether enrollment worked and the agent never starts before it is enrolled.

[Messages]
FinishedLabel=The M4OS Workforce Agent is installed and running.%n%nIt starts again at every sign-in. In M4OS > Workforce > Devices this PC should show as online within a few minutes.

[Code]
// The wizard asks for the enrollment code (a super admin creates it in M4OS > Workforce > Devices), so no command
// line is needed. A silent install by IT passes /CODE=XXXX-XXXX-XXXX-XXXX and optionally /SERVER= instead.
var
  ConnectPage: TInputQueryWizardPage;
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

function ServerUrl(): String;
begin
  Result := ExpandConstant('{param:SERVER|https://api.m4os.com}');
end;

procedure StopRunningAgent();
var
  rc: Integer;
begin
  // Only this user's copy: taskkill cannot end other users' processes without administrator rights anyway.
  Exec(ExpandConstant('{sys}\taskkill.exe'),
    '/F /IM M4OS.WorkforceAgent.exe /FI "USERNAME eq ' + GetUserNameString + '"',
    '', SW_HIDE, ewWaitUntilTerminated, rc);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopRunningAgent();
  Result := '';
end;

procedure InitializeWizard();
begin
  ConnectPage := CreateInputQueryPage(wpInfoBefore,
    'Connect this PC to M4OS',
    'Enter the enrollment code created in M4OS.',
    'Your company''s M4OS super admin creates the code in Workforce > Devices. ' +
    'The code is single-use. It looks like K7Q2-9MXA-4TRB-H3ZP.');
  ConnectPage.Add('Enrollment code:', False);
  ConnectPage.Values[0] := ParamCode();
end;

function AlreadyEnrolled(): Boolean;
begin
  Result := FileExists(ExpandConstant('{localappdata}\M4OS\WorkforceAgent\device.bin'));
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if ConnectPage <> nil then
    Result := (PageID = ConnectPage.ID) and ((ParamCode() <> '') or AlreadyEnrolled());
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  code: String;
begin
  Result := True;
  if WizardSilent() then Exit;
  if (ConnectPage <> nil) and (CurPageID = ConnectPage.ID) then
  begin
    code := Uppercase(Trim(ConnectPage.Values[0]));
    if Length(code) < 16 then
    begin
      MsgBox('Please enter the enrollment code shown in M4OS (for example K7Q2-9MXA-4TRB-H3ZP).', mbError, MB_OK);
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
    EnrollOk := Exec(ExpandConstant('{app}\M4OS.WorkforceAgent.exe'),
      'enroll --code "' + code + '" --server "' + ServerUrl() + '"',
      '', SW_HIDE, ewWaitUntilTerminated, rc) and (rc = 0);
    if (not EnrollOk) and (not WizardSilent()) then
      MsgBox('The agent was installed, but this PC could not be connected to M4OS.' + #13#10 + #13#10 +
        'The code may be wrong, used already or expired, or the PC may be offline. ' +
        'Ask the super admin for a new code and run this setup again.' + #13#10 + #13#10 +
        'Details are in ' + ExpandConstant('{localappdata}') + '\M4OS\WorkforceAgent\logs', mbError, MB_OK);
  end;
  // Start the agent now (it also starts at every sign-in). An update or reinstall needs no code.
  Exec(ExpandConstant('{app}\M4OS.WorkforceAgent.exe'), 'run', '', SW_HIDE, ewNoWait, rc);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopRunningAgent();
end;

function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo, MemoComponentsInfo,
  MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := 'Install for: ' + GetUserNameString + NewLine +
    'Enrollment code: ' + EnrollCode() + NewLine + NewLine +
    'After setup the agent starts now and at every sign-in. What it records is described on the information page.';
end;
