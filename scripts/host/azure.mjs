import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const azureHost = /^[a-z0-9][a-z0-9-]*\.(?:openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export function azureEndpoint(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('Enter a Microsoft Foundry or Azure OpenAI HTTPS URL.'); }
  if (url.protocol !== 'https:' || !azureHost.test(url.hostname) || url.port || url.username || url.password || url.hash)
    throw Error('Azure CLI sign-in requires a Microsoft Foundry or Azure OpenAI HTTPS URL.');
  const route = /^((?:\/api\/projects\/[\w.-]+)?)(?:\/openai\/v1(?:\/responses)?)?\/?$/i.exec(url.pathname);
  if (!route || (route[1] && !url.hostname.endsWith('.services.ai.azure.com')))
    throw Error('Enter a Foundry resource, project, or OpenAI v1 Responses URL.');
  url.pathname = route[1] + '/openai/v1/responses';
  return url;
}

export function subscriptionId(value) {
  if (typeof value !== 'string' || !uuid.test(value)) throw Error('Choose a valid Azure subscription.');
  return value;
}

async function runAzure(args) {
  const options = { windowsHide: true, timeout: 30000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8',
    env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(OPENAI_API_KEY|AZURE_OPENAI_API_KEY)$/i.test(key))) };
  args = [...args, '--only-show-errors', '--output', 'json'];
  let file = 'az';
  if (process.platform === 'win32') {
    const system = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32');
    const found = await execute(path.join(system, 'where.exe'), ['$PATH:az.exe', '$PATH:az.cmd'], options).catch(error => error);
    file = found.stdout?.split(/\r?\n/).map(line => line.trim()).find(line => /\.(exe|cmd)$/i.test(line) && path.isAbsolute(line));
    if (!file) throw Error('Azure CLI was not found. Install it, then restart Pannrum.');
    if (/\.cmd$/i.test(file)) {
      // The MSI launcher is a batch file. Quote the command path and every argument for cmd.
      if (/[%"\r\n]/.test(file) || args.some(arg => !/^[\w./:()-]+$/.test(arg))) throw Error('Unsupported Azure CLI command argument.');
      const command = '"' + [file, ...args].map(arg => '"' + arg + '"').join(' ') + '"';
      file = path.join(system, 'cmd.exe');
      args = ['/d', '/q', '/v:off', '/s', '/c', command];
      options.windowsVerbatimArguments = true;
    }
  }
  let result;
  try { result = await execute(file, args, options); }
  catch (error) {
    if (error.code === 'ENOENT') throw Error('Azure CLI was not found. Install it, then restart Pannrum.');
    if (/az login|AADSTS|interaction_required|no subscriptions found/i.test(error.stderr ?? ''))
      throw Error('Sign in with az login in your terminal and try again.');
    if (error.killed) throw Error('Azure CLI took too long to respond. Try again.');
    throw Error('Azure CLI could not complete the request. Check your signed-in account and its Azure permissions.');
  }
  try { return JSON.parse(result.stdout); }
  catch { throw Error('Azure CLI returned an unreadable response.'); }
}

export class AzureFoundry {
  constructor(run = runAzure) { this.run = run; }
  async subscriptions() {
    const accounts = await this.run(['account', 'list']);
    return accounts.filter(account => account.state === 'Enabled' && account.cloudName === 'AzureCloud' && uuid.test(account.id))
      .map(({ id, name, isDefault }) => ({ id, name, isDefault }));
  }
  async resources(subscription) {
    const accounts = await this.run(['cognitiveservices', 'account', 'list', '--subscription', subscriptionId(subscription)]);
    return accounts.flatMap(account => {
      if (!['AIServices', 'OpenAI'].includes(account.kind)) return [];
      const group = account.resourceGroup ?? /\/resourceGroups\/([^/]+)/i.exec(account.id ?? '')?.[1];
      if (!group || !account.name) return [];
      const properties = account.properties ?? {};
      const urls = [properties.endpoint, ...Object.values(properties.endpoints ?? {})];
      // Prefer the OpenAI v1 host when ARM returns both the legacy gateway and Foundry host.
      const endpoints = urls.flatMap(value => { try { return [azureEndpoint(value)]; } catch { return []; } });
      const endpoint = endpoints.find(url => url.hostname.endsWith('.openai.azure.com')) ??
        endpoints.find(url => url.hostname.endsWith('.services.ai.azure.com')) ?? endpoints[0];
      return endpoint ? [{ name: account.name, group, location: account.location, endpoint: endpoint.href }] : [];
    });
  }
  async deployments(subscription, group, name) {
    if (typeof group !== 'string' || !/^[\w.()-]{1,90}$/.test(group) || group.startsWith('-') ||
      typeof name !== 'string' || !/^[\w][\w-]{0,63}$/.test(name)) throw Error('Choose a valid Foundry resource.');
    const deployments = await this.run(['cognitiveservices', 'account', 'deployment', 'list',
      '--subscription', subscriptionId(subscription), '--resource-group', group, '--name', name]);
    return deployments.filter(item => item.name && item.properties?.provisioningState === 'Succeeded')
      .map(item => ({ name: item.name, model: item.properties.model?.name }));
  }
  async token(endpoint, subscription, alternate = false) {
    const host = azureEndpoint(endpoint).hostname;
    const foundry = host.endsWith('.services.ai.azure.com');
    const resource = foundry !== alternate ? 'https://ai.azure.com' : 'https://cognitiveservices.azure.com';
    const args = ['account', 'get-access-token', '--resource', resource, '--query', 'accessToken'];
    if (subscription) args.push('--subscription', subscriptionId(subscription));
    const token = await this.run(args);
    if (typeof token !== 'string' || !/^[a-zA-Z0-9._~+/=-]+$/.test(token)) throw Error('Azure CLI did not return an access token.');
    return token;
  }
}
