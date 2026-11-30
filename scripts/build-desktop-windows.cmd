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
rem Prefer the installed x64 Rust toolchain: the shipped Node runtime is x64.
if not defined RUSTUP_TOOLCHAIN for /f %%a in ('rustup toolchain list ^| findstr /B "stable-x86_64-pc-windows-msvc"') do set "RUSTUP_TOOLCHAIN=%%a"
for /f "tokens=2" %%a in ('rustc -vV ^| findstr /B "host:"') do set "PANNRUM_RUST_HOST=%%a"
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
