[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$pannrumMutex = [System.Threading.Mutex]::new($false, 'Global\Pannrum.WindowsBuildToolsSetup')
$pannrumSetupLocked = $false

try {
    try {
        $pannrumSetupLocked = $pannrumMutex.WaitOne(0)
    } catch [System.Threading.AbandonedMutexException] {
        $pannrumSetupLocked = $true
    }
    if (-not $pannrumSetupLocked) {
        Write-Host 'Another Pannrum Build Tools setup is running. Let it finish, then rerun Pannrum.'
        return
    }

    Push-Location -LiteralPath $PSScriptRoot
    try {
        & cmd.exe /d /c 'build-desktop-windows.cmd --check-build-tools >nul 2>&1'
        if ($LASTEXITCODE -eq 0) {
            Write-Host 'Visual Studio C++ Build Tools and the Windows SDK are ready. No installation is needed.'
            return
        }
    } finally {
        Pop-Location
    }

    $pannrumInstaller = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer'
    $pannrumVswhere = Join-Path $pannrumInstaller 'vswhere.exe'
    $pannrumExisting = $null
    if (Test-Path -LiteralPath $pannrumVswhere) {
        $pannrumInstances = & $pannrumVswhere -latest -all -prerelease -products '*' -format json
        if ($LASTEXITCODE -ne 0) { throw 'Visual Studio installation discovery failed. Check Visual Studio Installer and rerun the script.' }
        $pannrumExisting = ConvertFrom-Json -InputObject ($pannrumInstances -join [Environment]::NewLine)
    }

    $pannrumWorkload = 'Microsoft.VisualStudio.Workload.VCTools'
    if ($pannrumExisting) {
        $pannrumSetup = Join-Path $pannrumInstaller 'setup.exe'
        $pannrumPath = $pannrumExisting.installationPath
        $pannrumChannel = $pannrumExisting.channelId
        if (-not $pannrumPath -or -not $pannrumChannel -or -not (Test-Path -LiteralPath $pannrumSetup)) {
            throw 'Visual Studio is already installed. Open Visual Studio Installer and select Modify to add Desktop development with C++ and the Windows SDK.'
        }
        if ($pannrumExisting.productId -ne 'Microsoft.VisualStudio.Product.BuildTools') {
            $pannrumWorkload = 'Microsoft.VisualStudio.Workload.NativeDesktop'
        }
        Write-Host "Adding the C++ workload to the existing Visual Studio installation at $pannrumPath."
        $pannrumSetupArgs = @('modify', '--installPath', ('"{0}"' -f $pannrumPath),
            '--channelId', $pannrumChannel, '--passive', '--norestart', '--add', $pannrumWorkload, '--includeRecommended')
        $pannrumProcess = Start-Process -FilePath $pannrumSetup -ArgumentList $pannrumSetupArgs -Wait -PassThru
        $pannrumExit = $pannrumProcess.ExitCode
    } else {
        $pannrumWinget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue
        if (-not $pannrumWinget) {
            throw 'WinGet is required. Install or update App Installer from Microsoft Store, then rerun this script.'
        }
        $pannrumInstallerArgs = "--wait --passive --norestart --add $pannrumWorkload --includeRecommended"
        & $pannrumWinget.Source install --exact --id Microsoft.VisualStudio.BuildTools --override $pannrumInstallerArgs
        $pannrumExit = $LASTEXITCODE
    }

    if ($pannrumExit -eq 3010) {
        Write-Host 'Restart Windows to complete setup, then rerun the Pannrum launcher.'
    } elseif ($pannrumExit -eq 0) {
        Write-Host 'Rerun the Pannrum launcher when Visual Studio Build Tools setup finishes.'
    } else {
        exit $pannrumExit
    }
} finally {
    if ($pannrumSetupLocked) { $pannrumMutex.ReleaseMutex() }
    $pannrumMutex.Dispose()
}
