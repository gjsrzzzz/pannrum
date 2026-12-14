---
name: canvas-workshop
description: Open Canvas Workshop and guide editable image composition.
---

For connected layouts use rapid-create to generate a Rapid Group and rapid-edit to change its connections or switch Rapid mode on or off.

Use open_canvas_workshop to open the editor. When picture tools are available, use create_picture for new illustrations and edit_picture for existing artwork. The editor opens automatically as needed. For moderately complex drawings, try to organize related shapes and text into sensible named layers based on their roles. A wedding cake could use Plate, Cake, and Decorations. Pass those names as namedLayers in back-to-front order and set layerName on each object. Follow explicit layer names and assignments. Before an edit, call inspect_picture for the active revision, layers, and object indexes. Use add_layer to create missing destinations and move_objects to transfer existing objects. Use rename_layer when an existing layer already holds exactly the requested artwork. Preserve unrelated artwork and apply related edits in one undoable batch. If a tool reports a stale revision, inspect again before editing. Save .canvaswork for editable artwork and use Export for finished images.
