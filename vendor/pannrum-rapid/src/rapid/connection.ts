import type { Link, Side } from '../helix/model.ts';

const sides = new Map<string, Side>([
  ['l', 'left'],
  ['r', 'right'],
  ['t', 'top'],
  ['b', 'bottom'],
  ['left', 'left'],
  ['right', 'right'],
  ['top', 'top'],
  ['bottom', 'bottom'],
]);
const identifier = /^#?[\p{L}_][\p{L}\p{N}_.-]*$/u;
const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const lengthFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 });
type AttachmentMode = 'none' | 'clamp' | 'clamp-tie' | 'tie';

export function attachmentMode(link?: Link): AttachmentMode {
  if (link?.clamp) return link.tie ? 'clamp-tie' : 'clamp';
  return link?.tie ? 'tie' : 'none';
}

export function setAttachment(link: Link, mode: AttachmentMode): Link {
  const next = { ...link };
  if (mode === 'clamp' || mode === 'clamp-tie') next.clamp = true;
  else delete next.clamp;
  if (mode === 'tie' || mode === 'clamp-tie') next.tie = true;
  else delete next.tie;
  return next;
}

export function formatLength(value: number): string {
  const text = lengthFormat.format(value);
  return text === '-0' ? '0' : text;
}

function decimal(value: string) {
  if (!number.test(value) || !Number.isFinite(Number(value))) throw new Error('Invalid number ' + value);
  return Number(value);
}

/** One legacy-style slot, independent of the owning element and host. */
export function parseConnection(text: string): Link {
  const link: Link = {};
  const seen = new Set<string>();
  let fixed = false;
  function once(key: string) {
    if (seen.has(key)) throw new Error('Duplicate ' + key + ' in ' + text);
    seen.add(key);
  }
  for (const part of text.split(',')) {
    const pair = part.split('=').map((p) => p.trim());
    const key = pair[0]!.toLowerCase(),
      value = pair[1];
    if (!key || pair.length > 2 || value === '') throw new Error('Invalid property ' + part);
    if (key === 't' || key === 'target') {
      once('target');
      const [target, side, ...extra] = (value ?? '').split(':').map((p) => p.trim());
      if (!target || !identifier.test(target) || extra.length) throw new Error('Invalid target ' + part);
      link.to = target;
      if (side !== undefined) {
        const edge = sides.get(side.toLowerCase());
        if (!edge) throw new Error('Invalid target side ' + side);
        link.edge = edge;
      }
    } else if (key === 'draglock' || key === 'd') {
      once('lock');
      if (value !== undefined && !/^(true|false)$/i.test(value)) throw new Error('Invalid lock ' + part);
      link.locked = value?.toLowerCase() !== 'false';
    } else if (key === 'flexibility' || key === 'flex' || key === 'f') {
      once('flexibility');
      const weight = decimal(value ?? '');
      if (weight <= 0) throw new Error('Invalid flexibility ' + part);
      link.spring = weight;
    } else if (key === 'length' || key === 'l' || (value === undefined && number.test(key))) {
      once('length');
      link.basis = decimal(value ?? key);
    } else if (key === 'preferredlength') {
      once('preferredLength');
      link.preferredLength = decimal(value ?? '');
    } else if (key === 'tie' || key === 'clamp') {
      once(key);
      if (value !== undefined) throw new Error('Unexpected value ' + part);
      link[key] = true;
    } else {
      const token =
        key === 'constraint' || key === 'c' ? value?.toLowerCase() : value === undefined ? key : undefined;
      if (!token) throw new Error('Invalid constraint ' + part);
      const basis = token.replace(/^spring(?:and)?/, '');
      if (token.startsWith('spring')) {
        once('spring');
        link.spring ??= 1;
        if (token === 'spring') continue;
      }
      once('basis');
      if (basis === 'fixed') fixed = true;
      else if (basis === 'zero') {
        once('length');
        fixed = true;
        link.basis = 0;
      } else if (basis === 'preferred' || basis === 'minimum') link.basis = basis;
      else throw new Error('Unknown constraint ' + part);
    }
  }
  if (!fixed && seen.has('length') && seen.has('basis')) throw new Error('Incompatible basis and length');
  if (fixed) link.basis ??= 0;
  if (link.preferredLength !== undefined && (link.basis !== 'preferred' || link.to !== undefined))
    throw new Error('Preferred length needs a preferred boundary connection');
  return link;
}

export function formatConnection(link: Link, numberText: (value: number, positive?: boolean) => string = String): string {
  const parts: string[] = [];
  if (link.basis !== undefined) parts.push(typeof link.basis === 'number' ? numberText(link.basis) : link.basis);
  if (link.preferredLength !== undefined) parts.push('preferredLength=' + numberText(link.preferredLength));
  if (link.spring !== undefined) {
    parts.push('spring');
    const weight = numberText(link.spring, true);
    if (weight !== '1') parts.push('flex=' + weight);
  }
  if (link.to !== undefined) {
    if (!identifier.test(link.to)) throw new Error('Unsupported target name ' + link.to);
    parts.push('t=' + link.to + (link.edge ? ':' + link.edge : ''));
  } else if (link.edge) throw new Error('Target edge without target');
  if (link.clamp) parts.push('clamp');
  if (link.tie) parts.push('tie');
  if (link.locked !== undefined) parts.push('draglock=' + link.locked);
  return parts.join(',') || 'zero';
}
