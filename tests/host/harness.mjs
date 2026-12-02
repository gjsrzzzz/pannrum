import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
export async function harness(t, environment = {}, data = path.resolve('.tmp/host-' + crypto.randomUUID())) {
  await fs.mkdir(data, { recursive: true });
  const env = { ...process.env, HOME: data, USERPROFILE: data, OPENAI_API_KEY: '', AZURE_OPENAI_API_KEY: '', ...environment };
  const child = spawn(process.execPath, ['src-tauri/resources/host.cjs', '--data', data, '--public', 'src-tauri/resources/host-public', '--plugins', 'src-tauri/resources/plugins', '--parent'], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = ''; child.stderr.on('data', b => errors += b);
  const launch = await new Promise((resolve, reject) => { let text = ''; const timer = setTimeout(() => reject(Error('Host startup timeout: ' + errors)), 30000); child.stdout.on('data', b => { text += b; if (text.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(text.split('\n')[0])); } }); child.on('error', reject); child.on('exit', code => { clearTimeout(timer); reject(Error('Host exited ' + code + ': ' + errors)); }); });
  const url = new URL(launch.url), origin = url.origin, token = url.pathname.split('/').at(-1);
  t.after(async () => { if (child.exitCode !== null || child.signalCode !== null) return; child.stdin.end(); await Promise.race([new Promise(r => child.once('exit', r)), new Promise(r => setTimeout(r, 3000))]); if (child.exitCode === null) child.kill(); });
  const call = async (route, body) => {
    const response = await fetch(origin + route, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text(); let value; try { value = JSON.parse(text); } catch { value = text; } return { response, value };
  };
  const tool = async (name, args = {}) => { const { response, value } = await call('/api/host/tool', { id: 'canvas-workshop', name, arguments: args }); if (!response.ok || value.isError) throw Error(JSON.stringify(value)); return value._meta?.view ?? JSON.parse(value.content[0].text); };
  return { data, origin, token, launch, call, tool, child };
}
