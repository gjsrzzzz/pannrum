---
name: rapid-create
description: Create editable Rapid Groups in Canvas Workshop using readable Rapid Text or compact connections for linked shapes, labels and responsive layouts.
---

Use this for a new connected group. For an existing group use rapid-edit. If the user asks for text only or drawing tools are unavailable, return a single pasteable block for **Arrange → Rapid Text**. Omit Markdown fences from tool arguments.

1. Choose a group size and short, unique, case-sensitive member IDs. Declare objects back to front. Place the first object relative to the parent. Connect each other object to a sibling where the relationship should survive movement. Check that dimensions and gaps fit.
2. For a new picture call `create_picture` with `rapidText`. For insertion into existing artwork, first `inspect_picture`, then `edit_picture` with its revision and an operation like `{"op":"rapid_text","x":60,"y":40,"text":"..."}`. Omit `index`. Insertion uses the active layer and defaults to (0,0).
3. When available, inspect the result to verify the group, links and positions. Correct a reported line before retrying. Do not duplicate a group that was already created.

Leave new connections unlocked. Add `draglock` only to a connection the user explicitly asks to protect from changes while dragging. A fixed gap or size uses a fixed length by itself.

```json
{"title":"Badge","width":400,"height":120,"background":"#FFF8ED","rapidText":"group Badge\nsize 400 x 120\nellipse avatar 80 x 80 #336677\ntext name \"Alex\" 230 x 48 #142E32 28\navatar.left = 20\navatar.top = 20\nname.left -> avatar.right + 16\nname.top -> avatar.top + 12"}
```

Write one statement per line. Begin with `group ID` and `size W x H`. Use 2–250 objects, with dimensions 1–8192 and six-digit hex colours. Use `rectangle ID W x H #RRGGBB` or replace rectangle with ellipse, triangle, star, arrow, diamond, callout, banner, hexagon, chevron, trapezoid or pentagon. For text use `text ID "Caption" W x H #RRGGBB 24`. Quote captions as JSON strings. Avoid reserved IDs `parent`, `#...` and slashes.

- `label.left -> icon.right + 12` and `label.left = 12,t=icon:right` are equivalent. Use one per slot. Keep both sides on the same axis.
- `label.top = 16` insets from the parent. For a stretchable label, connect left and right, then set `label.width = spring` to replace its fixed width.
- To share Preferred spacing across a group, write `margin-unit 3` and use `label.top = preferred` or `label.left -> icon.right preferred`. Preferred gaps use two margin units to a border or another object, and one to a guide.
- Create flat groups of shapes and text. Use Workshop for nesting or image assets. Keep the editable picture when the user wants to retain connections.

For a responsive version of the badge, append these two lines. In a 400-unit group the name starts at 116 and occupies 266 units, leaving an 18-unit right inset.

```text
name.right = 18
name.width = spring
```

To reuse an existing design, the user can select a simple group and copy **Arrange → Rapid Text → Group source**. Keep the original member IDs when adapting its connections.
