import path from 'node:path';
import fs from 'node:fs/promises';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
export async function readOpenAIKey(home = homedir()) {
  const raw = await fs.readFile(path.join(home, '.pannrum'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '{}';
    throw Error('Could not read the .pannrum configuration.');
  });
  let config;
  try { config = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw Error('The .pannrum configuration must be valid JSON.'); }
  return config?.openaiApiKeyDpapi ? protectCredential(config.openaiApiKeyDpapi, true) : undefined;
}
export async function protectCredential(value, decrypt = false) {
  if (process.platform !== 'win32') throw Error('Saved credentials require Windows credential protection. Environment credentials remain available.');
  const code = decrypt ? "$s = ConvertTo-SecureString $env:LOCAL_HOST_CREDENTIAL; (New-Object System.Management.Automation.PSCredential('user', $s)).GetNetworkCredential().Password" : 'ConvertTo-SecureString $env:LOCAL_HOST_CREDENTIAL -AsPlainText -Force | ConvertFrom-SecureString';
  const env = { ...process.env, LOCAL_HOST_CREDENTIAL: value };
  for (const name of Object.keys(env)) if (name.toLowerCase() === 'psmodulepath') delete env[name];
  const result = await execute(path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; " + code], { windowsHide: true, env }).catch(() => { throw Error('Windows credential protection failed.'); });
  return result.stdout.trim();
}
