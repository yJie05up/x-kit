/* X Kit — Native PKWARE STORE-mode ZIP builder & reader (MIT, Copyright (c) 2026 yJie05up). */
function createZip() {
  'use strict';

  const LFH_SIG = 0x04034b50;
  const CDH_SIG = 0x02014b50;
  const EOCD_SIG = 0x06054b50;
  const ZIP_VERSION = 20;
  const FLAG_UTF8 = 0x0800;
  const METHOD_STORE = 0;
  const MAX_ENTRIES = 65535;
  const MAX_NAME_BYTES = 65535;
  const MAX_COMMENT_SEARCH = 65535;
  const MAX_UINT32 = 0xffffffff;
  const LFH_FIXED_SIZE = 30;
  const CDH_FIXED_SIZE = 46;
  const EOCD_SIZE = 22;

  const encoder = new TextEncoder();
  const utf8Fatal = new TextDecoder('utf-8', { fatal: true });
  const utf8Loose = new TextDecoder('utf-8');

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let val = i;
    for (let bit = 0; bit < 8; bit++) {
      val = (val & 1) ? (0xedb88320 ^ (val >>> 1)) : (val >>> 1);
    }
    crcTable[i] = val >>> 0;
  }

  function viewAsUint8(input) {
    if (input instanceof Uint8Array) {
      return input;
    }
    if (input instanceof ArrayBuffer || Object.prototype.toString.call(input) === '[object ArrayBuffer]') {
      return new Uint8Array(input);
    }
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    throw new TypeError('ZIP data must be a Uint8Array, ArrayBuffer, or ArrayBufferView');
  }

  function crc32(input) {
    const bytes = viewAsUint8(input);
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function encodeDosDateTime(timestampMs) {
    const date = new Date(Number.isFinite(timestampMs) ? timestampMs : Date.now());
    const year = date.getFullYear();
    if (year < 1980) {
      return { time: 0, date: (1 << 5) | 1 };
    }
    const clampedYear = Math.min(year, 2107);
    const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >>> 1);
    const dosDate = ((clampedYear - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time: dosTime & 0xffff, date: dosDate & 0xffff };
  }

  function createStoreZip(options = {}) {
    const nowFn = typeof options.now === 'function' ? options.now : Date.now;
    const entries = [];

    function add(name, data) {
      if (typeof name !== 'string' || !name.length) {
        throw new Error('ZIP entry name must be a non-empty string');
      }
      if (name.includes('\0')) {
        throw new Error('ZIP entry name must not contain null bytes');
      }
      if (entries.length >= MAX_ENTRIES) {
        throw new RangeError(`ZIP archive cannot exceed ${MAX_ENTRIES} entries`);
      }

      const nameBytes = encoder.encode(name);
      if (nameBytes.length > MAX_NAME_BYTES) {
        throw new RangeError(`ZIP entry name exceeds ${MAX_NAME_BYTES} UTF-8 bytes`);
      }

      const src = viewAsUint8(data);
      if (src.byteLength > MAX_UINT32) {
        throw new RangeError('ZIP entry payload exceeds 4 GiB ZIP32 limit');
      }

      const bytes = src.slice();
      const stamp = encodeDosDateTime(nowFn());
      entries.push({
        nameBytes,
        bytes,
        crc: crc32(bytes),
        dosTime: stamp.time,
        dosDate: stamp.date,
      });
      return api;
    }

    function toUint8Array() {
      let localSectionSize = 0;
      let centralDirSize = 0;

      for (const entry of entries) {
        const entryLocal = LFH_FIXED_SIZE + entry.nameBytes.length + entry.bytes.length;
        const entryCentral = CDH_FIXED_SIZE + entry.nameBytes.length;
        if (localSectionSize > MAX_UINT32 - entryLocal) {
          throw new RangeError('ZIP archive exceeds 4 GiB ZIP32 offset limit');
        }
        localSectionSize += entryLocal;
        centralDirSize += entryCentral;
      }

      const totalSize = localSectionSize + centralDirSize + EOCD_SIZE;
      const out = new Uint8Array(totalSize);
      const dv = new DataView(out.buffer);

      const offsets = new Uint32Array(entries.length);
      let cursor = 0;

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        offsets[i] = cursor;
        const size = entry.bytes.length;
        const nameLen = entry.nameBytes.length;

        dv.setUint32(cursor, LFH_SIG, true);
        dv.setUint16(cursor + 4, ZIP_VERSION, true);
        dv.setUint16(cursor + 6, FLAG_UTF8, true);
        dv.setUint16(cursor + 8, METHOD_STORE, true);
        dv.setUint16(cursor + 10, entry.dosTime, true);
        dv.setUint16(cursor + 12, entry.dosDate, true);
        dv.setUint32(cursor + 14, entry.crc, true);
        dv.setUint32(cursor + 18, size, true);
        dv.setUint32(cursor + 22, size, true);
        dv.setUint16(cursor + 26, nameLen, true);
        dv.setUint16(cursor + 28, 0, true);
        cursor += LFH_FIXED_SIZE;

        out.set(entry.nameBytes, cursor);
        cursor += nameLen;
        out.set(entry.bytes, cursor);
        cursor += size;
      }

      const cdStart = cursor;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const size = entry.bytes.length;
        const nameLen = entry.nameBytes.length;

        dv.setUint32(cursor, CDH_SIG, true);
        dv.setUint16(cursor + 4, ZIP_VERSION, true);
        dv.setUint16(cursor + 6, ZIP_VERSION, true);
        dv.setUint16(cursor + 8, FLAG_UTF8, true);
        dv.setUint16(cursor + 10, METHOD_STORE, true);
        dv.setUint16(cursor + 12, entry.dosTime, true);
        dv.setUint16(cursor + 14, entry.dosDate, true);
        dv.setUint32(cursor + 16, entry.crc, true);
        dv.setUint32(cursor + 20, size, true);
        dv.setUint32(cursor + 24, size, true);
        dv.setUint16(cursor + 28, nameLen, true);
        dv.setUint16(cursor + 30, 0, true);
        dv.setUint16(cursor + 32, 0, true);
        dv.setUint16(cursor + 34, 0, true);
        dv.setUint16(cursor + 36, 0, true);
        dv.setUint32(cursor + 38, 0, true);
        dv.setUint32(cursor + 42, offsets[i], true);
        cursor += CDH_FIXED_SIZE;

        out.set(entry.nameBytes, cursor);
        cursor += nameLen;
      }

      dv.setUint32(cursor, EOCD_SIG, true);
      dv.setUint16(cursor + 4, 0, true);
      dv.setUint16(cursor + 6, 0, true);
      dv.setUint16(cursor + 8, entries.length, true);
      dv.setUint16(cursor + 10, entries.length, true);
      dv.setUint32(cursor + 12, centralDirSize, true);
      dv.setUint32(cursor + 16, cdStart, true);
      dv.setUint16(cursor + 20, 0, true);

      return out;
    }

    function toBlob() {
      return new Blob([toUint8Array()], { type: 'application/zip' });
    }

    const api = { add, toUint8Array, toBlob };
    return api;
  }

  function bytesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function findEocdOffset(dv, totalLen) {
    if (totalLen < EOCD_SIZE) {
      throw new Error('Malformed ZIP: archive is shorter than EOCD record');
    }
    const minOffset = Math.max(0, totalLen - EOCD_SIZE - MAX_COMMENT_SEARCH);
    for (let pos = totalLen - EOCD_SIZE; pos >= minOffset; pos--) {
      if (dv.getUint32(pos, true) !== EOCD_SIG) continue;
      const commentLen = dv.getUint16(pos + 20, true);
      if (pos + EOCD_SIZE + commentLen === totalLen) {
        return pos;
      }
    }
    throw new Error('Malformed ZIP: end of central directory signature not found');
  }

  function parseStoreZip(input) {
    const view = viewAsUint8(input);
    const dv = new DataView(view.buffer, view.byteOffset, view.byteLength);
    const totalLen = view.byteLength;

    const eocdOffset = findEocdOffset(dv, totalLen);
    const diskNo = dv.getUint16(eocdOffset + 4, true);
    const cdDiskNo = dv.getUint16(eocdOffset + 6, true);
    const entriesOnDisk = dv.getUint16(eocdOffset + 8, true);
    const totalEntries = dv.getUint16(eocdOffset + 10, true);
    const cdSize = dv.getUint32(eocdOffset + 12, true);
    const cdOffset = dv.getUint32(eocdOffset + 16, true);

    if (diskNo !== 0 || cdDiskNo !== 0 || entriesOnDisk !== totalEntries) {
      throw new Error('Unsupported ZIP: multi-disk archives are not supported');
    }
    if (cdOffset > eocdOffset || cdSize > eocdOffset - cdOffset) {
      throw new Error('Malformed ZIP: central directory extends beyond EOCD');
    }

    const cdEnd = cdOffset + cdSize;
    const results = [];
    let cdPos = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
      if (cdPos + CDH_FIXED_SIZE > cdEnd) {
        throw new Error(`Malformed ZIP: central directory header truncated at entry ${i}`);
      }
      if (dv.getUint32(cdPos, true) !== CDH_SIG) {
        throw new Error(`Malformed ZIP: invalid central directory signature at entry ${i}`);
      }

      const cdFlags = dv.getUint16(cdPos + 8, true);
      const cdMethod = dv.getUint16(cdPos + 10, true);
      const cdCrc = dv.getUint32(cdPos + 16, true);
      const compSize = dv.getUint32(cdPos + 20, true);
      const uncompSize = dv.getUint32(cdPos + 24, true);
      const nameLen = dv.getUint16(cdPos + 28, true);
      const extraLen = dv.getUint16(cdPos + 30, true);
      const commentLen = dv.getUint16(cdPos + 32, true);
      const localOffset = dv.getUint32(cdPos + 42, true);

      if (cdMethod !== METHOD_STORE) {
        throw new Error(`Unsupported ZIP: entry ${i} uses compression method ${cdMethod} (expected STORE 0)`);
      }
      if (compSize !== uncompSize) {
        throw new Error(`Malformed ZIP: entry ${i} compressed size (${compSize}) does not match uncompressed size (${uncompSize})`);
      }

      const cdHeaderEnd = cdPos + CDH_FIXED_SIZE + nameLen + extraLen + commentLen;
      if (cdHeaderEnd > cdEnd) {
        throw new Error(`Malformed ZIP: central directory metadata truncated at entry ${i}`);
      }

      const cdNameBytes = view.subarray(cdPos + CDH_FIXED_SIZE, cdPos + CDH_FIXED_SIZE + nameLen);
      const name = (cdFlags & FLAG_UTF8) ? utf8Fatal.decode(cdNameBytes) : utf8Loose.decode(cdNameBytes);
      cdPos = cdHeaderEnd;

      if (localOffset + LFH_FIXED_SIZE > cdOffset) {
        throw new Error(`Malformed ZIP: local file header out of bounds for "${name}"`);
      }
      if (dv.getUint32(localOffset, true) !== LFH_SIG) {
        throw new Error(`Malformed ZIP: invalid local file header signature for "${name}"`);
      }

      const lfhMethod = dv.getUint16(localOffset + 8, true);
      const lfhCrc = dv.getUint32(localOffset + 14, true);
      const lfhCompSize = dv.getUint32(localOffset + 18, true);
      const lfhUncompSize = dv.getUint32(localOffset + 22, true);
      const lfhNameLen = dv.getUint16(localOffset + 26, true);
      const lfhExtraLen = dv.getUint16(localOffset + 28, true);

      if (lfhMethod !== METHOD_STORE) {
        throw new Error(`Unsupported ZIP: local header for "${name}" uses compression method ${lfhMethod}`);
      }
      if (lfhCrc !== cdCrc || lfhCompSize !== compSize || lfhUncompSize !== uncompSize) {
        throw new Error(`Malformed ZIP: local header metadata mismatch for "${name}"`);
      }

      const lfhNameStart = localOffset + LFH_FIXED_SIZE;
      const dataStart = lfhNameStart + lfhNameLen + lfhExtraLen;
      if (dataStart > cdOffset || compSize > cdOffset - dataStart) {
        throw new Error(`Malformed ZIP: entry payload out of bounds for "${name}"`);
      }

      const lfhNameBytes = view.subarray(lfhNameStart, lfhNameStart + lfhNameLen);
      if (!bytesEqual(lfhNameBytes, cdNameBytes)) {
        throw new Error(`Malformed ZIP: local and central filenames differ for "${name}"`);
      }

      const bytes = view.slice(dataStart, dataStart + compSize);
      const actualCrc = crc32(bytes);
      if (actualCrc !== cdCrc) {
        throw new Error(`Corrupted ZIP: CRC-32 mismatch for "${name}" (expected 0x${cdCrc.toString(16)}, got 0x${actualCrc.toString(16)})`);
      }

      results.push({ name, bytes, crc32: actualCrc, size: compSize });
    }

    if (cdPos !== cdEnd) {
      throw new Error('Malformed ZIP: central directory size does not match entry count');
    }

    return results;
  }

  return { crc32, createStoreZip, parseStoreZip };
}

module.exports = createZip;
