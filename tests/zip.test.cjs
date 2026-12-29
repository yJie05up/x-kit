const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const createZip = require('../src/zip.cjs');
const createCore = require('../src/core.cjs');

const Zip = createZip();
const Core = createCore();

test('crc32 matches IEEE 802.3 standard vector and empty input', () => {
  assert.equal(Zip.crc32(new Uint8Array(0)), 0x00000000);
  const sample = new TextEncoder().encode('123456789');
  assert.equal(Zip.crc32(sample), 0xcbf43926);
});

test('empty archive produces valid 22-byte EOCD and parses back to []', () => {
  const archive = Zip.createStoreZip().toUint8Array();
  assert.equal(archive.byteLength, 22);
  const dv = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  assert.equal(dv.getUint32(0, true), 0x06054b50);
  assert.equal(dv.getUint16(8, true), 0);
  assert.equal(dv.getUint16(10, true), 0);
  assert.equal(dv.getUint32(12, true), 0);
  assert.equal(dv.getUint32(16, true), 0);
  assert.deepEqual(Zip.parseStoreZip(archive), []);
});

test('single and multiple binary entries preserve exact bytes, headers, and CRC-32', () => {
  const fixedTime = Date.UTC(2026, 11, 29, 9, 41, 0);
  const builder = Zip.createStoreZip({ now: () => fixedTime });

  const binA = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
  const binB = new Uint8Array(2048);
  for (let i = 0; i < binB.length; i++) binB[i] = (i * 37 + 13) & 0xff;

  builder.add('a.bin', binA);
  builder.add('nested/b.bin', binB);
  const archive = builder.toUint8Array();

  // Verify Local File Header signature, version 2.0, UTF-8 flag, and STORE method 0.
  const dv = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  assert.equal(dv.getUint16(4, true), 20);
  assert.equal(dv.getUint16(6, true), 0x0800);
  assert.equal(dv.getUint16(8, true), 0);

  // Verify Central Directory signature immediately after first and second local entries.
  const cdOffset = 30 + 5 + binA.length + 30 + 12 + binB.length;
  assert.equal(dv.getUint32(cdOffset, true), 0x02014b50);
  assert.equal(dv.getUint16(cdOffset + 4, true), 20);
  assert.equal(dv.getUint16(cdOffset + 6, true), 20);
  assert.equal(dv.getUint16(cdOffset + 8, true), 0x0800);
  assert.equal(dv.getUint16(cdOffset + 10, true), 0);

  const parsed = Zip.parseStoreZip(archive);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'a.bin');
  assert.equal(parsed[0].size, binA.length);
  assert.equal(parsed[0].crc32, Zip.crc32(binA));
  assert.deepEqual(parsed[0].bytes, binA);

  assert.equal(parsed[1].name, 'nested/b.bin');
  assert.equal(parsed[1].size, binB.length);
  assert.equal(parsed[1].crc32, Zip.crc32(binB));
  assert.deepEqual(parsed[1].bytes, binB);
});

test('UTF-8 CJK and emoji filenames set bit flag 0x0800 and round-trip intact', () => {
  const names = [
    'X_【作者】(@handle)_1.mp4',
    '中文目录/写真_🌸_02.jpg',
  ];
  const payload1 = new TextEncoder().encode('video-bytes');
  const payload2 = new TextEncoder().encode('photo-bytes');

  const archive = Zip.createStoreZip()
    .add(names[0], payload1)
    .add(names[1], payload2)
    .toUint8Array();

  const dv = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  assert.equal(dv.getUint16(6, true) & 0x0800, 0x0800);

  const parsed = Zip.parseStoreZip(archive);
  assert.deepEqual(parsed.map((e) => e.name), names);
  assert.deepEqual(parsed[0].bytes, payload1);
  assert.deepEqual(parsed[1].bytes, payload2);
});

test('duplicate-safe names integrate cleanly with Core.uniqueNames', () => {
  const requested = ['clip.mp4', 'CLIP.mp4', 'clip.mp4', 'photo.jpg'];
  const unique = Core.uniqueNames(requested);
  assert.deepEqual(unique, ['clip.mp4', 'CLIP (1).mp4', 'clip (2).mp4', 'photo.jpg']);

  const builder = Zip.createStoreZip();
  unique.forEach((name, i) => builder.add(name, new Uint8Array([i + 10])));
  const parsed = Zip.parseStoreZip(builder.toUint8Array());
  assert.deepEqual(parsed.map((e) => e.name), unique);
  assert.deepEqual(parsed.map((e) => Array.from(e.bytes)), [[10], [11], [12], [13]]);
});

