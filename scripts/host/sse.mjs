export async function readStream(response, onEvent) {
  const decoder = new TextDecoder(); let buffer = '';
  const frame = text => {
    const data = text.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (data && data !== '[DONE]') onEvent(JSON.parse(data));
  };
  for await (const chunk of response.body) {
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n');
    let end; while ((end = buffer.indexOf('\n\n')) >= 0) { frame(buffer.slice(0, end)); buffer = buffer.slice(end + 2); }
  }
  buffer += decoder.decode(); if (buffer.trim()) frame(buffer);
}
