function christmasPicture() {
  const layers = [];
  const draw = (kind, Name, X, Y, Width, Height, Color) => layers.push({ kind, Name, X, Y, Width, Height, Color });
  draw('Ellipse', 'Moon', 622, 64, 90, 90, '#FFDB92');
  draw('Ellipse', 'Snowbank', -70, 397, 950, 235, '#D9EBF0');
  draw('Rectangle', 'Trunk', 383, 363, 34, 87, '#83534A');
  draw('Triangle', 'Lower branches', 230, 182, 340, 231, '#216951');
  draw('Triangle', 'Middle branches', 267, 124, 266, 205, '#297D5B');
  draw('Triangle', 'Top branches', 306, 83, 188, 164, '#36966A');
  draw('Star', 'Tree topper', 366, 41, 68, 65, '#FFCC58');
  const ornaments = [[397, 174], [347, 220], [445, 244], [375, 283], [306, 328], [431, 345], [484, 330]];
  ornaments.forEach(([x, y], i) => draw('Ellipse', 'Ornament ' + (i + 1), x, y, 21, 21, ['#F89E62', '#E95565', '#FFE193'][i % 3]));
  for (const [x, y, w, h, wrapping, ribbon] of [
    [251, 411, 98, 71, '#BB435C', '#FBC876'], [447, 409, 105, 77, '#427F9E', '#F5B964'],
    [353, 432, 90, 63, '#E48152', '#FFF2BE']
  ]) {
    draw('Rectangle', 'Present', x, y, w, h, wrapping);
    draw('Rectangle', 'Gift ribbon', x + w / 2 - 5, y, 10, h, ribbon);
    draw('Rectangle', 'Gift ribbon', x, y + h / 3, w, 8, ribbon);
  }
  return { title: 'Christmas Tree and Presents', width: 800, height: 520, background: '#172D49',
    namedLayers: ['Landscape', 'Tree', 'Ornaments', 'Presents'],
    layers: layers.map(item => ({ ...item, layerName: /Moon|Snowbank/.test(item.Name) ? 'Landscape' :
      /Present|Gift ribbon/.test(item.Name) ? 'Presents' : /Ornament|Tree topper/.test(item.Name) ? 'Ornaments' : 'Tree' })) };
}

function weddingCake() {
  const layers = [];
  const draw = (layerName, kind, Name, X, Y, Width, Height, Color) =>
    layers.push({ layerName, kind, Name, X, Y, Width, Height, Color });
  draw('Plate', 'Ellipse', 'Plate shadow', 121, 365, 398, 48, '#DAC5CB');
  draw('Plate', 'Ellipse', 'Plate rim', 126, 350, 388, 51, '#B3949B');
  draw('Plate', 'Ellipse', 'Plate centre', 146, 350, 348, 40, '#F8E7EA');
  for (const [tier, x, y, width, height] of [['base', 170, 268, 300, 98], ['middle', 216, 174, 208, 100], ['top', 261, 88, 118, 91]]) {
    draw('Cake', 'Ellipse', 'Cake ' + tier + ' lower edge', x, y + height - 21, width, 35, '#D6B2AA');
    draw('Cake', 'Rectangle', 'Cake ' + tier + ' icing', x, y, width, height - 3, '#F5DDD0');
    draw('Cake', 'Ellipse', 'Cake ' + tier + ' top', x, y - 14, width, 31, '#FFF1E3');
    draw('Decorations', 'Rectangle', 'Ribbon on ' + tier + ' tier', x + 2, y + height - 22, width - 4, 8, '#BB7684');
    for (let i = 0; i < 5; i++) draw('Decorations', 'Ellipse', 'Pearl on ' + tier + ' tier',
      x + (i + 1) * width / 6 - 4, y + height - 39, 8, 8, '#FFF8ED');
  }
  draw('Decorations', 'Ellipse', 'Rose leaf', 296, 70, 29, 9, '#6A876E');
  draw('Decorations', 'Ellipse', 'Rose', 311, 56, 24, 23, '#C88192');
  draw('Decorations', 'Ellipse', 'Rose centre', 318, 60, 12, 10, '#AB5369');
  return { title: 'Wedding Cake', width: 640, height: 455, background: '#FFF4F6',
    namedLayers: ['Plate', 'Cake', 'Decorations'], layers };
}

