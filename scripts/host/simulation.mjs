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
  return { title: 'Christmas Tree and Presents', width: 800, height: 520, background: '#172D49', layers };
}

export async function simulatedReply(message, callPicture) {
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
  return 'This is a simulated reply. Try “@pannrum canvasworkshop create a Christmas tree scene” or “@pannrum canvasworkshop change the background to #263755”. Connect OpenAI for other prompts.';
}
