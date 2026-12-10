const mentionPattern = /(^|\s)@[ \t]*pannrum(?=\s|$)|^pannrum(?=[ \t]+canvas[ -]?workshop(?![\w-]))/i;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findPluginCommand(message, listPlugins) {
  if (typeof message !== 'string') return;
  const mention = mentionPattern.exec(message);
  if (!mention) {
    let plugins;
    for (const match of message.matchAll(/(^|\s)@[ \t]*([a-z][a-z0-9-]*)(?=\s|$)/gi)) {
      const name = match[2].toLowerCase();
      plugins ??= listPlugins();
      const plugin = plugins.find(candidate => candidate.id.toLowerCase() === name || candidate.id.replaceAll('-', '').toLowerCase() === name);
      if (!plugin) continue;
      const prompt = (message.slice(0, match.index + match[1].length) + message.slice(match.index + match[0].length).trimStart()).trim();
      return { plugin, prompt: prompt || 'Open the plugin.' };
    }
    return;
  }
  const rest = message.slice(mention.index + mention[0].length).trimStart();
  let plugin, length = 0;
  for (const candidate of listPlugins()) {
    const aliases = [candidate.id, candidate.name, candidate.id.replaceAll('-', '')];
    if (candidate.id === 'canvas-workshop') aliases.push('canasworkshop');
    for (const alias of aliases) {
      const pattern = alias.trim().split(/\s+/).map(escape).join('\\s+');
      const found = new RegExp('^' + pattern + '(?![\\w-])', 'i').exec(rest);
      if (found && found[0].length > length) { plugin = candidate; length = found[0].length; }
    }
  }
  const prompt = (message.slice(0, mention.index + (mention[1]?.length ?? 0)) + rest.slice(length).trimStart()).trim();
  return { plugin, prompt: prompt || 'Open the plugin.' };
}
