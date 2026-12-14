import { layoutGroup } from '../../vendor/pannrum-rapid/src/rapid/groups.ts';

const cache = new WeakMap();

function hasLayouts(group) {
  return group.layouts?.length || group.items.some(item => item.group && hasLayouts(item.group));
}

function appearanceForRoot(root) {
  if (cache.has(root)) return cache.get(root);
  const overrides = new Map();
  if (hasLayouts(root.definition)) {
    function collect(result, path) {
      for (const { id, group, text, color, fontSize } of result.effective.items) {
        const next = [...path, id];
        if (group) collect(result.children[id], next);
        else if (text !== undefined || color !== undefined || fontSize !== undefined) {
          overrides.set(JSON.stringify(next), {
            ...(text !== undefined && { Caption: text }),
            ...(color !== undefined && { Color: color }),
            ...(fontSize !== undefined && { FontSize: fontSize * result.worldScale }),
          });
        }
      }
    }
    try {
      collect(layoutGroup(root.definition, root), []);
    } catch {
      // Older or damaged saved drawings still have their native artwork.
      // Opening their group for editing reports the invalid layout.
      overrides.clear();
    }
  }
  cache.set(root, overrides);
  return overrides;
}

export function rapidAppearances(layers) {
  const groups = new Map();
  for (const layer of layers) {
    if (!layer.Rapid?.root || !layer.Group) continue;
    const overrides = appearanceForRoot(layer.Rapid.root);
    if (overrides.size) groups.set(layer.Group, overrides);
  }
  return layer => {
    const override = layer.Rapid && groups.get(layer.Group)?.get(JSON.stringify(layer.Rapid.path));
    return override ? { ...layer, ...override } : layer;
  };
}