test('accepts ArrayBuffer, Int16Array slice, and snapshots Uint8Array against later mutation', () => {
  const ab = new ArrayBuffer(4);
  new Uint8Array(ab).set([9, 8, 7, 6]);

  const backing = new Int16Array([0x0102, 0x0304, 0x0506, 0x0708]);
  const slice = backing.subarray(1, 3);
  const expectedSliceBytes = new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength).slice();

  const mutable = new Uint8Array([1, 2, 3]);
  const builder = Zip.createStoreZip()
    .add('from-ab.bin', ab)
    .add('from-int16.bin', slice)
    .add('from-u8.bin', mutable);

  mutable[0] = 99;
  const parsed = Zip.parseStoreZip(builder.toUint8Array());
  assert.deepEqual(Array.from(parsed[0].bytes), [9, 8, 7, 6]);
  assert.deepEqual(parsed[1].bytes, expectedSliceBytes);
  assert.deepEqual(Array.from(parsed[2].bytes), [1, 2, 3]);
});

test('toBlob returns application/zip Blob matching raw bytes', async () => {
  const payload = new TextEncoder().encode('hello zip blob');
  const builder = Zip.createStoreZip().add('hello.txt', payload);
  const blob = builder.toBlob();
  assert.equal(blob.type, 'application/zip');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const parsed = Zip.parseStoreZip(bytes);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, 'hello.txt');
  assert.deepEqual(parsed[0].bytes, payload);
});

test('rejects invalid entry names, null bytes, invalid data, and >65535 entries', () => {
  const builder = Zip.createStoreZip();
  assert.throws(() => builder.add('', new Uint8Array(0)), /non-empty string/);
  assert.throws(() => builder.add(null, new Uint8Array(0)), /non-empty string/);
  assert.throws(() => builder.add(123, new Uint8Array(0)), /non-empty string/);
  assert.throws(() => builder.add('bad\0name.txt', new Uint8Array(0)), /null bytes/);
  assert.throws(() => builder.add('huge.txt', 'not-bytes'), TypeError);
  assert.throws(() => builder.add('a'.repeat(65536), new Uint8Array(0)), /65535/);

  const empty = new Uint8Array(0);
  for (let i = 0; i < 65535; i++) {
    builder.add(String(i), empty);
  }
  assert.throws(() => builder.add('overflow', empty), /65535/);
});

test('parseStoreZip rejects corrupted bytes, truncation, bad signatures, and non-STORE method', () => {
  const base = Zip.createStoreZip().add('file.bin', new Uint8Array([10, 20, 30, 40])).toUint8Array();

  // Corrupted payload byte triggers CRC-32 error.
  const flippedPayload = base.slice();
  flippedPayload[30 + 'file.bin'.length + 1] ^= 0xff;
  assert.throws(() => Zip.parseStoreZip(flippedPayload), /CRC-32 mismatch/);

  // Truncated archive.
  assert.throws(() => Zip.parseStoreZip(base.subarray(0, 10)), /shorter than EOCD/);

  // Bad EOCD signature.
  const badEocd = base.slice();
  badEocd[badEocd.length - 22] ^= 0x01;
  assert.throws(() => Zip.parseStoreZip(badEocd), /end of central directory/);

  // Bad Local File Header signature.
  const badLfh = base.slice();
  badLfh[0] ^= 0x01;
  assert.throws(() => Zip.parseStoreZip(badLfh), /local file header signature/);

  // Bad Central Directory signature.
  const cdOffset = 30 + 'file.bin'.length + 4;
  const badCdh = base.slice();
  badCdh[cdOffset] ^= 0x01;
  assert.throws(() => Zip.parseStoreZip(badCdh), /central directory signature/);

  // Unsupported compression method (8 = DEFLATE).
  const badMethod = base.slice();
  const dv = new DataView(badMethod.buffer);
  dv.setUint16(8, 8, true);
  dv.setUint16(cdOffset + 10, 8, true);
  assert.throws(() => Zip.parseStoreZip(badMethod), /compression method 8/);
});

test('src/zip.cjs matches tools/build.mjs module strip contract with zero dynamic eval, require, or external URLs', () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'src', 'zip.cjs'), 'utf8');
  const stripped = raw.replace(/^module\.exports\s*=.*;\s*$/m, '');
  assert.notEqual(stripped, raw, 'expected module.exports line matching build.mjs regex');
  assert.doesNotMatch(raw, /\beval\s*\(|\bnew\s+Function\s*\(|\brequire\s*\(|https?:\/\//);
});
