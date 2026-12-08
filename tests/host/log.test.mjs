import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHostLog } from '../../scripts/host/log.mjs';

test('host log appends safe JSONL records and rotates at one megabyte', async t => {
  const folder = path.resolve('.tmp/host-log-' + crypto.randomUUID());
  const file = path.join(folder, 'logs', 'host.log');
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, 'x'.repeat(1024 * 1024));

  const log = createHostLog(file);
  assert.equal(log.path, file);
  await log.write({ kind: 'provider-error', status: 400, message: 'Bad schema\nreason', credential: 'must not be recorded' });

  assert.equal((await fs.stat(file + '.1')).size, 1024 * 1024);
  const record = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(record.kind, 'provider-error');
  assert.equal(record.status, 400);
  assert.equal(record.message, 'Bad schema reason');
  assert.equal('credential' in record, false);
  assert.equal(typeof record.at, 'string');
});