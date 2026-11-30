@echo off
setlocal
cd /d "%~dp0.."
set "PANNRUM_VS="
if not exist "%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" goto :missing_build_tools
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -prerelease -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "PANNRUM_VS=%%i"
if not defined PANNRUM_VS goto :missing_build_tools
if not exist "%PANNRUM_VS%\Common7\Tools\VsDevCmd.bat" goto :missing_build_tools
set "PANNRUM_BUILD_ARCH=x64"
if /i "%~1"=="--check-build-tools" goto :load_build_tools
where rustup.exe >nul 2>&1
if not errorlevel 1 goto :rustup_ready
set "PANNRUM_CARGO_BIN=%USERPROFILE%\.cargo\bin"
if defined CARGO_HOME set "PANNRUM_CARGO_BIN=%CARGO_HOME%\bin"
if not exist "%PANNRUM_CARGO_BIN%\rustup.exe" goto :missing_rustup
set "PATH=%PANNRUM_CARGO_BIN%;%PATH%"

:rustup_ready
rem The packaged Windows app and Node runtime target x64.
if not defined RUSTUP_TOOLCHAIN set "RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc"
rustup run "%RUSTUP_TOOLCHAIN%" cargo --version >nul 2>&1
if errorlevel 1 goto :missing_rust_toolchain
set "PANNRUM_RUST_HOST="
for /f "tokens=2" %%a in ('rustup run "%RUSTUP_TOOLCHAIN%" rustc -vV ^| findstr /B "host:"') do set "PANNRUM_RUST_HOST=%%a"
if not defined PANNRUM_RUST_HOST goto :missing_rust_toolchain
if "%PANNRUM_RUST_HOST%"=="aarch64-pc-windows-msvc" (set "PANNRUM_BUILD_ARCH=arm64") else (set "PANNRUM_BUILD_ARCH=x64")

:load_build_tools
call "%PANNRUM_VS%\Common7\Tools\VsDevCmd.bat" -arch=%PANNRUM_BUILD_ARCH% -host_arch=%PANNRUM_BUILD_ARCH%
if errorlevel 1 goto :missing_build_tools
if not defined WindowsSdkDir goto :missing_build_tools
if not defined WindowsSDKVersion goto :missing_build_tools
if not exist "%WindowsSdkDir%\Lib\%WindowsSDKVersion%\um\x64\kernel32.lib" goto :missing_build_tools
if /i "%~1"=="--check-build-tools" exit /b 0
node node_modules\@tauri-apps\cli\tauri.js build --target x86_64-pc-windows-msvc %*
if errorlevel 1 exit /b %errorlevel%
node scripts\package-desktop.mjs
exit /b %errorlevel%

:missing_build_tools
if /i "%~1"=="--check-build-tools" exit /b 1
>&2 echo Pannrum needs Visual Studio C++ Build Tools and the Windows SDK to build the Windows app.
>&2 echo Open PowerShell as Administrator in the Pannrum folder and run:
>&2 echo   powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\install-windows-build-tools.ps1"
exit /b 1

:missing_rustup
>&2 echo Pannrum could not find Rustup. In PowerShell, run:
>&2 echo   winget install --exact --id Rustlang.Rustup
>&2 echo Restart your IDE or terminal after installing Rustup.

:missing_rust_toolchain
>&2 echo Pannrum needs the x64 MSVC Rust toolchain. In PowerShell, run:
>&2 echo   rustup toolchain install stable-x86_64-pc-windows-msvc
exit /b 1