function cakeLayerAssignments(message) {
  const numbers = { one: '1', two: '2', three: '3' };
  const assignments = new Map();
  for (const [, item, number] of message.toLowerCase().matchAll(/\b(plate|cake|rest)\s+(?:to|on|onto|in)\s+layer\s+(\d+|one|two|three)\b/g))
    assignments.set(item, 'Layer ' + (numbers[number] ?? number));
  return assignments;
}

export async function simulatedReply(message, callPicture) {
  const assignments = cakeLayerAssignments(message);
  if (callPicture && /\b(?:draw|create|make|generate|new)\b/i.test(message) && /\bwedding cake\b/i.test(message)) {
    const picture = weddingCake();
    if (assignments.size) {
      const roles = { Plate: 'plate', Cake: 'cake', Decorations: 'rest' };
      picture.layers = picture.layers.map(item => ({ ...item, layerName: assignments.get(roles[item.layerName]) ?? item.layerName }));
      picture.namedLayers = [...new Set(picture.layers.map(item => item.layerName))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    }
    const result = await callPicture('create_picture', picture);
    return result.content[0].text;
  }
  if (callPicture && assignments.size) {
    const view = await callPicture('inspect_picture', {});
    if (view.isError) return view.content[0].text;
    const { revision, namedLayers, layers } = JSON.parse(view.content[0].text);
    const role = item => /^plate\b/i.test(item.Name) ? 'plate' : /^cake\b/i.test(item.Name) ? 'cake' : 'rest';
    if (!layers.some(item => role(item) === 'plate') || !layers.some(item => role(item) === 'cake'))
      return 'Open the wedding cake drawing before assigning its plate, cake and decorations to layers.';
    const operations = [], existing = new Set(namedLayers.map(item => item.Name.toLowerCase()));
    for (const [part, layerName] of [...assignments].sort((a, b) => a[1].localeCompare(b[1], 'en', { numeric: true }))) {
      const matches = layers.filter(item => role(item) === part);
      if (!matches.length) continue;
      if (!existing.has(layerName.toLowerCase())) {
        const current = matches[0].layerName;
        if (matches.every(item => item.layerName === current) && layers.every(item => item.layerName !== current || role(item) === part))
          operations.push({ op: 'rename_layer', layerName: current, name: layerName });
        else operations.push({ op: 'add_layer', name: layerName });
        existing.add(layerName.toLowerCase());
      }
      operations.push({ op: 'move_objects', indices: matches.map(item => item.index), layerName });
    }
    const result = await callPicture('edit_picture', { revision, operations });
    return result.isError ? result.content[0].text : 'I assigned the wedding cake objects to the requested layers.';
  }
  if (callPicture && /\b(?:draw|create|make|generate|new)\b/i.test(message) && /\bchristmas\b/i.test(message)) {
    const result = await callPicture('create_picture', christmasPicture());
    return result.isError ? result.content[0].text : 'I opened the simulated Christmas tree scene with editable presents, ornaments and snow.';
  }
  const color = /\bbackground\b[^#]*(#[0-9a-f]{6})\b/i.exec(message)?.[1];
  if (callPicture && color) {
    const view = await callPicture('inspect_picture', {});
    if (view.isError) return view.content[0].text;
    const { revision } = JSON.parse(view.content[0].text);
    const result = await callPicture('edit_picture', { revision, operations: [{ op: 'background', color }] });
    return result.isError ? result.content[0].text : 'I changed the active picture’s background to ' + color + '.';
  }
  if (callPicture && /^(?:open|show)(?: the)? (?:plugin|canvas workshop)[.!]?$/i.test(message)) {
    const result = await callPicture('inspect_picture', {});
    return result.isError ? result.content[0].text : 'Canvas Workshop is open.';
  }
  return 'This is a simulated reply. Try “@pannrum canvas-workshop create a wedding cake”, “@pannrum canvas-workshop create a Christmas tree”, or ask to change the background colour. Connect a model for other drawings.';
}
