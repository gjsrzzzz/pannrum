import test from 'node:test';
import assert from 'node:assert/strict';
import { SafeZip } from '../../src/portable/zip.ts';

test('plugin archives can read a standard DEFLATE entry', () => {
  // A ZIP written with Python's zipfile, containing one compressed text file.
  const fixture = 'UEsDBBQAAAAIAAAAIQA33LUgLAAAACoAAAALAAAAZXhhbXBsZS50eHRzVEjOzy0oSi0uTk1RcE7MK0ssVgjPL8ouzsgvUEgqzUvJSVVIzSspqtQDAFBLAQIUABQAAAAIAAAAIQA33LUgLAAAACoAAAALAAAAAAAAAAAAAACAAQAAAABleGFtcGxlLnR4dFBLBQYAAAAAAQABADkAAABVAAAAAAA=';
  const archive = new SafeZip(Buffer.from(fixture, 'base64'));
  assert.equal(archive.entries[0].method, 8);
  assert.equal(new TextDecoder().decode(archive.read('example.txt')), 'A compressed Canvas Workshop bundle entry.');
});
