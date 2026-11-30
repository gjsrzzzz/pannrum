@echo off
setlocal
cd /d "%~dp0.."
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "PANNRUM_VS=%%i"
if not defined PANNRUM_VS (
  echo Install Visual Studio C++ Build Tools and the Windows SDK first.
  exit /b 1
)
rem Prefer the installed x64 Rust toolchain: the shipped Node runtime is x64.
if not defined RUSTUP_TOOLCHAIN for /f %%a in ('rustup toolchain list ^| findstr /B "stable-x86_64-pc-windows-msvc"') do set "RUSTUP_TOOLCHAIN=%%a"
for /f "tokens=2" %%a in ('rustc -vV ^| findstr /B "host:"') do set "PANNRUM_RUST_HOST=%%a"
if "%PANNRUM_RUST_HOST%"=="aarch64-pc-windows-msvc" (set "PANNRUM_BUILD_ARCH=arm64") else (set "PANNRUM_BUILD_ARCH=x64")
call "%PANNRUM_VS%\Common7\Tools\VsDevCmd.bat" -arch=%PANNRUM_BUILD_ARCH% -host_arch=%PANNRUM_BUILD_ARCH%
if errorlevel 1 exit /b %errorlevel%
node node_modules\@tauri-apps\cli\tauri.js build --target x86_64-pc-windows-msvc %*
if errorlevel 1 exit /b %errorlevel%
node scripts\package-desktop.mjs
exit /b %errorlevel%
