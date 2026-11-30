[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$pannrumWinget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue
if (-not $pannrumWinget) {
    throw 'WinGet is required. Install or update App Installer from Microsoft Store, then rerun this script.'
}

$pannrumWorkload = '--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
& $pannrumWinget.Source install --exact --id Microsoft.VisualStudio.2022.BuildTools --override $pannrumWorkload
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host 'Rerun the Pannrum launcher when Visual Studio Build Tools setup finishes.'
