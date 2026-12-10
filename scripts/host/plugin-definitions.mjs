const namespace = 'io.pannrum.plugins';
const pluginId = /^[a-z][a-z0-9-]{1,60}$/;
const toolName = /^[a-zA-Z_][\w-]{0,63}$/;

export function pluginDefinitions(manifest) {
  const metadata = manifest._meta?.[namespace];
  if (metadata === undefined) return [];
  const { schemaVersion, definitions } = metadata ?? {};
  if (schemaVersion !== 1 || !Array.isArray(definitions) || definitions.length < 1 || definitions.length > 16) {
    throw Error('Invalid bundle plugin definitions.');
  }
  const ids = new Set();
  for (const definition of definitions) {
    const { id, displayName, description, openTool, toolPrefix, tools = [], codeModeRequired, turnLifecycle } = definition ?? {};
    if (typeof id !== 'string' || !pluginId.test(id) || ids.has(id) || typeof displayName !== 'string' || !displayName.trim() || displayName.length > 100 ||
        typeof description !== 'string' || !description.trim() || description.length > 500 || typeof openTool !== 'string' || !toolName.test(openTool) ||
        typeof toolPrefix !== 'string' || !/^[a-z][a-z0-9_]{1,58}_$/.test(toolPrefix) ||
        !Array.isArray(tools) || tools.length > 48 || tools.some(name => typeof name !== 'string' || !toolName.test(name)) ||
        (codeModeRequired !== undefined && typeof codeModeRequired !== 'boolean')) throw Error('Invalid definition of an installable plugin.');
    if (!isPluginTool(definition, openTool)) throw Error('The app opener must belong to its plugin definition.');
    if (turnLifecycle !== undefined) {
      const { begin, complete } = turnLifecycle ?? {};
      if (typeof begin !== 'string' || typeof complete !== 'string' || new Set([begin, complete, openTool]).size !== 3 ||
          ![begin, complete].every(name => toolName.test(name) && isPluginTool(definition, name))) throw Error('Invalid Code Mode turn tools.');
    }
    ids.add(id);
  }
  return definitions;
}

export function isPluginTool(definition, name) {
  return name.startsWith(definition.toolPrefix) || definition.tools?.includes(name) === true;
}
