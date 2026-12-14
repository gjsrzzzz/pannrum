# Pannrum

Pannrum is a standalone Windows host for local MCP Apps. It ships with Canvas Workshop, a React port of the C# Canvas Workshop compositor.

## Rapid Groups in Canvas Workshop

**Select** is the default tool. Drag from blank space to select several objects, then drag any selected object to move the whole selection. Hover over the selection for the floating toolbar, or select objects on a touch screen to show it. Use **Group** there or in the Home or Arrange ribbon. **Select area** lets you start a selection over an existing object.

Select a group and tick **Rapid Group** in **Object properties**. Workshop keeps the same objects and group ID. Untick to pause connections without ungrouping. The links survive a save, reload or whole-group move. If you change the internal geometry while paused, Workshop refuses to snap the objects back. Undo the conflicting change or use **Create Rapid Group** to capture fresh offsets. Ungrouping discards the paused links.

Choose **Arrange → Rapid Text** to insert a group at the canvas origin or edit the selected group's connections. **Load example** supplies a complete badge. **Group source** selects the current saved definition for copying with Ctrl+C when the group contains simple flat shapes and text at design size. Keep a `.canvaswork` file for nested layouts, transformed artwork, images or special styling. **Apply text** validates all lines together and creates one undo step. Use `= auto` to clear a slot. Omitting it leaves that connection alone.

Rapid Text and Workshop’s length readouts and controls show at most two decimal places. `.canvaswork` keeps the drawing’s full precision.

In Pannrum chat with an AI connection, mention **@canvas-workshop** to activate [rapid-create](plugins/canvas-workshop/skills/rapid-create/SKILL.md) and [rapid-edit](plugins/canvas-workshop/skills/rapid-edit/SKILL.md). Try “@canvas-workshop Create a Rapid Group with a blue circle and a name 16 units to its right. Stretch the name to leave 18 units on the right.” Then ask “@canvas-workshop Make the gap 24.” Ask for a drag lock on a specific connection to protect it from direct dragging. The tools use the same parser as the dialog. In existing pictures they use the inspected revision and member indexes.

Open **File → Open Examples → Rapid Coast Card**. Double-click the coast illustration and drag it to move the linked column. Select **Title → Left** in Object properties to inspect the locked 24-unit gap. Type another length to override it. Click the small ring to expose width and height. Drag a size handle onto another member to share that dimension.

To start from your own drawing, select at least two visible objects on unlocked layers and choose **Arrange → Rapid Group**. The creation dialog lets you set the nearest boundary connections to **Preferred** or **Fixed**, disable either chain direction, or keep chained objects at their original sizes. By default, Workshop connects aligned horizontal and vertical neighbours with fixed gaps. Objects in a chain get proportional size springs along that axis. On an axis without a chain, an object stays attached to the group and keeps its size. The group frame extends around the selected artwork to make room for Preferred boundary gaps. The remaining gaps to the group boundary get springs. Choose a target in Object properties or drag a connection onto an edge. Retargeting a fixed gap preserves its position. A drag commits one Workshop history entry. Escape cancels a drag or leaves one level. Outside editing, use the group handles to resize or rotate it. The original **Group** command is still available.

Set **Margin unit** in the creation dialog or in Object properties while editing a Rapid Group. The default is 3 logical units. Preferred connections use two margin units between objects or to the group boundary, and one unit to a guide. A nested group has its own margin unit. Preferred widths and heights still use the object’s preferred size. Rapid Text uses `margin-unit 3` for the current group, or `margin-unit 3 in "Nested group"` in an update. Older saved groups keep their original spacing until you set a margin unit.

**Content scale** in Object properties is the size of the group's content relative to its design size. At 100% content scale, Helix can still resize members along a chain or adjust gaps. **Connection type** offers Felix's Fixed, Preferred, Minimum, Spring, and each of the three length types combined with Spring. Double-click or double-tap a connection to toggle its spring. Omitted connections in saved groups or Rapid Text still use Helix's existing defaults.

While editing a Rapid Group, select a member to see width connections along its top and bottom edges and height connections along its left and right edges. These four strokes form the selection outline. Click or tap any connection to highlight its background and show its settings in Object properties. Use the ring near the upper-left corner or **Hide size connections** in Object properties to toggle the outline connections. On a touch screen, move two fingers together to pan, or pinch to zoom around their midpoint. **Fit drawing** recentres the canvas.

Square resize grips sit at the edge midpoints. Drag the left or right square to change a fixed, unlocked width, or the top or bottom square to change a fixed, unlocked height.

Pink traces show which edge an offset external connection reaches. A trace bends toward the nearest point on the target edge, or goes around the source when the target is close or behind it. Click or tap the trace to select the connection. While dragging an external connection, a pink curve follows the pointer to the candidate edge, guide or group boundary. A dashed line follows the pointer between drop targets.

Hover over a selected connection to another member, or tap it on a touch screen, to open **Clamp**, **Clamp Tie** and **Tie**. Clamp shows a filled diamond at the clamped end. Clamp Tie shows a double diamond at that end and a single outlined diamond at the other. Tie shows a single outlined diamond at both ends. Choose **Show links** to edit a clamp’s generated perpendicular connectors. Editing either link makes both explicit in one undoable step and preserves any tie.

Click or tap outside the Rapid Group on the canvas to exit group editing and select the group as a whole. From a nested group, click the surrounding parent area to return to that level.

To place a shape, choose it from **Insert → Shapes** and drag on the canvas to set its position and size. A drag that starts inside the Rapid Group being edited adds the shape to that group. A drag that starts outside exits group editing and adds the shape directly to the picture.

To nest groups, select a complete Rapid Group together with another object and create a Rapid Group again. Set any child rotation to zero first. Alt-click enters one level during editing and Ctrl+Alt-click selects the deepest member. **Ungroup** retains nested groups. The drawing keeps native layer order, artwork and effects. Saving a `.canvaswork` file preserves the connections in optional versioned `Rapid` fields. Older builds can display the projected artwork but may discard the connections if they save it again.

The Helix engine, Felix editor and React controls are checked in under `vendor/pannrum-rapid` for independent builds. To refresh from the sibling `pannrum-rapid` checkout, run `node scripts/sync-rapid.mjs`, then `npm run build` and `node --test tests/host/rapid*.test.mjs`. Set `PANNRUM_TEST_BROWSER` to a Chromium executable to override the Edge path.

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
