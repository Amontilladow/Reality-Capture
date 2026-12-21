# M4OS CAD Agent: pilot test kit (Milestone 1)

Purpose: prove, on ONE approved, commercially licensed AutoCAD workstation, that AutoCAD Core Console can
turn a prepared DXF into an AutoCAD 2018 (AC1032) DWG and run the official ADM/DRM QC tool
`DRM_CPDQC_V2.3.fas` so that the automated result reproduces the manual QC result.

Success is NOT "AutoCAD exited with code 0" or "an .err file exists". Success is: for every reference drawing,
the automated `.err` has the same total and the same rows as the manual run (or the known reference result).

Who runs it: an engineer at the approved workstation, signed in with their own named Autodesk licence.
Time: about 1 hour for all six drawings. Nothing here is sent to M4OS or anywhere else.

## What you need

1. The approved workstation (commercial AutoCAD 2018 or later; no education licence, no shared account).
2. The official QC tool `DRM_CPDQC_V2.3.fas`, copied to a local folder, e.g. `C:\M4OS\QC\` (do not edit it).
3. The reference drawings (DXF):
   - `KHALIFA CITY-SE45_01-C8-1-G.dxf`, `-F1.dxf`, `-F2.dxf`, `-F3.dxf` (DRM-accepted, expected 0 errors)
   - `CONVERSION_DRAFT.dxf` (ADM QC Trial 01, expected 104 errors; the stored official report is
     `apps/adm-gis-prep/fixtures/adm_qc_trial/CONVERSION_DRAFT.err` in this repository)
   - one real M19B As-Built floor drawing
4. For each drawing, the MANUAL baseline: open it in AutoCAD the normal way, save as DWG 2018 with the same
   name, run the official QC as usual, and save the `.err` it writes in a `baseline\` folder.
   Keep file names exactly as they are: the QC tool checks the drawing file name.

## Steps

Open PowerShell in this folder (`apps\cad-agent\poc`).

**Step 0. Check the workstation (read-only).**

```powershell
.\Step0-Check-Workstation.ps1 -QcTool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"
```

Record the AutoCAD product, the `accoreconsole.exe` path and the QC tool SHA-256 in `expected-results.csv`.

**Step 1 to 9. Run one drawing through Core Console.**

```powershell
.\Run-PilotDrawing.ps1 -Dxf "D:\pilot\KHALIFA CITY-SE45_01-C8-1-F1.dxf" -QcTool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"
```

Each run creates `pilot-results\<drawing>-<time>\` with the DWG, the `.err` (exact copy), both console logs and
`result.json` (exit codes, DWG header, SHA-256 of every file).

If the QC step shows "Unknown command", the command name differs: pass the right one with `-QcCommand`.
If the tool asks questions on the command line, pass the answers in order with `-ExtraInput "Y","..."`.

**Step 10. Compare with the manual run.**

```powershell
.\Compare-QcReports.ps1 -Automated .\pilot-results\<run>\out\<name>.err -Manual .\baseline\<name>.err -ExpectedTotal 0
```

Use `-ExpectedTotal 0` for the four Khalifa City drawings and `-ExpectedTotal 104` for Trial 01 (its manual
baseline is the stored report). For M19B use only `-Manual`. Write PASS/FAIL into `expected-results.csv`.

**Step 11. Same test through the agent's own code path.** After installing the agent (see
`docs/cad-agent/IT-INSTALL.md`), run the identical drawing with the production pipeline:

```powershell
& "$env:LOCALAPPDATA\Programs\M4OS CAD Agent\M4OS.CadAgent.exe" poc --dxf "D:\pilot\KHALIFA CITY-SE45_01-C8-1-F1.dxf" --qc-tool "C:\M4OS\QC\DRM_CPDQC_V2.3.fas"
```

Then compare its `.err` the same way. Both paths must PASS.

## If Core Console cannot run the official tool

Typical evidence in `console-qc.log`: a line mentioning a dialog, `; error:` from AutoLISP, ActiveX/`vlax`
functions, or no `.err` written. Then:

1. Keep the logs; do not change the FAS file and do not substitute another check.
2. Try the approved fallback (a separate, hidden full AutoCAD process for the QC step only; conversion stays
   in Core Console):
   ```powershell
   & "...\M4OS.CadAgent.exe" poc --dxf "<file>" --qc-tool "<fas>" --engine HiddenFullAutoCad
   ```
3. Send the logs and the result to the M4OS team. Only Milestone 1 stops; the rest of the build is unaffected.

## Expected results sheet

`expected-results.csv` lists the six cases with the expected official totals and where each expectation comes
from. Fill in `automated_total_errors`, `automated_matches_manual`, `tested_by`, `tested_on` after each run.
Until a real run fills it, every result is PENDING: nobody may report QC parity as passed.
