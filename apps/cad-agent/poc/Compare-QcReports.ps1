<#
.SYNOPSIS
  Step 10 of the pilot: does the automated official QC reproduce the manual one?
.DESCRIPTION
  Reads two .err reports (automated and manual baseline) with the same rules M4OS uses and compares the
  "Total Errors found" line and every error row (description, layer, count). PASS only when both totals and
  all rows are identical. Optionally checks an expected total (0 for the accepted Khalifa City drawings,
  104 for Trial 01). Exit code 0 = PASS, 1 = FAIL.
.EXAMPLE
  .\Compare-QcReports.ps1 -Automated .\pilot-results\X\out\X.err -Manual .\baseline\X.err -ExpectedTotal 0
#>
param([Parameter(Mandatory = $true)][string]$Automated, [string]$Manual = '', [int]$ExpectedTotal = -1)
$ErrorActionPreference = 'Stop'
function Read-Err([string]$path) {
  $text = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($path))
  $rows = @(); $total = $null
  foreach ($line in ($text -split "`r?`n")) {
    $l = $line -replace "`t", ' '
    if ($l -match 'Total\s+Errors\s+found\s*\|\s*(\d+)') { $total = [int]$Matches[1]; continue }
    if ($l -match '^\|\s*(\d+)\s*\|\s*(General|Logical|Attribute)\s+error:\s+(.+?)\s*\|\s*(\d+)\s*\|([^|]*)\|\s*$') {
      $rows += [pscustomobject]@{ Key = (($Matches[3] -split '\s+') -join ' ') + ' | ' + $Matches[5].Trim(); Count = [int]$Matches[4] }
    }
  }
  [pscustomobject]@{ Total = $total; Rows = $rows; Sum = ($rows | Measure-Object Count -Sum).Sum }
}
$a = Read-Err $Automated
"Automated: total $($a.Total), $($a.Rows.Count) rows, rows add up to $($a.Sum)"
$ok = $null -ne $a.Total -and ($a.Rows.Count -eq 0 -or $a.Sum -eq $a.Total)
if ($ExpectedTotal -ge 0) { $match = $a.Total -eq $ExpectedTotal; "Expected total $ExpectedTotal : $(if ($match) {'match'} else {'DIFFERENT'})"; $ok = $ok -and $match }
if ($Manual) {
  $m = Read-Err $Manual
  "Manual:    total $($m.Total), $($m.Rows.Count) rows"
  $diff = Compare-Object ($a.Rows | ForEach-Object { "$($_.Key) = $($_.Count)" }) ($m.Rows | ForEach-Object { "$($_.Key) = $($_.Count)" })
  if ($a.Total -ne $m.Total) { "Totals differ: automated $($a.Total), manual $($m.Total)"; $ok = $false }
  if ($diff) { 'Rows that differ (<= only automated, => only manual):'; $diff | Format-Table -AutoSize | Out-String; $ok = $false }
}
if ($ok) { 'RESULT: PASS - automated official QC reproduces the expected/manual outcome'; exit 0 } else { 'RESULT: FAIL'; exit 1 }
