# Pannrum

Pannrum is a standalone Windows host for local MCP Apps. It ships with Canvas Workshop, a React port of the C# Canvas Workshop compositor.

## Run on Windows

Install a current x64 Node.js LTS release (24 or newer), the stable x64 MSVC Rust toolchain, Visual Studio C++ Build Tools with the Windows SDK, and WebView2.

Run this from the repository root in an administrator PowerShell. The script checks for a working toolchain first. It adds the C++ workload and Windows SDK to an existing Visual Studio installation, or uses WinGet to install the current stable Build Tools on a fresh machine.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-windows-build-tools.ps1
```

If Rustup is missing, install it with `winget install --exact --id Rustlang.Rustup` and restart your IDE or terminal. Make sure the x64 Rust toolchain is installed before building.

```powershell
rustup toolchain install stable-x86_64-pc-windows-msvc
```

Then run these commands from the repository root.

```powershell
git submodule update --init
npm ci
npm --prefix codemode ci
npm run desktop:build
```

Open `desktop-dist/Pannrum/Pannrum.exe` and select **Canvas Workshop** in the sidebar. Keep its `runtime` folder beside the executable. The build also creates an NSIS installer and the `canvas-workshop.mcpb` example bundle. Run `npm start` to open the local host in a browser using the printed launch URL.

The desktop installer bundles the Code Mode sandbox from the pinned `codemode` submodule. Install the DOCX Editor `.mcpb` in **Plugins & skills**, select **DOCX Editor** and choose an AI connection to edit the open document from chat. Set `PANNRUM_CODEMODE_SOURCE` to use a different runner checkout for development.

A Code Mode plugin can list ordinary MCP server tools in its manifest under `_meta["io.pannrum"].definitions[0].codeMode.directTools`. The desktop host offers those tools alongside the runner. App-only tools and workbook or document tools bound to the runner stay within Code Mode.

## Launch from an IDE

Open the `pannrum` folder, initialize the `codemode` submodule, and install both sets of dependencies as shown above.

- **Rider or IntelliJ IDEA** — Enable the Node.js plugin, select your local Node.js runtime as the project runtime, then run the shared **Pannrum** configuration.
- **VS Code** — Open **Run and Debug**, select **Pannrum**, and press **F5**. The configuration uses the built-in Node.js debugger and the Node.js runtime on your PATH.

Both configurations use the same launcher as `npm run desktop:launch`. Launching an existing portable build works with x64 or ARM64 Node.js. Install the main and Code Mode dependencies using the same Node.js architecture as the IDE. The first native build, or a rebuild after changing Rust or Tauri files, uses x64 Node.js and `npm run desktop:build -- --no-bundle`. Select **Canvas Workshop** in Pannrum's sidebar.

## Canvas Workshop

- Use **Layers → New Layer** to create a named layer. Layer collections start collapsed. Use the chevron to show their objects, or drag an object onto another layer's header to move it. Visibility and lock controls apply to every object on the layer.

- **New chat** opens an empty plugin pane. Reopen a chat from the sidebar to restore its last open plugin and the editable Canvas Workshop pictures saved after a reply or when leaving the workspace.
- A fresh session starts with a blank canvas. Use **File → Open Examples** for editable samples, open a `.canvaswork` project, or drop a photo onto the canvas.
- Use the ribbon tabs to switch tools. Double-click a tab or press **Ctrl+F1** to collapse or pin the ribbon. Click a collapsed tab to use its commands temporarily. The drawing status bar shows canvas size, object counts, and zoom controls.
- Add text, photos, shapes, brush strokes and lines. Move, resize, rotate and reorder layers, or adjust typography, gradients, outlines and shadows. Photos support colour adjustments, flips and oval or freehand masks.
- **Canvas size and crop** changes the output bounds and retains layer content outside them. **Save** downloads an editable project using the original PascalCase JSON format with embedded PNGs. **Export** renders PNG, JPEG, TIFF or BMP at full canvas dimensions.
- Photo import uses browser-supported image formats. The WPF application's Windows-only PhotoDraw `.MIX` thumbnail reader and TIFF photo import are outside this port.

## How it fits together

- `src-tauri` starts and supervises the bundled Node process and opens its loopback UI in WebView2.
- `scripts/host` owns the local chat, optional Responses connections, recorder, and stdio plugin discovery. Windows DPAPI protects saved model credentials. Treat installed MCP bundles as local code you trust.
- `src/host` renders local chats and serves as the MCP Apps bridge. `src/mcp` advertises and serves the bundled Canvas Workshop card over stdio.
- `src/workshop` is the React editor, project model and Canvas renderer. It reads and exports files inside the card. Its model context includes canvas dimensions, layer count and selected layer type.

```powershell
npm run build
npm test
powershell -ExecutionPolicy Bypass -File scripts/test-host-native.ps1
```
