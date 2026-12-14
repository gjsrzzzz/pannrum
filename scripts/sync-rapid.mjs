// Keep the checked-in Workshop dependency usable in a standalone Pannrum checkout.
import { cp, mkdir } from 'node:fs/promises';
const source = new URL('../../pannrum-rapid/', import.meta.url);
const dest = new URL('../vendor/pannrum-rapid/', import.meta.url);
await mkdir(dest, { recursive: true });
await Promise.all(
  ['src', 'ui'].map((folder) => cp(new URL(folder, source), new URL(folder, dest), { recursive: true })),
);
