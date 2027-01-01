// ==UserScript==
// @name         X Kit
// @namespace    https://github.com/yJie05up/x-kit
// @version      1.2.1
// @description  X-native unified toolkit for Tampermonkey & ScriptCat: Top Posts & Bookmarks, Home Rewind, Original Media Downloader, Markdown export, Reading & Playback enhancements, and Clean Focus.
// @author       yJie05up
// @homepageURL  https://github.com/yJie05up/x-kit
// @supportURL   https://github.com/yJie05up/x-kit/issues
// @downloadURL  https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js
// @updateURL    https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js
// @license      MIT
// @match        https://x.com/*
// @match        https://mobile.x.com/*
// @match        https://twitter.com/*
// @match        https://mobile.twitter.com/*
// @run-at       document-start
// @noframes
// @grant        unsafeWindow
// @grant        GM_info
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @connect      api.x.com
// @connect      api.twitter.com
// @connect      cdn.syndication.twimg.com
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// ==/UserScript==
/*
X Kit v1.2.1
https://github.com/yJie05up/x-kit

MIT License

Copyright (c) 2026 yJie05up

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(function () {
'use strict';
/* X Kit — Media extraction and filename rules (MIT, Copyright (c) 2026 yJie05up).
 * Isolated pure functions, strict MP4 selection, path sanitization, and media identity. */
function createCore() {
  'use strict';
  const DEFAULT_TEMPLATE = 'X_【{user-name}】(@{user-id})_{date-time}_{status-id}_{file-type}';
  // v1.0.5 shipped this version of our default without the two brackets.
  // Only an exact copy of that built-in value is upgraded; custom templates stay untouched.
  const LEGACY_DEFAULT_TEMPLATE = 'X_{user-name}(@{user-id})_{date-time}_{status-id}_{file-type}';
  function migrateTemplate(value) {
    return value === LEGACY_DEFAULT_TEMPLATE ? DEFAULT_TEMPLATE : value;
  }
  const fail = (code, message) => Object.assign(new Error(message), { code });
  function safeMediaUrl(raw, type) {
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
      if (type === 'photo' && u.hostname === 'pbs.twimg.com' && /^\/media\//.test(u.pathname)) return u.href;
      if (type !== 'photo' && u.hostname === 'video.twimg.com' && /\.mp4$/i.test(u.pathname)) return u.href;
    } catch (_) { /* malformed input is not a media URL */ }
    return '';
  }
  function originalImage(raw) {
    const safe = safeMediaUrl(raw, 'photo');
    if (!safe) return '';
    const u = new URL(safe);
    const match = u.pathname.match(/^\/media\/([\w-]+)/);
    const ext = u.searchParams.get('format') || (u.pathname.match(/\.(jpg|jpeg|png|webp|gif)/i) || [,'jpg'])[1];
    return `https://pbs.twimg.com/media/${match[1]}?format=${/^(jpg|jpeg|png|webp|gif)$/i.test(ext) ? ext.toLowerCase() : 'jpg'}&name=orig`;
  }
  function mediaKey(raw) {
    let m = String(raw || '').match(/\/(?:amplify_video|amplify_video_thumb|ext_tw_video|ext_tw_video_thumb)\/([\w-]+)/);
    if (m) return `video:${m[1]}`;
    m = String(raw || '').match(/\/(?:media|tweet_video|tweet_video_thumb)\/([\w-]+)/);
    return m ? `media:${m[1]}` : '';
  }
  function normalizeMedia(m, index) {
    if (!m || typeof m !== 'object') return null;
    const type = m.type === 'photo' ? 'photo' : m.type === 'animated_gif' ? 'gif' : 'video';
    const poster = m.media_url_https || m.media_url || m.poster || '';
    const variants = (m.video_info?.variants || m.videoInfo?.variants || m.variants || [])
      .filter(v => v && safeMediaUrl(v.url || v.src, 'video') && (!v.content_type && !v.contentType || /video\/mp4/i.test(v.content_type || v.contentType)))
      .map(v => {
        const url = safeMediaUrl(v.url || v.src, 'video');
        const size = url.match(/\/(\d{2,5})x(\d{2,5})\//);
        return { url, bitrate: Number(v.bitrate) || 0, height: size ? Number(size[2]) : 0 };
      }).sort((a, b) => b.bitrate - a.bitrate || b.height - a.height);
    const url = type === 'photo' ? originalImage(poster) : '';
    if (type === 'photo' && !url) return null;
    if (type !== 'photo' && !variants.length && !['video', 'animated_gif'].includes(m.type)) return null;
    return {
      id: String(mediaKey(poster) || mediaKey(variants[0]?.url) || m.media_key || m.id_str || `index:${index}`),
      type, index: index + 1, poster, url, variants,
      keys: [...new Set([mediaKey(poster), ...variants.map(v => mediaKey(v.url))].filter(Boolean))]
    };
  }
  function unwrap(node) {
    for (let n = 0; node && n < 5 && node.tweet; n++) node = node.tweet;
    return node;
  }
  function groupsFromJson(json, fallbackId = '') {
    const groups = new Map();
    const seen = new Set();
    let budget = 22000;
    function walk(node, depth = 0) {
      if (!node || typeof node !== 'object' || depth > 35 || --budget < 0 || seen.has(node)) return;
      seen.add(node);
      const tweet = unwrap(node);
      if (tweet && typeof tweet === 'object' && !/Tombstone|Unavailable/.test(tweet.__typename || '')) {
        const legacy = tweet.legacy || tweet;
        const raw = legacy.extended_entities?.media || legacy.entities?.media || tweet.mediaDetails;
        const id = String(tweet.rest_id || legacy.id_str || (tweet.mediaDetails ? tweet.id_str || tweet.id || fallbackId : ''));
        if (id && (Array.isArray(raw) || tweet.__typename === 'Tweet') && !groups.has(id)) {
          let user = tweet.core?.user_results?.result || tweet.user || {};
          if (user && user.user && typeof user.user === 'object') user = user.user;
          const author = user.core?.screen_name || user.legacy?.screen_name || user.screen_name || 'x';
          const name = user.core?.name || user.legacy?.name || user.name || author;
          const media = (raw || []).map(normalizeMedia).filter(Boolean);
          const relatedIds = [tweet.quoted_status_result?.result, legacy.retweeted_status_result?.result, tweet.retweeted_status_result?.result].map(unwrap).filter(Boolean).map(x => String(x.rest_id || x.legacy?.id_str || '')).filter(Boolean);
          groups.set(id, { tweetId: id, author, name, text: legacy.full_text || tweet.text || '', date: legacy.created_at || tweet.created_at || '', relatedIds, media });
        }
      }
      for (const value of Object.values(node)) {
        if (Array.isArray(value)) { for (const v of value) walk(v, depth + 1); }
        else if (value && typeof value === 'object') walk(value, depth + 1);
      }
    }
    walk(json);
    return [...groups.values()];
  }
  function normalizeQuality(quality) {
    return quality === 'small' ? 'small' : 'best';
  }
  function chooseVariant(media, quality = 'best') {
    if (media.type === 'photo') return { url: media.url, ext: new URL(media.url).searchParams.get('format') || 'jpg', quality: '原图' };
    const list = media.variants;
    if (!list.length) throw fail('HLS_ONLY', '该视频没有可直接保存的 MP4 地址');
    const chosen = normalizeQuality(quality) === 'small' ? list[list.length - 1] : list[0];
    return { ...chosen, ext: 'mp4', quality: [chosen.height ? `${chosen.height}p` : '', chosen.bitrate ? `${Math.round(chosen.bitrate / 1000)} kbps` : ''].filter(Boolean).join(' · ') || 'MP4' };
  }
  function selectMedia(groups, context) {
    const eligible = groups.flatMap(g => g.media.map(m => ({ group: g, media: m })));
    const key = mediaKey(context.hint);
    if (key) {
      const matches = eligible.filter(x => x.media.keys.includes(key));
      if (matches.length === 1) return matches[0];
      if (!matches.length) throw fail('MEDIA_MISMATCH', '媒体数据尚未匹配，请播放一下视频后重试');
    }
    const own = groups.find(g => g.tweetId === context.tweetId);
    const pool = (own?.media.length ? own.media.map(m => ({ group: own, media: m })) : eligible)
      .filter(x => context.type === 'photo' ? x.media.type === 'photo' : x.media.type !== 'photo');
    if (pool.length === 1) return pool[0];
    const indexed = pool.find(x => x.media.index === context.index);
    if (indexed) return indexed;
    throw fail(pool.length ? 'AMBIGUOUS_MEDIA' : 'NO_MEDIA', pool.length ? '存在多个媒体，请打开单条推文再下载' : '暂未找到这条推文的媒体');
  }
  function cleanSegment(raw) {
    let s = String(raw || '').replace(/[\\/<>:"|?*\x00-\x1f\u200b-\u200d\u2060\ufeff]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/g, '');
    if (!s || s === '.' || s === '..') s = '_';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)) s = '_' + s;
    return Array.from(s).slice(0, 150).join('');
  }
  function formatDate(raw, pattern = 'YYYYMMDD-hhmmss', local = false) {
    if (!raw) return 'unknown-date';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return 'unknown-date';
    const get = name => d[(local ? 'get' : 'getUTC') + name]();
    const map = { YYYY: get('FullYear'), YY: String(get('FullYear')).slice(-2), MMM: ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'][get('Month')], MM: get('Month') + 1, DD: get('Date'), hh: get('Hours'), mm: get('Minutes'), ss: get('Seconds') };
    return pattern.replace(/YYYY|MMM|YY|MM|DD|hh|mm|ss/g, k => String(map[k]).padStart(k === 'YYYY' ? 4 : 2, '0'));
  }
  function buildFilename(template, group, media, variant) {
    const u = new URL(variant.url);
    const original = u.pathname.split('/').pop().replace(/\.[a-z0-9]+$/i, '');
    const map = { 'user-name': group.name, 'user-id': group.author, 'status-id': group.tweetId, 'full-text': String(group.text || '').replace(/https:\/\/t\.co\/\w+/g, '').slice(0, 70), 'file-type': media.type, 'file-name': original, 'file-ext': variant.ext, index: media.index };
    const tpl = (template || DEFAULT_TEMPLATE).replace(/[\r\n]/g, '');
    let name = tpl.replace(/\{([^{}:]+)(?::([^{}]+))?\}/g, (_, key, pattern) => cleanSegment(key === 'date-time' || key === 'date-time-local' ? formatDate(group.date, pattern, key.endsWith('-local')) : map[key] ?? key));
    name = Array.from(cleanSegment(name)).slice(0, 138).join('');
    const ext = '.' + variant.ext;
    if (name.toLowerCase().endsWith(ext)) name = name.slice(0, -ext.length);
    // Render only what the user asked for. Never append an ordinal behind the
    // template's back: {index} / {file-name} remain available as opt-in fields.
    // When several files resolve to the same name the browser/manager decides
    // how to de-duplicate them (and the UI warns about the collision).
    return cleanSegment(name) + ext;
  }
  class LruCache {
    constructor(limit = 120, ttl = 300000, now = Date.now) { this.map = new Map(); this.limit = limit; this.ttl = ttl; this.now = now; }
    get(key) {
      const item = this.map.get(key);
      if (!item) return null;
      this.map.delete(key);
      if (this.now() - item.time > this.ttl) return null;
      this.map.set(key, item);
      return item.value;
    }
    set(key, value) {
      this.map.delete(key); this.map.set(key, { value, time: this.now() });
      while (this.map.size > this.limit) this.map.delete(this.map.keys().next().value);
      return value;
    }
  }
  // Download managers only accept a *relative* sub-folder below the browser's
  // own download directory. Normalise that relative folder; reject absolute
  // paths instead of pretending they change where the browser writes files.
  function subfolder(raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return { ok: true, value: '' };
    if (/^(?:[a-zA-Z]:|\\\\|\/|~|\.\.(?:[\\/]|$))/.test(text) || text.includes(':')) return { ok: false, reason: 'absolute' };
    const parts = text.replace(/\\/g, '/').split('/').map(s => s.trim()).filter(Boolean);
    if (parts.some(p => p === '.' || p === '..' || /[<>:"|?*\x00-\x1f]/.test(p))) return { ok: false, reason: 'invalid' };
    const clean = parts.map(cleanSegment);
    if (clean.length > 6 || clean.some(p => Array.from(p).length > 60)) return { ok: false, reason: 'too_long' };
    return { ok: true, value: clean.join('/') };
  }
  function withSubfolder(dir, name) {
    const check = subfolder(dir);
    if (!check.ok) return { ok: false, reason: check.reason, value: '' };
    const file = cleanSegment(name);
    return { ok: true, value: check.value ? check.value + '/' + file : file };
  }
  // Two kinds of destinations:
  //   relative → the browser/manager default download directory (GM_download);
  //   a Windows drive path → explicitly authorised by the user through the
  //   File System Access picker (a browser page cannot silently write there).
  function parseDestination(raw) {
    const text = String(raw == null ? '' : raw).trim();
    if (!/^[a-zA-Z]:[\\/]/.test(text)) {
      const relative = subfolder(text);
      return relative.ok ? { ok: true, absolute: false, value: relative.value } : relative;
    }
    const drive = text.slice(0, 2);
    let rest = text.slice(2).replace(/\//g, '\\').replace(/\\+$/g, '');
    rest = rest.replace(/\\+/g, '\\').replace(/\\+$/g, '');
    const parts = rest.split('\\').slice(1);
    // A browser folder picker grants a directory, not an entire drive. Make
    // drive roots invalid rather than offering an authorization that cannot match.
    if (!parts.length || parts.some(p => !p || p === '.' || p === '..' || /[<>:"|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p))) {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, absolute: true, value: drive + '\\' + parts.join('\\') };
  }
  function childPath(dir, name) {
    const dest = parseDestination(dir);
    if (!dest.ok) return { ok: false, reason: dest.reason, value: '' };
    const file = cleanSegment(name);
    if (!dest.absolute) return { ok: true, absolute: false, value: dest.value ? dest.value + '/' + file : file };
    return { ok: true, absolute: true, value: dest.value.replace(/\\$/, '') + '\\' + file };
  }
  // ZIP archives should not hold two entries with the same path. Keep the
  // requested filename for the first entry and use the browser's visible,
  // conventional " (1)" suffix for later collisions. The comparison is
  // case-insensitive because Windows and macOS extractors are.
  function uniqueNames(names) {
    const used = new Set();
    return names.map(name => {
      const text = String(name || '');
      let candidate = text;
      if (used.has(candidate.toLowerCase())) {
        const dot = text.lastIndexOf('.');
        const stem = dot > 0 ? text.slice(0, dot) : text;
        const ext = dot > 0 ? text.slice(dot) : '';
        let n = 1;
        do { candidate = `${stem} (${n++})${ext}`; } while (used.has(candidate.toLowerCase()));
      }
      used.add(candidate.toLowerCase());
      return candidate;
    });
  }
  function historyKey(group, media) { return `${group.tweetId}:${media.id}`; }
  function appendHistory(history, records, limit = 2000) {
    const map = new Map(history.filter(x => x?.key).map(x => [x.key, x]));
    for (const record of records) { map.delete(record.key); map.set(record.key, record); }
    return [...map.values()].slice(-limit);
  }
  return { DEFAULT_TEMPLATE, LEGACY_DEFAULT_TEMPLATE, migrateTemplate, fail, safeMediaUrl, originalImage, mediaKey, normalizeMedia, groupsFromJson, normalizeQuality, chooseVariant, selectMedia, cleanSegment, formatDate, buildFilename, subfolder, withSubfolder, parseDestination, childPath, uniqueNames, LruCache, historyKey, appendHistory };
}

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


function createQueue(Core) {
  'use strict';
  const abortError = () => Core.fail('CANCELLED', '已取消');
  const sleep = (ms, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const abort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
  class Queue {
    constructor({ concurrency = 2, retries = 1, retryDelay = 600, onChange = () => {} } = {}) {
      this.concurrency = Math.max(1, Math.min(4, Number(concurrency) || 2));
      this.retries = retries; this.retryDelay = retryDelay; this.onChange = onChange;
      this.jobs = []; this.active = 0;
    }
    add({ key, name, run, onSuccess, meta }) {
      const prior = this.jobs.find(j => j.key === key && ['waiting', 'running', 'retrying'].includes(j.state));
      if (prior) return prior;
      const job = { key, name, run, onSuccess, meta, state: 'waiting', attempts: 0, controller: new AbortController(), progress: 0 };
      job.done = new Promise(resolve => { job.settle = resolve; });
      this.jobs.push(job); this.trim(); this.emit(); this.pump(); return job;
    }
    trim() {
      if (this.jobs.length <= 150) return;
      const active = this.jobs.filter(j => ['waiting', 'running', 'retrying'].includes(j.state));
      const keep = Math.max(0, 150 - active.length);
      const settled = keep ? this.jobs.filter(j => !active.includes(j)).slice(-keep) : [];
      this.jobs = [...settled, ...active];
    }
    emit() { try { this.onChange(this.jobs); } catch (_) { /* UI must not block task finalization */ } }
    pump() {
      while (this.active < this.concurrency) {
        const job = this.jobs.find(j => j.state === 'waiting');
        if (!job) break;
        this.active++; job.state = 'running'; this.emit(); void this.execute(job);
      }
    }
    async execute(job) {
      try {
        for (;;) {
          try {
            if (job.controller.signal.aborted) throw abortError();
            job.attempts++; job.state = 'running'; this.emit();
            let lastEmitAt = 0;
            let lastPct = -1;
            const value = await job.run(job.controller.signal, progress => {
              job.progress = progress;
              const now = Date.now();
              const pct = Math.floor(Number(progress));
              if (now - lastEmitAt >= 125 || (Number.isFinite(pct) && Math.abs(pct - lastPct) >= 1)) {
                lastEmitAt = now;
                lastPct = Number.isFinite(pct) ? pct : lastPct;
                this.emit();
              }
            });
            if (job.controller.signal.aborted) throw abortError();
            job.value = value; job.state = 'succeeded'; job.progress = 100;
            if (job.onSuccess) {
              try { await job.onSuccess(value); } catch (_) { job.warning = '文件已完成，下载记录保存失败'; }
            }
            break;
          } catch (error) {
            job.error = error;
            if (job.controller.signal.aborted || error.code === 'CANCELLED') { job.state = 'cancelled'; break; }
            const retryable = error.retryable === true;
            if (!retryable || job.attempts > this.retries) { job.state = 'failed'; break; }
            job.state = 'retrying'; this.emit();
            await sleep(this.retryDelay * job.attempts, job.controller.signal);
          }
        }
      } catch (error) { job.error = error; job.state = job.controller.signal.aborted ? 'cancelled' : 'failed'; }
      finally { this.active--; job.settle(job); this.emit(); this.pump(); }
    }
    cancel(job) {
      if (!job || !['waiting', 'running', 'retrying'].includes(job.state)) return;
      job.controller.abort();
      if (job.state === 'waiting') { job.state = 'cancelled'; job.settle(job); }
      this.emit(); this.pump();
    }
    cancelAll() { for (const job of [...this.jobs]) this.cancel(job); }
    remove(job) {
      if (!job || ['waiting', 'running', 'retrying'].includes(job.state)) return false;
      const idx = this.jobs.indexOf(job);
      if (idx === -1) return false;
      this.jobs.splice(idx, 1);
      this.emit();
      return true;
    }
    retry(job) {
      if (!job || (job.state !== 'failed' && job.state !== 'cancelled')) return null;
      const idx = this.jobs.indexOf(job);
      if (idx !== -1) this.jobs.splice(idx, 1);
      return this.add({ key: job.key, name: job.name, run: job.run, onSuccess: job.onSuccess, meta: job.meta });
    }
    clearSettled() {
      const before = this.jobs.length;
      this.jobs = this.jobs.filter(j => ['waiting', 'running', 'retrying'].includes(j.state));
      const removed = before - this.jobs.length;
      if (removed > 0) this.emit();
      return removed;
    }
    retryFailed() {
      return this.jobs.filter(j => j.state === 'failed').map(j => this.add({ key: j.key, name: j.name, run: j.run, onSuccess: j.onSuccess, meta: j.meta }));
    }
  }
  return { Queue, abortError, sleep };
}

/* Same-origin GraphQL feature flags and public web bearer for fetchJson requests.
 * Tokens are read per request, never cached, logged or exported. */
function createResolver(Core, env) {
  'use strict';
  const BASE_QUERY = '2ICDjqPd81tulZcYrtpTuQ';
  const BEARER = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const features = {
    articles_preview_enabled: true, c9s_tweet_anatomy_moderator_badge_enabled: true,
    communities_web_enable_tweet_community_results_fetch: false,
    creator_subscriptions_quote_tweet_preview_enabled: false, creator_subscriptions_tweet_preview_api_enabled: false,
    freedom_of_speech_not_reach_fetch_enabled: true, graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    longform_notetweets_consumption_enabled: false, longform_notetweets_inline_media_enabled: true,
    longform_notetweets_rich_text_read_enabled: false, premium_content_api_read_enabled: false,
    profile_label_improvements_pcf_label_in_post_enabled: true, responsive_web_edit_tweet_api_enabled: false,
    responsive_web_enhance_cards_enabled: false, responsive_web_graphql_exclude_directive_enabled: false,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false, responsive_web_graphql_timeline_navigation_enabled: false,
    responsive_web_grok_analysis_button_from_backend: false, responsive_web_grok_analyze_button_fetch_trends_enabled: false,
    responsive_web_grok_analyze_post_followups_enabled: false, responsive_web_grok_image_annotation_enabled: false,
    responsive_web_grok_share_attachment_enabled: false, responsive_web_grok_show_grok_translated_post: false,
    responsive_web_jetfuel_frame: false, responsive_web_media_download_video_enabled: false,
    responsive_web_twitter_article_tweet_consumption_enabled: true, rweb_tipjar_consumption_enabled: true,
    rweb_video_screen_enabled: false, standardized_nudges_misinfo: true, tweet_awards_web_tipping_enabled: false,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true, tweetypie_unmention_optimization_enabled: false,
    verified_phone_label_enabled: false, view_counts_everywhere_api_enabled: true
  };
  const cache = new Core.LruCache(2000, 1800000);
  const inflight = new Map();
  const templates = new Map();
  const metrics = { cacheHits: 0, apiRequests: 0, cdnRequests: 0, observedResponses: 0 };
  let cdnCooldown = 0;
  const origin = env.origin;
  function bools(obj) {
    return Object.fromEntries(Object.entries(obj || {}).slice(0, 150).filter(([k, v]) => /^[a-zA-Z0-9_]+$/.test(k) && typeof v === 'boolean'));
  }
  const ALLOWED_GQL_HOSTS = new Set([
    'x.com',
    'www.x.com',
    'mobile.x.com',
    'twitter.com',
    'www.twitter.com',
    'mobile.twitter.com',
    'api.x.com',
    'api.twitter.com',
  ]);
  function learn(raw) {
    try {
      const u = new URL(raw, origin);
      if (u.protocol !== 'https:' || u.username || u.password) return null;
      const isAllowedOrigin = u.origin === origin || ALLOWED_GQL_HOSTS.has(u.hostname.toLowerCase());
      const match = u.pathname.match(/^\/(?:i\/api\/)?graphql\/([\w-]+)\/(TweetResultByRestId|TweetDetail)$/);
      if (!isAllowedOrigin || !match) return;
      const template = { queryId: match[1], op: match[2], features: bools(JSON.parse(u.searchParams.get('features') || '{}')), fieldToggles: bools(JSON.parse(u.searchParams.get('fieldToggles') || '{}')) };
      templates.set(template.op, template);
      return template;
    } catch (_) { return null; }
  }
  function ingest(json, rawUrl = '') {
    const groups = Core.groupsFromJson(json);
    for (const g of groups) {
      const ids = new Set([g.tweetId, ...g.relatedIds]);
      for (let i = 0; i < 3; i++) for (const x of groups) if (ids.has(x.tweetId)) for (const id of x.relatedIds) ids.add(id);
      cache.set(g.tweetId, groups.filter(x => ids.has(x.tweetId)));
    }
    if (groups.length) metrics.observedResponses++;
    if (rawUrl) learn(rawUrl);
    return groups;
  }
  function cookie(name) {
    const part = String(env.cookie()).split(';').map(x => x.trim()).find(x => x.startsWith(name + '='));
    return part ? part.slice(name.length + 1) : '';
  }
  async function fetchGraphql(id, template) {
    const variables = template.op === 'TweetDetail' ? { focalTweetId: id, with_rux_injections: false, includePromotedContent: false, withCommunity: true, withQuickPromoteEligibilityTweetFields: true, withBirdwatchNotes: true, withVoice: true } : { tweetId: id, with_rux_injections: false, includePromotedContent: true, withCommunity: true, withQuickPromoteEligibilityTweetFields: true, withBirdwatchNotes: true, withVoice: true, withV2Timeline: true };
    const url = new URL(`/i/api/graphql/${template.queryId}/${template.op}`, origin);
    url.searchParams.set('variables', JSON.stringify(variables));
    url.searchParams.set('features', JSON.stringify({ ...features, ...template.features }));
    url.searchParams.set('fieldToggles', JSON.stringify(template.fieldToggles || {}));
    const headers = { authorization: 'Bearer ' + BEARER, 'x-twitter-active-user': 'yes', 'x-twitter-client-language': env.language || 'en' };
    const csrf = cookie('ct0'), guest = cookie('gt');
    if (csrf) headers['x-csrf-token'] = csrf;
    if (!csrf && guest) headers['x-guest-token'] = guest;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.timeout || 4500);
    try {
      metrics.apiRequests++;
      const res = await env.fetch(url.href, { credentials: 'include', headers, signal: controller.signal });
      if (!res.ok) throw Core.fail('HTTP_' + res.status, res.status === 429 ? 'X 请求频率受限，请稍后重试' : res.status === 401 ? '请先在 X 登录后重试' : `X 接口返回 HTTP ${res.status}`);
      const body = await res.json();
      const groups = ingest(body, url.href);
      const relevant = cache.get(id);
      if (!relevant || !relevant.some(g => g.media.length)) {
        if (JSON.stringify(body).includes('TweetTombstone')) throw Core.fail('DELETED', '推文已删除或已隐藏');
        throw Core.fail('NO_MEDIA', groups.length ? '接口未返回此推文的媒体' : 'X 接口尚未返回媒体，请打开详情页后重试');
      }
      try { await env.saveTemplate(template); } catch (_) { /* successful media remains usable */ }
      return relevant;
    } catch (error) {
      if (controller.signal.aborted) throw Core.fail('TIMEOUT', 'X 接口响应超时，可播放一下视频后重试');
      throw error;
    } finally { clearTimeout(timer); }
  }
  async function load(id) {
    for (const r of env.resources()) learn(typeof r === 'string' ? r : r.name);
    const cached = await env.loadTemplate();
    if (cached && /^[\w-]{8,100}$/.test(cached.queryId) && ['TweetResultByRestId', 'TweetDetail'].includes(cached.op) && !templates.has(cached.op)) templates.set(cached.op, { ...cached, features: bools(cached.features), fieldToggles: bools(cached.fieldToggles) });
    const choices = [...templates.values()].reverse();
    if (!choices.some(t => t.op === 'TweetResultByRestId' && t.queryId === BASE_QUERY)) choices.push({ op: 'TweetResultByRestId', queryId: BASE_QUERY, features: {} });
    let last;
    for (const template of choices.slice(0, 2)) {
      try { return await fetchGraphql(id, template); }
      catch (error) {
        last = error;
        if (['HTTP_401', 'HTTP_403', 'HTTP_429', 'DELETED'].includes(error.code)) throw error;
        if (error.code === 'TIMEOUT') break;
      }
    }
    if (env.gmJson && Date.now() > cdnCooldown) {
      try {
        metrics.cdnRequests++;
        const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
        const data = await env.gmJson(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${token}`);
        ingest(data); const result = cache.get(id);
        if (result?.some(g => g.media.length)) return result;
      } catch (_) { cdnCooldown = Date.now() + 60000; }
    }
    throw last || Core.fail('NO_MEDIA', '暂未解析出媒体');
  }
  async function resolve(id) {
    if (!/^\d{5,25}$/.test(id)) throw Core.fail('NO_TWEET_ID', '尚未识别推文 ID，请打开单条推文');
    const hit = cache.get(id);
    if (hit?.some(g => g.media.length)) { metrics.cacheHits++; return hit; }
    if (inflight.has(id)) return inflight.get(id);
    const task = load(id).finally(() => inflight.delete(id));
    inflight.set(id, task); return task;
  }
  return { resolve, ingest, learn, metrics, cache };
}

/* Explicit, revocable folder access for absolute Windows destinations.
 * The File System Access handle lives in origin-scoped IndexedDB; it is never
 * uploaded or placed in GM storage (GM storage cannot clone a handle). */
function createFsAccess() {
  'use strict';
  const DB_NAME = 'xmd-save-handles-v1';
  const STORE = 'handles';
  const KEY = 'default-root';
  let memory = null;
  let reservations = new Set();
  let reserveTail = Promise.resolve();
  const dirIds = new WeakMap();
  let nextDirId = 1;

  const fail = (code, message) => Object.assign(new Error(message), { code });
  function picker() {
    try {
      if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') return window.showDirectoryPicker.bind(window);
    } catch (_) { /* sandbox proxy */ }
    try {
      if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow.showDirectoryPicker === 'function') return unsafeWindow.showDirectoryPicker.bind(unsafeWindow);
    } catch (_) { /* not available in ordinary browsers */ }
    return null;
  }
  function supported() { return typeof indexedDB === 'object' && indexedDB !== null && !!picker(); }
  function label(raw) {
    const text = String(raw || '').trim().replace(/\//g, '\\').replace(/\\+$/, '');
    return /^[a-zA-Z]:$/.test(text) ? text + '\\' : text;
  }
  function sameLabel(a, b) {
    const norm = x => label(x).replace(/\\+$/, '').toLowerCase();
    return norm(a) === norm(b);
  }
  function folderName(raw) {
    const text = label(raw).replace(/\\+$/, '');
    if (/^[a-zA-Z]:$/.test(text)) return text.toUpperCase();
    return text.split('\\').pop() || '';
  }
  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB !== 'object' || !indexedDB) return reject(fail('NO_INDEXED_DB', '浏览器未提供 IndexedDB，无法保存文件夹授权'));
      let request;
      try { request = indexedDB.open(DB_NAME, 1); }
      catch (error) { return reject(fail('NO_INDEXED_DB', '无法打开文件夹授权存储：' + error.message)); }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(fail('NO_INDEXED_DB', '无法读取保存文件夹授权'));
      request.onblocked = () => reject(fail('NO_INDEXED_DB', '文件夹授权存储被另一个页面占用，请关闭旧标签页重试'));
    });
  }
  async function withStore(mode, operation) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        let request;
        const tx = db.transaction(STORE, mode);
        tx.oncomplete = () => resolve(request?.result);
        tx.onerror = () => reject(tx.error || fail('NO_INDEXED_DB', '文件夹授权存储失败'));
        tx.onabort = () => reject(tx.error || fail('NO_INDEXED_DB', '文件夹授权存储中断'));
        try { request = operation(tx.objectStore(STORE)); }
        catch (error) { try { tx.abort(); } catch (_) {} reject(error); }
      });
    } finally { db.close(); }
  }
  async function getBinding() {
    if (memory) return memory;
    const record = await withStore('readonly', store => store.get(KEY));
    if (record?.handle && typeof record.handle.queryPermission === 'function') memory = record;
    return memory;
  }
  async function saveBinding(binding) {
    memory = binding;
    await withStore('readwrite', store => store.put(binding, KEY));
  }
  async function permission(handle, request) {
    try {
      const fn = request ? handle.requestPermission : handle.queryPermission;
      if (typeof fn !== 'function') return 'unsupported';
      return await fn.call(handle, { mode: 'readwrite' });
    } catch (_) { return 'denied'; }
  }
  async function authorize(raw) {
    const pick = picker();
    if (!pick) throw fail('NO_FSA', '当前浏览器/脚本管理器不支持文件夹授权写入，请用 Edge/Chrome 的普通窗口，或把保存位置改为相对子文件夹并调整浏览器默认下载目录');
    let handle;
    try {
      handle = await pick({ id: 'xmd-save-root', mode: 'readwrite', startIn: 'downloads' });
    } catch (error) {
      if (error?.name === 'AbortError') throw fail('FOLDER_CANCELLED', '已取消选择保存文件夹');
      throw fail('FOLDER_UNAVAILABLE', '无法打开文件夹选择器：' + (error?.message || error?.name || '未知错误'));
    }
    const wantName = folderName(raw);
    if (handle.name.toLowerCase() !== wantName.toLowerCase()) {
      throw fail('FOLDER_MISMATCH', `你选择的是「${handle.name}」，但保存位置最后一级是「${wantName}」。请重新点击授权，并在选择器中选中「${wantName}」文件夹。`);
    }
    let state = await permission(handle, false);
    if (state !== 'granted') state = await permission(handle, true);
    if (state !== 'granted') throw fail('FOLDER_DENIED', '未获得「' + handle.name + '」文件夹的写入权限');
    const binding = { key: KEY, label: label(raw), handle, grantedAt: Date.now() };
    try {
      await saveBinding(binding);
      return { ...binding, persisted: true };
    } catch (_) {
      // The handle is still usable in this tab; explain if persistence failed.
      memory = binding;
      return { ...binding, persisted: false };
    }
  }
  // pick=true is called directly from a download click / settings button, so
  // the folder picker and permission request keep the user's gesture.
  async function ensure(raw, pick = false) {
    const wanted = label(raw);
    let binding = null;
    try { binding = await getBinding(); } catch (_) { /* storage may be unavailable */ }
    if (binding?.handle && sameLabel(binding.label, wanted)) {
      let state = await permission(binding.handle, false);
      if (state === 'prompt' || state === 'unsupported') state = await permission(binding.handle, true);
      if (state === 'granted') return binding;
      if (!pick) throw fail('FOLDER_DENIED', '保存文件夹的授权已失效。请点击页面上的下载按钮重新授权，或打开设置点击「选择并授权」。');
    }
    if (!pick) throw fail('FOLDER_NOT_BOUND', '这个绝对保存位置尚未授权。请点击页面上的下载按钮选择一次文件夹，或打开设置点击「选择并授权」。');
    return authorize(wanted);
  }

  function directoryId(handle) {
    let id = dirIds.get(handle);
    if (!id) { id = nextDirId++; dirIds.set(handle, id); }
    return id;
  }
  async function fileExists(dir, name) {
    try { await dir.getFileHandle(name); return true; }
    catch (error) {
      if (error?.name === 'NotFoundError') return false;
      throw error;
    }
  }
  // Reserve a browser-like non-overwriting name before opening a stream. The
  // lock covers only the cheap existence probe, not the download itself.
  function reserveName(dir, requested) {
    const task = reserveTail.then(async () => {
      const original = String(requested || '');
      if (!original) throw fail('BAD_NAME', '文件名为空');
      const dot = original.lastIndexOf('.');
      const stem = dot > 0 ? original.slice(0, dot) : original;
      const ext = dot > 0 ? original.slice(dot) : '';
      let n = 0;
      for (;;) {
        const candidate = n === 0 ? original : `${stem} (${n})${ext}`;
        const key = directoryId(dir) + '\u0000' + candidate.toLowerCase();
        if (!reservations.has(key) && !(await fileExists(dir, candidate))) {
          reservations.add(key);
          return candidate;
        }
        n++;
        if (n > 9999) throw fail('NAME_EXHAUSTED', '同名文件太多，无法再生成不覆盖的文件名');
      }
    });
    reserveTail = task.catch(() => {});
    return task;
  }
  async function inspectFile(rawDir, filename) {
    if (!supported()) return { exists: false, reason: 'unsupported' };
    let binding = null;
    try { binding = await getBinding(); } catch (_) { return { exists: false, reason: 'error' }; }
    if (!binding?.handle || !sameLabel(binding.label, rawDir)) {
      return { exists: false, reason: 'mismatch' };
    }
    let state = 'denied';
    try {
      if (typeof binding.handle.queryPermission === 'function') {
        try {
          state = await binding.handle.queryPermission({ mode: 'read' });
        } catch (_) {
          state = await binding.handle.queryPermission({ mode: 'readwrite' });
        }
        if (state !== 'granted' && state !== 'denied' && state !== 'prompt') {
          state = await binding.handle.queryPermission({ mode: 'readwrite' });
        }
      } else {
        state = 'unsupported';
      }
    } catch (_) {
      state = 'denied';
    }
    if (state !== 'granted') return { exists: false, reason: 'no_permission' };
    if (!filename || typeof filename !== 'string') return { exists: false, reason: 'not_found' };
    try {
      const fileHandle = await binding.handle.getFileHandle(filename);
      const file = await fileHandle.getFile();
      return {
        exists: true,
        size: file.size,
        type: file.type || '',
        lastModified: file.lastModified || 0,
        file,
      };
    } catch (error) {
      if (error?.name === 'NotFoundError') return { exists: false, reason: 'not_found' };
      return { exists: false, reason: 'error' };
    }
  }
  function buildExplorerCommand(fullPath) {
    if (typeof fullPath !== 'string') return '';
    if (/[\x00-\x1f\x7f]/.test(fullPath)) return '';
    const clean = fullPath.trim();
    if (!clean) return '';
    if (/[`"$%!|;^<>]/.test(clean)) return '';
    if (!/^[a-zA-Z]:\\/.test(clean)) return '';
    if (/[\\/]$/.test(clean)) return '';
    return `explorer /select,"${clean}"`;
  }
  function releaseName(dir, name) { reservations.delete(directoryId(dir) + '\u0000' + String(name).toLowerCase()); }
  return { supported, label, sameLabel, folderName, getBinding, authorize, ensure, reserveName, releaseName, inspectFile, buildExplorerCommand };
}

/* Hot Posts ranking, GraphQL timeline extraction, route detection, dual-layout
 * DOM fallback, locale-aware formatting/export and auto-scanner controller.
 * Pure factory module for X Kit (ScriptCat userscript). */
function createHotPosts() {
  'use strict';

  const ALLOWED_API_HOSTS = new Set([
    'x.com',
    'www.x.com',
    'mobile.x.com',
    'twitter.com',
    'www.twitter.com',
    'mobile.twitter.com',
    'api.x.com',
    'api.twitter.com',
  ]);
  const GRAPHQL_OP_RE = /^\/(?:i\/api\/)?graphql\/[^/?#]+\/([A-Za-z0-9_]+)/i;
  const ADAPTIVE_SEARCH_RE = /^\/(?:i\/api\/)?2\/search\/adaptive\.json$/i;
  const TWITTER_EPOCH_MS = 1288834974657;
  const TWITTER_EPOCH_BIG = 1288834974657n;
  const TWEET_SELECTOR = 'article[data-testid="tweet"], div[role="article"][data-href]';
  const TRANSLATION_SELECTOR = '[class*="immersive-translate-target"]';
  const STATUS_HREF_RE = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/i;
  const REPOST_CONTEXT_RE = /reposted|retweeted|转推|转帖|已转贴|轉推|轉貼/i;
  const PINNED_CONTEXT_RE = /pinned|置顶|置頂/i;
  const FIRST_NUMBER_RE = /([\d,.]+(?:\s*(?:亿|億|万|萬|[KkMmBb])(?![A-Za-z]))?)/;
  const SAFE_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  const ALLOWED_MEDIA_HOSTS = new Set(['pbs.twimg.com', 'video.twimg.com']);

  function safeHttpsUrl(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'https:' || u.username || u.password) return '';
      return u.href;
    } catch (_) {
      return '';
    }
  }

  function safeMediaUrl(raw, _type) {
    const safe = safeHttpsUrl(raw);
    if (!safe) return '';
    try {
      const u = new URL(safe);
      if (!ALLOWED_MEDIA_HOSTS.has(u.hostname.toLowerCase())) return '';
      return u.href;
    } catch (_) {
      return '';
    }
  }

  function isZhLang(lang) {
    return typeof lang === 'string' && lang.trim().toLowerCase().startsWith('zh');
  }

  function snowflakeToMs(id) {
    if (typeof id !== 'string' || !/^\d+$/.test(id)) return 0;
    try {
      const ms = Number((BigInt(id) >> 22n) + TWITTER_EPOCH_BIG);
      return Number.isFinite(ms) && ms >= TWITTER_EPOCH_MS ? ms : 0;
    } catch (_) {
      return 0;
    }
  }

  function isXGraphQLUrl(raw, baseOrigin) {
    if (typeof raw !== 'string' || !raw) return false;
    try {
      const u = new URL(raw, baseOrigin || 'https://x.com');
      if (u.protocol !== 'https:' || u.username || u.password) return false;
      if (!ALLOWED_API_HOSTS.has(u.hostname.toLowerCase())) return false;
      const p = u.pathname;
      return (
        p.startsWith('/i/api/graphql/') ||
        p.startsWith('/graphql/') ||
        ADAPTIVE_SEARCH_RE.test(p)
      );
    } catch (_) {
      return false;
    }
  }

  function getGraphQLOperationName(url) {
    if (typeof url !== 'string' || !url) return '';
    let pathname = url;
    try {
      pathname = new URL(url, 'https://x.com').pathname;
    } catch (_) {
      // keep raw string fallback
    }
    const match = pathname.match(GRAPHQL_OP_RE);
    if (match) return match[1];
    if (ADAPTIVE_SEARCH_RE.test(pathname)) return 'AdaptiveSearch';
    return '';
  }

  function parseCompactNumber(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    }
    if (typeof raw !== 'string') return 0;
    const cleaned = raw.replace(/[\s,\u00a0]/g, '').trim();
    if (!cleaned) return 0;

    const match = cleaned.match(/^(-?\d+(?:\.\d+)?)(亿|億|万|萬|[KkMmBb])?$/);
    if (!match) return 0;

    const num = parseFloat(match[1]);
    if (!Number.isFinite(num) || num <= 0) return 0;

    let multiplier = 1;
    switch (match[2] || '') {
      case 'K':
      case 'k':
        multiplier = 1e3;
        break;
      case 'M':
      case 'm':
        multiplier = 1e6;
        break;
      case 'B':
      case 'b':
        multiplier = 1e9;
        break;
      case '万':
      case '萬':
        multiplier = 1e4;
        break;
      case '亿':
      case '億':
        multiplier = 1e8;
        break;
      default:
        multiplier = 1;
    }
    return Math.round(num * multiplier);
  }

  function toNonNegativeInt(val) {
    if (typeof val === 'number') {
      return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
    }
    if (typeof val === 'string') {
      const parsed = parseInt(val.replace(/,/g, ''), 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    return 0;
  }

  function unwrapTweetNode(rawNode) {
    if (!rawNode || typeof rawNode !== 'object') return null;
    if (rawNode.__typename === 'TweetTombstone' || rawNode.__typename === 'TweetUnavailable') {
      return null;
    }
    if (rawNode.__typename === 'TweetWithVisibilityResults' && rawNode.tweet) {
      return unwrapTweetNode(rawNode.tweet);
    }
    if (rawNode.tweet && typeof rawNode.tweet === 'object' && !rawNode.legacy) {
      return unwrapTweetNode(rawNode.tweet);
    }
    return rawNode;
  }

  function extractUserInfo(node, fallbackUser) {
    let userObj = node && node.core && node.core.user_results && node.core.user_results.result;
    if (userObj && userObj.user && typeof userObj.user === 'object') {
      userObj = userObj.user;
    }
    const source = userObj || fallbackUser || {};
    const core = source.core || {};
    const legacy = source.legacy || {};

    const authorHandle =
      (typeof core.screen_name === 'string' && core.screen_name) ||
      (typeof legacy.screen_name === 'string' && legacy.screen_name) ||
      (typeof source.screen_name === 'string' && source.screen_name) ||
      '';
    const authorName =
      (typeof core.name === 'string' && core.name) ||
      (typeof legacy.name === 'string' && legacy.name) ||
      (typeof source.name === 'string' && source.name) ||
      authorHandle;
    const authorAvatar = safeHttpsUrl(
      (source.avatar && typeof source.avatar.image_url === 'string' && source.avatar.image_url) ||
        (typeof legacy.profile_image_url_https === 'string' && legacy.profile_image_url_https) ||
        (typeof source.profile_image_url_https === 'string' && source.profile_image_url_https) ||
        ''
    );

    return { authorHandle, authorName, authorAvatar };
  }

  function extractMediaList(legacy, articleObj) {
    const rawMedia =
      (legacy && legacy.extended_entities && Array.isArray(legacy.extended_entities.media) && legacy.extended_entities.media) ||
      (legacy && legacy.entities && Array.isArray(legacy.entities.media) && legacy.entities.media) ||
      [];

    const media = [];
    const seenUrls = new Set();

    for (const item of rawMedia) {
      if (!item || typeof item !== 'object') continue;
      const type = item.type === 'video' || item.type === 'animated_gif' ? item.type : 'photo';
      const thumbUrl = safeMediaUrl(item.media_url_https || item.media_url || '', 'photo');
      let bestUrl = thumbUrl;
      let durationMs = 0;

      if (item.video_info) {
        if (typeof item.video_info.duration_millis === 'number') {
          durationMs = item.video_info.duration_millis;
        }
        if (Array.isArray(item.video_info.variants)) {
          const mp4s = item.video_info.variants
            .filter((v) => v && v.content_type === 'video/mp4' && Boolean(safeMediaUrl(v.url, 'video')))
            .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
          if (mp4s[0]) {
            bestUrl = safeMediaUrl(mp4s[0].url, 'video');
          }
        }
      }

      const key = thumbUrl || bestUrl;
      if (!key || seenUrls.has(key)) continue;
      seenUrls.add(key);

      media.push({
        type,
        url: bestUrl || thumbUrl,
        thumbUrl: thumbUrl || bestUrl,
        durationMs,
        video_info: item.video_info || null,
        media_url_https: thumbUrl,
      });
    }

    const coverUrl = safeMediaUrl(
      articleObj &&
        articleObj.cover_media &&
        articleObj.cover_media.media_info &&
        articleObj.cover_media.media_info.original_img_url
        ? articleObj.cover_media.media_info.original_img_url
        : '',
      'photo'
    );
    if (coverUrl && !seenUrls.has(coverUrl)) {
      seenUrls.add(coverUrl);
      media.push({
        type: 'photo',
        url: coverUrl,
        thumbUrl: coverUrl,
        durationMs: 0,
        video_info: null,
        media_url_https: coverUrl,
      });
    }

    return media;
  }

  function normalizeTweetNode(rawNode, context) {
    const ctx = context || {};
    const node = unwrapTweetNode(rawNode);
    if (!node || typeof node !== 'object') return null;

    const legacy = node.legacy;
    if (!legacy || typeof legacy !== 'object') return null;

    const id = String(node.rest_id || legacy.id_str || '').trim();
    if (!/^\d+$/.test(id)) return null;

    const { authorHandle, authorName, authorAvatar } = extractUserInfo(node, ctx.fallbackUser);
    const noteText =
      node.note_tweet &&
      node.note_tweet.note_tweet_results &&
      node.note_tweet.note_tweet_results.result &&
      node.note_tweet.note_tweet_results.result.text;
    const articleObj =
      node.article && node.article.article_results && node.article.article_results.result
        ? node.article.article_results.result
        : null;
    const articleTitle = articleObj && typeof articleObj.title === 'string' ? articleObj.title.trim() : '';
    const text =
      (typeof noteText === 'string' && noteText) ||
      (typeof legacy.full_text === 'string' && legacy.full_text) ||
      (typeof legacy.text === 'string' && legacy.text) ||
      '';

    const likes = toNonNegativeInt(legacy.favorite_count);
    const retweets = toNonNegativeInt(legacy.retweet_count);
    const replies = toNonNegativeInt(legacy.reply_count);
    const quotes = toNonNegativeInt(legacy.quote_count);
    const bookmarks = toNonNegativeInt(legacy.bookmark_count);
    const views = toNonNegativeInt(node.views && node.views.count);

    let createdAtMs = 0;
    let createdAtIso = '';
    if (typeof legacy.created_at === 'string' && legacy.created_at) {
      const parsed = Date.parse(legacy.created_at);
      if (Number.isFinite(parsed) && parsed > 0) {
        createdAtMs = parsed;
        createdAtIso = new Date(parsed).toISOString();
      }
    }

    const isRetweet = Boolean(
      legacy.retweeted_status_result ||
        node.retweeted_status_result ||
        legacy.retweeted_status_id_str ||
        /^RT @[\w]+:/i.test(legacy.full_text || '')
    );

    const conversationId =
      typeof legacy.conversation_id_str === 'string' ? legacy.conversation_id_str : '';
    const inReplyToStatusId =
      typeof legacy.in_reply_to_status_id_str === 'string' ? legacy.in_reply_to_status_id_str : '';
    const replyToHandle =
      typeof legacy.in_reply_to_screen_name === 'string' ? legacy.in_reply_to_screen_name : '';
    const isReply = Boolean(inReplyToStatusId || replyToHandle);
    const isSelfThread = Boolean(
      isReply &&
        replyToHandle &&
        authorHandle &&
        replyToHandle.toLowerCase() === authorHandle.toLowerCase()
    );
    const isReplyToOther = Boolean(isReply && !isSelfThread);
    const isQuote = Boolean(legacy.is_quote_status || node.quoted_status_result);
    const isArticle = Boolean(articleTitle || articleObj);
    const isPinned = Boolean(ctx.isPinned);

    const media = extractMediaList(legacy, articleObj);
    const hasPhoto = media.some((m) => m.type === 'photo');
    const hasVideo = media.some((m) => m.type === 'video' || m.type === 'animated_gif');
    const hasMedia = media.length > 0;

    const url = SAFE_HANDLE_RE.test(authorHandle)
      ? 'https://x.com/' + authorHandle + '/status/' + id
      : 'https://x.com/i/status/' + id;

    const operationName = typeof ctx.operationName === 'string' ? ctx.operationName : '';

    return {
      id,
      url,
      authorHandle,
      authorName,
      authorAvatar,
      text,
      articleTitle,
      likes,
      retweets,
      replies,
      quotes,
      bookmarks,
      views,
      createdAtMs,
      createdAtIso,
      isRetweet,
      isReply,
      isSelfThread,
      isReplyToOther,
      replyToHandle,
      conversationId,
      inReplyToStatusId,
      isQuote,
      isArticle,
      isPinned,
      media,
      hasMedia,
      hasPhoto,
      hasVideo,
      source: ctx.source || 'graphql',
      operation: operationName,
      fromSearch: operationName === 'SearchTimeline' || operationName === 'AdaptiveSearch',
    };
  }

  function isPinnedEntryObject(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (obj.content && (obj.content.entryType === 'TimelinePinEntry' || obj.content.type === 'TimelinePinEntry')) {
      return true;
    }
    if (obj.entryType === 'TimelinePinEntry' || obj.type === 'TimelinePinEntry') {
      return true;
    }
    if (typeof obj.entryId === 'string' && obj.entryId.startsWith('pinned-tweet')) {
      return true;
    }
    return false;
  }

  function extractFromAdaptiveSearch(json, operationName, tweetsMap) {
    const go = json && json.globalObjects;
    if (!go || !go.tweets || typeof go.tweets !== 'object') return false;

    const users = go.users && typeof go.users === 'object' ? go.users : {};
    const keys = Object.keys(go.tweets);
    for (const k of keys) {
      const legacyTweet = go.tweets[k];
      if (!legacyTweet || typeof legacyTweet !== 'object') continue;
      const user = legacyTweet.user_id_str ? users[legacyTweet.user_id_str] : null;
      const normalized = normalizeTweetNode(
        {
          rest_id: legacyTweet.id_str || k,
          legacy: legacyTweet,
          views: legacyTweet.ext_views ? { count: legacyTweet.ext_views.count } : undefined,
        },
        {
          fallbackUser: user,
          operationName: operationName || 'AdaptiveSearch',
          source: 'graphql',
          isPinned: false,
        }
      );
      if (normalized && !tweetsMap.has(normalized.id)) {
        tweetsMap.set(normalized.id, normalized);
      }
    }
    return keys.length > 0;
  }

  function extractTweetsFromGraphQL(json, operationName) {
    const opName = typeof operationName === 'string' ? operationName : '';
    const tweetsMap = new Map();
    let bottomCursor = null;
    let hasTimelineEntries = false;

    if (!json || typeof json !== 'object') {
      return { tweets: [], bottomCursor: null, hasTimelineEntries: false };
    }

    if (extractFromAdaptiveSearch(json, opName, tweetsMap)) {
      hasTimelineEntries = true;
    }

    const visited = new WeakSet();
    const stack = [{ value: json, isPinned: false }];

    while (stack.length > 0) {
      const current = stack.pop();
      const obj = current.value;
      if (!obj || typeof obj !== 'object') continue;
      if (visited.has(obj)) continue;
      visited.add(obj);

      if (Array.isArray(obj)) {
        for (let i = obj.length - 1; i >= 0; i--) {
          stack.push({ value: obj[i], isPinned: current.isPinned });
        }
        continue;
      }

      const nextPinned = current.isPinned || isPinnedEntryObject(obj);

      if (
        (obj.cursorType === 'Bottom' || obj.cursor_type === 'Bottom') &&
        typeof obj.value === 'string' &&
        obj.value
      ) {
        bottomCursor = obj.value;
      }

      // Extract tweet from tweet_results.result or direct Tweet node without recursing into quoted/retweeted children
      const directCandidate =
        obj.tweet_results && typeof obj.tweet_results === 'object' && obj.tweet_results.result
          ? obj.tweet_results.result
          : (obj.__typename === 'Tweet' || obj.__typename === 'TweetWithVisibilityResults') &&
              (obj.legacy || obj.tweet)
            ? obj
            : null;
      if (directCandidate) {
        const normalized = normalizeTweetNode(directCandidate, {
          operationName: opName,
          source: 'graphql',
          isPinned: nextPinned,
        });
        if (normalized) {
          const existing = tweetsMap.get(normalized.id);
          if (!existing) {
            tweetsMap.set(normalized.id, normalized);
          } else if (nextPinned && !existing.isPinned) {
            existing.isPinned = true;
          }
        }
        continue;
      }

      const keys = Object.keys(obj);
      for (let i = keys.length - 1; i >= 0; i--) {
        const key = keys[i];
        // Never leak nested quoted or retweeted tweet objects into the author's timeline
        if (key === 'quoted_status_result' || key === 'retweeted_status_result') {
          continue;
        }
        if (key === 'user_results' || key === 'core') {
          continue;
        }
        const child = obj[key];
        if ((key === 'instructions' || key === 'entries' || key === 'moduleItems') && Array.isArray(child) && child.length > 0) {
          hasTimelineEntries = true;
        }
        if (child && typeof child === 'object') {
          stack.push({ value: child, isPinned: nextPinned });
        }
      }
    }

    return {
      tweets: Array.from(tweetsMap.values()),
      bottomCursor,
      hasTimelineEntries,
    };
  }

  const RESERVED_PATHS = new Set([
    'home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search',
    'compose', 'intent', 'hashtag', 'lists', 'bookmarks', 'communities', 'jobs',
    'tos', 'privacy', 'login', 'logout', 'signup', 'account', 'download', 'about',
    'help', 'premium', 'verified-choose', 'grok', 'oauth', 'share', 'status',
    '__bookmarks__',
  ]);
  const PROFILE_ROUTE_RE = /^\/([A-Za-z0-9_]{1,15})(?:\/(with_replies|highlights|articles|media|likes))?\/?$/i;
  const BOOKMARKS_ROUTE_RE = /^\/i\/bookmarks(?:\/([A-Za-z0-9_-]+))?\/?$/i;
  const STATUS_ROUTE_RE = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/i;
  const USER_SEARCH_Q_RE = /(?:^|\s)from:@?([A-Za-z0-9_]{1,15})(?:\s|$)/i;

  function parseXRoute(urlString) {
    const empty = { pageType: 'other', handle: null, handleLower: null, tab: null, query: '' };
    if (typeof urlString !== 'string' || !urlString) return empty;

    let parsed;
    try {
      parsed = new URL(urlString, 'https://x.com');
    } catch (_) {
      return empty;
    }

    const pathname = parsed.pathname || '/';
    const bookmarksMatch = pathname.match(BOOKMARKS_ROUTE_RE);
    if (bookmarksMatch) {
      return {
        pageType: 'bookmarks',
        handle: '__bookmarks__',
        handleLower: '__bookmarks__',
        tab: 'bookmarks',
        folderId: bookmarksMatch[1] || '',
        query: '',
      };
    }

    const statusMatch = pathname.match(STATUS_ROUTE_RE);
    if (statusMatch) {
      const handle = statusMatch[1];
      const handleLower = handle.toLowerCase();
      if (RESERVED_PATHS.has(handleLower)) return empty;
      return {
        pageType: 'status',
        handle,
        handleLower,
        tab: 'status',
        tweetId: statusMatch[2],
        query: '',
      };
    }

    if (/^\/search\/?$/i.test(pathname)) {
      const q = parsed.searchParams.get('q') || '';
      const match = q.match(USER_SEARCH_Q_RE);
      if (match) {
        const handle = match[1];
        const handleLower = handle.toLowerCase();
        if (RESERVED_PATHS.has(handleLower)) return empty;
        return {
          pageType: 'user_search',
          handle,
          handleLower,
          tab: 'search',
          query: q,
        };
      }
      return empty;
    }

    const profileMatch = pathname.match(PROFILE_ROUTE_RE);
    if (profileMatch) {
      const handle = profileMatch[1];
      const handleLower = handle.toLowerCase();
      if (RESERVED_PATHS.has(handleLower)) return empty;
      return {
        pageType: 'profile',
        handle,
        handleLower,
        tab: profileMatch[2] ? profileMatch[2].toLowerCase() : 'posts',
        query: '',
      };
    }

    return empty;
  }

  const BOOKMARKS_CACHE_KEY = '__bookmarks__';
  const BOOKMARKS_FOLDER_PREFIX = '__bookmarks__:';
  const BOOKMARK_FOLDER_ID_RE = /^[A-Za-z0-9_-]+$/;

  function sanitizeBookmarkFolderId(folderId) {
    const id = typeof folderId === 'string' ? folderId.trim() : '';
    return BOOKMARK_FOLDER_ID_RE.test(id) ? id : '';
  }

  function bookmarksCacheKey(folderId) {
    const id = sanitizeBookmarkFolderId(folderId);
    return id ? BOOKMARKS_FOLDER_PREFIX + id : BOOKMARKS_CACHE_KEY;
  }

  function isBookmarksCacheKey(key) {
    const value = typeof key === 'string' ? key.trim().toLowerCase() : '';
    return value === BOOKMARKS_CACHE_KEY || value.startsWith(BOOKMARKS_FOLDER_PREFIX);
  }

  function isBookmarksFolderCacheKey(key) {
    const value = typeof key === 'string' ? key.trim() : '';
    return value.toLowerCase().startsWith(BOOKMARKS_FOLDER_PREFIX) && Boolean(sanitizeBookmarkFolderId(value.slice(BOOKMARKS_FOLDER_PREFIX.length)));
  }

  function topCacheKey(route) {
    if (!route || typeof route !== 'object') return '';
    if (route.pageType === 'bookmarks') return bookmarksCacheKey(route.folderId);
    return typeof route.handleLower === 'string' ? route.handleLower : '';
  }

  function parseBookmarkFolderId(url) {
    if (typeof url !== 'string' || !url) return '';
    try {
      const parsed = new URL(url, 'https://x.com');
      const raw = parsed.searchParams.get('variables');
      if (!raw) return '';
      const vars = JSON.parse(raw);
      return sanitizeBookmarkFolderId(vars && (vars.bookmark_collection_id || vars.bookmarkCollectionId || vars.folderId));
    } catch (_) {
      return '';
    }
  }

  function posNum(val) {
    return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : 0;
  }

  function computeHeatScore(tweet) {
    if (!tweet || typeof tweet !== 'object') return 0;
    const score =
      posNum(tweet.likes) * 1 +
      posNum(tweet.retweets) * 3 +
      posNum(tweet.quotes) * 3.5 +
      posNum(tweet.bookmarks) * 2.5 +
      posNum(tweet.replies) * 2 +
      posNum(tweet.views) * 0.01;
    return Math.round(score * 10) / 10;
  }

  function computeEngagementRate(tweet) {
    if (!tweet || typeof tweet !== 'object') return 0;
    const views = posNum(tweet.views);
    if (views < 100) return 0;
    const engagements =
      posNum(tweet.likes) +
      posNum(tweet.retweets) +
      posNum(tweet.replies) +
      posNum(tweet.quotes) +
      posNum(tweet.bookmarks);
    return Math.round((engagements / views) * 10000) / 100;
  }

  function mergeTweetRecord(existing, incoming) {
    if (!existing) {
      return Object.assign({}, incoming, {
        media: Array.isArray(incoming.media) ? incoming.media.slice() : [],
      });
    }

    const existingIsGql = existing.source === 'graphql';
    const incomingIsGql = incoming.source === 'graphql';

    if (existingIsGql && !incomingIsGql) {
      return Object.assign({}, existing, {
        likes: Math.max(posNum(existing.likes), posNum(incoming.likes)),
        retweets: Math.max(posNum(existing.retweets), posNum(incoming.retweets)),
        replies: Math.max(posNum(existing.replies), posNum(incoming.replies)),
        bookmarks: Math.max(posNum(existing.bookmarks), posNum(incoming.bookmarks)),
        views: Math.max(posNum(existing.views), posNum(incoming.views)),
        isPinned: Boolean(existing.isPinned || incoming.isPinned),
        fromSearch: Boolean(existing.fromSearch || incoming.fromSearch),
      });
    }

    const base = Object.assign({}, existing, incoming);
    base.likes = Math.max(posNum(existing.likes), posNum(incoming.likes));
    base.retweets = Math.max(posNum(existing.retweets), posNum(incoming.retweets));
    base.replies = Math.max(posNum(existing.replies), posNum(incoming.replies));
    base.quotes = Math.max(posNum(existing.quotes), posNum(incoming.quotes));
    base.bookmarks = Math.max(posNum(existing.bookmarks), posNum(incoming.bookmarks));
    base.views = Math.max(posNum(existing.views), posNum(incoming.views));
    base.authorHandle = incoming.authorHandle || existing.authorHandle || '';
    base.authorName = incoming.authorName || existing.authorName || base.authorHandle;
    base.authorAvatar = incoming.authorAvatar || existing.authorAvatar || '';
    base.text =
      incoming.text && incoming.text.length >= (existing.text || '').length
        ? incoming.text
        : existing.text || incoming.text || '';
    base.articleTitle = incoming.articleTitle || existing.articleTitle || '';
    base.createdAtMs = incoming.createdAtMs || existing.createdAtMs || 0;
    base.createdAtIso = incoming.createdAtIso || existing.createdAtIso || '';
    base.conversationId = incoming.conversationId || existing.conversationId || '';
    base.inReplyToStatusId = incoming.inReplyToStatusId || existing.inReplyToStatusId || '';
    base.isPinned = Boolean(existing.isPinned || incoming.isPinned);
    base.fromSearch = Boolean(existing.fromSearch || incoming.fromSearch);
    base.source = incomingIsGql || existingIsGql ? 'graphql' : 'dom';

    if (Array.isArray(incoming.media) && incoming.media.length >= (existing.media || []).length) {
      base.media = incoming.media.slice();
    } else if (Array.isArray(existing.media)) {
      base.media = existing.media.slice();
    } else {
      base.media = [];
    }
    base.hasMedia = base.media.length > 0 || Boolean(base.hasMedia);
    base.hasPhoto = base.media.some((m) => m.type === 'photo') || Boolean(base.hasPhoto);
    base.hasVideo =
      base.media.some((m) => m.type === 'video' || m.type === 'animated_gif') ||
      Boolean(base.hasVideo);

    if (SAFE_HANDLE_RE.test(base.authorHandle || '') && /^\d+$/.test(String(base.id || ''))) {
      base.url = 'https://x.com/' + base.authorHandle + '/status/' + base.id;
    } else if (/^\d+$/.test(String(base.id || ''))) {
      base.url = 'https://x.com/i/status/' + base.id;
    } else {
      base.url = safeHttpsUrl(base.url);
    }

    return base;
  }

  function mergeTweets(storeMap, incomingTweets) {
    let addedCount = 0;
    let updatedCount = 0;
    if (!(storeMap instanceof Map) || !Array.isArray(incomingTweets)) {
      return { addedCount: 0, updatedCount: 0, totalCount: storeMap instanceof Map ? storeMap.size : 0 };
    }

    for (const raw of incomingTweets) {
      if (!raw || !raw.id) continue;
      const key = String(raw.id);
      const existing = storeMap.get(key);
      if (!existing) {
        storeMap.set(key, mergeTweetRecord(null, raw));
        addedCount += 1;
      } else {
        const merged = mergeTweetRecord(existing, raw);
        const changed =
          merged.source !== existing.source ||
          merged.likes !== existing.likes ||
          merged.views !== existing.views ||
          merged.retweets !== existing.retweets ||
          merged.bookmarks !== existing.bookmarks ||
          merged.replies !== existing.replies ||
          merged.quotes !== existing.quotes ||
          merged.text !== existing.text ||
          merged.authorAvatar !== existing.authorAvatar ||
          merged.media.length !== (Array.isArray(existing.media) ? existing.media.length : 0) ||
          merged.isPinned !== existing.isPinned ||
          merged.fromSearch !== existing.fromSearch;
        storeMap.set(key, merged);
        if (changed) updatedCount += 1;
      }
    }

    return { addedCount, updatedCount, totalCount: storeMap.size };
  }

  function getTimeRangeCutoffMs(timeRange, nowMs) {
    const dayMs = 24 * 60 * 60 * 1000;
    switch (timeRange) {
      case '7d': return nowMs - 7 * dayMs;
      case '30d': return nowMs - 30 * dayMs;
      case '90d': return nowMs - 90 * dayMs;
      case '1y': return nowMs - 365 * dayMs;
      default: return 0;
    }
  }

  function filterAndSortTweets(tweets, options) {
    const opts = options || {};
    const list = Array.isArray(tweets) ? tweets : [];
    const rawTargetHandle =
      typeof opts.targetHandle === 'string' && opts.targetHandle.trim()
        ? opts.targetHandle.trim().replace(/^@/, '').toLowerCase()
        : '';
    const targetHandleLower = isBookmarksCacheKey(rawTargetHandle) ? '' : rawTargetHandle;
    const excludeRetweets = opts.excludeRetweets !== undefined ? Boolean(opts.excludeRetweets) : true;
    const excludeReplies = opts.excludeReplies !== undefined ? Boolean(opts.excludeReplies) : true;
    const mediaFilter = opts.mediaFilter || 'all';
    const timeRange = opts.timeRange || 'all';
    const minLikes = posNum(Number(opts.minLikes));
    const keyword = typeof opts.keyword === 'string' ? opts.keyword.trim().toLowerCase() : '';
    const sortBy = opts.sortBy || 'heat';
    const nowMs = typeof opts.nowMs === 'number' && opts.nowMs > 0 ? opts.nowMs : Date.now();
    const cutoffMs = getTimeRangeCutoffMs(timeRange, nowMs);

    const keyed = [];
    for (let i = 0; i < list.length; i += 1) {
      const tweet = list[i];
      if (!tweet || !tweet.id) continue;
      if (targetHandleLower) {
        const ah = tweet.authorHandle || '';
        if (ah !== targetHandleLower && ah.toLowerCase() !== targetHandleLower) continue;
      }
      if (excludeRetweets && tweet.isRetweet) continue;
      if (excludeReplies && tweet.isReply) continue;
      if (mediaFilter !== 'all') {
        if (mediaFilter === 'media' && !tweet.hasMedia && !tweet.isArticle) continue;
        if (mediaFilter === 'photo' && !tweet.hasPhoto) continue;
        if (mediaFilter === 'video' && !tweet.hasVideo) continue;
        if (mediaFilter === 'article' && !tweet.isArticle) continue;
      }
      const created = tweet.createdAtMs > 0 ? tweet.createdAtMs : 0;
      if (cutoffMs > 0 && created < cutoffMs) continue;
      const likes = tweet.likes > 0 ? tweet.likes : 0;
      if (minLikes > 0 && likes < minLikes) continue;
      if (keyword) {
        const haystack = (
          (tweet.text || '') + ' ' +
          (tweet.articleTitle || '') + ' ' +
          (tweet.authorHandle || '') + ' ' +
          (tweet.authorName || '')
        ).toLowerCase();
        if (!haystack.includes(keyword)) continue;
      }

      const retweets = tweet.retweets > 0 ? tweet.retweets : 0;
      const quotes = tweet.quotes > 0 ? tweet.quotes : 0;
      const bookmarks = tweet.bookmarks > 0 ? tweet.bookmarks : 0;
      const replies = tweet.replies > 0 ? tweet.replies : 0;
      const views = tweet.views > 0 ? tweet.views : 0;
      const heatScore = Math.round((likes + retweets * 3 + quotes * 3.5 + bookmarks * 2.5 + replies * 2 + views * 0.01) * 10) / 10;
      const engagementRate = views < 100 ? 0 : Math.round(((likes + retweets + replies + quotes + bookmarks) / views) * 10000) / 100;

      let primary;
      switch (sortBy) {
        case 'likes': primary = likes; break;
        case 'views': primary = views; break;
        case 'retweets': primary = retweets; break;
        case 'bookmarks': primary = bookmarks; break;
        case 'replies': primary = replies; break;
        case 'engagementRate': primary = engagementRate; break;
        case 'newest': primary = created; break;
        case 'heat':
        default: primary = heatScore; break;
      }

      keyed.push([
        { ...tweet, _heatScore: heatScore, _engagementRate: engagementRate },
        primary,
        likes,
        views,
        created,
      ]);
    }

    keyed.sort((a, b) => (b[1] - a[1]) || (b[2] - a[2]) || (b[3] - a[3]) || (b[4] - a[4]));
    const results = new Array(keyed.length);
    for (let i = 0; i < keyed.length; i += 1) results[i] = keyed[i][0];
    return results;
  }

  function buildAdvancedSearchUrl(handle, opts) {
    const cleanHandle = String(handle || '').trim().replace(/^@/, '');
    const options = opts || {};
    const origin =
      typeof options.origin === 'string' && /^https:\/\/(?:mobile\.)?(?:x|twitter)\.com$/i.test(options.origin)
        ? options.origin
        : 'https://x.com';
    const parts = ['from:' + cleanHandle];
    if (options.excludeRetweets !== false) parts.push('-filter:retweets');
    if (options.excludeReplies !== false) parts.push('-filter:replies');
    const minLikes = posNum(Number(options.minLikes));
    if (minLikes > 0) parts.push('min_faves:' + Math.floor(minLikes));
    if (options.mediaOnly === 'images' || options.mediaOnly === 'photo') parts.push('filter:images');
    else if (options.mediaOnly === 'videos' || options.mediaOnly === 'video') parts.push('filter:videos');
    else if (options.mediaOnly === true || options.mediaOnly === 'media') parts.push('filter:media');
    if (typeof options.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.since.trim())) {
      parts.push('since:' + options.since.trim());
    }
    return origin + '/search?q=' + encodeURIComponent(parts.join(' ')) + '&src=typed_query&f=top';
  }

  function formatCompactCount(value, lang = 'en') {
    const n = posNum(Number(value));
    if (isZhLang(lang)) {
      if (n >= 1e8) return (n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, '') + '亿';
      if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '') + '万';
      if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
      return String(Math.round(n));
    }
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return String(Math.round(n));
  }

  function formatDateShort(ms) {
    const n = posNum(ms);
    if (!n) return '';
    const d = new Date(n);
    return (
      d.getFullYear() +
      '-' +
      String(d.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(d.getDate()).padStart(2, '0')
    );
  }

  function describeTweetType(tweet, lang = 'en') {
    const zh = isZhLang(lang);
    const tags = [];
    if (tweet.isPinned) tags.push(zh ? '置顶' : 'Pinned');
    if (tweet.isArticle) tags.push(zh ? '文章' : 'Article');
    if (tweet.hasVideo) tags.push(zh ? '视频' : 'Video');
    else if (tweet.hasPhoto) tags.push(zh ? '图片' : 'Photo');
    if (tweet.isQuote) tags.push(zh ? '引用' : 'Quote');
    if (tweet.isSelfThread) tags.push(zh ? '串推' : 'Thread');
    else if (tweet.isReply) tags.push(zh ? '回复' : 'Reply');
    if (tweet.isRetweet) tags.push(zh ? '转推' : 'Repost');
    return tags.length > 0 ? tags.join('/') : zh ? '文字' : 'Text';
  }

  function sanitizeCsvCell(value, neutralizeFormula) {
    let str = value === null || value === undefined ? '' : String(value);
    const needsPrefix = neutralizeFormula && /^[\s\u00a0\x0b\x0c]*[=+\-@\t\r]/.test(str);
    str = str.replace(/\r\n|\r|\n/g, ' ');
    if (needsPrefix || (neutralizeFormula && /^[\s\u00a0\x0b\x0c]*[=+\-@\t\r]/.test(str))) {
      str = "'" + str;
    }
    if (/[",\n\r]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  function formatAuthorCsvValue(tweet) {
    const handle = typeof tweet.authorHandle === 'string' ? tweet.authorHandle.trim().replace(/^@/, '') : '';
    const name = typeof tweet.authorName === 'string' ? tweet.authorName.trim() : '';
    if (name && handle && name.toLowerCase() !== handle.toLowerCase()) {
      return name + ' (@' + handle + ')';
    }
    if (handle) return '@' + handle;
    return name;
  }

  function exportToCSV(tweets, lang = 'en', opts = {}) {
    const zh = isZhLang(lang);
    const includeAuthor = Boolean(opts && opts.includeAuthor);
    const header = includeAuthor
      ? zh
        ? '排名,作者,综合热度,点赞,浏览,转发,收藏,评论,引用,互动率(%),发布时间,类型,媒体数,内容摘要,推文链接'
        : 'Rank,Author,HeatScore,Likes,Views,Reposts,Bookmarks,Replies,Quotes,EngagementRate(%),Date,Type,MediaCount,Summary,URL'
      : zh
        ? '排名,综合热度,点赞,浏览,转发,收藏,评论,引用,互动率(%),发布时间,类型,媒体数,内容摘要,推文链接'
        : 'Rank,HeatScore,Likes,Views,Reposts,Bookmarks,Replies,Quotes,EngagementRate(%),Date,Type,MediaCount,Summary,URL';
    const list = Array.isArray(tweets) ? tweets : [];
    const lines = [header];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const heat = typeof t._heatScore === 'number' ? t._heatScore : computeHeatScore(t);
      const er = typeof t._engagementRate === 'number' ? t._engagementRate : computeEngagementRate(t);
      const summary = t.articleTitle ? '[' + t.articleTitle + '] ' + (t.text || '') : t.text || '';
      const safeUrl = safeHttpsUrl(t.url);
      const rawRow = includeAuthor
        ? [
            i + 1, formatAuthorCsvValue(t), heat, posNum(t.likes), posNum(t.views), posNum(t.retweets),
            posNum(t.bookmarks), posNum(t.replies), posNum(t.quotes), er,
            formatDateShort(t.createdAtMs), describeTweetType(t, lang),
            Array.isArray(t.media) ? t.media.length : 0, summary, safeUrl,
          ]
        : [
            i + 1, heat, posNum(t.likes), posNum(t.views), posNum(t.retweets),
            posNum(t.bookmarks), posNum(t.replies), posNum(t.quotes), er,
            formatDateShort(t.createdAtMs), describeTweetType(t, lang),
            Array.isArray(t.media) ? t.media.length : 0, summary, safeUrl,
          ];
      const row = rawRow.map((cell, idx) =>
        sanitizeCsvCell(cell, includeAuthor ? idx === 1 || idx >= 13 : idx >= 12)
      );
      lines.push(row.join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  function exportToJSON(tweets, lang = 'en') {
    const list = Array.isArray(tweets) ? tweets : [];
    return JSON.stringify(
      list.map((t, i) => {
        const safeMedia = Array.isArray(t.media)
          ? t.media
              .map((m) => {
                if (!m || typeof m !== 'object') return null;
                const type = m.type === 'video' || m.type === 'animated_gif' ? m.type : 'photo';
                const url = safeMediaUrl(m.url, type);
                const thumbUrl = safeMediaUrl(m.thumbUrl, 'photo');
                const mediaUrlHttps = safeMediaUrl(m.media_url_https, 'photo');
                if (!url && !thumbUrl && !mediaUrlHttps) return null;
                return Object.assign({}, m, {
                  url: url || thumbUrl || mediaUrlHttps,
                  thumbUrl: thumbUrl || url || mediaUrlHttps,
                  media_url_https: mediaUrlHttps || thumbUrl || '',
                });
              })
              .filter(Boolean)
          : [];
        return {
          rank: i + 1,
          id: t.id,
          url: safeHttpsUrl(t.url),
          authorHandle: t.authorHandle,
          authorName: t.authorName,
          heatScore: typeof t._heatScore === 'number' ? t._heatScore : computeHeatScore(t),
          engagementRate:
            typeof t._engagementRate === 'number' ? t._engagementRate : computeEngagementRate(t),
          likes: posNum(t.likes),
          views: posNum(t.views),
          retweets: posNum(t.retweets),
          bookmarks: posNum(t.bookmarks),
          replies: posNum(t.replies),
          quotes: posNum(t.quotes),
          createdAtIso: t.createdAtIso || '',
          type: describeTweetType(t, lang),
          isPinned: Boolean(t.isPinned),
          isArticle: Boolean(t.isArticle),
          isRetweet: Boolean(t.isRetweet),
          isReply: Boolean(t.isReply),
          fromSearch: Boolean(t.fromSearch),
          mediaCount: safeMedia.length,
          media: safeMedia,
          articleTitle: t.articleTitle || '',
          text: t.text || '',
        };
      }),
      null,
      2
    );
  }

  function queryAllList(root, sel) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    try {
      const list = root.querySelectorAll(sel);
      return list ? Array.from(list) : [];
    } catch (_) {
      return [];
    }
  }

  function isInsideExtensionUi(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('#xkit-ui') || el.closest('#xmd-plus-ui') || el.closest('#xtp-suite-ui'));
  }

  function inQuote(el, article) {
    if (!el || typeof el.closest !== 'function') return false;
    const q = el.closest('div[role="link"]');
    if (!q || q === article) return false;
    return typeof article.contains === 'function' ? article.contains(q) : true;
  }

  function ownFirst(article, sel) {
    for (const el of queryAllList(article, sel)) {
      if (!inQuote(el, article)) return el;
    }
    return null;
  }

  function quotedFirst(article, sel) {
    for (const el of queryAllList(article, sel)) {
      if (inQuote(el, article)) return el;
    }
    return null;
  }

  function isTranslationNode(el) {
    if (!el) return false;
    if (typeof el.matches === 'function') {
      try {
        if (el.matches(TRANSLATION_SELECTOR)) return true;
      } catch (_) {
        // fall through to class attribute check
      }
    }
    const cls =
      (typeof el.getAttribute === 'function' && el.getAttribute('class')) ||
      (typeof el.className === 'string' && el.className) ||
      '';
    return typeof cls === 'string' && cls.includes('immersive-translate-target');
  }

  function extractCleanText(el) {
    if (!el) return '';
    if (!el.childNodes || !el.childNodes.length) {
      return (el.textContent || '').trim();
    }
    let out = '';
    const walk = (node) => {
      const children = node && node.childNodes;
      if (!children) return;
      for (const child of children) {
        if (!child) continue;
        if (child.nodeType === 3) {
          out += child.nodeValue || '';
        } else if (child.nodeType === 1) {
          if (isTranslationNode(child)) continue;
          const tag = String(child.tagName || '').toUpperCase();
          if (tag === 'IMG') {
            out += (typeof child.getAttribute === 'function' && child.getAttribute('alt')) || '';
          } else if (tag === 'BR') {
            out += '\n';
          } else if (child.childNodes && child.childNodes.length) {
            walk(child);
          } else if (typeof child.textContent === 'string') {
            out += child.textContent;
          }
        }
      }
    };
    walk(el);
    return out.trim();
  }

  function parseStatusHref(rawHref) {
    if (typeof rawHref !== 'string' || !rawHref) return null;
    let pathname = rawHref;
    try {
      if (/^https?:\/\//i.test(rawHref)) pathname = new URL(rawHref).pathname;
    } catch (_) {
      return null;
    }
    const match = pathname.match(STATUS_HREF_RE);
    if (!match) return null;
    return { authorHandle: match[1], id: match[2] };
  }

  function parseTimestamp(datetime, id) {
    let createdAtMs = 0;
    if (datetime) {
      const parsed = Date.parse(datetime);
      if (Number.isFinite(parsed) && parsed > 0) {
        createdAtMs = parsed;
      }
    }
    if (!createdAtMs && id) {
      createdAtMs = snowflakeToMs(id);
    }
    return {
      createdAtMs,
      createdAtIso: createdAtMs ? new Date(createdAtMs).toISOString() : '',
    };
  }

  function extractMetricFromElement(el) {
    if (!el) return 0;
    const text = (el.textContent || '').trim();
    if (text) {
      const n = parseCompactNumber(text);
      if (n > 0) return n;
    }
    const aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria) {
      const m = aria.match(FIRST_NUMBER_RE);
      if (m) return parseCompactNumber(m[1]);
    }
    return 0;
  }

  function extractPrimaryStatusLink(article) {
    const anchors = queryAllList(article, 'a[href*="/status/"]');
    for (const a of anchors) {
      if (inQuote(a, article)) continue;
      const timeEl = typeof a.querySelector === 'function' ? a.querySelector('time') : null;
      if (!timeEl) continue;
      const parsed = parseStatusHref((typeof a.getAttribute === 'function' && a.getAttribute('href')) || '');
      if (parsed) {
        return {
          authorHandle: parsed.authorHandle,
          id: parsed.id,
          datetime: (typeof timeEl.getAttribute === 'function' && timeEl.getAttribute('datetime')) || '',
        };
      }
    }
    return null;
  }

  function pushMediaItem(media, seenMedia, type, rawSrc) {
    const src = safeMediaUrl(rawSrc, type);
    if (!src || seenMedia.has(src)) return;
    seenMedia.add(src);
    media.push({
      type,
      url: src,
      thumbUrl: src,
      durationMs: 0,
      video_info: null,
      media_url_https: src,
    });
  }

  function getAttr(el, name) {
    return el && typeof el.getAttribute === 'function' ? el.getAttribute(name) || '' : '';
  }

  function extractLegacyDomTweet(article) {
    const statusInfo = extractPrimaryStatusLink(article);
    if (!statusInfo) return null;

    const { authorHandle, id, datetime } = statusInfo;
    const userNameBox = ownFirst(article, '[data-testid="User-Name"]');
    const firstSpan = userNameBox && typeof userNameBox.querySelector === 'function'
      ? userNameBox.querySelector('span')
      : null;
    const authorName = (firstSpan && extractCleanText(firstSpan)) || authorHandle;
    const avatarImg = ownFirst(article, '[data-testid="Tweet-User-Avatar"] img');
    const avatarSrc = getAttr(avatarImg, 'src');
    const authorAvatar = safeHttpsUrl(avatarSrc);

    const textEl = ownFirst(article, '[data-testid="tweetText"]');
    const text = textEl ? extractCleanText(textEl) : '';
    const socialCtx = ownFirst(article, '[data-testid="socialContext"]');
    const socialText = socialCtx ? extractCleanText(socialCtx) : '';
    const isRetweet = REPOST_CONTEXT_RE.test(socialText);
    const isPinned = PINNED_CONTEXT_RE.test(socialText);
    const isQuote = Boolean(quotedFirst(article, '[data-testid="tweetText"]'));

    const replies = extractMetricFromElement(ownFirst(article, '[data-testid="reply"]'));
    const retweets = extractMetricFromElement(ownFirst(article, '[data-testid="retweet"]'));
    const likes = extractMetricFromElement(ownFirst(article, '[data-testid="like"]'));
    const bookmarks = extractMetricFromElement(ownFirst(article, '[data-testid="bookmark"]'));
    const views = extractMetricFromElement(
      ownFirst(article, 'a[href*="/status/' + id + '/analytics"], a[href*="/analytics"]')
    );

    const { createdAtMs, createdAtIso } = parseTimestamp(datetime, id);

    const media = [];
    const seenMedia = new Set();
    for (const img of queryAllList(article, '[data-testid="tweetPhoto"] img')) {
      if (inQuote(img, article)) continue;
      pushMediaItem(media, seenMedia, 'photo', img.currentSrc || getAttr(img, 'src') || img.src || '');
    }
    for (const video of queryAllList(article, 'video')) {
      if (inQuote(video, article)) continue;
      const poster = getAttr(video, 'poster');
      const safePoster = safeMediaUrl(poster, 'video');
      const key = safePoster || 'video:' + media.length;
      if (seenMedia.has(key)) continue;
      seenMedia.add(key);
      media.push({
        type: 'video',
        url: safePoster,
        thumbUrl: safePoster,
        durationMs: 0,
        video_info: null,
        media_url_https: safePoster,
      });
    }

    return {
      id,
      url: 'https://x.com/' + authorHandle + '/status/' + id,
      authorHandle,
      authorName,
      authorAvatar,
      text,
      articleTitle: '',
      likes,
      retweets,
      replies,
      quotes: 0,
      bookmarks,
      views,
      createdAtMs,
      createdAtIso,
      isRetweet,
      isReply: false,
      isSelfThread: false,
      isReplyToOther: false,
      replyToHandle: '',
      isQuote,
      isArticle: false,
      isPinned,
      media,
      hasMedia: media.length > 0,
      hasPhoto: media.some((m) => m.type === 'photo'),
      hasVideo: media.some((m) => m.type === 'video' || m.type === 'animated_gif'),
      source: 'dom',
      operation: 'DomFallback',
      fromSearch: false,
    };
  }

  function extractDec2026DomTweet(post) {
    const rawHref = getAttr(post, 'data-href') || (post.dataset && post.dataset.href) || '';
    const statusInfo = parseStatusHref(rawHref);
    if (!statusInfo) return null;
    if (ownFirst(post, '[id$="-promoted"]')) return null;

    const timeEl = ownFirst(post, '[id$="-time"]');
    if (!timeEl) return null;

    const { authorHandle, id } = statusInfo;
    const authorEl = ownFirst(post, '[id$="-author"]');
    const nameEl =
      authorEl && typeof authorEl.querySelector === 'function'
        ? authorEl.querySelector('[dir="auto"]') || authorEl.querySelector('span') || authorEl
        : authorEl;
    const rawName = nameEl ? extractCleanText(nameEl).split('\n')[0].trim() : '';
    const authorName = rawName || authorHandle;

    const targetAlt = '@' + authorHandle.toLowerCase();
    let avatarImg = null;
    for (const img of queryAllList(post, 'img')) {
      if (inQuote(img, post)) continue;
      if (getAttr(img, 'alt').toLowerCase() === targetAlt) {
        avatarImg = img;
        break;
      }
    }
    if (!avatarImg) avatarImg = ownFirst(post, '.x-avatar img');
    const avatarSrc = getAttr(avatarImg, 'src') || (avatarImg && avatarImg.src) || '';
    const authorAvatar = safeHttpsUrl(avatarSrc);

    const textEl = ownFirst(post, '[id$="-text"]');
    const text = textEl ? extractCleanText(textEl) : '';
    const socialEl = ownFirst(post, '[id$="-social"]');
    const socialText = socialEl ? extractCleanText(socialEl) : '';
    const isRetweet = REPOST_CONTEXT_RE.test(socialText);
    const isPinned = PINNED_CONTEXT_RE.test(socialText);

    const quoteFrame = typeof post.querySelector === 'function' ? post.querySelector('div[role="link"]') : null;
    const isQuote = Boolean(
      quoteFrame &&
        typeof quoteFrame.querySelector === 'function' &&
        (quoteFrame.querySelector('.letterforms-chirp') ||
          quoteFrame.querySelector('[dir="auto"][lang]') ||
          quoteFrame.querySelector('[dir="auto"]'))
    );

    const replies = extractMetricFromElement(ownFirst(post, '[data-testid="reply"]'));
    const retweets = extractMetricFromElement(ownFirst(post, '[data-testid="retweet"]'));
    const likes = extractMetricFromElement(ownFirst(post, '[data-testid="like"]'));
    const bookmarks = extractMetricFromElement(ownFirst(post, '[data-testid="bookmark"]'));
    const views = extractMetricFromElement(
      ownFirst(post, 'a[href*="/status/' + id + '/analytics"], a[href*="/analytics"]')
    );

    const innerTime = typeof timeEl.querySelector === 'function' ? timeEl.querySelector('time') : null;
    const datetime = getAttr(timeEl, 'datetime') || getAttr(innerTime, 'datetime');
    const { createdAtMs, createdAtIso } = parseTimestamp(datetime, id);

    const media = [];
    const seenMedia = new Set();
    const attachmentSelector = '[id$="-attachments"] img:not(.x-avatar img), [id$="-attachments"] video[poster]';
    for (const el of queryAllList(post, attachmentSelector)) {
      if (inQuote(el, post)) continue;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'VIDEO') {
        const safePoster = safeMediaUrl(getAttr(el, 'poster'), 'video');
        if (!safePoster) continue;
        pushMediaItem(media, seenMedia, 'video', safePoster);
      } else {
        if (typeof el.closest === 'function' && el.closest('.x-avatar')) continue;
        pushMediaItem(media, seenMedia, 'photo', el.currentSrc || getAttr(el, 'src') || el.src || '');
      }
    }

    return {
      id,
      url: 'https://x.com/' + authorHandle + '/status/' + id,
      authorHandle,
      authorName,
      authorAvatar,
      text,
      articleTitle: '',
      likes,
      retweets,
      replies,
      quotes: 0,
      bookmarks,
      views,
      createdAtMs,
      createdAtIso,
      isRetweet,
      isReply: false,
      isSelfThread: false,
      isReplyToOther: false,
      replyToHandle: '',
      isQuote,
      isArticle: false,
      isPinned,
      media,
      hasMedia: media.length > 0,
      hasPhoto: media.some((m) => m.type === 'photo'),
      hasVideo: media.some((m) => m.type === 'video' || m.type === 'animated_gif'),
      source: 'dom',
      operation: 'DomFallback',
      fromSearch: false,
    };
  }

  function scanVisibleDomTweets(doc) {
    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    if (!targetDoc || typeof targetDoc.querySelectorAll !== 'function') return [];

    const nodes = queryAllList(targetDoc, TWEET_SELECTOR);
    const results = [];
    const seenIds = new Set();

    for (const node of nodes) {
      if (!node || isInsideExtensionUi(node)) continue;
      const tag = String(node.tagName || '').toUpperCase();
      const isLegacy = tag === 'ARTICLE' || getAttr(node, 'data-testid') === 'tweet';
      const tweet = isLegacy ? extractLegacyDomTweet(node) : extractDec2026DomTweet(node);
      if (!tweet || seenIds.has(tweet.id)) continue;
      seenIds.add(tweet.id);
      results.push(tweet);
    }

    return results;
  }

  function createAutoScanner(callbacks) {
    const cb = callbacks || {};
    const schedule = typeof cb.scheduleFn === 'function' ? cb.scheduleFn : (fn, ms) => setTimeout(fn, ms);
    const cancel = typeof cb.cancelFn === 'function' ? cb.cancelFn : (id) => clearTimeout(id);
    const randomFn = typeof cb.randomFn === 'function' ? cb.randomFn : () => Math.random();
    const hasLegacyDelay = typeof cb.minDelayMs === 'number';
    const fastDelayMs = typeof cb.fastDelayMs === 'number' ? cb.fastDelayMs : (hasLegacyDelay ? cb.minDelayMs : 340);
    const fastJitterMs = typeof cb.fastJitterMs === 'number' ? cb.fastJitterMs : (hasLegacyDelay ? (typeof cb.jitterMs === 'number' ? cb.jitterMs : 450) : 180);
    const idleDelayMs = typeof cb.idleDelayMs === 'number' ? cb.idleDelayMs : (hasLegacyDelay ? cb.minDelayMs : 720);
    const idleJitterMs = typeof cb.idleJitterMs === 'number' ? cb.idleJitterMs : (hasLegacyDelay ? (typeof cb.jitterMs === 'number' ? cb.jitterMs : 450) : 280);
    const maxStalledTicks = typeof cb.maxStalledTicks === 'number' ? cb.maxStalledTicks : 10;
    const getScrollHeight = typeof cb.getScrollHeight === 'function' ? cb.getScrollHeight : null;
    const isNetworkBusy = typeof cb.isNetworkBusy === 'function' ? cb.isNetworkBusy : null;

    let status = 'idle';
    let reason = '';
    let activeHandle = '';
    let targetCount = Infinity;
    let ticks = 0;
    let stalledTicks = 0;
    let pagesFetched = 0;
    let emptyCursorStreak = 0;
    let lastBatchAdded = 0;
    let lastScrollHeight = 0;
    let startedAt = 0;
    let startCount = 0;
    let newSinceLastTick = false;
    let timerId = null;

    function clearTimer() {
      if (timerId !== null) {
        cancel(timerId);
        timerId = null;
      }
    }

    function getState() {
      const count = activeHandle && typeof cb.getCount === 'function' ? cb.getCount(activeHandle) : 0;
      const elapsedSec = startedAt > 0 ? Math.max(0.1, (Date.now() - startedAt) / 1000) : 0;
      const gained = Math.max(0, count - startCount);
      const tweetsPerSec = elapsedSec > 0 ? Math.round((gained / elapsedSec) * 10) / 10 : 0;
      return {
        status, reason, handle: activeHandle, targetCount, count,
        ticks, stalledTicks, maxStalledTicks, pagesFetched, tweetsPerSec,
      };
    }

    function emitState() {
      if (typeof cb.onStateChange === 'function') cb.onStateChange(getState());
    }

    function finish(nextStatus, nextReason) {
      clearTimer();
      status = nextStatus;
      reason = nextReason || '';
      emitState();
    }

    function scheduleNextTick(fast = false) {
      clearTimer();
      if (status !== 'scanning') return;
      const base = fast ? fastDelayMs : idleDelayMs;
      const jitter = fast ? fastJitterMs : idleJitterMs;
      const delay = base + Math.max(0, Math.round(randomFn() * jitter));
      timerId = schedule(runTick, delay);
    }

    function runTick() {
      timerId = null;
      if (status !== 'scanning') return;

      const currentHandle = typeof cb.getCurrentHandle === 'function' ? cb.getCurrentHandle() : activeHandle;
      if (!currentHandle || currentHandle.toLowerCase() !== activeHandle.toLowerCase()) {
        finish('stopped', 'route_changed');
        return;
      }

      const beforeCount = typeof cb.getCount === 'function' ? cb.getCount(activeHandle) : 0;
      if (beforeCount >= targetCount) {
        finish('completed', 'target_reached');
        return;
      }

      ticks += 1;
      const prevHeight = getScrollHeight ? (Number(getScrollHeight()) || 0) : lastScrollHeight;
      if (typeof cb.performScroll === 'function') {
        cb.performScroll({ tick: ticks, stalledTicks });
      } else if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        const docEl = typeof document !== 'undefined' ? (document.scrollingElement || document.documentElement || document.body) : null;
        const top = Math.max(0, ((docEl && docEl.scrollHeight) || 0) - (window.innerHeight || 800));
        window.scrollTo({ top, behavior: 'auto' });
      }
      if (typeof cb.onDomScan === 'function') cb.onDomScan();

      const afterHeight = getScrollHeight ? (Number(getScrollHeight()) || 0) : prevHeight;
      const heightGrew = Boolean(getScrollHeight && (afterHeight > lastScrollHeight || afterHeight > prevHeight));
      if (afterHeight > lastScrollHeight) lastScrollHeight = afterHeight;

      const afterCount = typeof cb.getCount === 'function' ? cb.getCount(activeHandle) : beforeCount;
      if (afterCount >= targetCount) {
        finish('completed', 'target_reached');
        return;
      }
      const busy = isNetworkBusy ? Boolean(isNetworkBusy()) : false;
      const wasFast = afterCount > beforeCount || newSinceLastTick || lastBatchAdded > 0;
      if (afterCount > beforeCount || newSinceLastTick || heightGrew) {
        stalledTicks = 0;
      } else if (!busy) {
        stalledTicks += 1;
      }
      newSinceLastTick = false;
      lastBatchAdded = 0;

      if (stalledTicks >= maxStalledTicks) {
        finish('completed', 'timeline_end');
        return;
      }
      emitState();
      scheduleNextTick(wasFast);
    }

    function start(options) {
      const opts = options || {};
      const handle = typeof opts.handle === 'string' ? opts.handle.trim() : '';
      if (!handle) return getState();
      clearTimer();
      activeHandle = handle;
      targetCount = typeof opts.targetCount === 'number' && opts.targetCount > 0 ? opts.targetCount : Infinity;
      ticks = 0;
      stalledTicks = 0;
      pagesFetched = 0;
      emptyCursorStreak = 0;
      lastBatchAdded = 0;
      lastScrollHeight = getScrollHeight ? (Number(getScrollHeight()) || 0) : 0;
      startedAt = Date.now();
      newSinceLastTick = false;
      reason = '';
      status = 'scanning';

      const currentCount = typeof cb.getCount === 'function' ? cb.getCount(activeHandle) : 0;
      startCount = currentCount;
      if (currentCount >= targetCount) {
        finish('completed', 'target_reached');
        return getState();
      }
      emitState();
      scheduleNextTick(false);
      return getState();
    }

    function pause() {
      if (status !== 'scanning') return getState();
      clearTimer();
      status = 'paused';
      reason = 'user_paused';
      emitState();
      return getState();
    }

    function resume() {
      if (status !== 'paused') return getState();
      status = 'scanning';
      reason = '';
      stalledTicks = 0;
      emptyCursorStreak = 0;
      emitState();
      scheduleNextTick(false);
      return getState();
    }

    function stop() {
      if (status === 'idle' || status === 'stopped') return getState();
      finish('stopped', 'user_stopped');
      return getState();
    }

    function notifyBatchReceived(info) {
      const batch = info && typeof info === 'object' ? info : {};
      const addedCount = Number(batch.addedCount) || 0;
      const hasBottomCursor = batch.hasBottomCursor !== false;
      const hadTimelineEntries = Boolean(batch.hadTimelineEntries);
      pagesFetched += 1;
      if (addedCount > 0) {
        lastBatchAdded = addedCount;
        newSinceLastTick = true;
        stalledTicks = 0;
        emptyCursorStreak = 0;
        if (status === 'scanning' && typeof cb.getCount === 'function') {
          if (cb.getCount(activeHandle) >= targetCount) {
            finish('completed', 'target_reached');
            return;
          }
          scheduleNextTick(true);
        }
        emitState();
      } else if (hadTimelineEntries && !hasBottomCursor) {
        emptyCursorStreak += 1;
        if (status === 'scanning' && emptyCursorStreak >= 2) {
          finish('completed', 'timeline_end');
          return;
        }
        emitState();
      } else if (hasBottomCursor) {
        emptyCursorStreak = 0;
      }
    }

    function notifyNewTweets(count) {
      if (count > 0) {
        lastBatchAdded = Math.max(lastBatchAdded, count);
        newSinceLastTick = true;
        stalledTicks = 0;
        if (status === 'scanning' && typeof cb.getCount === 'function') {
          if (cb.getCount(activeHandle) >= targetCount) {
            finish('completed', 'target_reached');
          }
        }
      }
    }

    function notifyRateLimited() {
      if (status === 'scanning' || status === 'paused') {
        finish('rate_limited', 'http_429');
      } else {
        reason = 'http_429';
        emitState();
      }
    }

    return { start, pause, resume, stop, notifyBatchReceived, notifyNewTweets, notifyRateLimited, getState };
  }

  return {
    RESERVED_PATHS,
    safeHttpsUrl,
    safeMediaUrl,
    isXGraphQLUrl,
    getGraphQLOperationName,
    parseCompactNumber,
    snowflakeToMs,
    normalizeTweetNode,
    extractTweetsFromGraphQL,
    parseXRoute,
    topCacheKey,
    isBookmarksCacheKey,
    isBookmarksFolderCacheKey,
    parseBookmarkFolderId,
    computeHeatScore,
    computeEngagementRate,
    mergeTweets,
    filterAndSortTweets,
    buildAdvancedSearchUrl,
    formatCompactCount,
    formatDateShort,
    exportToCSV,
    exportToJSON,
    scanVisibleDomTweets,
    createAutoScanner,
  };
}

/* X Kit — Home Timeline Rewind module (MIT, Copyright (c) 2026 yJie05up). */
function createRewind(rawEnv) {
  'use strict';

  const env = rawEnv || {};

  const MAX_ITEMS = 3000;
  const PAGE_SIZE = 80;
  const SESSION_GAP = 600000;
  const TWEET_SELECTOR = 'article[data-testid="tweet"], div[role="article"][data-href]';

  const IDB_NAME = 'xkit-rewind-v1';
  const IDB_VERSION = 1;
  const IDB_STORE = 'kv';
  const IDB_KEY = 'items';
  const FALLBACK_KEY = 'xkit-rewind-items';

  const OWN_UI_SELECTOR = '#xkit-ui, #xmd-plus-ui, #xkit-nav-btn, #xkit-profile-top-btn';
  const OWN_UI_IDS = new Set(['xkit-ui', 'xmd-plus-ui', 'xkit-nav-btn', 'xkit-profile-top-btn']);
  const TRANSLATE_SELECTOR = '[class*="immersive-translate-target"]';

  const X_EPOCH_MS = 1288834974657n;
  const MAX_MEDIA = 4;
  const RECHECK_DELAY_MS = 1500;
  const OBSERVER_THRESHOLDS = [0, 0.25, 0.5, 0.75, 1];

  const SNOWFLAKE_RE = /^\d+$/;
  const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
  const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
  const STATUS_HREF_RE = /^\/([^/?#]+)\/status\/(\d+)/;
  const VIDEO_URL_RE = /\/(?:ext_tw_video_thumb|amplify_video_thumb|tweet_video_thumb)\/|^https:\/\/video\.twimg\.com\/|\.(?:mp4|m3u8)(?:[?#]|$)/i;
  const PHOTO_URL_RE = /^https:\/\/pbs\.twimg\.com\/media\//i;
  const SKIP_IMG_URL_RE = /\/(?:profile_images|emoji)\//i;

  const HAS_CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  const CJK_TRAILING_SPACE_RE = /([\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]) +/g;
  const CJK_LEADING_SPACE_RE = / +([\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af])/g;
  const MULTI_SPACE_RE = /\s+/g;

  const nowFn = typeof env.now === 'function' ? env.now : Date.now;

  function cleanHttpsUrl(raw) {
    if (raw === null || raw === undefined) return '';
    const trimmed = String(raw).trim();
    if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return '';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        return '';
      }
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function isVideo(url) {
    return typeof url === 'string' && VIDEO_URL_RE.test(url);
  }

  function isImage(url) {
    return typeof url === 'string' && !VIDEO_URL_RE.test(url) && PHOTO_URL_RE.test(url);
  }

  function sizedMediaUrl(raw) {
    const safe = cleanHttpsUrl(raw);
    if (!safe) return '';
    try {
      const parsed = new URL(safe);
      if (parsed.hostname === 'pbs.twimg.com' && parsed.pathname.startsWith('/media/')) {
        parsed.searchParams.set('name', 'small');
        return parsed.href;
      }
    } catch (_) {
      return '';
    }
    return safe;
  }

  function idTime(id) {
    if (id === null || id === undefined) return '';
    const raw = String(id).trim();
    if (!SNOWFLAKE_RE.test(raw)) return '';
    try {
      const ms = Number((BigInt(raw) >> 22n) + X_EPOCH_MS);
      if (!Number.isFinite(ms) || ms <= 0) return '';
      return new Date(ms).toISOString();
    } catch (_) {
      return '';
    }
  }

  function normText(input) {
    const collapsed = String(input ?? '').toLowerCase().replace(MULTI_SPACE_RE, ' ').trim();
    if (!collapsed || !HAS_CJK_RE.test(collapsed)) return collapsed;
    return collapsed
      .replace(CJK_TRAILING_SPACE_RE, '$1')
      .replace(CJK_LEADING_SPACE_RE, '$1');
  }

  function isOwnUiNode(node) {
    if (!node || node.nodeType !== 1) return false;
    const id = node.getAttribute ? node.getAttribute('id') : '';
    if (id && OWN_UI_IDS.has(id)) return true;
    return Boolean(node.closest && node.closest(OWN_UI_SELECTOR));
  }

  function isInsideContainer(el, container) {
    return Boolean(container && el && container.contains && container.contains(el));
  }

  function firstOutside(root, selector, excluded) {
    if (!root || !root.querySelectorAll) return null;
    const matches = root.querySelectorAll(selector);
    for (let i = 0; i < matches.length; i++) {
      if (!isInsideContainer(matches[i], excluded)) {
        return matches[i];
      }
    }
    return null;
  }

  function readNodeText(node, preserveNewlines) {
    if (!node) return '';
    const parts = [];

    function visit(cur) {
      if (!cur) return;
      if (cur.nodeType === 3) {
        parts.push(cur.nodeValue || '');
        return;
      }
      if (cur.nodeType !== 1) return;
      if (cur.matches && cur.matches(TRANSLATE_SELECTOR)) return;

      const tag = cur.tagName;
      if (tag === 'BR') {
        parts.push(preserveNewlines ? '\n' : ' ');
        return;
      }
      if (tag === 'IMG') {
        const alt = cur.getAttribute ? cur.getAttribute('alt') : cur.alt;
        if (alt) parts.push(alt);
        return;
      }
      const children = cur.childNodes;
      if (!children) return;
      for (let i = 0; i < children.length; i++) {
        visit(children[i]);
      }
    }

    visit(node);
    const joined = parts.join('');
    if (preserveNewlines) {
      return joined.replace(/\r/g, '').trim();
    }
    return joined.replace(MULTI_SPACE_RE, ' ').trim();
  }

  function collectMedia(root, shouldSkip) {
    const urls = [];
    const seen = new Set();

    function push(raw) {
      if (urls.length >= MAX_MEDIA) return;
      const safe = sizedMediaUrl(raw);
      if (!safe || SKIP_IMG_URL_RE.test(safe) || seen.has(safe)) return;
      seen.add(safe);
      urls.push(safe);
    }

    function walk(node) {
      if (!node || urls.length >= MAX_MEDIA) return;
      const children = node.childNodes;
      if (!children) return;
      for (let i = 0; i < children.length && urls.length < MAX_MEDIA; i++) {
        const child = children[i];
        if (child.nodeType !== 1) continue;
        if (shouldSkip(child)) continue;

        if (child.tagName === 'VIDEO') {
          const poster = (child.getAttribute && child.getAttribute('poster')) || child.poster || '';
          if (poster) push(poster);
          walk(child);
          continue;
        }
        if (child.tagName === 'IMG') {
          const src = child.currentSrc || (child.getAttribute && child.getAttribute('src')) || child.src || '';
          if (src) push(src);
          continue;
        }
        walk(child);
      }
    }

    walk(root);
    return urls;
  }

  function parseStatusHref(href) {
    if (typeof href !== 'string') return null;
    const match = href.match(STATUS_HREF_RE);
    if (!match) return null;
    const handle = match[1];
    const id = match[2];
    if (!HANDLE_RE.test(handle) || !SNOWFLAKE_RE.test(id)) return null;
    return { handle, id };
  }

  function findLegacyQuote(article) {
    const candidates = article.querySelectorAll('[role="link"]');
    for (let i = 0; i < candidates.length; i++) {
      const node = candidates[i];
      if (node.querySelector('[data-testid="tweetText"], [data-testid="User-Name"], time')) {
        return node;
      }
    }
    return null;
  }

  function extractLegacy(article) {
    const quoteEl = findLegacyQuote(article);
    const timeEl = firstOutside(article, 'time', quoteEl);
    const statusLink = timeEl && timeEl.closest ? timeEl.closest('a[href]') : null;
    const parsed = statusLink ? parseStatusHref(statusLink.getAttribute('href') || statusLink.href) : null;
    if (!parsed) return null;

    const userNameEl = firstOutside(article, '[data-testid="User-Name"]', quoteEl);
    const nameBlock = userNameEl && userNameEl.firstElementChild ? userNameEl.firstElementChild : userNameEl;
    const name = readNodeText(nameBlock, false) || parsed.handle;

    const avatarEl = firstOutside(article, '[data-testid="Tweet-User-Avatar"] img', quoteEl);
    const avatar = avatarEl ? cleanHttpsUrl(avatarEl.currentSrc || avatarEl.getAttribute('src') || avatarEl.src) : '';

    const textEl = firstOutside(article, '[data-testid="tweetText"]', quoteEl);
    const text = textEl ? readNodeText(textEl, true) : '';

    const contextEl = firstOutside(article, '[data-testid="socialContext"]', quoteEl);
    const context = contextEl ? readNodeText(contextEl, false) : '';

    const postedAt = (timeEl && timeEl.getAttribute && timeEl.getAttribute('datetime')) || idTime(parsed.id);

    let quote = null;
    if (quoteEl) {
      const qUserEl = quoteEl.querySelector('[data-testid="User-Name"]');
      const qNameEl = qUserEl && qUserEl.firstElementChild ? qUserEl.firstElementChild : qUserEl;
      const qTextEl = quoteEl.querySelector('[data-testid="tweetText"]');
      const qName = qNameEl ? readNodeText(qNameEl, false) : '';
      const qText = qTextEl ? readNodeText(qTextEl, true) : '';
      if (qName || qText) {
        quote = { name: qName, text: qText };
      }
    }

    const media = collectMedia(article, (el) => {
      if (isInsideContainer(el, quoteEl)) return true;
      return Boolean(el.closest && el.closest('[data-testid="Tweet-User-Avatar"], .x-avatar'));
    });

    return {
      id: parsed.id,
      handle: parsed.handle,
      name,
      url: `https://x.com/${parsed.handle}/status/${parsed.id}`,
      avatar,
      text,
      media,
      quote,
      context,
      postedAt,
      seenAt: nowFn(),
    };
  }

  function extractDec2026(article) {
    const parsed = parseStatusHref(article.getAttribute('data-href') || '');
    if (!parsed) return null;

    const quoteEl = article.querySelector('[data-slot="embedded-tweet-frame"]');
    if (firstOutside(article, '[id$="-promoted"]', quoteEl)) return null;

    const timeEl = firstOutside(article, '[id$="-time"]', quoteEl);
    if (!timeEl) return null;

    const nestedTime = timeEl.querySelector ? timeEl.querySelector('time') : null;
    const postedAt =
      (timeEl.getAttribute && timeEl.getAttribute('datetime')) ||
      (nestedTime && nestedTime.getAttribute && nestedTime.getAttribute('datetime')) ||
      idTime(parsed.id);

    const socialEl = firstOutside(article, '[id$="-social"]', quoteEl);
    const context = socialEl ? readNodeText(socialEl, false) : '';

    const authorEl = firstOutside(article, '[id$="-author"]', quoteEl);
    const name = (authorEl ? readNodeText(authorEl, false) : '') || parsed.handle;

    const textEl = firstOutside(article, '[id$="-text"]', quoteEl);
    const text = textEl ? readNodeText(textEl, true) : '';

    const attachmentsEl = firstOutside(article, '[id$="-attachments"]', quoteEl);
    let avatar = '';
    const avatarCandidates = article.querySelectorAll('.x-avatar img');
    for (let i = 0; i < avatarCandidates.length; i++) {
      const candidate = avatarCandidates[i];
      if (isInsideContainer(candidate, quoteEl)) continue;
      if (isInsideContainer(candidate, attachmentsEl)) continue;
      avatar = cleanHttpsUrl(candidate.currentSrc || candidate.getAttribute('src') || candidate.src);
      break;
    }

    let quote = null;
    if (quoteEl) {
      const qTextEl = quoteEl.querySelector('.letterforms-chirp');
      const dirNodes = quoteEl.querySelectorAll('[dir="auto"]');
      let qNameEl = null;
      for (let i = 0; i < dirNodes.length; i++) {
        if (dirNodes[i] === qTextEl || isInsideContainer(dirNodes[i], qTextEl)) continue;
        qNameEl = dirNodes[i];
        break;
      }
      const qName = qNameEl ? readNodeText(qNameEl, false) : '';
      const qText = qTextEl ? readNodeText(qTextEl, true) : '';
      if (qName || qText) {
        quote = { name: qName, text: qText };
      }
    }

    const media = collectMedia(attachmentsEl || article, (el) => {
      if (isInsideContainer(el, quoteEl)) return true;
      return Boolean(el.closest && el.closest('.x-avatar, [data-testid="Tweet-User-Avatar"]'));
    });

    return {
      id: parsed.id,
      handle: parsed.handle,
      name,
      url: `https://x.com/${parsed.handle}/status/${parsed.id}`,
      avatar,
      text,
      media,
      quote,
      context,
      postedAt,
      seenAt: nowFn(),
    };
  }

  function extractFromArticle(article) {
    if (!article || article.nodeType !== 1) return null;
    if (isOwnUiNode(article)) return null;
    if (article.getAttribute('data-testid') === 'tweet') {
      return extractLegacy(article);
    }
    if (article.getAttribute('role') === 'article' && article.getAttribute('data-href')) {
      return extractDec2026(article);
    }
    return null;
  }

  function mergeItems(map, incoming) {
    if (!(map instanceof Map) || !Array.isArray(incoming) || !incoming.length) {
      return false;
    }

    let changed = false;
    for (let i = 0; i < incoming.length; i++) {
      const item = incoming[i];
      if (!item || !item.id) continue;
      const id = String(item.id);
      const seenAt = Number.isFinite(item.seenAt) ? item.seenAt : nowFn();
      const incomingMedia = Array.isArray(item.media) ? item.media.slice(0, MAX_MEDIA) : [];

      const existing = map.get(id);
      if (!existing) {
        map.set(id, { ...item, id, media: incomingMedia, seenAt });
        changed = true;
        continue;
      }

      if (seenAt < existing.seenAt) {
        existing.seenAt = seenAt;
        changed = true;
      }
      if (!existing.avatar && item.avatar) {
        existing.avatar = item.avatar;
        changed = true;
      }
      if (!existing.text && item.text) {
        existing.text = item.text;
        changed = true;
      }
      if (!existing.context && item.context) {
        existing.context = item.context;
        changed = true;
      }
      if (!existing.postedAt && item.postedAt) {
        existing.postedAt = item.postedAt;
        changed = true;
      }
      if (!existing.quote && item.quote) {
        existing.quote = item.quote;
        changed = true;
      }
      if (!existing.name && item.name) {
        existing.name = item.name;
        changed = true;
      }
      if (!existing.handle && item.handle) {
        existing.handle = item.handle;
        changed = true;
      }
      if (!existing.url && item.url) {
        existing.url = item.url;
        changed = true;
      }
      if (incomingMedia.length > (Array.isArray(existing.media) ? existing.media.length : 0)) {
        existing.media = incomingMedia;
        changed = true;
      }
    }

    if (map.size > MAX_ITEMS) {
      const ranked = Array.from(map.entries()).sort((a, b) => (a[1].seenAt || 0) - (b[1].seenAt || 0));
      const dropCount = ranked.length - MAX_ITEMS;
      for (let i = 0; i < dropCount; i++) {
        map.delete(ranked[i][0]);
      }
      changed = true;
    }

    return changed;
  }

  function matchesFilter(item, filter) {
    if (filter === 'images') return Array.isArray(item.media) && item.media.some(isImage);
    if (filter === 'videos') return Array.isArray(item.media) && item.media.some(isVideo);
    if (filter === 'quotes') return Boolean(item.quote || item.isQuote);
    if (filter === 'reposts') return Boolean(item.context || item.isRepost);
    return true;
  }

  function matchesQuery(item, normalizedQuery) {
    const q = item.quote;
    const raw =
      (item.name || '') + ' ' +
      (item.handle || '') + ' ' +
      (item.text || '') + ' ' +
      (item.context || '') + ' ' +
      (q ? (q.name || '') + ' ' + (q.text || '') : '');
    return normText(raw).includes(normalizedQuery);
  }

  function filterAndSearch(items, options = {}) {
    if (!Array.isArray(items) || !items.length) return [];
    const filter = options.filter || 'all';
    const normalizedQuery = normText(options.query || '');
    const needFilter = filter !== 'all';
    const needQuery = normalizedQuery.length > 0;

    const matched = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      if (needFilter && !matchesFilter(item, filter)) continue;
      if (needQuery && !matchesQuery(item, normalizedQuery)) continue;
      matched.push(item);
    }

    matched.sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0));
    return matched;
  }

  function groupBySession(items, sessionGapMs = SESSION_GAP) {
    if (!Array.isArray(items) || !items.length) return [];
    const gap = Number.isFinite(sessionGapMs) && sessionGapMs >= 0 ? sessionGapMs : SESSION_GAP;
    const groups = [];
    let current = null;
    let prevSeenAt = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const seenAt = item.seenAt || 0;
      if (!current || (prevSeenAt - seenAt) > gap) {
        current = { sessionAt: seenAt, items: [item] };
        groups.push(current);
      } else {
        current.items.push(item);
      }
      prevSeenAt = seenAt;
    }

    return groups;
  }

  function normalizeStoredList(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((entry) => entry && typeof entry === 'object' && entry.id)
      .sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))
      .slice(0, MAX_ITEMS);
  }

  function createRewindStore(options = {}) {
    const idb = Object.prototype.hasOwnProperty.call(options, 'indexedDB')
      ? options.indexedDB
      : (typeof indexedDB !== 'undefined' ? indexedDB : null);
    const getValue = typeof options.getValue === 'function' ? options.getValue : () => [];
    const setValue = typeof options.setValue === 'function' ? options.setValue : () => {};

    let dbPromise = null;

    function openDb() {
      if (!idb || typeof idb.open !== 'function') {
        return Promise.resolve(null);
      }
      if (dbPromise) return dbPromise;

      dbPromise = new Promise((resolve) => {
        try {
          const req = idb.open(IDB_NAME, IDB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (db && db.objectStoreNames && !db.objectStoreNames.contains(IDB_STORE)) {
              db.createObjectStore(IDB_STORE);
            }
          };
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => {
            dbPromise = null;
            resolve(null);
          };
          req.onblocked = () => {
            dbPromise = null;
            resolve(null);
          };
        } catch (_) {
          dbPromise = null;
          resolve(null);
        }
      });
      return dbPromise;
    }

    async function readIdb() {
      const db = await openDb();
      if (!db) return { ok: false, value: null };
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
          req.onsuccess = () => resolve({ ok: true, value: req.result });
          req.onerror = () => resolve({ ok: false, value: null });
          tx.onerror = () => resolve({ ok: false, value: null });
          tx.onabort = () => resolve({ ok: false, value: null });
        } catch (_) {
          resolve({ ok: false, value: null });
        }
      });
    }

    async function writeIdb(modeOp) {
      const db = await openDb();
      if (!db) return false;
      return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
          if (!settled) {
            settled = true;
            resolve(ok);
          }
        };
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.oncomplete = () => finish(true);
          tx.onerror = () => finish(false);
          tx.onabort = () => finish(false);
          const req = modeOp(tx.objectStore(IDB_STORE));
          if (req) {
            req.onerror = () => finish(false);
          }
        } catch (_) {
          finish(false);
        }
      });
    }

    async function load() {
      const res = await readIdb();
      if (res.ok) {
        return normalizeStoredList(res.value);
      }
      try {
        return normalizeStoredList(await getValue(FALLBACK_KEY, []));
      } catch (_) {
        return [];
      }
    }

    async function save(items) {
      const list = normalizeStoredList(items);
      const ok = await writeIdb((store) => store.put(list, IDB_KEY));
      if (!ok) {
        await setValue(FALLBACK_KEY, list);
      }
    }

    async function clear() {
      const ok = await writeIdb((store) => store.delete(IDB_KEY));
      if (!ok) {
        await setValue(FALLBACK_KEY, []);
      }
    }

    return { load, save, clear };
  }

  function createHomeObserver({ isHomeFn, onRecord, doc } = {}) {
    const win = env.win || (typeof window !== 'undefined' ? window : { innerHeight: 800 });
    const IO = env.IntersectionObserver || (typeof IntersectionObserver !== 'undefined' ? IntersectionObserver : null);
    const MO = env.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    const raf = env.requestAnimationFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 16));
    const caf = env.cancelAnimationFrame || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout);
    const setTimer = env.setTimeout || setTimeout;
    const clearTimer = env.clearTimeout || clearTimeout;
    const rootDoc = doc || (typeof document !== 'undefined' ? document : null);

    const checkHome = typeof isHomeFn === 'function' ? isHomeFn : () => false;
    const record = typeof onRecord === 'function' ? onRecord : () => {};

    let active = false;
    let io = null;
    let mo = null;
    let rafHandle = null;
    let observed = new WeakSet();
    const pendingNodes = new Set();
    const recheckTimers = new Map();

    function observeArticle(el) {
      if (!active || !el || observed.has(el) || isOwnUiNode(el)) return;
      observed.add(el);
      if (io) io.observe(el);
    }

    function scheduleRecheck(el) {
      const prev = recheckTimers.get(el);
      if (prev) clearTimer(prev);
      const timer = setTimer(() => {
        recheckTimers.delete(el);
        if (!active || !checkHome() || el.isConnected === false) return;
        record(el);
      }, RECHECK_DELAY_MS);
      recheckTimers.set(el, timer);
    }

    function handleIntersect(entries) {
      if (!active || !checkHome()) return;
      const vh = Number(win && win.innerHeight) || 800;
      const cap = vh * 0.4;

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry || !entry.isIntersecting || !entry.target) continue;
        const rectHeight = entry.boundingClientRect ? entry.boundingClientRect.height : 0;
        const visHeight = entry.intersectionRect ? entry.intersectionRect.height : 0;
        const thresholdPx = Math.min(rectHeight * 0.5, cap);
        if (thresholdPx <= 0 || visHeight < thresholdPx) continue;

        record(entry.target);
        scheduleRecheck(entry.target);
      }
    }

    function flushPending() {
      rafHandle = null;
      if (!active || !checkHome()) {
        pendingNodes.clear();
        return;
      }
      const batch = Array.from(pendingNodes);
      pendingNodes.clear();

      for (let i = 0; i < batch.length; i++) {
        const node = batch[i];
        if (isOwnUiNode(node)) continue;
        if (node.matches && node.matches(TWEET_SELECTOR)) {
          observeArticle(node);
        }
        if (node.querySelectorAll) {
          const found = node.querySelectorAll(TWEET_SELECTOR);
          for (let j = 0; j < found.length; j++) {
            observeArticle(found[j]);
          }
        }
      }
    }

    function handleMutations(records) {
      if (!active || !checkHome()) return;
      for (let i = 0; i < records.length; i++) {
        const mut = records[i];
        if (!mut || isOwnUiNode(mut.target)) continue;
        const added = mut.addedNodes;
        if (!added) continue;
        for (let j = 0; j < added.length; j++) {
          const node = added[j];
          if (!node || node.nodeType !== 1 || isOwnUiNode(node)) continue;
          pendingNodes.add(node);
        }
      }
      if (pendingNodes.size > 0 && rafHandle === null) {
        rafHandle = raf(flushPending);
      }
    }

    function scanNow() {
      if (!active || !checkHome() || !rootDoc || !rootDoc.querySelectorAll) return;
      const articles = rootDoc.querySelectorAll(TWEET_SELECTOR);
      for (let i = 0; i < articles.length; i++) {
        observeArticle(articles[i]);
      }
    }

    function start() {
      if (active) return;
      active = true;
      if (IO) {
        io = new IO(handleIntersect, { threshold: OBSERVER_THRESHOLDS });
      }
      if (MO && rootDoc) {
        const observeRoot = rootDoc.body || rootDoc.documentElement;
        if (observeRoot) {
          mo = new MO(handleMutations);
          mo.observe(observeRoot, { childList: true, subtree: true });
        }
      }
      scanNow();
    }

    function stop() {
      active = false;
      if (io) {
        io.disconnect();
        io = null;
      }
      if (mo) {
        mo.disconnect();
        mo = null;
      }
      if (rafHandle !== null) {
        caf(rafHandle);
        rafHandle = null;
      }
      pendingNodes.clear();
      for (const timer of recheckTimers.values()) {
        clearTimer(timer);
      }
      recheckTimers.clear();
      observed = new WeakSet();
    }

    return { start, stop, scanNow };
  }

  return {
    MAX_ITEMS,
    PAGE_SIZE,
    SESSION_GAP,
    TWEET_SELECTOR,
    isVideo,
    isImage,
    idTime,
    sizedMediaUrl,
    normText,
    extractFromArticle,
    mergeItems,
    filterAndSearch,
    groupBySession,
    createRewindStore,
    createHomeObserver,
  };
}


/* Markdown extraction and formatting for X Kit (threads, articles, posts, collections).
 * Pure zero-dependency CommonJS factory module. Trailing CommonJS export line is stripped
 * cleanly by tools/build.mjs when bundled into dist/x-kit.user.js. */
function createMarkdown() {
  'use strict';

  const TWITTER_EPOCH_MS = 1288834974657;
  const TWITTER_EPOCH_BIG = 1288834974657n;
  const TWEET_SELECTOR = 'article[data-testid="tweet"], div[role="article"][data-href]';
  const TRANSLATION_SELECTOR = '[class*="immersive-translate-target"]';
  const STATUS_HREF_RE = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/i;
  const FIRST_NUMBER_RE = /([\d,.]+(?:\s*(?:亿|億|万|萬|[KkMmBb])(?![A-Za-z]))?)/;
  const SAFE_HANDLE_RE = /^[A-Za-z0-9_]{1,30}$/;
  const SAFE_LANG_RE = /^[a-zA-Z0-9_+-]{1,20}$/;

  function isZhLang(lang) {
    return typeof lang === 'string' && lang.trim().toLowerCase().startsWith('zh');
  }

  function safeHttpsUrl(raw, allowPort = true) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'https:' || u.username || u.password) return '';
      if (!allowPort && u.port) return '';
      if (!u.hostname) return '';
      return u.href;
    } catch (_) {
      return '';
    }
  }

  function escapeLinkUrl(url) {
    return String(url || '')
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29')
      .replace(/</g, '%3C')
      .replace(/>/g, '%3E')
      .replace(/ /g, '%20');
  }

  function safeMediaUrl(raw, type) {
    const safe = safeHttpsUrl(raw, false);
    if (!safe) return '';
    try {
      const u = new URL(safe);
      if (type === 'photo') {
        return u.hostname === 'pbs.twimg.com' && /^\/media\//.test(u.pathname) ? u.href : '';
      }
      return u.hostname === 'video.twimg.com' && /\.mp4$/i.test(u.pathname) ? u.href : '';
    } catch (_) {
      return '';
    }
  }

  function originalImageUrl(raw) {
    const safe = safeMediaUrl(raw, 'photo');
    if (!safe) return '';
    const u = new URL(safe);
    const match = u.pathname.match(/^\/media\/([\w-]+)/);
    if (!match) return '';
    const extRaw =
      u.searchParams.get('format') ||
      (u.pathname.match(/\.(jpg|jpeg|png|webp|gif)$/i) || [, 'jpg'])[1];
    const ext = /^(jpg|jpeg|png|webp|gif)$/i.test(extRaw) ? extRaw.toLowerCase() : 'jpg';
    return `https://pbs.twimg.com/media/${match[1]}?format=${ext}&name=orig`;
  }

  function stripHtmlTags(raw) {
    if (raw === null || raw === undefined) return '';
    let s = String(raw);
    s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
    s = s.replace(/<!--[\s\S]*?-->/g, '');
    s = s.replace(/<\/?(?!https:\/\/)[a-zA-Z!/?][^>]*>/g, '');
    s = s.replace(/<(?!https:\/\/)(?=[a-zA-Z!/?])/g, '&lt;');
    return s;
  }

  const REF_DEF_TARGET_RE = /^(?:<[^>]*>|[^\s]+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/;

  function isSafeMarkdownTarget(rawTarget) {
    const s = String(rawTarget || '').trim();
    if (!s || /[\x00-\x1f\x7f]/.test(s)) return false;
    let dest = '';
    if (s[0] === '<') {
      const end = s.indexOf('>');
      if (end === -1) return false;
      dest = s.slice(1, end).trim();
      const rest = s.slice(end + 1).trim();
      if (rest && !/^(?:"[^"]*"|'[^']*'|\([^)]*\))$/.test(rest)) return false;
    } else {
      const ws = s.search(/\s/);
      if (ws === -1) {
        dest = s;
      } else {
        dest = s.slice(0, ws);
        const rest = s.slice(ws).trim();
        if (rest && !/^(?:"[^"]*"|'[^']*'|\([^)]*\))$/.test(rest)) return false;
      }
    }
    if (!dest) return false;
    const prefix = dest.split(/[/?#]/, 1)[0];
    if (prefix.includes('&') || prefix.includes('\\')) return false;
    return Boolean(safeHttpsUrl(dest));
  }

  function stripUnsafeReferenceDefinitions(segment) {
    const lines = String(segment || '').split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = line.match(/^[ ]{0,3}\[[^\]]+\]:[ \t]*(.*)$/);
      if (match) {
        const rest = match[1].trim();
        if (rest) {
          if (REF_DEF_TARGET_RE.test(rest) && !isSafeMarkdownTarget(rest)) {
            continue;
          }
        } else if (i + 1 < lines.length) {
          const nextTrim = lines[i + 1].trim();
          if (nextTrim && REF_DEF_TARGET_RE.test(nextTrim) && !isSafeMarkdownTarget(nextTrim)) {
            i += 1;
            continue;
          }
        }
      }
      out.push(line);
    }
    return out.join('\n');
  }

  function neutralizeUnsafeMdLinksInSegment(segment) {
    const src = stripUnsafeReferenceDefinitions(segment);
    let out = '';
    let i = 0;
    while (i < src.length) {
      if (src[i] === '[') {
        const closeBracket = src.indexOf(']', i + 1);
        if (closeBracket !== -1 && src[closeBracket + 1] === '(') {
          let p = closeBracket + 2;
          let depth = 1;
          while (p < src.length && depth > 0) {
            const ch = src[p];
            if (ch === '\\' && p + 1 < src.length) {
              p += 2;
              continue;
            }
            if (ch === '(') depth += 1;
            else if (ch === ')') depth -= 1;
            p += 1;
          }
          if (depth === 0) {
            const label = src.slice(i + 1, closeBracket);
            const rawTarget = src.slice(closeBracket + 2, p - 1);
            if (!isSafeMarkdownTarget(rawTarget)) {
              if (out.endsWith('!') && src[i - 2] !== '\\') {
                out = out.slice(0, -1);
              }
              out += label;
              i = p;
              continue;
            }
            out += src.slice(i, p);
            i = p;
            continue;
          }
        }
      }
      out += src[i];
      i += 1;
    }
    return out;
  }

  function mapOutsideFences(text, transform) {
    const src = String(text || '');
    const lines = src.split('\n');
    let fence = '';
    let buf = [];
    const out = [];
    const flushBuf = () => {
      if (buf.length) {
        out.push(transform(buf.join('\n')));
        buf = [];
      }
    };
    const hasClosingFence = (startIdx, marker) => {
      for (let j = startIdx + 1; j < lines.length; j += 1) {
        const cm = lines[j].match(/^(`{3,})/);
        if (cm && cm[1].length >= marker.length && lines[j].trim() === cm[1]) return true;
      }
      return false;
    };
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const m = line.match(/^(`{3,})/);
      if (m) {
        if (!fence) {
          if (hasClosingFence(i, m[1])) {
            flushBuf();
            fence = m[1];
            out.push(line);
          } else {
            buf.push(line);
          }
        } else if (m[1].length >= fence.length && line.trim() === m[1]) {
          fence = '';
          out.push(line);
        } else {
          out.push(line);
        }
      } else if (fence) {
        out.push(line);
      } else {
        buf.push(line);
      }
    }
    flushBuf();
    return out.join('\n');
  }

  function neutralizeUnsafeMdLinks(text) {
    return mapOutsideFences(text, neutralizeUnsafeMdLinksInSegment);
  }

  function sanitizeProseText(raw) {
    return mapOutsideFences(raw, (seg) =>
      neutralizeUnsafeMdLinksInSegment(stripHtmlTags(stripUnsafeReferenceDefinitions(seg)))
    );
  }

  function escapeMarkdownInline(raw) {
    return stripHtmlTags(raw)
      .replace(/\r?\n+/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/([\[\]*_`~|<>])/g, '\\$1')
      .trim();
  }

  function escapeLinkLabel(raw) {
    return sanitizeProseText(raw)
      .replace(/\r?\n+/g, ' ')
      .replace(/\\/g, '\\\\')
      .replace(/([\[\]])/g, '\\$1')
      .trim();
  }

  function cleanHandle(raw) {
    const h = String(raw || '').trim().replace(/^@+/, '');
    return SAFE_HANDLE_RE.test(h) ? h : '';
  }

  function toNonNegativeInt(val) {
    if (typeof val === 'number') {
      return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
    }
    if (typeof val === 'string') {
      const parsed = parseInt(val.replace(/,/g, ''), 10);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    return 0;
  }

  function parseCompactNumber(raw) {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
    }
    if (typeof raw !== 'string') return 0;
    const cleaned = raw.replace(/[\s,\u00a0]/g, '').trim();
    if (!cleaned) return 0;
    const match = cleaned.match(/^(-?\d+(?:\.\d+)?)(亿|億|万|萬|[KkMmBb])?$/);
    if (!match) return 0;
    const num = parseFloat(match[1]);
    if (!Number.isFinite(num) || num <= 0) return 0;
    let multiplier = 1;
    switch (match[2] || '') {
      case 'K':
      case 'k':
        multiplier = 1e3;
        break;
      case 'M':
      case 'm':
        multiplier = 1e6;
        break;
      case 'B':
      case 'b':
        multiplier = 1e9;
        break;
      case '万':
      case '萬':
        multiplier = 1e4;
        break;
      case '亿':
      case '億':
        multiplier = 1e8;
        break;
      default:
        multiplier = 1;
    }
    return Math.round(num * multiplier);
  }

  function formatCompactCount(value, lang = 'en') {
    const n = toNonNegativeInt(value);
    if (isZhLang(lang)) {
      if (n >= 1e8) return (n / 1e8).toFixed(n >= 1e9 ? 0 : 1).replace(/\.0$/, '') + '亿';
      if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '') + '万';
      if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
      return String(n);
    }
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return String(n);
  }

  function snowflakeToMs(id) {
    if (typeof id !== 'string' || !/^\d+$/.test(id)) return 0;
    try {
      const ms = Number((BigInt(id) >> 22n) + TWITTER_EPOCH_BIG);
      return Number.isFinite(ms) && ms >= TWITTER_EPOCH_MS ? ms : 0;
    } catch (_) {
      return 0;
    }
  }

  function parseTimestamp(rawDate, id) {
    let createdAtMs = 0;
    if (typeof rawDate === 'string' && rawDate.trim()) {
      const parsed = Date.parse(rawDate);
      if (Number.isFinite(parsed) && parsed > 0) {
        createdAtMs = parsed;
      }
    }
    if (!createdAtMs && id) {
      createdAtMs = snowflakeToMs(String(id));
    }
    return {
      createdAtMs,
      createdAtIso: createdAtMs ? new Date(createdAtMs).toISOString() : '',
    };
  }

  function formatDisplayDate(isoOrMs) {
    let iso = '';
    if (typeof isoOrMs === 'string' && isoOrMs.trim()) {
      const ms = Date.parse(isoOrMs);
      if (Number.isFinite(ms) && ms > 0) iso = new Date(ms).toISOString();
    } else if (typeof isoOrMs === 'number' && Number.isFinite(isoOrMs) && isoOrMs > 0) {
      iso = new Date(isoOrMs).toISOString();
    }
    if (!iso) return '';
    return iso.slice(0, 16).replace('T', ' ') + ' UTC';
  }

  function comparePostsChronological(a, b) {
    const tA = a.createdAtMs || snowflakeToMs(String(a.id || '')) || 0;
    const tB = b.createdAtMs || snowflakeToMs(String(b.id || '')) || 0;
    if (tA && tB && tA !== tB) return tA - tB;

    const idA = String(a.id || '');
    const idB = String(b.id || '');
    if (/^\d+$/.test(idA) && /^\d+$/.test(idB)) {
      const bigA = BigInt(idA);
      const bigB = BigInt(idB);
      if (bigA !== bigB) return bigA < bigB ? -1 : 1;
    }
    return idA.localeCompare(idB);
  }

  function buildEntityMap(rawMap) {
    const map = new Map();
    if (!rawMap || typeof rawMap !== 'object') return map;
    if (Array.isArray(rawMap)) {
      for (let i = 0; i < rawMap.length; i += 1) {
        const entry = rawMap[i];
        if (!entry || typeof entry !== 'object') continue;
        const key = entry.key !== undefined && entry.key !== null ? String(entry.key) : String(i);
        const value = entry.value && typeof entry.value === 'object' ? entry.value : entry;
        map.set(key, value);
      }
      return map;
    }
    for (const key of Object.keys(rawMap)) {
      const entry = rawMap[key];
      if (!entry || typeof entry !== 'object') continue;
      map.set(String(key), entry.value && typeof entry.value === 'object' ? entry.value : entry);
    }
    return map;
  }

  function renderDraftBlockText(block, entityMap) {
    const text = typeof block.text === 'string' ? block.text : '';
    if (!text) return '';
    const ranges = Array.isArray(block.entityRanges) ? block.entityRanges : [];
    if (!ranges.length || entityMap.size === 0) {
      return sanitizeProseText(text);
    }

    const sorted = ranges
      .filter(
        (r) =>
          r &&
          Number.isInteger(r.offset) &&
          Number.isInteger(r.length) &&
          r.offset >= 0 &&
          r.length > 0 &&
          r.offset + r.length <= text.length
      )
      .slice()
      .sort((a, b) => a.offset - b.offset || b.length - a.length);

    let out = '';
    let cursor = 0;
    for (const r of sorted) {
      if (r.offset < cursor) continue;
      if (r.offset > cursor) {
        out += sanitizeProseText(text.slice(cursor, r.offset));
      }
      const rawSeg = text.slice(r.offset, r.offset + r.length);
      const entity = entityMap.get(String(r.key));
      const isLink =
        entity &&
        (!entity.type || /^LINK$/i.test(String(entity.type)));
      const rawUrl =
        isLink && entity.data && typeof entity.data === 'object'
          ? entity.data.url || entity.data.href || ''
          : '';
      const safeUrl = safeHttpsUrl(rawUrl);
      if (safeUrl) {
        const label = escapeLinkLabel(rawSeg);
        out += label ? `[${label}](${escapeLinkUrl(safeUrl)})` : '';
      } else {
        out += sanitizeProseText(rawSeg);
      }
      cursor = r.offset + r.length;
    }
    if (cursor < text.length) {
      out += sanitizeProseText(text.slice(cursor));
    }
    return out;
  }

  function formatFencedCodeBlock(lines, language) {
    const body = lines.join('\n');
    let maxRun = 2;
    const matches = body.match(/`+/g);
    if (matches) {
      for (const m of matches) {
        if (m.length > maxRun) maxRun = m.length;
      }
    }
    const fence = '`'.repeat(maxRun + 1);
    const lang = typeof language === 'string' && SAFE_LANG_RE.test(language.trim())
      ? language.trim()
      : '';
    return `${fence}${lang}\n${body}\n${fence}`;
  }

  function extractArticleBlocks(articleObj) {
    if (!articleObj || typeof articleObj !== 'object') return '';

    const rawTitle = typeof articleObj.title === 'string' ? articleObj.title : '';
    const title = escapeMarkdownInline(rawTitle);
    const contentState = articleObj.content_state;
    const blocks =
      contentState && Array.isArray(contentState.blocks) ? contentState.blocks : null;

    if (!blocks || blocks.length === 0) {
      const parts = [];
      if (title) parts.push(`# ${title}`);
      const fallbackRaw =
        (typeof articleObj.preview_text === 'string' && articleObj.preview_text) ||
        (typeof articleObj.body === 'string' && articleObj.body) ||
        (typeof articleObj.text === 'string' && articleObj.text) ||
        '';
      const fallback = sanitizeProseText(fallbackRaw).trim();
      if (fallback) parts.push(fallback);
      return parts.join('\n\n').trim();
    }

    const entityMap = buildEntityMap(contentState.entityMap);
    const sections = [];
    let listType = '';
    let listLines = [];
    let orderedIndex = 1;
    let codeLines = [];
    let codeLang = '';

    function flushList() {
      if (listLines.length > 0) {
        sections.push({ kind: 'list', text: listLines.join('\n') });
        listLines = [];
      }
      listType = '';
      orderedIndex = 1;
    }

    function flushCode() {
      if (codeLines.length > 0) {
        sections.push({ kind: 'code', text: formatFencedCodeBlock(codeLines, codeLang) });
        codeLines = [];
        codeLang = '';
      }
    }

    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue;
      const type = typeof block.type === 'string' ? block.type : 'unstyled';

      if (type === 'code-block') {
        flushList();
        const rawCode = typeof block.text === 'string' ? block.text.replace(/\r\n/g, '\n') : '';
        if (!codeLines.length && block.data && typeof block.data.language === 'string') {
          codeLang = block.data.language;
        }
        codeLines.push(rawCode);
        continue;
      }

      flushCode();

      if (type === 'unordered-list-item') {
        const rendered = renderDraftBlockText(block, entityMap).trim();
        if (!rendered) continue;
        if (listType !== 'ul') {
          flushList();
          listType = 'ul';
        }
        listLines.push(`- ${rendered}`);
        continue;
      }

      if (type === 'ordered-list-item') {
        const rendered = renderDraftBlockText(block, entityMap).trim();
        if (!rendered) continue;
        if (listType !== 'ol') {
          flushList();
          listType = 'ol';
          orderedIndex = 1;
        }
        listLines.push(`${orderedIndex}. ${rendered}`);
        orderedIndex += 1;
        continue;
      }

      flushList();

      const rendered = renderDraftBlockText(block, entityMap).trim();
      if (!rendered) continue;

      switch (type) {
        case 'header-one':
          sections.push({ kind: 'h1', raw: rendered, text: `# ${rendered}` });
          break;
        case 'header-two':
          sections.push({ kind: 'h2', text: `## ${rendered}` });
          break;
        case 'header-three':
          sections.push({ kind: 'h3', text: `### ${rendered}` });
          break;
        case 'blockquote':
          sections.push({
            kind: 'quote',
            text: rendered
              .replace(/\r\n/g, '\n')
              .split('\n')
              .map((line) => (line ? `> ${line}` : '>'))
              .join('\n'),
          });
          break;
        case 'atomic':
          sections.push({ kind: 'text', text: rendered });
          break;
        case 'unstyled':
        default:
          sections.push({ kind: 'text', text: rendered });
          break;
      }
    }

    flushCode();
    flushList();

    const out = sections.map((s) => s.text);
    const hasMatchingH1 =
      title &&
      sections.length > 0 &&
      sections[0].kind === 'h1' &&
      sections[0].raw.toLowerCase() === title.toLowerCase();
    if (title && !hasMatchingH1) {
      out.unshift(`# ${title}`);
    }

    return out.join('\n\n').trim();
  }

  function unwrapTweetNode(rawNode) {
    let node = rawNode;
    for (let n = 0; node && typeof node === 'object' && n < 5; n += 1) {
      if (node.__typename === 'TweetTombstone' || node.__typename === 'TweetUnavailable') {
        return null;
      }
      if (node.__typename === 'TweetWithVisibilityResults' && node.tweet) {
        node = node.tweet;
        continue;
      }
      if (node.tweet && typeof node.tweet === 'object' && !node.legacy) {
        node = node.tweet;
        continue;
      }
      break;
    }
    return node && typeof node === 'object' ? node : null;
  }

  function unwrapUserNode(rawUser) {
    let user = rawUser;
    for (let n = 0; user && typeof user === 'object' && n < 5; n += 1) {
      if (user.__typename === 'UserWithVisibilityResults' && user.user) {
        user = user.user;
        continue;
      }
      if (user.user && typeof user.user === 'object' && !user.legacy && !user.core) {
        user = user.user;
        continue;
      }
      break;
    }
    return user && typeof user === 'object' ? user : {};
  }

  function extractMediaFromLegacy(legacy, articleObj) {
    const rawMedia =
      (legacy && legacy.extended_entities && Array.isArray(legacy.extended_entities.media) && legacy.extended_entities.media) ||
      (legacy && legacy.entities && Array.isArray(legacy.entities.media) && legacy.entities.media) ||
      [];

    const media = [];
    const seen = new Set();

    for (const item of rawMedia) {
      if (!item || typeof item !== 'object') continue;
      const type = item.type === 'video' || item.type === 'animated_gif' ? item.type : 'photo';
      const rawThumb = item.media_url_https || item.media_url || '';

      if (type === 'photo') {
        const orig = originalImageUrl(rawThumb) || safeHttpsUrl(rawThumb, false);
        if (!orig || seen.has(orig)) continue;
        seen.add(orig);
        media.push({
          type: 'photo',
          url: orig,
          thumbUrl: orig,
          durationMs: 0,
          bitrate: 0,
          height: 0,
          media_url_https: orig,
        });
        continue;
      }

      const thumbUrl = safeHttpsUrl(rawThumb, false);
      const durationMs =
        item.video_info && typeof item.video_info.duration_millis === 'number'
          ? item.video_info.duration_millis
          : 0;
      const variants =
        item.video_info && Array.isArray(item.video_info.variants)
          ? item.video_info.variants
              .map((v) => {
                if (!v || typeof v !== 'object') return null;
                const ct = v.content_type || v.contentType || '';
                if (ct && !/video\/mp4/i.test(ct)) return null;
                const safeUrl = safeMediaUrl(v.url || v.src || '', 'video');
                if (!safeUrl) return null;
                const size = safeUrl.match(/\/(\d{2,5})x(\d{2,5})\//);
                return {
                  url: safeUrl,
                  bitrate: toNonNegativeInt(v.bitrate),
                  height: size ? Number(size[2]) : 0,
                };
              })
              .filter(Boolean)
              .sort((a, b) => b.bitrate - a.bitrate || b.height - a.height)
          : [];

      const best = variants[0] || null;
      const url = best ? best.url : '';
      const key = url || thumbUrl;
      if (!key || seen.has(key)) continue;
      seen.add(key);

      media.push({
        type,
        url,
        thumbUrl,
        durationMs,
        bitrate: best ? best.bitrate : 0,
        height: best ? best.height : 0,
        media_url_https: thumbUrl,
      });
    }

    const rawCover =
      articleObj &&
      articleObj.cover_media &&
      articleObj.cover_media.media_info &&
      articleObj.cover_media.media_info.original_img_url
        ? articleObj.cover_media.media_info.original_img_url
        : '';
    if (rawCover) {
      const coverUrl = originalImageUrl(rawCover) || safeHttpsUrl(rawCover, false);
      if (coverUrl && !seen.has(coverUrl)) {
        seen.add(coverUrl);
        media.push({
          type: 'photo',
          url: coverUrl,
          thumbUrl: coverUrl,
          durationMs: 0,
          bitrate: 0,
          height: 0,
          media_url_https: coverUrl,
        });
      }
    }

    return media;
  }

  function normalizeGraphQLPost(rawNode, allowQuote) {
    const node = unwrapTweetNode(rawNode);
    if (!node) return null;
    const legacy = node.legacy;
    if (!legacy || typeof legacy !== 'object') return null;

    const id = String(node.rest_id || legacy.id_str || '').trim();
    if (!/^\d+$/.test(id)) return null;

    const userRaw = node.core && node.core.user_results && node.core.user_results.result;
    const user = unwrapUserNode(userRaw);
    const userCore = user.core && typeof user.core === 'object' ? user.core : {};
    const userLegacy = user.legacy && typeof user.legacy === 'object' ? user.legacy : {};

    const authorHandle = cleanHandle(
      userCore.screen_name || userLegacy.screen_name || user.screen_name || ''
    );
    const authorName =
      String(userCore.name || userLegacy.name || user.name || authorHandle || '').trim();
    const authorAvatar = safeHttpsUrl(
      (user.avatar && user.avatar.image_url) ||
        userLegacy.profile_image_url_https ||
        user.profile_image_url_https ||
        ''
    );
    const authorId = String(user.rest_id || legacy.user_id_str || '').trim();

    const noteText =
      node.note_tweet &&
      node.note_tweet.note_tweet_results &&
      node.note_tweet.note_tweet_results.result &&
      node.note_tweet.note_tweet_results.result.text;
    const text =
      (typeof noteText === 'string' && noteText) ||
      (typeof legacy.full_text === 'string' && legacy.full_text) ||
      (typeof legacy.text === 'string' && legacy.text) ||
      '';

    const articleObj =
      node.article &&
      node.article.article_results &&
      node.article.article_results.result &&
      typeof node.article.article_results.result === 'object'
        ? node.article.article_results.result
        : null;
    const articleTitle =
      articleObj && typeof articleObj.title === 'string' ? articleObj.title.trim() : '';
    const articleMarkdown = articleObj ? extractArticleBlocks(articleObj) : '';

    const media = extractMediaFromLegacy(legacy, articleObj);
    const { createdAtMs, createdAtIso } = parseTimestamp(legacy.created_at, id);

    let quote = null;
    if (allowQuote && node.quoted_status_result && node.quoted_status_result.result) {
      quote = normalizeGraphQLPost(node.quoted_status_result.result, false);
    }

    const conversationId = /^\d+$/.test(String(legacy.conversation_id_str || '').trim())
      ? String(legacy.conversation_id_str).trim()
      : '';
    const inReplyToStatusId = /^\d+$/.test(String(legacy.in_reply_to_status_id_str || '').trim())
      ? String(legacy.in_reply_to_status_id_str).trim()
      : '';
    const inReplyToUserId = /^\d+$/.test(String(legacy.in_reply_to_user_id_str || '').trim())
      ? String(legacy.in_reply_to_user_id_str).trim()
      : '';
    const replyToHandle = cleanHandle(legacy.in_reply_to_screen_name || '');

    const url = authorHandle
      ? `https://x.com/${authorHandle}/status/${id}`
      : `https://x.com/i/status/${id}`;

    return {
      id,
      url,
      authorHandle,
      authorName,
      authorAvatar,
      authorId,
      text,
      articleTitle,
      articleMarkdown,
      isArticle: Boolean(articleObj || articleTitle || articleMarkdown),
      isQuote: Boolean(quote),
      quote,
      media,
      hasMedia: media.length > 0,
      hasPhoto: media.some((m) => m.type === 'photo'),
      hasVideo: media.some((m) => m.type === 'video' || m.type === 'animated_gif'),
      likes: toNonNegativeInt(legacy.favorite_count),
      retweets: toNonNegativeInt(legacy.retweet_count),
      replies: toNonNegativeInt(legacy.reply_count),
      bookmarks: toNonNegativeInt(legacy.bookmark_count),
      quotes: toNonNegativeInt(legacy.quote_count),
      views: toNonNegativeInt(node.views && node.views.count),
      createdAtMs,
      createdAtIso,
      conversationId,
      inReplyToStatusId,
      inReplyToUserId,
      replyToHandle,
      source: 'graphql',
    };
  }

  function isSameAuthor(a, b) {
    if (!a || !b) return false;
    if (a.authorId && b.authorId) return a.authorId === b.authorId;
    if (a.authorHandle && b.authorHandle) {
      return a.authorHandle.toLowerCase() === b.authorHandle.toLowerCase();
    }
    return false;
  }

  function isReplyToOtherAuthor(post, focal, tweetMap) {
    if (!post.inReplyToStatusId && !post.inReplyToUserId && !post.replyToHandle) {
      return false;
    }
    if (post.inReplyToStatusId && tweetMap.has(post.inReplyToStatusId)) {
      const parent = tweetMap.get(post.inReplyToStatusId);
      if (!isSameAuthor(parent, focal)) return true;
    }
    if (post.inReplyToUserId && focal.authorId && post.inReplyToUserId !== focal.authorId) {
      return true;
    }
    if (
      post.replyToHandle &&
      focal.authorHandle &&
      post.replyToHandle.toLowerCase() !== focal.authorHandle.toLowerCase()
    ) {
      return true;
    }
    return false;
  }

  function pickRicherPost(existing, incoming) {
    if (!existing) return incoming;
    const merged = Object.assign({}, existing);
    if (incoming.text && incoming.text.length > (existing.text || '').length) {
      merged.text = incoming.text;
    }
    if (incoming.articleMarkdown && incoming.articleMarkdown.length > (existing.articleMarkdown || '').length) {
      merged.articleMarkdown = incoming.articleMarkdown;
      merged.articleTitle = incoming.articleTitle || existing.articleTitle;
      merged.isArticle = true;
    }
    if (incoming.media.length > existing.media.length) {
      merged.media = incoming.media;
      merged.hasMedia = incoming.hasMedia;
      merged.hasPhoto = incoming.hasPhoto;
      merged.hasVideo = incoming.hasVideo;
    }
    if (!existing.quote && incoming.quote) {
      merged.quote = incoming.quote;
      merged.isQuote = true;
    }
    merged.authorHandle = existing.authorHandle || incoming.authorHandle;
    merged.authorName = existing.authorName || incoming.authorName;
    merged.authorAvatar = existing.authorAvatar || incoming.authorAvatar;
    merged.authorId = existing.authorId || incoming.authorId;
    merged.conversationId = existing.conversationId || incoming.conversationId;
    merged.inReplyToStatusId = existing.inReplyToStatusId || incoming.inReplyToStatusId;
    merged.inReplyToUserId = existing.inReplyToUserId || incoming.inReplyToUserId;
    merged.replyToHandle = existing.replyToHandle || incoming.replyToHandle;
    merged.createdAtMs = existing.createdAtMs || incoming.createdAtMs;
    merged.createdAtIso = existing.createdAtIso || incoming.createdAtIso;
    merged.likes = Math.max(existing.likes, incoming.likes);
    merged.retweets = Math.max(existing.retweets, incoming.retweets);
    merged.replies = Math.max(existing.replies, incoming.replies);
    merged.bookmarks = Math.max(existing.bookmarks, incoming.bookmarks);
    merged.quotes = Math.max(existing.quotes, incoming.quotes);
    merged.views = Math.max(existing.views, incoming.views);
    return merged;
  }

  function extractThreadFromGraphQL(json, focalTweetId) {
    if (!json || typeof json !== 'object') return [];
    const focalId = String(focalTweetId || '').trim();
    if (focalId !== '*' && !/^\d+$/.test(focalId)) return [];

    const tweetMap = new Map();
    const visited = new WeakSet();
    const stack = [json];
    let budget = 30000;

    while (stack.length > 0 && budget > 0) {
      budget -= 1;
      const obj = stack.pop();
      if (!obj || typeof obj !== 'object' || visited.has(obj)) continue;
      visited.add(obj);

      if (Array.isArray(obj)) {
        for (let i = obj.length - 1; i >= 0; i -= 1) {
          if (obj[i] && typeof obj[i] === 'object') stack.push(obj[i]);
        }
        continue;
      }

      const candidate =
        obj.tweet_results && typeof obj.tweet_results === 'object' && obj.tweet_results.result
          ? obj.tweet_results.result
          : (obj.__typename === 'Tweet' || obj.__typename === 'TweetWithVisibilityResults') &&
              (obj.legacy || obj.tweet)
            ? obj
            : obj.rest_id && obj.legacy && typeof obj.legacy === 'object'
              ? obj
              : null;

      if (candidate) {
        const post = normalizeGraphQLPost(candidate, true);
        if (post) {
          tweetMap.set(post.id, pickRicherPost(tweetMap.get(post.id), post));
        }
        continue;
      }

      const keys = Object.keys(obj);
      for (let i = keys.length - 1; i >= 0; i -= 1) {
        const key = keys[i];
        if (
          key === 'quoted_status_result' ||
          key === 'retweeted_status_result' ||
          key === 'user_results' ||
          key === 'core'
        ) {
          continue;
        }
        const child = obj[key];
        if (child && typeof child === 'object') {
          stack.push(child);
        }
      }
    }

    if (focalId === '*') {
      return Array.from(tweetMap.values()).filter((p) => p && (p.isArticle || Boolean(p.quote)));
    }
    const focal = tweetMap.get(focalId);
    if (!focal) return [];

    const convId = focal.conversationId || focal.id;
    const childrenByParent = new Map();
    for (const post of tweetMap.values()) {
      if (!post.inReplyToStatusId) continue;
      let list = childrenByParent.get(post.inReplyToStatusId);
      if (!list) {
        list = [];
        childrenByParent.set(post.inReplyToStatusId, list);
      }
      list.push(post);
    }

    const chainIds = new Set([focal.id]);

    function isEligibleThreadNode(post) {
      if (!post || !isSameAuthor(post, focal)) return false;
      if (post.conversationId && convId && post.conversationId !== convId) return false;
      if (isReplyToOtherAuthor(post, focal, tweetMap)) return false;
      return true;
    }

    // Walk backward to contiguous same-author ancestors.
    let current = focal;
    let guard = tweetMap.size + 1;
    while (guard-- > 0 && current.inReplyToStatusId) {
      const parent = tweetMap.get(current.inReplyToStatusId);
      if (!parent || chainIds.has(parent.id) || !isEligibleThreadNode(parent)) break;
      chainIds.add(parent.id);
      current = parent;
    }

    // Walk forward from every node already in the chain (ancestors + focal) through same-author replies.
    const queue = Array.from(chainIds);
    while (queue.length > 0) {
      const pid = queue.shift();
      const kids = childrenByParent.get(pid);
      if (!kids) continue;
      for (const kid of kids) {
        if (chainIds.has(kid.id) || !isEligibleThreadNode(kid)) continue;
        chainIds.add(kid.id);
        queue.push(kid.id);
      }
    }

    return Array.from(chainIds)
      .map((id) => tweetMap.get(id))
      .filter(Boolean)
      .sort(comparePostsChronological);
  }

  function queryAllList(root, sel) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    try {
      const list = root.querySelectorAll(sel);
      return list ? Array.from(list) : [];
    } catch (_) {
      return [];
    }
  }

  function getAttr(el, name) {
    return el && typeof el.getAttribute === 'function' ? el.getAttribute(name) || '' : '';
  }

  function isInsideExtensionUi(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('#xkit-ui') || el.closest('#xmd-plus-ui') || el.closest('#xtp-suite-ui'));
  }

  function inQuote(el, article) {
    if (!el || typeof el.closest !== 'function') return false;
    const q = el.closest('div[role="link"]');
    if (!q || q === article) return false;
    return typeof article.contains === 'function' ? article.contains(q) : true;
  }

  function ownFirst(article, sel) {
    for (const el of queryAllList(article, sel)) {
      if (!inQuote(el, article)) return el;
    }
    return null;
  }

  function quotedFirst(article, sel) {
    for (const el of queryAllList(article, sel)) {
      if (inQuote(el, article)) return el;
    }
    return null;
  }

  function isTranslationNode(el) {
    if (!el) return false;
    if (typeof el.matches === 'function') {
      try {
        if (el.matches(TRANSLATION_SELECTOR)) return true;
      } catch (_) {
        // fall through to class attribute check
      }
    }
    const cls = getAttr(el, 'class') || (typeof el.className === 'string' ? el.className : '');
    return typeof cls === 'string' && cls.includes('immersive-translate-target');
  }

  function extractCleanText(el) {
    if (!el) return '';
    if (!el.childNodes || !el.childNodes.length) {
      return (el.textContent || '').trim();
    }
    let out = '';
    const walk = (node) => {
      const children = node && node.childNodes;
      if (!children) return;
      for (const child of children) {
        if (!child) continue;
        if (child.nodeType === 3) {
          out += child.nodeValue || '';
        } else if (child.nodeType === 1) {
          if (isTranslationNode(child)) continue;
          const tag = String(child.tagName || '').toUpperCase();
          if (tag === 'IMG') {
            out += getAttr(child, 'alt') || '';
          } else if (tag === 'BR') {
            out += '\n';
          } else if (child.childNodes && child.childNodes.length) {
            walk(child);
          } else if (typeof child.textContent === 'string') {
            out += child.textContent;
          }
        }
      }
    };
    walk(el);
    return out.trim();
  }

  function parseStatusHref(rawHref) {
    if (typeof rawHref !== 'string' || !rawHref) return null;
    let pathname = rawHref;
    try {
      if (/^https?:\/\//i.test(rawHref)) pathname = new URL(rawHref).pathname;
    } catch (_) {
      return null;
    }
    const match = pathname.match(STATUS_HREF_RE);
    if (!match) return null;
    return { authorHandle: match[1], id: match[2] };
  }

  function extractMetricFromElement(el) {
    if (!el) return 0;
    const text = (el.textContent || '').trim();
    if (text) {
      const n = parseCompactNumber(text);
      if (n > 0) return n;
    }
    const aria = getAttr(el, 'aria-label');
    if (aria) {
      const m = aria.match(FIRST_NUMBER_RE);
      if (m) return parseCompactNumber(m[1]);
    }
    return 0;
  }

  function extractPrimaryStatusLink(article) {
    for (const a of queryAllList(article, 'a[href*="/status/"]')) {
      if (inQuote(a, article)) continue;
      const timeEl = typeof a.querySelector === 'function' ? a.querySelector('time') : null;
      if (!timeEl) continue;
      const parsed = parseStatusHref(getAttr(a, 'href'));
      if (parsed) {
        return {
          authorHandle: parsed.authorHandle,
          id: parsed.id,
          datetime: getAttr(timeEl, 'datetime'),
        };
      }
    }
    return null;
  }

  function pushDomMedia(media, seen, type, rawSrc) {
    const url = type === 'photo'
      ? (originalImageUrl(rawSrc) || safeHttpsUrl(rawSrc, false))
      : safeHttpsUrl(rawSrc, false);
    if (!url || seen.has(url)) return;
    seen.add(url);
    media.push({
      type,
      url: type === 'photo' ? url : '',
      thumbUrl: url,
      durationMs: 0,
      bitrate: 0,
      height: 0,
      media_url_https: url,
    });
  }

  function extractLegacyDomPost(article) {
    if (ownFirst(article, '[id$="-promoted"]')) return null;
    const statusInfo = extractPrimaryStatusLink(article);
    if (!statusInfo) return null;

    const { authorHandle, id, datetime } = statusInfo;
    const userNameBox = ownFirst(article, '[data-testid="User-Name"]');
    const firstSpan =
      userNameBox && typeof userNameBox.querySelector === 'function'
        ? userNameBox.querySelector('span')
        : null;
    const authorName = (firstSpan && extractCleanText(firstSpan)) || authorHandle;
    const avatarImg = ownFirst(article, '[data-testid="Tweet-User-Avatar"] img');
    const authorAvatar = safeHttpsUrl(getAttr(avatarImg, 'src'));

    const textEl = ownFirst(article, '[data-testid="tweetText"]');
    const text = textEl ? extractCleanText(textEl) : '';

    const quotedTextEl = quotedFirst(article, '[data-testid="tweetText"]');
    const quote = quotedTextEl
      ? {
          id: '',
          url: '',
          authorHandle: '',
          authorName: '',
          text: extractCleanText(quotedTextEl),
          media: [],
        }
      : null;

    const replies = extractMetricFromElement(ownFirst(article, '[data-testid="reply"]'));
    const retweets = extractMetricFromElement(ownFirst(article, '[data-testid="retweet"]'));
    const likes = extractMetricFromElement(ownFirst(article, '[data-testid="like"]'));
    const bookmarks = extractMetricFromElement(ownFirst(article, '[data-testid="bookmark"]'));
    const views = extractMetricFromElement(
      ownFirst(article, `a[href*="/status/${id}/analytics"], a[href*="/analytics"]`)
    );

    const { createdAtMs, createdAtIso } = parseTimestamp(datetime, id);
    const media = [];
    const seen = new Set();

    for (const img of queryAllList(article, '[data-testid="tweetPhoto"] img')) {
      if (inQuote(img, article)) continue;
      pushDomMedia(media, seen, 'photo', img.currentSrc || getAttr(img, 'src') || img.src || '');
    }
    for (const video of queryAllList(article, 'video')) {
      if (inQuote(video, article)) continue;
      pushDomMedia(media, seen, 'video', getAttr(video, 'poster'));
    }

    return {
      id,
      url: `https://x.com/${authorHandle}/status/${id}`,
      authorHandle,
      authorName,
      authorAvatar,
      authorId: '',
      text,
      articleTitle: '',
      articleMarkdown: '',
      isArticle: false,
      isQuote: Boolean(quote),
      quote,
      media,
      hasMedia: media.length > 0,
      hasPhoto: media.some((m) => m.type === 'photo'),
      hasVideo: media.some((m) => m.type === 'video' || m.type === 'animated_gif'),
      likes,
      retweets,
      replies,
      bookmarks,
      quotes: 0,
      views,
      createdAtMs,
      createdAtIso,
      conversationId: '',
      inReplyToStatusId: '',
      inReplyToUserId: '',
      replyToHandle: '',
      source: 'dom',
    };
  }

  function extractDec2026DomPost(post) {
    const rawHref = getAttr(post, 'data-href') || (post.dataset && post.dataset.href) || '';
    const statusInfo = parseStatusHref(rawHref);
    if (!statusInfo) return null;
    if (ownFirst(post, '[id$="-promoted"]')) return null;

    const timeEl = ownFirst(post, '[id$="-time"]');
    if (!timeEl) return null;

    const { authorHandle, id } = statusInfo;
    const authorEl = ownFirst(post, '[id$="-author"]');
    const nameEl =
      authorEl && typeof authorEl.querySelector === 'function'
        ? authorEl.querySelector('[dir="auto"]') || authorEl.querySelector('span') || authorEl
        : authorEl;
    const rawName = nameEl ? extractCleanText(nameEl).split('\n')[0].trim() : '';
    const authorName = rawName || authorHandle;

    const targetAlt = '@' + authorHandle.toLowerCase();
    let avatarImg = null;
    for (const img of queryAllList(post, 'img')) {
      if (inQuote(img, post)) continue;
      if (getAttr(img, 'alt').toLowerCase() === targetAlt) {
        avatarImg = img;
        break;
      }
    }
    if (!avatarImg) avatarImg = ownFirst(post, '.x-avatar img');
    const authorAvatar = safeHttpsUrl(
      getAttr(avatarImg, 'src') || (avatarImg && avatarImg.src) || ''
    );

    const textEl = ownFirst(post, '[id$="-text"]');
    const text = textEl ? extractCleanText(textEl) : '';

    const quoteFrame =
      typeof post.querySelector === 'function' ? post.querySelector('div[role="link"]') : null;
    const quoteTextNode =
      quoteFrame && typeof quoteFrame.querySelector === 'function'
        ? quoteFrame.querySelector('.letterforms-chirp') ||
          quoteFrame.querySelector('[dir="auto"][lang]') ||
          quoteFrame.querySelector('[dir="auto"]')
        : null;
    const quote = quoteTextNode
      ? {
          id: '',
          url: '',
          authorHandle: '',
          authorName: '',
          text: extractCleanText(quoteTextNode),
          media: [],
        }
      : null;

    const replies = extractMetricFromElement(ownFirst(post, '[data-testid="reply"]'));
    const retweets = extractMetricFromElement(ownFirst(post, '[data-testid="retweet"]'));
    const likes = extractMetricFromElement(ownFirst(post, '[data-testid="like"]'));
    const bookmarks = extractMetricFromElement(ownFirst(post, '[data-testid="bookmark"]'));
    const views = extractMetricFromElement(
      ownFirst(post, `a[href*="/status/${id}/analytics"], a[href*="/analytics"]`)
    );

    const innerTime = typeof timeEl.querySelector === 'function' ? timeEl.querySelector('time') : null;
    const datetime = getAttr(timeEl, 'datetime') || getAttr(innerTime, 'datetime');
    const { createdAtMs, createdAtIso } = parseTimestamp(datetime, id);

    const media = [];
    const seen = new Set();
    const attachSel = '[id$="-attachments"] img:not(.x-avatar img), [id$="-attachments"] video[poster]';
    for (const el of queryAllList(post, attachSel)) {
      if (inQuote(el, post)) continue;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'VIDEO') {
        pushDomMedia(media, seen, 'video', getAttr(el, 'poster'));
      } else {
        if (typeof el.closest === 'function' && el.closest('.x-avatar')) continue;
        pushDomMedia(media, seen, 'photo', el.currentSrc || getAttr(el, 'src') || el.src || '');
      }
    }

    return {
      id,
      url: `https://x.com/${authorHandle}/status/${id}`,
      authorHandle,
      authorName,
      authorAvatar,
      authorId: '',
      text,
      articleTitle: '',
      articleMarkdown: '',
      isArticle: false,
      isQuote: Boolean(quote),
      quote,
      media,
      hasMedia: media.length > 0,
      hasPhoto: media.some((m) => m.type === 'photo'),
      hasVideo: media.some((m) => m.type === 'video' || m.type === 'animated_gif'),
      likes,
      retweets,
      replies,
      bookmarks,
      quotes: 0,
      views,
      createdAtMs,
      createdAtIso,
      conversationId: '',
      inReplyToStatusId: '',
      inReplyToUserId: '',
      replyToHandle: '',
      source: 'dom',
    };
  }

  function extractThreadFromDom(doc, focalTweetId) {
    const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
    if (!targetDoc || typeof targetDoc.querySelectorAll !== 'function') return [];

    const nodes = queryAllList(targetDoc, TWEET_SELECTOR);
    const posts = [];
    const seenIds = new Set();

    for (const node of nodes) {
      if (!node || isInsideExtensionUi(node)) continue;
      const tag = String(node.tagName || '').toUpperCase();
      const isLegacy = tag === 'ARTICLE' || getAttr(node, 'data-testid') === 'tweet';
      const post = isLegacy ? extractLegacyDomPost(node) : extractDec2026DomPost(node);
      if (!post || seenIds.has(post.id)) continue;
      seenIds.add(post.id);
      posts.push(post);
    }

    const focalId = String(focalTweetId || '').trim();
    if (focalId) {
      const focalIndex = posts.findIndex((p) => p.id === focalId);
      if (focalIndex < 0) return [];
      const focal = posts[focalIndex];
      const focalHandleLower = (focal.authorHandle || '').toLowerCase();
      if (!focalHandleLower) return [focal];
      let start = focalIndex;
      while (start > 0 && (posts[start - 1].authorHandle || '').toLowerCase() === focalHandleLower) {
        start -= 1;
      }
      let end = focalIndex;
      while (end < posts.length - 1 && (posts[end + 1].authorHandle || '').toLowerCase() === focalHandleLower) {
        end += 1;
      }
      return posts.slice(start, end + 1).sort(comparePostsChronological);
    }

    return posts.sort(comparePostsChronological);
  }

  function formatAuthorLabel(post) {
    const handle = cleanHandle(post.authorHandle || '');
    const rawName = typeof post.authorName === 'string' ? post.authorName.trim() : '';
    const name = rawName ? escapeMarkdownInline(rawName) : '';
    if (name && handle) return `${name} (@${handle})`;
    if (handle) return `@${handle}`;
    if (name) return name;
    return 'X Post';
  }

  function getCanonicalPostUrl(post) {
    const safeExisting = safeHttpsUrl(post.url);
    if (safeExisting) return safeExisting;
    const id = String(post.id || '').trim();
    const handle = cleanHandle(post.authorHandle || '');
    if (/^\d+$/.test(id)) {
      return handle ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/status/${id}`;
    }
    return '';
  }

  function formatMediaSection(mediaList, lang) {
    if (!Array.isArray(mediaList) || mediaList.length === 0) return '';
    const zh = isZhLang(lang);
    const lines = [];
    const seen = new Set();
    let photoIdx = 0;
    let videoIdx = 0;

    for (const item of mediaList) {
      if (!item || typeof item !== 'object') continue;
      const type = item.type === 'video' || item.type === 'animated_gif' ? item.type : 'photo';

      if (type === 'photo') {
        const rawUrl = item.url || item.media_url_https || item.thumbUrl || '';
        const url = originalImageUrl(rawUrl) || safeHttpsUrl(rawUrl, false);
        if (!url || seen.has(url)) continue;
        seen.add(url);
        photoIdx += 1;
        const alt = zh ? `图片 ${photoIdx}` : `Photo ${photoIdx}`;
        lines.push(`![${alt}](${escapeLinkUrl(url)})`);
        continue;
      }

      let videoUrl = safeMediaUrl(item.url || '', 'video');
      if (!videoUrl && item.video_info && Array.isArray(item.video_info.variants)) {
        const mp4s = item.video_info.variants
          .filter((v) => v && (!v.content_type || /video\/mp4/i.test(v.content_type)))
          .map((v) => ({ url: safeMediaUrl(v.url || '', 'video'), bitrate: toNonNegativeInt(v.bitrate) }))
          .filter((v) => v.url)
          .sort((a, b) => b.bitrate - a.bitrate);
        if (mp4s[0]) videoUrl = mp4s[0].url;
      }

      const posterUrl = safeHttpsUrl(item.thumbUrl || item.media_url_https || '', false);
      const dedupeKey = videoUrl || posterUrl;
      if (!dedupeKey || seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      videoIdx += 1;
      const kind = type === 'animated_gif' ? 'GIF' : zh ? '视频' : 'Video';
      if (videoUrl) {
        lines.push(`- [${kind} ${videoIdx} (MP4)](${escapeLinkUrl(videoUrl)})`);
      } else if (posterUrl) {
        lines.push(`- ${kind} ${videoIdx}: ![${kind} ${videoIdx}](${escapeLinkUrl(posterUrl)})`);
      }
    }

    return lines.join('\n');
  }

  function formatMetricsLine(post, lang) {
    const likes = toNonNegativeInt(post.likes);
    const retweets = toNonNegativeInt(post.retweets);
    const replies = toNonNegativeInt(post.replies);
    const bookmarks = toNonNegativeInt(post.bookmarks);
    const quotes = toNonNegativeInt(post.quotes);
    const views = toNonNegativeInt(post.views);
    if (!likes && !retweets && !replies && !bookmarks && !quotes && !views) return '';

    const zh = isZhLang(lang);
    const parts = [
      `${zh ? '点赞' : 'Likes'}: ${formatCompactCount(likes, lang)}`,
      `${zh ? '转发' : 'Reposts'}: ${formatCompactCount(retweets, lang)}`,
      `${zh ? '评论' : 'Replies'}: ${formatCompactCount(replies, lang)}`,
      `${zh ? '收藏' : 'Bookmarks'}: ${formatCompactCount(bookmarks, lang)}`,
    ];
    if (quotes > 0) parts.push(`${zh ? '引用' : 'Quotes'}: ${formatCompactCount(quotes, lang)}`);
    if (views > 0) parts.push(`${zh ? '浏览' : 'Views'}: ${formatCompactCount(views, lang)}`);
    return parts.join(' · ');
  }

  function formatQuoteBlock(quote, lang) {
    if (!quote || typeof quote !== 'object') return '';
    const zh = isZhLang(lang);
    const author = formatAuthorLabel(quote);
    const url = getCanonicalPostUrl(quote);
    const hasAuthor = Boolean(quote.authorHandle || quote.authorName);
    const headerParts = [zh ? '**引用**' : '**Quote**'];
    if (hasAuthor) headerParts.push(author);
    if (url) headerParts.push(`[${zh ? '原文' : 'Source'}](${escapeLinkUrl(url)})`);

    const lines = [headerParts.join(' · ')];
    const body = sanitizeProseText(quote.articleMarkdown || quote.text || '').trim();
    if (body) {
      lines.push('');
      lines.push(...body.replace(/\r\n/g, '\n').split('\n'));
    }

    return lines
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n');
  }

  function tweetToMarkdown(post, opts = {}) {
    if (!post || typeof post !== 'object') return '';
    const options = opts || {};
    const lang = options.lang || 'en';
    const includeHeader = options.includeHeader !== false;
    const includeDate = options.includeDate !== false;
    const includeMedia = options.includeMedia !== false;
    const includeMetrics = options.includeMetrics !== false;
    const headingLevel =
      typeof options.headingLevel === 'number'
        ? Math.min(6, Math.max(0, Math.floor(options.headingLevel)))
        : 2;

    const blocks = [];

    if (includeHeader && headingLevel > 0) {
      const prefix = '#'.repeat(headingLevel);
      const label = options.headerLabel ? escapeMarkdownInline(options.headerLabel) : formatAuthorLabel(post);
      blocks.push(`${prefix} ${label}`);
    }

    const metaParts = [];
    if (includeDate) {
      const dateStr = formatDisplayDate(post.createdAtIso || post.createdAtMs);
      if (dateStr) metaParts.push(dateStr);
    }
    const url = getCanonicalPostUrl(post);
    if (url) {
      metaParts.push(`[${url}](${escapeLinkUrl(url)})`);
    }
    if (metaParts.length > 0) {
      blocks.push(metaParts.join(' · '));
    }

    let body = '';
    if (typeof post.articleMarkdown === 'string' && post.articleMarkdown.trim()) {
      body = sanitizeProseText(post.articleMarkdown.trim());
    } else if (post.article && typeof post.article === 'object') {
      body = extractArticleBlocks(post.article);
    } else {
      const parts = [];
      if (typeof post.articleTitle === 'string' && post.articleTitle.trim()) {
        parts.push(`### ${escapeMarkdownInline(post.articleTitle)}`);
      }
      const cleanBody = sanitizeProseText(post.text || '').trim();
      if (cleanBody) parts.push(cleanBody);
      body = parts.join('\n\n');
    }
    if (body) blocks.push(body);

    if (post.quote && typeof post.quote === 'object') {
      const quoteMd = formatQuoteBlock(post.quote, lang);
      if (quoteMd) blocks.push(quoteMd);
    }

    if (includeMedia && Array.isArray(post.media) && post.media.length > 0) {
      const mediaMd = formatMediaSection(post.media, lang);
      if (mediaMd) blocks.push(mediaMd);
    }

    if (includeMetrics) {
      const metrics = formatMetricsLine(post, lang);
      if (metrics) blocks.push(metrics);
    }

    return blocks.join('\n\n').trim();
  }

  function threadToMarkdown(posts, opts = {}) {
    const list = Array.isArray(posts)
      ? posts.filter((p) => p && typeof p === 'object')
      : [];
    if (list.length === 0) return '';

    const options = opts || {};
    const lang = options.lang || 'en';
    const zh = isZhLang(lang);
    const first = list[0];
    const authorDisplay = formatAuthorLabel(first);
    const rawAuthorYaml = (() => {
      const handle = cleanHandle(first.authorHandle || '');
      const name = stripHtmlTags(first.authorName || '').replace(/\r?\n+/g, ' ').trim();
      if (name && handle) return `${name} (@${handle})`;
      if (handle) return `@${handle}`;
      return name || 'X';
    })();
    const url = getCanonicalPostUrl(first);
    const date = first.createdAtIso || (first.createdAtMs ? new Date(first.createdAtMs).toISOString() : '');

    const fmLines = [
      '---',
      `author: ${JSON.stringify(rawAuthorYaml)}`,
      `count: ${list.length}`,
    ];
    if (url) fmLines.push(`url: ${JSON.stringify(url)}`);
    if (date) fmLines.push(`date: ${JSON.stringify(date)}`);
    fmLines.push('---');

    const title = zh
      ? `# ${authorDisplay} 的串推（共 ${list.length} 条）`
      : `# Thread by ${authorDisplay} (${list.length} ${list.length === 1 ? 'post' : 'posts'})`;

    const entries = list.map((post, idx) =>
      tweetToMarkdown(post, {
        lang,
        headingLevel: 2,
        headerLabel: `${idx + 1}/${list.length} · ${stripHtmlTags(post.authorName || post.authorHandle || 'X')}${cleanHandle(post.authorHandle || '') ? ` (@${cleanHandle(post.authorHandle)})` : ''}`,
      })
    );

    return `${fmLines.join('\n')}\n\n${title}\n\n${entries.join('\n\n---\n\n')}`;
  }

  function collectionToMarkdown(posts, opts = {}) {
    const {
      title = 'X Kit Collection',
      lang = 'en',
      exportedAt,
    } = opts || {};
    const zh = isZhLang(lang);
    const list = Array.isArray(posts)
      ? posts.filter((p) => p && typeof p === 'object')
      : [];

    const safeTitle = escapeMarkdownInline(title) || 'X Kit Collection';
    const stamp = formatDisplayDate(exportedAt !== undefined ? exportedAt : Date.now());
    const headerLines = [
      `# ${safeTitle}`,
      '',
      `- **${zh ? '数量' : 'Count'}:** ${list.length}`,
      `- **${zh ? '导出时间' : 'Exported'}:** ${stamp}`,
    ];

    if (list.length === 0) {
      return `${headerLines.join('\n')}\n\n${zh ? '_暂无内容。_' : '_No posts._'}`;
    }

    const entries = list.map((post, idx) => {
      const heading = `## ${idx + 1}. ${formatAuthorLabel(post)}`;
      const body = tweetToMarkdown(post, {
        lang,
        includeHeader: false,
      });
      return body ? `${heading}\n\n${body}` : heading;
    });

    return `${headerLines.join('\n')}\n\n---\n\n${entries.join('\n\n---\n\n')}`;
  }

  return {
    extractArticleBlocks,
    extractThreadFromGraphQL,
    extractThreadFromDom,
    tweetToMarkdown,
    threadToMarkdown,
    collectionToMarkdown,
  };
}

function createEnhancements() {
  'use strict';

  const DATE_FORMATS = Object.freeze(['compact_dow', 'iso_min', 'iso_sec', 'ymd_dow']);
  const DEFAULT_DATE_FORMAT = 'compact_dow';
  const DOW_LABELS = Object.freeze(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']);

  const pad2 = n => String(n).padStart(2, '0');
  const pad4 = n => String(n).padStart(4, '0');

  function parseValidDate(isoOrDate) {
    if (isoOrDate === null || isoOrDate === undefined) return null;
    if (isoOrDate instanceof Date) {
      return Number.isFinite(isoOrDate.getTime()) ? isoOrDate : null;
    }
    if (typeof isoOrDate === 'number') {
      if (!Number.isFinite(isoOrDate)) return null;
      const d = new Date(isoOrDate);
      return Number.isFinite(d.getTime()) ? d : null;
    }
    if (typeof isoOrDate === 'string') {
      const trimmed = isoOrDate.trim();
      if (!trimmed) return null;
      const d = new Date(trimmed);
      return Number.isFinite(d.getTime()) ? d : null;
    }
    return null;
  }

  function normalizeDateFormat(raw) {
    return typeof raw === 'string' && DATE_FORMATS.includes(raw) ? raw : DEFAULT_DATE_FORMAT;
  }

  function formatExactDate(isoOrDate, formatId = DEFAULT_DATE_FORMAT) {
    const d = parseValidDate(isoOrDate);
    if (!d) return '';

    const fmt = normalizeDateFormat(formatId);
    const yyyy = pad4(d.getFullYear());
    const yy = pad2(Math.abs(d.getFullYear()) % 100);
    const MM = pad2(d.getMonth() + 1);
    const dd = pad2(d.getDate());
    const HH = pad2(d.getHours());
    const mm = pad2(d.getMinutes());
    const ss = pad2(d.getSeconds());
    const dow = DOW_LABELS[d.getDay()];

    if (fmt === 'iso_min') return `${yyyy}-${MM}-${dd} ${HH}:${mm}`;
    if (fmt === 'iso_sec') return `${yyyy}-${MM}-${dd} ${HH}:${mm}:${ss}`;
    if (fmt === 'ymd_dow') return `${yyyy}/${MM}/${dd}(${dow}) ${HH}:${mm}`;
    return `${yy}/${MM}/${dd}(${dow}) ${HH}:${mm}`;
  }

  function formatFullTooltip(isoOrDate) {
    return formatExactDate(isoOrDate, 'iso_sec');
  }

  function isHlsPlaylistUrl(rawUrl, baseOrigin = 'https://x.com') {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
    let parsed;
    try {
      parsed = new URL(rawUrl, baseOrigin);
    } catch (_) {
      return false;
    }
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const isTwimgHost = host === 'video.twimg.com' || (host.endsWith('.twimg.com') && host.length > 10);
    if (!isTwimgHost) return false;
    return parsed.pathname.toLowerCase().endsWith('.m3u8');
  }

  function isHlsMasterPlaylist(text) {
    return typeof text === 'string' && text.includes('#EXTM3U') && text.includes('#EXT-X-STREAM-INF');
  }

  // Tiebreak order: highest BANDWIDTH, then highest RESOLUTION pixel area (w * h), then first-seen variant.
  function selectMaxBitrateHlsMaster(text) {
    if (!isHlsMasterPlaylist(text)) return text;

    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const hasTrailingNewline = text.endsWith('\r\n') || text.endsWith('\n');
    const lines = text.split(/\r?\n/);
    if (hasTrailingNewline) lines.pop();

    const keptLines = [];
    const variants = [];
    let insertIndex = -1;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
        const attrs = trimmed.slice('#EXT-X-STREAM-INF:'.length);
        // Anchored on start-of-attrs or comma so AVERAGE-BANDWIDTH= is never matched.
        const bwMatch = attrs.match(/(?:^|,)BANDWIDTH=(\d+)/);
        const bandwidth = bwMatch ? Number(bwMatch[1]) : NaN;
        if (!Number.isFinite(bandwidth) || bandwidth <= 0) return text;

        const resMatch = attrs.match(/(?:^|,)RESOLUTION=(\d+)x(\d+)/i);
        const pixels = resMatch ? Number(resMatch[1]) * Number(resMatch[2]) : 0;
        if (!Number.isFinite(pixels)) return text;

        let j = i + 1;
        while (j < lines.length && lines[j].trim() === '') j++;
        if (j >= lines.length) return text;

        const uriLine = lines[j];
        const uriTrimmed = uriLine.trim();
        if (!uriTrimmed || uriTrimmed.startsWith('#')) return text;

        if (insertIndex === -1) insertIndex = keptLines.length;
        variants.push({ headerLine: line, uriLine, bandwidth, pixels });
        i = j;
        continue;
      }

      if (trimmed.startsWith('#EXT-X-STREAM-INF')) return text;

      keptLines.push(line);
    }

    if (variants.length < 2 || insertIndex === -1) return text;

    let best = variants[0];
    for (let i = 1; i < variants.length; i++) {
      const candidate = variants[i];
      if (
        candidate.bandwidth > best.bandwidth ||
        (candidate.bandwidth === best.bandwidth && candidate.pixels > best.pixels)
      ) {
        best = candidate;
      }
    }

    const out = [
      ...keptLines.slice(0, insertIndex),
      best.headerLine,
      best.uriLine,
      ...keptLines.slice(insertIndex),
    ];

    return out.join(eol) + (hasTrailingNewline ? eol : '');
  }

  function createVideoController(getOpts, nowFn = Date.now) {
    const endedAt = new WeakMap();
    const userMuted = new WeakSet();
    const internalMuteGuard = new WeakSet();
    let lastUserGestureAt = 0;
    let hasUserGesture = false;

    const readOpts = () => (typeof getOpts === 'function' ? getOpts() : null) || {};
    const stripLoop = video => {
      const hasAttr = typeof video.hasAttribute === 'function' && video.hasAttribute('loop');
      if (!video.loop && !hasAttr) return false;
      video.loop = false;
      if (typeof video.removeAttribute === 'function') video.removeAttribute('loop');
      return true;
    };

    return {
      markUserGesture() {
        lastUserGestureAt = nowFn();
        hasUserGesture = true;
      },

      onPlay(video) {
        if (!video) return { loopRemoved: false, pausedReplay: false, unmuted: false };
        const opts = readOpts();
        const now = nowFn();
        let loopRemoved = false;
        let pausedReplay = false;
        let unmuted = false;

        if (opts.disableVideoLoop) {
          loopRemoved = stripLoop(video);
          if (endedAt.has(video)) {
            const sinceEnded = now - endedAt.get(video);
            const recentGesture = hasUserGesture && (now - lastUserGestureAt) <= 350;
            if (sinceEnded < 600 && !recentGesture) {
              if (typeof video.pause === 'function') video.pause();
              pausedReplay = true;
            } else {
              endedAt.delete(video);
            }
          }
        }

        if (!pausedReplay && opts.autoUnmuteVideo && !userMuted.has(video) && video.muted) {
          internalMuteGuard.add(video);
          try {
            video.muted = false;
            if (video.volume === 0) video.volume = 0.5;
            unmuted = true;
          } finally {
            internalMuteGuard.delete(video);
          }
        }

        return { loopRemoved, pausedReplay, unmuted };
      },

      onEnded(video) {
        const opts = readOpts();
        if (!opts.disableVideoLoop || !video) return;
        endedAt.set(video, nowFn());
        video.loop = false;
        if (typeof video.removeAttribute === 'function') video.removeAttribute('loop');
        if (typeof video.pause === 'function') video.pause();
      },

      onVolumeChange(video) {
        if (!video || internalMuteGuard.has(video)) return;
        if (video.muted && hasUserGesture && (nowFn() - lastUserGestureAt) < 1200) {
          userMuted.add(video);
        }
        if (!video.muted) {
          userMuted.delete(video);
        }
      },
    };
  }

  return {
    DATE_FORMATS,
    DEFAULT_DATE_FORMAT,
    normalizeDateFormat,
    formatExactDate,
    formatFullTooltip,
    isHlsPlaylistUrl,
    isHlsMasterPlaylist,
    selectMaxBitrateHlsMaster,
    createVideoController,
  };
}


/* X Kit bilingual dictionary (English default / Simplified Chinese).
 * Pure factory module so build.mjs can inline it into one userscript closure. */
function createI18n() {
  'use strict';

  const DICTS = {
    en: {
      // Brand & tabs
      brandName: 'X Kit',
      tabTop: 'Top',
      tabRewind: 'Rewind',
      tabDownloads: 'Downloads',
      tabSettings: 'Settings',

      // Nav & anchors
      navLabel: 'X Kit',
      navTitle: 'Open X Kit drawer',
      profileTop: 'Top',
      profileTopCount: 'Top ({count})',
      profileTopTitle: 'Rank top posts for this profile',

      // Common
      close: 'Close',
      clear: 'Clear',
      confirmClear: 'Confirm clear',
      cancel: 'Cancel',
      save: 'Save',
      retry: 'Retry',
      export: 'Export',
      copy: 'Copy',
      copied: 'Copied',
      copyFailed: 'Copy failed',
      openPost: 'Open post',
      download: 'Download',
      downloadCount: 'Download ({count})',
      downloading: 'Downloading',
      downloaded: 'Saved',
      retryDownload: 'Retry download',
      showAll: 'Show all',
      loadMore: 'Load more',
      today: 'Today',
      yesterday: 'Yesterday',
      justNow: 'Just now',

      // Top Posts
      topScanStart: 'Scan timeline',
      topScanPause: 'Pause',
      topScanResume: 'Resume',
      topScanStop: 'Stop',
      topGoMedia: 'Media tab',
      topScanCap100: '100',
      topScanCap300: '300',
      topScanCap800: '800',
      topScanCap2000: '2,000',
      topScanCapAll: 'All',
      topCaptured: '{count} posts',
      topSortLabel: 'Sort',
      topSortHeat: 'Heat',
      topSortLikes: 'Likes',
      topSortViews: 'Views',
      topSortRetweets: 'Reposts',
      topSortBookmarks: 'Bookmarks',
      topSortReplies: 'Replies',
      topSortEngagement: 'Eng. rate',
      topSortNewest: 'Newest',
      topFormulaTip: 'Heat = Likes×1 + Reposts×3 + Quotes×3.5 + Bookmarks×2.5 + Replies×2 + Views×0.01',
      topTimeAll: 'All time',
      topTime7d: '7d',
      topTime30d: '30d',
      topTime90d: '90d',
      topTime1y: '1y',
      topFilterAll: 'All',
      topFilterMedia: 'Media',
      topFilterPhotos: 'Photos',
      topFilterVideos: 'Videos',
      topFilterArticles: 'Articles',
      topNoReposts: 'No reposts',
      topNoReplies: 'No replies',
      topMinLikesPlaceholder: 'Min likes',
      topSearchPlaceholder: 'Filter posts...',
      topArchiveToggle: 'Search archive',
      topArchiveHint: 'Jump straight to X advanced search for older high-engagement posts.',
      topArchiveMediaOnly: 'Media only',
      topArchiveGo: 'Open search',
      topEmptyTitle: 'No posts ranked yet',
      topEmptyDesc: 'Open a profile page and click Scan timeline to capture and rank posts.',
      topNoMatchTitle: 'No matching posts',
      topNoMatchDesc: 'Try loosening the time range, filters, or search keyword.',
      topStatusIdle: 'Ready',
      topStatusScanning: 'Scanning timeline...',
      topStatusPaused: 'Paused',
      topStatusRateLimited: 'Paused: rate limited by X (HTTP 429)',
      topStatusEnd: 'Reached end of timeline',
      topStatusTargetReached: 'Reached scan limit',
      topStatusSearchMode: 'Search results mode',
      topTagPinned: 'Pinned',
      topTagArticle: 'Article',
      topTagVideo: 'Video',
      topTagPhoto: 'Photo',
      topTagRepost: 'Repost',
      topTagThread: 'Thread',
      topTagReply: 'Reply',
      topTagSearch: 'Search',
      topTagDom: 'DOM',
      topMetricHeat: 'Heat',
      topMetricLikes: 'Likes',
      topMetricViews: 'Views',
      topMetricReposts: 'Reposts',
      topMetricBookmarks: 'Bookmarks',
      topMetricReplies: 'Replies',
      topMetricEr: 'ER',
      topTabPosts: 'Posts',
      topTabReplies: 'Replies',
      topTabHighlights: 'Highlights',
      topTabArticles: 'Articles',
      topTabMedia: 'Media',
      topTabLikes: 'Likes',
      topTabSearch: 'Search',

      // Rewind
      rewindTitle: 'Home Rewind',
      rewindSearchPlaceholder: 'Search posts you scrolled past...',
      rewindFilterAll: 'All',
      rewindFilterImages: 'Images',
      rewindFilterVideos: 'Videos',
      rewindFilterQuotes: 'Quotes',
      rewindFilterReposts: 'Reposts',
      rewindEmpty: 'Scroll your Home timeline to start recording posts you pass.',
      rewindNoMatch: 'No recorded posts match this filter.',
      rewindPausedNote: 'Rewind module is disabled in Settings.',

      // Downloads
      dlSummary: '{active} active · {done} done · {failed} failed',
      dlRetryFailed: 'Retry failed',
      dlCancelAll: 'Cancel all',
      dlExportLog: 'Export log',
      dlEmptyTitle: 'No downloads yet',
      dlEmptyDesc: 'Hover over any photo or video on X to download it, or use the post action bar button.',
      dlStateWaiting: 'Waiting',
      dlStateRunning: 'Downloading',
      dlStateRetrying: 'Retrying',
      dlStateSucceeded: 'Saved',
      dlStateFailed: 'Failed',
      dlStateCancelled: 'Cancelled',
      dlLocation: 'Save location',
      dlLocationTitle: 'Download destination',
      dlLocationRelativeDesc: 'Files are saved under your browser default Downloads directory.',
      dlLocationFolderDesc: 'Files are written directly into your authorized local folder.',
      dlLocationMissingDesc: 'Folder permission is missing. Re-authorize to continue direct writes.',
      dlChangeLocation: 'Change folder',
      dlEditSubfolder: 'Edit subfolder',
      dlSetSubfolder: 'Set subfolder',
      dlSingleTitlePhoto: 'Download photo',
      dlSingleTitleVideo: 'Download video',
      dlAllTitle: 'Download all media in this post',
      dlChooseQuoteTitle: 'Choose which post media to download',
      dlQuoteSelf: 'This post',
      dlQuoteQuote: 'Quoted post',
      dlMediaCount: '{count} items',

      // Settings
      setLanguage: 'Language',
      setLangEn: 'English',
      setLangZh: '简体中文',
      setModulesTitle: 'Modules',
      setModTop: 'Top Posts ranking',
      setModRewind: 'Home Rewind history',
      setModMedia: 'Media download buttons',
      setMediaTitle: 'Media downloads',
      setFilename: 'Filename template',
      setFilenameHelp: 'Tokens: {user-name}, {user-id}, {date-time}, {status-id}, {file-type}, {index}',
      setConcurrency: 'Concurrent downloads',
      setQuality: 'Video quality',
      setQualityBest: 'Best MP4',
      setQualitySmall: 'Smallest MP4',
      setSaveDir: 'Save folder',
      setSaveDirPlaceholder: 'Subfolder (e.g. XKit) or drive path (e.g. D:\\XMedia)',
      setAuthorizeBtn: 'Authorize folder',
      setAuthRelative: 'Using browser default Downloads folder (no authorization needed).',
      setAuthUnsupported: 'This browser does not support direct local folder authorization.',
      setAuthMissing: 'No local folder authorized yet.',
      setAuthGranted: 'Authorized for direct folder writes.',
      setAuthSessionOnly: 'Authorized for this session only.',
      setAuthInvalid: 'Enter a valid relative subfolder or full drive path.',
      setAuthNeedClick: 'Click Authorize folder to grant write access.',
      setAskLocation: 'Show save location info after download',
      setZip: 'Bundle multi-media posts as ZIP',
      setAlwaysVisible: 'Always show hover download button on media',
      setSaveHistory: 'Remember downloaded media',
      setSkipSaved: 'Skip already-downloaded media',
      setSavedToast: 'Settings saved',
      setSaveFailToast: 'Failed to save settings',
      setClearHistory: 'Clear download history',
      setHistoryCleared: 'Download history cleared',
      setShortcutsHint: 'Shortcut: Alt+X toggles the X Kit drawer',

      // ScriptCat menu
      menuTop: 'X Kit: Top Posts',
      menuRewind: 'X Kit: Rewind',
      menuDownloads: 'X Kit: Downloads',
      menuSettings: 'X Kit: Settings',
      menuExportHistory: 'X Kit: Export download history',

      // Toasts
      toastNeedProfile: 'Open an X profile page first to scan top posts.',
      toastLikesUnsupported: 'Likes ranking is not supported yet.',
      topLikesUnsupportedTitle: 'Not supported yet',
      topLikesUnsupportedDesc: 'Likes ranking is not supported yet.',
      toastOpenTweet: 'Open this post to inspect all media variants.',
      toastFallbackCurrent: 'MP4 metadata unavailable, falling back to current stream.',
      toastDupSkip: 'Skipped {count} already saved item(s).',
      toastBadFolder: 'Invalid folder path. Use a relative subfolder or a drive path.',
      toastDupWarnZip: '{count} duplicate filename(s) will be numbered inside the ZIP.',
      toastDupWarnFile: '{count} duplicate filename(s) detected; the browser will rename collisions.',
      toastFolderReady: 'Folder ready: {folder}',
      toastCancelPick: 'Folder selection cancelled.',
      toastNeedAbsFolder: 'Enter an absolute drive path (e.g. D:\\XMedia) before authorizing.',
      toastRelNoAuth: 'Relative subfolders use your browser Downloads folder and need no authorization.',

      // Downloads v1.1
      dlFilterAll: 'All',
      dlFilterActive: 'Active',
      dlFilterHistory: 'History',
      dlFilterFailed: 'Failed',
      dlSearchPlaceholder: 'Search downloads...',
      dlClearRecords: 'Clear records',
      dlRemoveItem: 'Remove',
      dlRetryOne: 'Retry',
      dlRedownload: 'Re-download',
      dlLocate: 'Locate',
      dlPreviewLocal: 'Preview',
      dlCopyPath: 'Copy path',
      dlCopyExplorerCmd: 'Copy Explorer command',
      dlExplorerHint: 'Press Win+R (Run dialog) and paste to highlight the file in File Explorer.',
      dlExplorerUnavailable: 'Explorer command omitted because this path contains shell-special characters. Use Copy path above and paste into File Explorer.',
      dlOpenEdgeHint: 'Press Ctrl+J in Edge to open the browser Downloads manager.',
      dlFileExists: 'On disk',
      dlFileMissing: 'Missing on disk',
      dlFileNoPerm: 'Permission needed',
      dlFileChecking: 'Checking...',
      dlExportMd: 'Export MD',
      dlExportCsv: 'Export CSV',
      dlExportJson: 'Export JSON',
      dlHistorySection: 'Saved history',
      dlSessionSection: 'Current session',
      dlClearedToast: 'Download records cleared',
      dlItemRemovedToast: 'Removed from list',
      dlHistoryEmpty: 'No saved download history yet.',
      dlPreviewTitle: 'Local file preview',
      dlPreviewUnsupported: 'Preview is unavailable for this file type.',
      dlRedownloadStarted: 'Re-download queued',

      // Batch download (Feature A)
      topBatchBtn: 'Batch save',
      topBatchTitle: 'Batch download media',
      topBatchConfirm: 'Queue {files} files',
      topBatchStarted: 'Queued {files} files from {posts} posts',
      topBatchNone: 'No downloadable media in the current list.',
      topBatchCap: 'Capped at {count} posts per batch',

      // Markdown export (Feature B)
      mdCopy: 'Copy MD',
      mdExport: 'Export MD',
      mdCopied: 'Markdown copied',
      mdThreadCopied: 'Thread Markdown copied',
      mdExported: 'Markdown exported',
      mdBtnTitle: 'Copy or export post as Markdown',
      mdEmpty: 'No Markdown content available for this post.',

      // Bookmarks mode (Feature C)
      bmTitle: 'Bookmarks',
      bmScanStart: 'Scan bookmarks',
      bmEmptyTitle: 'No bookmarks captured yet',
      bmEmptyDesc: 'Open X Bookmarks and click Scan bookmarks to rank, filter, and export.',
      bmStatusHint: 'Multi-author bookmarks mode',
      bmMenu: 'X Kit: Bookmarks',
      bmCaptured: '{count} bookmarks',

      // Clean Focus toggles (Feature D)
      setFocusTitle: 'Clean Focus',
      setHideAds: 'Hide promoted posts',
      setHideSidebarClutter: 'Hide Trending, Grok, and Premium clutter',
      setForceFollowing: 'Default Home feed to Following',
      setHideDmDrawer: 'Hide bottom-right Messages (DM) drawer',
      setEyeCareLight: 'Warm eye-care background (Light mode only)',
      setWideTimeline: 'Wider timeline column on wide desktops',
      setFocusHint: 'Opt-in only. Takes effect immediately without touching your account.',
      setModuleMarkdown: 'Markdown export button',

      // Reading & Playback Enhancements (v1.2.0)
      setEnhanceTitle: 'Reading & Playback',
      setEnhanceHint: 'Single network hook and incremental observer, zero polling timers.',
      setExactDate: 'Show exact local date & time',
      setDateFormat: 'Timestamp format',
      setDateFmtCompactDow: '26/12/28(Mo) 21:16',
      setDateFmtIsoMin: '2026-12-28 21:16',
      setDateFmtIsoSec: '2026-12-28 21:16:05',
      setDateFmtYmdDow: '2026/12/28(Mo) 21:16',
      setMaxVideoQuality: 'Force highest video quality (HLS max bitrate)',
      setFullImages: 'Uncropped full image preview in timeline',
      setDisableVideoLoop: 'Disable video auto-loop',
      setAutoUnmuteVideo: 'Auto-unmute videos on play',

      // Migration & backup
      setBackupTitle: 'Migration & backup',
      setBackupHint: 'Export preferences and download history as JSON when migrating between Tampermonkey and ScriptCat. Authorized folders, Rewind, and Top caches live in x.com IndexedDB and carry over automatically.',
      setExportBackup: 'Export backup',
      setImportBackup: 'Import backup',
      setBackupExported: 'Backup exported (x-kit-backup.json)',
      setBackupImported: 'Restored settings and {count} download records',
      setBackupInvalid: 'Invalid X Kit backup JSON file'
    },

    zh: {
      // Brand & tabs
      brandName: 'X Kit',
      tabTop: '热门',
      tabRewind: '回看',
      tabDownloads: '下载',
      tabSettings: '设置',

      // Nav & anchors
      navLabel: 'X Kit',
      navTitle: '打开 X Kit 面板',
      profileTop: '热门',
      profileTopCount: '热门 ({count})',
      profileTopTitle: '按互动度排行该主页的热门推文',

      // Common
      close: '关闭',
      clear: '清空',
      confirmClear: '确认清空',
      cancel: '取消',
      save: '保存',
      retry: '重试',
      export: '导出',
      copy: '复制',
      copied: '已复制',
      copyFailed: '复制失败',
      openPost: '打开原推',
      download: '下载',
      downloadCount: '下载 ({count})',
      downloading: '下载中',
      downloaded: '已保存',
      retryDownload: '重新下载',
      showAll: '显示全部',
      loadMore: '加载更多',
      today: '今天',
      yesterday: '昨天',
      justNow: '刚刚',

      // Top Posts
      topScanStart: '开始扫描',
      topScanPause: '暂停',
      topScanResume: '继续',
      topScanStop: '停止',
      topGoMedia: '去媒体页',
      topScanCap100: '100',
      topScanCap300: '300',
      topScanCap800: '800',
      topScanCap2000: '2,000',
      topScanCapAll: '全部',
      topCaptured: '已采集 {count} 条',
      topSortLabel: '排序',
      topSortHeat: '热度',
      topSortLikes: '点赞',
      topSortViews: '浏览',
      topSortRetweets: '转推',
      topSortBookmarks: '收藏',
      topSortReplies: '回复',
      topSortEngagement: '互动率',
      topSortNewest: '最新',
      topFormulaTip: '热度 = 点赞×1 + 转推×3 + 引用×3.5 + 收藏×2.5 + 回复×2 + 浏览×0.01',
      topTimeAll: '全部时间',
      topTime7d: '7天',
      topTime30d: '30天',
      topTime90d: '90天',
      topTime1y: '1年',
      topFilterAll: '全部',
      topFilterMedia: '含媒体',
      topFilterPhotos: '图片',
      topFilterVideos: '视频',
      topFilterArticles: '长文',
      topNoReposts: '过滤转推',
      topNoReplies: '过滤回复',
      topMinLikesPlaceholder: '最低点赞',
      topSearchPlaceholder: '搜索推文…',
      topArchiveToggle: '检索历史',
      topArchiveHint: '直接跳转 X 高级搜索，补捞更早的高互动推文。',
      topArchiveMediaOnly: '仅看媒体',
      topArchiveGo: '打开搜索',
      topEmptyTitle: '还没有排行数据',
      topEmptyDesc: '打开任意用户主页并点击“开始扫描”，即可按热度整理热门推文。',
      topNoMatchTitle: '没有符合条件的推文',
      topNoMatchDesc: '试试放宽时间范围、筛选条件或关键词。',
      topStatusIdle: '就绪',
      topStatusScanning: '正在扫描时间线…',
      topStatusPaused: '已暂停',
      topStatusRateLimited: '已暂停：触发 X 频率限制 (HTTP 429)',
      topStatusEnd: '已到达时间线底部',
      topStatusTargetReached: '已达到扫描上限',
      topStatusSearchMode: '高级搜索结果模式',
      topTagPinned: '置顶',
      topTagArticle: '长文',
      topTagVideo: '视频',
      topTagPhoto: '图片',
      topTagRepost: '转推',
      topTagThread: '串推',
      topTagReply: '回复',
      topTagSearch: '搜索',
      topTagDom: 'DOM',
      topMetricHeat: '热度',
      topMetricLikes: '点赞',
      topMetricViews: '浏览',
      topMetricReposts: '转推',
      topMetricBookmarks: '收藏',
      topMetricReplies: '回复',
      topMetricEr: '互动率',
      topTabPosts: '推文',
      topTabReplies: '回复',
      topTabHighlights: '精选',
      topTabArticles: '文章',
      topTabMedia: '媒体',
      topTabLikes: '喜欢',
      topTabSearch: '搜索',

      // Rewind
      rewindTitle: '首页回溯',
      rewindSearchPlaceholder: '搜索刚才刷过的推文…',
      rewindFilterAll: '全部',
      rewindFilterImages: '图片',
      rewindFilterVideos: '视频',
      rewindFilterQuotes: '引用',
      rewindFilterReposts: '转推',
      rewindEmpty: '浏览首页时间线后，刷过的推文会自动出现在这里。',
      rewindNoMatch: '没有符合条件的回溯记录。',
      rewindPausedNote: '回溯模块已在设置中关闭。',

      // Downloads
      dlSummary: '进行中 {active} · 已完成 {done} · 失败 {failed}',
      dlRetryFailed: '重试失败',
      dlCancelAll: '全部取消',
      dlExportLog: '导出记录',
      dlEmptyTitle: '暂无下载任务',
      dlEmptyDesc: '悬停在推文图片或视频上点击下载按钮，或使用操作栏整帖下载。',
      dlStateWaiting: '等待中',
      dlStateRunning: '下载中',
      dlStateRetrying: '重试中',
      dlStateSucceeded: '已完成',
      dlStateFailed: '失败',
      dlStateCancelled: '已取消',
      dlLocation: '保存位置',
      dlLocationTitle: '文件保存目录',
      dlLocationRelativeDesc: '文件将保存到浏览器默认“下载”目录下的子文件夹中。',
      dlLocationFolderDesc: '文件将直接写入你已授权的本地目录。',
      dlLocationMissingDesc: '尚未获得本地目录写入权限，请重新授权。',
      dlChangeLocation: '更换目录',
      dlEditSubfolder: '修改子目录',
      dlSetSubfolder: '设置子目录',
      dlSingleTitlePhoto: '下载图片',
      dlSingleTitleVideo: '下载视频',
      dlAllTitle: '下载该推文全部媒体',
      dlChooseQuoteTitle: '选择要下载的推文媒体',
      dlQuoteSelf: '原推文媒体',
      dlQuoteQuote: '引用推文媒体',
      dlMediaCount: '{count} 个媒体',

      // Settings
      setLanguage: '界面语言',
      setLangEn: 'English',
      setLangZh: '简体中文',
      setModulesTitle: '功能模块',
      setModTop: '主页热门排行',
      setModRewind: '首页回溯记录',
      setModMedia: '媒体下载按钮',
      setMediaTitle: '媒体下载',
      setFilename: '文件名模板',
      setFilenameHelp: '可用变量：{user-name}、{user-id}、{date-time}、{status-id}、{file-type}、{index}',
      setConcurrency: '并发下载数',
      setQuality: '视频画质',
      setQualityBest: '最高画质 MP4',
      setQualitySmall: '最小体积 MP4',
      setSaveDir: '保存目录',
      setSaveDirPlaceholder: '相对子目录（如 XKit）或盘符路径（如 D:\\XMedia）',
      setAuthorizeBtn: '授权目录',
      setAuthRelative: '使用浏览器默认下载目录，无需额外授权。',
      setAuthUnsupported: '当前浏览器不支持直接授权本地文件夹。',
      setAuthMissing: '尚未授权本地目录。',
      setAuthGranted: '已授权直接写入该目录。',
      setAuthSessionOnly: '仅当前会话内有效，刷新后需重新授权。',
      setAuthInvalid: '请输入有效的相对子目录或完整盘符路径。',
      setAuthNeedClick: '请点击“授权目录”以授予写入权限。',
      setAskLocation: '下载完成后提示保存位置',
      setZip: '多图/多视频打包为 ZIP',
      setAlwaysVisible: '媒体角落下载按钮常显',
      setSaveHistory: '记录已下载媒体',
      setSkipSaved: '跳过已下载过的媒体',
      setSavedToast: '设置已保存',
      setSaveFailToast: '设置保存失败',
      setClearHistory: '清空下载记录',
      setHistoryCleared: '下载记录已清空',
      setShortcutsHint: '快捷键：Alt+X 切换 X Kit 面板',

      // ScriptCat menu
      menuTop: 'X Kit：热门排行',
      menuRewind: 'X Kit：首页回溯',
      menuDownloads: 'X Kit：下载队列',
      menuSettings: 'X Kit：设置',
      menuExportHistory: 'X Kit：导出下载记录',

      // Toasts
      toastNeedProfile: '请先打开任意 X 用户主页再扫描热门推文。',
      toastLikesUnsupported: '喜欢页排行暂不支持。',
      topLikesUnsupportedTitle: '暂不支持',
      topLikesUnsupportedDesc: '喜欢页排行暂不支持。',
      toastOpenTweet: '请打开该推文详情页后再获取完整媒体列表。',
      toastFallbackCurrent: '未获取到 MP4 元数据，已回退到当前流地址。',
      toastDupSkip: '已跳过 {count} 个已保存过的媒体。',
      toastBadFolder: '目录路径无效，请输入相对子目录或完整盘符路径。',
      toastDupWarnZip: '检测到 {count} 处重名文件，打包 ZIP 时将自动编号。',
      toastDupWarnFile: '检测到 {count} 处重名文件，浏览器将自动重命名。',
      toastFolderReady: '已就绪目录：{folder}',
      toastCancelPick: '已取消目录选择。',
      toastNeedAbsFolder: '请先填写绝对盘符路径（例如 D:\\XMedia）再点击授权。',
      toastRelNoAuth: '相对子目录走浏览器默认下载目录，无需授权。',

      // Downloads v1.1
      dlFilterAll: '全部',
      dlFilterActive: '进行中',
      dlFilterHistory: '历史',
      dlFilterFailed: '失败',
      dlSearchPlaceholder: '搜索下载记录…',
      dlClearRecords: '清空记录',
      dlRemoveItem: '移除',
      dlRetryOne: '重试',
      dlRedownload: '重新下载',
      dlLocate: '定位文件',
      dlPreviewLocal: '本地预览',
      dlCopyPath: '复制路径',
      dlCopyExplorerCmd: '复制资源管理器命令',
      dlExplorerHint: '按 Win+R 打开“运行”对话框并粘贴，即可在文件资源管理器中定位该文件。',
      dlExplorerUnavailable: '路径含特殊字符，已跳过自动生成命令；请点击上方“复制路径”后粘贴至文件资源管理器地址栏。',
      dlOpenEdgeHint: '在 Edge 中按 Ctrl+J 可打开浏览器下载管理。',
      dlFileExists: '本地存在',
      dlFileMissing: '本地未找到',
      dlFileNoPerm: '需授权读取',
      dlFileChecking: '检查中…',
      dlExportMd: '导出 MD',
      dlExportCsv: '导出 CSV',
      dlExportJson: '导出 JSON',
      dlHistorySection: '历史记录',
      dlSessionSection: '当前队列',
      dlClearedToast: '下载记录已清空',
      dlItemRemovedToast: '已从列表移除',
      dlHistoryEmpty: '暂无历史下载记录。',
      dlPreviewTitle: '本地文件预览',
      dlPreviewUnsupported: '暂不支持预览该文件类型。',
      dlRedownloadStarted: '已加入重新下载队列',

      // Batch download (Feature A)
      topBatchBtn: '批量下载',
      topBatchTitle: '批量下载媒体',
      topBatchConfirm: '加入队列（{files} 个文件）',
      topBatchStarted: '已从 {posts} 条推文加入 {files} 个文件',
      topBatchNone: '当前筛选结果中没有可下载媒体。',
      topBatchCap: '单次最多处理 {count} 条推文',

      // Markdown export (Feature B)
      mdCopy: '复制 MD',
      mdExport: '导出 MD',
      mdCopied: '已复制 Markdown',
      mdThreadCopied: '已复制串推 Markdown',
      mdExported: '已导出 Markdown',
      mdBtnTitle: '复制或导出该推文为 Markdown',
      mdEmpty: '该推文暂无可导出的 Markdown 内容。',

      // Bookmarks mode (Feature C)
      bmTitle: '书签',
      bmScanStart: '扫描书签',
      bmEmptyTitle: '还没有采集到书签',
      bmEmptyDesc: '打开 X 书签页并点击“扫描书签”，即可排序、筛选并导出。',
      bmStatusHint: '多作者书签模式',
      bmMenu: 'X Kit：书签',
      bmCaptured: '已采集 {count} 条书签',

      // Clean Focus toggles (Feature D)
      setFocusTitle: '专注净化',
      setHideAds: '隐藏推广广告推文',
      setHideSidebarClutter: '隐藏趋势、Grok 与 Premium 杂项',
      setForceFollowing: '首页默认切换到“正在关注”',
      setHideDmDrawer: '隐藏右下角私信（DM）浮窗',
      setEyeCareLight: '浅色模式护眼暖色背景（仅浅色生效）',
      setWideTimeline: '宽屏桌面适当加宽时间线主栏',
      setFocusHint: '默认关闭，按需开启，立即生效且不修改账号设置。',
      setModuleMarkdown: 'Markdown 导出按钮',

      // 阅读与播放增强 (v1.2.0)
      setEnhanceTitle: '阅读与播放增强',
      setEnhanceHint: '复用单一网络钩子与增量监听，零定时轮询，修改后即时生效。',
      setExactDate: '推文显示精确本地日期时间',
      setDateFormat: '日期时间格式',
      setDateFmtCompactDow: '26/12/28(Mo) 21:16（紧凑含星期）',
      setDateFmtIsoMin: '2026-12-28 21:16（标准）',
      setDateFmtIsoSec: '2026-12-28 21:16:05（含秒）',
      setDateFmtYmdDow: '2026/12/28(Mo) 21:16（完整年份含星期）',
      setMaxVideoQuality: '视频锁定最高画质播放（HLS 最高码率）',
      setFullImages: '时间线图片完整无裁剪预览',
      setDisableVideoLoop: '取消视频自动循环播放',
      setAutoUnmuteVideo: '视频播放时自动取消静音',

      // 迁移与备份
      setBackupTitle: '迁移与备份',
      setBackupHint: '在篡改猴（Tampermonkey）与脚本猫之间迁移时可导出/导入偏好与下载记录。已授权本地目录、回看与热门缓存存于 x.com IndexedDB，移除旧管理器后自动保留。',
      setExportBackup: '导出备份',
      setImportBackup: '导入备份',
      setBackupExported: '已导出备份（x-kit-backup.json）',
      setBackupImported: '已恢复配置与 {count} 条下载记录',
      setBackupInvalid: '无效的 X Kit 备份文件'
    }
  };

  function normalizeLang(raw) {
    if (typeof raw !== 'string') return 'en';
    const s = raw.trim().toLowerCase();
    return s === 'zh' || s.startsWith('zh-') || s.startsWith('zh_') ? 'zh' : 'en';
  }

  function createTranslator(initialLang = 'en') {
    let current = normalizeLang(initialLang);
    return {
      get lang() {
        return current;
      },
      setLang(next) {
        current = normalizeLang(next);
        return current;
      },
      t(key, vars) {
        const dict = DICTS[current] || DICTS.en;
        const raw = Object.prototype.hasOwnProperty.call(dict, key)
          ? dict[key]
          : (Object.prototype.hasOwnProperty.call(DICTS.en, key) ? DICTS.en[key] : String(key));
        if (!vars || typeof vars !== 'object') return raw;
        return raw.replace(/\{([a-zA-Z0-9_-]+)\}/g, (match, name) => (
          Object.prototype.hasOwnProperty.call(vars, name) && vars[name] != null
            ? String(vars[name])
            : match
        ));
      }
    };
  }

  return { DICTS, normalizeLang, createTranslator };
}

/* X Kit monochrome inline SVG icon set.
 * Uses currentColor exclusively with optical weights aligned to X's 26px nav and 16-18px UI icons. */
function createIcons() {
  'use strict';

  const ICONS = Object.freeze({
    BRAND: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4.5" stroke="currentColor" stroke-width="2"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M18.25 14.75v2a1.5 1.5 0 0 1-1.5 1.5h-2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".55"/></svg>',
    TOP: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3.5" y="13" width="4" height="7.5" rx="1.4"/><rect x="10" y="9" width="4" height="11.5" rx="1.4"/><rect x="16.5" y="4" width="4" height="16.5" rx="1.4"/></svg>',
    REWIND: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7.5V12l3 2"/></svg>',
    DOWNLOAD: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 16.41l-5.7-5.7 1.41-1.42L11 12.59V3h2v9.59l3.3-3.3 1.41 1.42L12 16.41zM21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z"/></svg>',
    SETTINGS: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    SEARCH: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/></svg>',
    CLOSE: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
    TRASH: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9.5 4h5a1 1 0 0 1 1 1v2h-7V5a1 1 0 0 1 1-1z"/><path d="M6.5 7l.8 11.6a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9L17.5 7"/><path d="M10 11.5v5M14 11.5v5"/></svg>',
    REPOST: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7.5H16a2.5 2.5 0 0 1 2.5 2.5v3"/><path d="M15.5 10l3 3 3-3"/><path d="M19.5 16.5H8A2.5 2.5 0 0 1 5.5 14v-3"/><path d="M8.5 14l-3-3-3 3"/></svg>',
    PLAY: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.6v12.8a.9.9 0 0 0 1.38.76l10.2-6.4a.9.9 0 0 0 0-1.52L9.38 4.84A.9.9 0 0 0 8 5.6z"/></svg>',
    EXTERNAL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5h5v5"/><path d="M10 14L19 5"/><path d="M18.5 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2h4.5"/></svg>',
    HEART: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.2s-7.5-4.6-9.1-9.4C1.7 7.1 4.1 4 7.4 4c1.9 0 3.5 1 4.6 2.5C13.1 5 14.7 4 16.6 4c3.3 0 5.7 3.1 4.5 6.8-1.6 4.8-9.1 9.4-9.1 9.4z"/></svg>',
    EYE: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.75"/></svg>',
    BOOKMARK: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 4h11a1 1 0 0 1 1 1v15.5L12 16l-6.5 4.5V5a1 1 0 0 1 1-1z"/></svg>',
    COMMENT: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.5c0 4.1-3.8 7.5-8.5 7.5-1.2 0-2.4-.2-3.4-.6L4 20l1.2-3.8A7 7 0 0 1 3.5 11.5C3.5 7.4 7.3 4 12 4s8.5 3.4 8.5 7.5z"/></svg>',
    CSV: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9.5h16M4 14.5h16M9.5 4v16"/></svg>',
    JSON: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4.5c-2 0-3 1.1-3 3v2.4c0 1.2-.8 2.1-2 2.1 1.2 0 2 .9 2 2.1v2.4c0 1.9 1 3 3 3"/><path d="M15 4.5c2 0 3 1.1 3 3v2.4c0 1.2.8 2.1 2 2.1-1.2 0-2 .9-2 2.1v2.4c0 1.9-1 3-3 3"/></svg>',
    CHECK: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.5l5 5 10-11"/></svg>',
    CHEVRON_DOWN: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 9.5l5.5 5.5 5.5-5.5"/></svg>',
    CHEVRON_UP: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 14.5l5.5-5.5 5.5 5.5"/></svg>',
    FOLDER: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h4.2l2 2.5h6.8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5z"/></svg>',
    MEDIA: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><circle cx="9" cy="10" r="1.6" fill="currentColor" stroke="none"/><path d="M20.5 16l-4.8-4.8L9 17.5"/></svg>',
    PIN: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4.5l5 5-2 2-2-.5-4 4 .5 2.5-1.8 1.8-3.7-3.7-3 3 .5-3.5-3.5-3.5 1.8-1.8 2.5.5 4-4-.5-2 2-2z"/></svg>',
    SPARK: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9L12 3z"/></svg>',
    MARKDOWN: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.5 2.5h11A2.5 2.5 0 0 1 20 5v14a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5zm0 2a.5.5 0 0 0-.5.5v14a.5.5 0 0 0 .5.5h11a.5.5 0 0 0 .5-.5V5a.5.5 0 0 0-.5-.5h-11zM8 7.5h8v1.8H8V7.5zm0 3.6h8v1.8H8v-1.8zm0 3.6h5v1.8H8v-1.8z"/></svg>',
    COPY: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-8A2.5 2.5 0 0 1 5.5 3h8A1.5 1.5 0 0 1 15 4.5V5"/></svg>',
    RETRY: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66L20 8.5"/><path d="M20 4v4.5h-4.5"/></svg>',
    PREVIEW: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2.4"/><path d="M10.2 9.2l4.8 2.8-4.8 2.8z"/></svg>',
    BATCH: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l8 4-8 4-8-4 8-4z"/><path d="M4 12l8 4 8-4"/><path d="M4 16.5l8 4 8-4"/></svg>'
  });

  function withClass(name, cls) {
    if (typeof name !== 'string') return '';
    const svg = Object.prototype.hasOwnProperty.call(ICONS, name) ? ICONS[name] : '';
    if (!svg || typeof cls !== 'string') return svg;
    const safe = cls.trim().split(/\s+/).filter(tok => /^[A-Za-z0-9_-]+$/.test(tok)).join(' ');
    if (!safe) return svg;
    return svg.replace('<svg ', `<svg class="${safe}" `);
  }

  return { ICONS, withClass };
}

/* X Kit v1.2.1 — Unified, zero-floating, X-native Tampermonkey / ScriptCat userscript.
 * Copyright (c) 2026 yJie05up — MIT License (https://github.com/yJie05up/x-kit).
 * Modules:
 *   1. Top Posts & Bookmarks ranking + batch download (GraphQL + dual-layout DOM fallback)
 *   2. Home Timeline Rewind (passive local history + CJK-aware search)
 *   3. Original Media Downloader (native STORE-mode ZIP + local folder access)
 *   4. Thread & Article Markdown export + Reading/Playback enhancements + Clean Focus
 * Shared single network hook, single SPA observer, single Shadow DOM right drawer, zero floating widgets. */
const Core = createCore();
const Zip = createZip();
const { Queue, abortError } = createQueue(Core);
const FsAccess = createFsAccess();
const HotPosts = createHotPosts();
const Rewind = createRewind();
const Markdown = createMarkdown();
const Enhancements = createEnhancements();
const { createTranslator, normalizeLang } = createI18n();
const Icons = createIcons();

const getValue = (key, fallback) => Promise.resolve(GM_getValue(key, fallback));
const setValue = (key, value) => Promise.resolve(GM_setValue(key, value));
const nativeFetch = window.fetch.bind(window);

const PAGE_STYLE = "html[data-xkit-theme=\"light\"] {\n  --xkit-p-bg: #fff;\n  --xkit-p-fg: #0f1419;\n  --xkit-p-muted: #536471;\n  --xkit-p-edge: #cfd9de;\n  --xkit-p-hover: rgba(15, 20, 25, .05);\n  --xkit-p-press: rgba(15, 20, 25, .10);\n}\n\nhtml[data-xkit-theme=\"dim\"] {\n  --xkit-p-bg: #15202b;\n  --xkit-p-fg: #f7f9f9;\n  --xkit-p-muted: #8b98a5;\n  --xkit-p-edge: #536471;\n  --xkit-p-hover: rgba(247, 249, 249, .08);\n  --xkit-p-press: rgba(247, 249, 249, .12);\n}\n\nhtml[data-xkit-theme=\"dark\"] {\n  --xkit-p-bg: #000;\n  --xkit-p-fg: #e7e9ea;\n  --xkit-p-muted: #71767b;\n  --xkit-p-edge: #4b4e52;\n  --xkit-p-hover: rgba(231, 233, 234, .08);\n  --xkit-p-press: rgba(231, 233, 234, .12);\n}\n\nhtml:not([data-xkit-theme]) {\n  --xkit-p-bg: #fff;\n  --xkit-p-fg: #0f1419;\n  --xkit-p-muted: #536471;\n  --xkit-p-edge: #cfd9de;\n  --xkit-p-hover: rgba(15, 20, 25, .05);\n  --xkit-p-press: rgba(15, 20, 25, .10);\n}\n\n@media (prefers-color-scheme: dark) {\n  html:not([data-xkit-theme]) {\n    --xkit-p-bg: #000;\n    --xkit-p-fg: #e7e9ea;\n    --xkit-p-muted: #71767b;\n    --xkit-p-edge: #4b4e52;\n    --xkit-p-hover: rgba(231, 233, 234, .08);\n    --xkit-p-press: rgba(231, 233, 234, .12);\n  }\n}\n\n.xmd-plus-host > .xmd-plus-download {\n  position: absolute !important;\n  left: 8px !important;\n  top: 8px !important;\n  right: auto !important;\n  bottom: auto !important;\n  width: 30px !important;\n  height: 30px !important;\n  min-width: 0 !important;\n  display: flex !important;\n  align-items: center !important;\n  justify-content: center !important;\n  padding: 0 !important;\n  margin: 0 !important;\n  border: 0 !important;\n  border-radius: 9999px !important;\n  background: #0f1419c7 !important;\n  color: #fff !important;\n  box-shadow: 0 1px 4px rgba(0, 0, 0, .35) !important;\n  z-index: 20 !important;\n  cursor: pointer !important;\n  opacity: 0;\n  transition: opacity .12s ease, background-color .15s ease;\n  line-height: 0 !important;\n}\n\n.xmd-plus-host > .xmd-plus-download svg {\n  width: 16px !important;\n  height: 16px !important;\n  display: block !important;\n  flex: none !important;\n}\n\n.xmd-plus-host:hover > .xmd-plus-download,\n.xmd-plus-download:focus-visible,\n.xmd-plus-download:disabled,\n.xmd-plus-always .xmd-plus-download {\n  opacity: 1 !important;\n  -webkit-backdrop-filter: blur(6px);\n  backdrop-filter: blur(6px);\n}\n\n.xmd-plus-download:hover {\n  background: #1d9bf0 !important;\n}\n\n.xmd-plus-download[data-state=\"succeeded\"] {\n  background: #00ba7c !important;\n  color: #0f1419 !important;\n}\n\n.xmd-plus-download[data-state=\"failed\"] {\n  background: #f4212e !important;\n}\n\n.xmd-plus-download:disabled svg {\n  animation: xmd-plus-spin 1s linear infinite;\n}\n\n.xkit-action-cluster {\n  display: inline-flex !important;\n  align-items: center !important;\n  align-self: center !important;\n  flex: 0 0 auto !important;\n  height: 20px !important;\n  gap: 12px !important;\n  margin: 0 0 0 8px !important;\n  padding: 0 !important;\n  overflow: visible !important;\n  line-height: 0 !important;\n}\n\n.xmd-plus-all,\n.xmd-plus-md {\n  position: relative !important;\n  display: inline-flex !important;\n  align-self: center !important;\n  align-items: center !important;\n  justify-content: center !important;\n  box-sizing: border-box !important;\n  flex: 0 0 20px !important;\n  width: 20px !important;\n  height: 20px !important;\n  min-width: 0 !important;\n  margin: 0 !important;\n  padding: 0 !important;\n  color: var(--xkit-p-muted) !important;\n  background: transparent !important;\n  border: 0 !important;\n  border-radius: 9999px !important;\n  overflow: visible !important;\n  cursor: pointer !important;\n  line-height: 0 !important;\n  vertical-align: middle !important;\n  transition: color .15s ease;\n}\n\n.xmd-plus-all::before,\n.xmd-plus-md::before {\n  content: \"\" !important;\n  position: absolute !important;\n  inset: -7px !important;\n  border-radius: 9999px !important;\n  background: transparent !important;\n  transition: background-color .15s ease;\n}\n\n.xmd-plus-all > svg,\n.xmd-plus-md > svg {\n  position: relative !important;\n  z-index: 1 !important;\n  display: block !important;\n  flex: none !important;\n  width: 18.75px !important;\n  height: 18.75px !important;\n}\n\n.xmd-plus-all:hover,\n.xmd-plus-md:hover {\n  color: #1d9bf0 !important;\n  background: transparent !important;\n}\n\n.xmd-plus-all:hover::before,\n.xmd-plus-md:hover::before {\n  background: rgba(29, 155, 240, .10) !important;\n}\n\n.xmd-plus-all:active::before,\n.xmd-plus-md:active::before {\n  background: rgba(29, 155, 240, .18) !important;\n}\n\n.xmd-plus-all:disabled,\n.xmd-plus-md:disabled {\n  opacity: .55 !important;\n}\n\n.xmd-plus-download:focus-visible {\n  outline: 2px solid #1d9bf0 !important;\n  outline-offset: 2px !important;\n}\n\n.xmd-plus-all:focus-visible,\n.xmd-plus-md:focus-visible {\n  outline: 2px solid #1d9bf0 !important;\n  outline-offset: 4px !important;\n}\n\n#xkit-profile-top-btn {\n  height: 36px;\n  padding: 0 14px;\n  border-radius: 9999px;\n  border: 1px solid var(--xkit-p-edge);\n  background: transparent;\n  color: var(--xkit-p-fg);\n  font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", sans-serif;\n  font-size: 14px;\n  font-weight: 700;\n  line-height: 1;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  cursor: pointer;\n  white-space: nowrap;\n  flex-shrink: 0;\n  align-self: flex-start;\n  box-sizing: border-box;\n  margin: 0;\n  vertical-align: middle;\n  transition: background-color .15s ease, border-color .15s ease;\n}\n\n#xkit-profile-top-btn:hover {\n  background: var(--xkit-p-hover);\n}\n\n#xkit-profile-top-btn:active {\n  background: var(--xkit-p-press);\n}\n\n#xkit-profile-top-btn:focus-visible {\n  outline: 2px solid #1d9bf0;\n  outline-offset: 2px;\n}\n\n#xkit-profile-top-btn.is-active {\n  background: var(--xkit-p-fg);\n  color: var(--xkit-p-bg);\n  border-color: var(--xkit-p-fg);\n}\n\n#xkit-profile-top-btn svg {\n  width: 16px;\n  height: 16px;\n  display: block;\n  flex: none;\n}\n\n#xkit-profile-top-btn .xk-pill-count {\n  color: var(--xkit-p-muted);\n  font-size: 12px;\n  font-weight: 600;\n  font-variant-numeric: tabular-nums;\n}\n\n#xkit-profile-top-btn.is-active .xk-pill-count {\n  color: var(--xkit-p-bg);\n  opacity: .75;\n}\n\n#xkit-nav-btn {\n  display: inline-flex;\n  align-items: center;\n  gap: 20px;\n  padding: 12px;\n  border-radius: 9999px;\n  border: 0;\n  background: transparent;\n  color: var(--xkit-p-fg);\n  font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", sans-serif;\n  font-size: 20px;\n  font-weight: 400;\n  line-height: 24px;\n  cursor: pointer;\n  text-align: left;\n  width: fit-content;\n  max-width: 100%;\n  box-sizing: border-box;\n  margin: 2px 0;\n  transition: background-color .15s ease;\n}\n\n#xkit-nav-btn:hover {\n  background: var(--xkit-p-hover);\n}\n\n#xkit-nav-btn:active {\n  background: var(--xkit-p-press);\n}\n\n#xkit-nav-btn:focus-visible {\n  outline: 2px solid #1d9bf0;\n  outline-offset: 2px;\n}\n\n#xkit-nav-btn[aria-expanded=\"true\"] {\n  font-weight: 700;\n}\n\n#xkit-nav-btn .xk-nav-icon {\n  position: relative;\n  width: 26px;\n  height: 26px;\n  display: grid;\n  place-items: center;\n  flex: none;\n}\n\n#xkit-nav-btn .xk-nav-icon svg {\n  width: 26px;\n  height: 26px;\n  display: block;\n}\n\n#xkit-nav-btn .xk-nav-label {\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n#xkit-nav-btn[data-compact=\"true\"] .xk-nav-label {\n  display: none;\n}\n\n#xkit-nav-btn .xk-nav-badge {\n  position: absolute;\n  top: -4px;\n  right: -6px;\n  min-width: 16px;\n  height: 16px;\n  padding: 0 4px;\n  border-radius: 9999px;\n  background: var(--xkit-p-fg);\n  color: var(--xkit-p-bg);\n  font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", sans-serif;\n  font-size: 10px;\n  font-weight: 700;\n  line-height: 16px;\n  text-align: center;\n  font-variant-numeric: tabular-nums;\n  box-sizing: border-box;\n}\n\n#xkit-nav-btn .xk-nav-badge[hidden] {\n  display: none;\n}\n\nhtml.xkit-hide-ads [data-xkit-ad=\"1\"] {\n  display: none !important;\n}\n\nhtml.xkit-hide-clutter [data-testid=\"sidebarColumn\"] [aria-label*=\"Timeline: Trending\"],\nhtml.xkit-hide-clutter [data-testid=\"sidebarColumn\"] [aria-label*=\"趋势\"],\nhtml.xkit-hide-clutter [data-testid=\"sidebarColumn\"] [aria-label*=\"趨勢\"],\nhtml.xkit-hide-clutter [data-testid=\"sidebarColumn\"] [aria-label*=\"トレンド\"],\nhtml.xkit-hide-clutter [data-testid=\"sidebarColumn\"] aside,\nhtml.xkit-hide-clutter a[href=\"/i/grok\"],\nhtml.xkit-hide-clutter a[href=\"/i/premium_sign_up\"],\nhtml.xkit-hide-clutter [data-testid=\"GrokDrawer\"],\nhtml.xkit-hide-clutter [data-testid=\"grokImgGen\"],\nhtml.xkit-hide-clutter button[aria-label=\"Grok actions\"],\nhtml.xkit-hide-clutter button[aria-label=\"Grok 操作\"] {\n  display: none !important;\n}\n\n/* M1: Exact local date & time */\nhtml.xkit-exact-time time[data-xkit-time-hidden=\"1\"] {\n  display: none !important;\n}\n\n.xkit-exact-time {\n  font-variant-numeric: tabular-nums;\n  white-space: nowrap;\n}\n\n/* M3: Uncropped full image preview in timeline */\nhtml.xkit-full-images [data-testid=\"tweetPhoto\"]:has(div + img) > div {\n  background-size: contain !important;\n}\n\nhtml.xkit-full-images [data-testid=\"tweetPhoto\"] img {\n  object-fit: contain !important;\n}\n\n/* M5: Hide bottom-right DM drawer */\nhtml.xkit-hide-dm [data-testid=\"DMDrawer\"] {\n  display: none !important;\n}\n\n/* M5: Warm eye-care background (Light mode only) */\nhtml[data-xkit-theme=\"light\"].xkit-eyecare {\n  --xkit-p-bg: #fdfdf5;\n}\n\nhtml[data-xkit-theme=\"light\"].xkit-eyecare body,\nhtml[data-xkit-theme=\"light\"].xkit-eyecare [data-testid=\"primaryColumn\"],\nhtml[data-xkit-theme=\"light\"].xkit-eyecare [data-testid=\"sidebarColumn\"] {\n  background-color: #fdfdf5 !important;\n}\n\n/* M5: Wider timeline column on wide desktops */\n@media (min-width: 1280px) {\n  html.xkit-wide-timeline [data-testid=\"primaryColumn\"] {\n    max-width: 680px !important;\n  }\n  html.xkit-wide-timeline div[role=\"dialog\"] [data-testid=\"primaryColumn\"] {\n    max-width: 600px !important;\n  }\n}\n\n@keyframes xmd-plus-spin {\n  to {\n    transform: rotate(360deg);\n  }\n}\n\n@media (hover: none) {\n  .xmd-plus-download {\n    opacity: 1 !important;\n  }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .xmd-plus-download,\n  .xmd-plus-all,\n  .xmd-plus-all::before,\n  .xmd-plus-md,\n  .xmd-plus-md::before,\n  #xkit-profile-top-btn,\n  #xkit-nav-btn {\n    transition: none !important;\n  }\n  .xmd-plus-download:disabled svg {\n    animation: none !important;\n  }\n}";
const SHADOW_STYLE = ":host {\n  all: initial;\n  --font: TwitterChirp, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", sans-serif;\n  --bg: #fff;\n  --fg: #0f1419;\n  --muted: #536471;\n  --line: #eff3f4;\n  --edge: #cfd9de;\n  --hover: rgba(15, 20, 25, .05);\n  --press: rgba(15, 20, 25, .10);\n  --field: #eff3f4;\n  --accent: #0f6cb6;\n  --danger: #c81e2c;\n  --ok: #008a5c;\n  --sheet-edge: transparent;\n  --sheet-shadow: 0 0 30px rgba(101, 119, 134, .22), 0 0 4px rgba(101, 119, 134, .12);\n  color-scheme: light;\n  font-family: var(--font);\n  font-size: 14px;\n  font-weight: 400;\n  line-height: 1.4;\n  color: var(--fg);\n  -webkit-font-smoothing: antialiased;\n}\n\n@media (prefers-color-scheme: dark) {\n  :host(:not([data-theme])) {\n    --bg: #000;\n    --fg: #e7e9ea;\n    --muted: #8b9196;\n    --line: #2f3336;\n    --edge: #4b4e52;\n    --hover: rgba(231, 233, 234, .08);\n    --press: rgba(231, 233, 234, .12);\n    --field: #202327;\n    --accent: #1d9bf0;\n    --danger: #f4212e;\n    --ok: #00ba7c;\n    --sheet-edge: #2f3336;\n    --sheet-shadow: none;\n    color-scheme: dark;\n  }\n}\n\n:host([data-theme=\"light\"]) {\n  --bg: #fff;\n  --fg: #0f1419;\n  --muted: #536471;\n  --line: #eff3f4;\n  --edge: #cfd9de;\n  --hover: rgba(15, 20, 25, .05);\n  --press: rgba(15, 20, 25, .10);\n  --field: #eff3f4;\n  --accent: #0f6cb6;\n  --danger: #c81e2c;\n  --ok: #008a5c;\n  --sheet-edge: transparent;\n  --sheet-shadow: 0 0 30px rgba(101, 119, 134, .22), 0 0 4px rgba(101, 119, 134, .12);\n  color-scheme: light;\n}\n\n:host([data-theme=\"dim\"]) {\n  --bg: #15202b;\n  --fg: #f7f9f9;\n  --muted: #9ba8b4;\n  --line: #38444d;\n  --edge: #536471;\n  --hover: rgba(247, 249, 249, .08);\n  --press: rgba(247, 249, 249, .12);\n  --field: #273340;\n  --accent: #1d9bf0;\n  --danger: #ff6b76;\n  --ok: #00ba7c;\n  --sheet-edge: #38444d;\n  --sheet-shadow: none;\n  color-scheme: dark;\n}\n\n:host([data-theme=\"dark\"]) {\n  --bg: #000;\n  --fg: #e7e9ea;\n  --muted: #8b9196;\n  --line: #2f3336;\n  --edge: #4b4e52;\n  --hover: rgba(231, 233, 234, .08);\n  --press: rgba(231, 233, 234, .12);\n  --field: #202327;\n  --accent: #1d9bf0;\n  --danger: #f4212e;\n  --ok: #00ba7c;\n  --sheet-edge: #2f3336;\n  --sheet-shadow: none;\n  color-scheme: dark;\n}\n\n*,\n*::before,\n*::after {\n  box-sizing: border-box;\n}\n\n[hidden] {\n  display: none !important;\n}\n\nbutton,\ninput,\nselect,\ntextarea {\n  font-family: var(--font);\n  font-size: 14px;\n  font-weight: 400;\n  line-height: 1.4;\n  color: var(--fg);\n}\n\nbutton {\n  cursor: pointer;\n}\n\nbutton:disabled {\n  opacity: .5;\n  cursor: not-allowed;\n}\n\nbutton:focus-visible,\ninput:focus-visible,\nselect:focus-visible,\ntextarea:focus-visible,\na:focus-visible {\n  outline: 2px solid var(--accent);\n  outline-offset: 2px;\n}\n\n/* Right slide-over drawer (no full-viewport backdrop) */\n.xk-drawer {\n  position: fixed;\n  top: 0;\n  right: 0;\n  bottom: 0;\n  z-index: 2147483001;\n  width: min(420px, 100vw);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  background: var(--bg);\n  color: var(--fg);\n  border-left: 1px solid var(--sheet-edge);\n  box-shadow: var(--sheet-shadow);\n  font-family: var(--font);\n  transform: translateX(100%);\n  visibility: hidden;\n  transition: transform .18s cubic-bezier(.23, 1, .32, 1), visibility 0s linear .18s;\n}\n\n.xk-drawer.open {\n  transform: none;\n  visibility: visible;\n  transition: transform .24s cubic-bezier(.23, 1, .32, 1), visibility 0s;\n}\n\n/* Header */\n.xk-header {\n  height: 53px;\n  flex: none;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 10px;\n  padding: 0 12px 0 16px;\n  border-bottom: 1px solid var(--line);\n  background: var(--bg);\n}\n\n.xk-brand {\n  min-width: 0;\n  display: flex;\n  align-items: center;\n  gap: 10px;\n}\n\n.xk-brand-logo {\n  width: 24px;\n  height: 24px;\n  flex: none;\n  display: grid;\n  place-items: center;\n  color: var(--fg);\n}\n\n.xk-brand-logo svg {\n  width: 22px;\n  height: 22px;\n  display: block;\n}\n\n.xk-brand-meta {\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 1px;\n}\n\n.xk-brand-title {\n  margin: 0;\n  font-size: 16px;\n  font-weight: 700;\n  line-height: 20px;\n  color: var(--fg);\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.xk-brand-sub {\n  margin: 0;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 15px;\n  color: var(--muted);\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-header-actions {\n  display: flex;\n  align-items: center;\n  gap: 4px;\n  flex: none;\n}\n\n/* Tabs */\n.xk-tabs {\n  height: 44px;\n  flex: none;\n  display: grid;\n  grid-template-columns: repeat(4, minmax(0, 1fr));\n  border-bottom: 1px solid var(--line);\n  background: var(--bg);\n}\n\n.xk-tab {\n  position: relative;\n  border: 0;\n  background: transparent;\n  color: var(--muted);\n  padding: 0 6px;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 5px;\n  font-size: 14px;\n  font-weight: 500;\n  line-height: 1;\n  white-space: nowrap;\n  transition: background-color .15s ease, color .15s ease;\n}\n\n.xk-tab:hover {\n  background: var(--hover);\n  color: var(--fg);\n}\n\n.xk-tab:active {\n  background: var(--press);\n}\n\n.xk-tab[aria-selected=\"true\"],\n.xk-tab.is-active {\n  color: var(--fg);\n  font-weight: 700;\n}\n\n.xk-tab[aria-selected=\"true\"]::after,\n.xk-tab.is-active::after {\n  content: \"\";\n  position: absolute;\n  left: 50%;\n  bottom: 0;\n  transform: translateX(-50%);\n  width: min(56px, 70%);\n  height: 3px;\n  border-radius: 9999px;\n  background: var(--accent);\n}\n\n.xk-tab-count {\n  min-width: 16px;\n  height: 16px;\n  padding: 0 5px;\n  border-radius: 9999px;\n  background: var(--field);\n  color: var(--muted);\n  font-size: 11px;\n  font-weight: 700;\n  line-height: 16px;\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-tab[aria-selected=\"true\"] .xk-tab-count,\n.xk-tab.is-active .xk-tab-count {\n  background: var(--fg);\n  color: var(--bg);\n}\n\n/* Panes & scroll container */\n.xk-pane {\n  flex: 1;\n  min-height: 0;\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  background: var(--bg);\n}\n\n.xk-pane[hidden] {\n  display: none !important;\n}\n\n.xk-body {\n  flex: 1;\n  min-height: 0;\n  overflow-y: auto;\n  overflow-x: hidden;\n  overscroll-behavior: contain;\n}\n\n.xk-body::-webkit-scrollbar {\n  width: 6px;\n}\n\n.xk-body::-webkit-scrollbar-thumb {\n  background: var(--edge);\n  border-radius: 9999px;\n}\n\n.xk-body::-webkit-scrollbar-track {\n  background: transparent;\n}\n\n/* Toolbars */\n.xk-toolbar {\n  flex: none;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  padding: 10px 16px;\n  border-bottom: 1px solid var(--line);\n  background: var(--bg);\n}\n\n.xk-row {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n\n.xk-row-nowrap {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  flex-wrap: nowrap;\n}\n\n.xk-spacer {\n  flex: 1;\n  min-width: 0;\n}\n\n.xk-status-bar {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  padding: 6px 16px;\n  border-bottom: 1px solid var(--line);\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 16px;\n  color: var(--muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-status-bar.is-warn {\n  color: var(--danger);\n}\n\n.xk-status-bar.is-ok {\n  color: var(--ok);\n}\n\n.xk-status-main {\n  display: inline-flex;\n  align-items: center;\n  gap: 8px;\n  min-width: 0;\n  flex-wrap: wrap;\n}\n\n.xk-status-action {\n  appearance: none;\n  border: 0;\n  padding: 0;\n  margin: 0;\n  background: transparent;\n  color: var(--fg);\n  font-family: inherit;\n  font-size: 12px;\n  font-weight: 600;\n  line-height: 16px;\n  cursor: pointer;\n  text-decoration: underline;\n  text-underline-offset: 2px;\n}\n\n.xk-status-action:hover {\n  opacity: 0.78;\n}\n\n/* Search & form controls */\n.xk-search-wrap {\n  position: relative;\n  display: flex;\n  align-items: center;\n  width: 100%;\n  min-width: 0;\n}\n\n.xk-search-icon {\n  position: absolute;\n  left: 12px;\n  width: 16px;\n  height: 16px;\n  color: var(--muted);\n  pointer-events: none;\n  display: grid;\n  place-items: center;\n}\n\n.xk-search-icon svg {\n  width: 16px;\n  height: 16px;\n  display: block;\n}\n\n.xk-search {\n  width: 100%;\n  height: 40px;\n  padding: 0 36px;\n  border-radius: 9999px;\n  border: 1px solid transparent;\n  background: var(--field);\n  color: var(--fg);\n  font-size: 14px;\n  font-weight: 400;\n  line-height: 20px;\n  outline: none;\n  transition: border-color .15s ease, background-color .15s ease;\n}\n\n.xk-search::placeholder,\n.xk-input::placeholder,\n.xk-textarea::placeholder {\n  color: var(--muted);\n}\n\n.xk-search:focus {\n  background: var(--bg);\n  border-color: var(--accent);\n}\n\n.xk-search-clear {\n  position: absolute;\n  right: 8px;\n  width: 24px;\n  height: 24px;\n  padding: 0;\n  border: 0;\n  border-radius: 9999px;\n  background: transparent;\n  color: var(--muted);\n  display: grid;\n  place-items: center;\n}\n\n.xk-search-clear:hover {\n  background: var(--hover);\n  color: var(--fg);\n}\n\n.xk-search-clear svg {\n  width: 14px;\n  height: 14px;\n  display: block;\n}\n\n.xk-chips {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  overflow-x: auto;\n  scrollbar-width: none;\n  padding-bottom: 1px;\n}\n\n.xk-chips::-webkit-scrollbar {\n  display: none;\n}\n\n.xk-chip {\n  flex: none;\n  height: 28px;\n  padding: 0 11px;\n  border-radius: 9999px;\n  border: 1px solid var(--edge);\n  background: transparent;\n  color: var(--fg);\n  font-size: 12px;\n  font-weight: 600;\n  line-height: 1;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 4px;\n  white-space: nowrap;\n  transition: background-color .15s ease, border-color .15s ease, color .15s ease;\n}\n\n.xk-chip:hover {\n  background: var(--hover);\n}\n\n.xk-chip:active {\n  background: var(--press);\n}\n\n.xk-chip[aria-pressed=\"true\"],\n.xk-chip.is-active {\n  background: var(--fg);\n  border-color: var(--fg);\n  color: var(--bg);\n}\n\n.xk-select,\n.xk-input,\n.xk-textarea {\n  min-width: 0;\n  max-width: 100%;\n  border: 1px solid var(--edge);\n  border-radius: 8px;\n  background: var(--bg);\n  color: var(--fg);\n  font-size: 13px;\n  font-weight: 400;\n  line-height: 18px;\n  transition: border-color .15s ease;\n}\n\n.xk-select,\n.xk-input {\n  height: 32px;\n  padding: 0 10px;\n}\n\n.xk-input-num {\n  width: 98px;\n  min-width: 98px;\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-textarea {\n  width: 100%;\n  min-height: 64px;\n  padding: 8px 10px;\n  resize: vertical;\n}\n\n.xk-select:focus,\n.xk-input:focus,\n.xk-textarea:focus {\n  border-color: var(--accent);\n}\n\n/* Buttons */\n.xk-btn,\n.xk-btn-solid,\n.xk-btn-outline,\n.xk-btn-accent,\n.xk-danger-btn {\n  height: 32px;\n  padding: 0 14px;\n  border-radius: 9999px;\n  font-size: 13px;\n  font-weight: 700;\n  line-height: 1;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  white-space: nowrap;\n  flex: none;\n  transition: background-color .15s ease, border-color .15s ease, color .15s ease, opacity .15s ease;\n}\n\n.xk-btn svg,\n.xk-btn-solid svg,\n.xk-btn-outline svg,\n.xk-btn-accent svg,\n.xk-danger-btn svg {\n  width: 15px;\n  height: 15px;\n  display: block;\n  flex: none;\n}\n\n.xk-btn,\n.xk-btn-outline {\n  border: 1px solid var(--edge);\n  background: transparent;\n  color: var(--fg);\n}\n\n.xk-btn:hover,\n.xk-btn-outline:hover {\n  background: var(--hover);\n}\n\n.xk-btn:active,\n.xk-btn-outline:active {\n  background: var(--press);\n}\n\n.xk-btn-solid {\n  border: 1px solid var(--fg);\n  background: var(--fg);\n  color: var(--bg);\n}\n\n.xk-btn-solid:hover {\n  opacity: .88;\n}\n\n.xk-btn-accent {\n  border: 1px solid var(--accent);\n  background: var(--accent);\n  color: #fff;\n}\n\n.xk-btn-accent:hover {\n  opacity: .9;\n}\n\n.xk-btn-sm {\n  height: 28px;\n  padding: 0 10px;\n  font-size: 12px;\n}\n\n.xk-icon-btn {\n  width: 34px;\n  height: 34px;\n  padding: 0;\n  border: 0;\n  border-radius: 9999px;\n  background: transparent;\n  color: var(--fg);\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  flex: none;\n  transition: background-color .15s ease, color .15s ease;\n}\n\n.xk-icon-btn:hover {\n  background: var(--hover);\n}\n\n.xk-icon-btn:active {\n  background: var(--press);\n}\n\n.xk-icon-btn svg {\n  width: 18px;\n  height: 18px;\n  display: block;\n}\n\n.xk-icon-btn.is-muted {\n  color: var(--muted);\n}\n\n.xk-icon-btn.is-muted:hover {\n  color: var(--fg);\n}\n\n.xk-danger-btn {\n  border: 1px solid var(--edge);\n  background: transparent;\n  color: var(--danger);\n}\n\n.xk-danger-btn:hover {\n  background: rgba(244, 33, 46, .08);\n  border-color: var(--danger);\n}\n\n.xk-danger-btn.armed {\n  background: var(--danger);\n  border-color: var(--danger);\n  color: #fff;\n}\n\n.xk-check {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  font-size: 12px;\n  font-weight: 500;\n  line-height: 16px;\n  color: var(--fg);\n  cursor: pointer;\n  user-select: none;\n  white-space: nowrap;\n}\n\n.xk-check input[type=\"checkbox\"] {\n  width: 16px;\n  height: 16px;\n  margin: 0;\n  accent-color: var(--accent);\n  cursor: pointer;\n}\n\n/* Archive box */\n.xk-archive {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  padding: 10px 12px;\n  border: 1px solid var(--line);\n  border-radius: 12px;\n  background: var(--field);\n}\n\n.xk-archive-hint {\n  margin: 0;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 17px;\n  color: var(--muted);\n}\n\n/* Feed-row cards (no boxy double borders) */\n.xk-card {\n  padding: 12px 16px;\n  border-bottom: 1px solid var(--line);\n  background: var(--bg);\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  transition: background-color .12s ease;\n}\n\n.xk-card:hover {\n  background: var(--hover);\n}\n\n.xk-card-head {\n  display: flex;\n  align-items: flex-start;\n  gap: 10px;\n  min-width: 0;\n}\n\n.xk-avatar {\n  width: 36px;\n  height: 36px;\n  border-radius: 9999px;\n  flex: none;\n  object-fit: cover;\n  background: var(--field);\n  border: 1px solid var(--line);\n}\n\n.xk-author {\n  min-width: 0;\n  flex: 1;\n  display: flex;\n  align-items: baseline;\n  gap: 5px;\n  flex-wrap: wrap;\n}\n\n.xk-author-name {\n  font-size: 14px;\n  font-weight: 700;\n  line-height: 18px;\n  color: var(--fg);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  max-width: 100%;\n}\n\n.xk-author-handle,\n.xk-card-time {\n  font-size: 13px;\n  font-weight: 400;\n  line-height: 18px;\n  color: var(--muted);\n  white-space: nowrap;\n}\n\n.xk-rank {\n  flex: none;\n  min-width: 26px;\n  height: 22px;\n  padding: 0 7px;\n  border-radius: 9999px;\n  background: var(--field);\n  color: var(--muted);\n  font-size: 12px;\n  font-weight: 700;\n  line-height: 22px;\n  text-align: center;\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-rank.is-top {\n  background: var(--fg);\n  color: var(--bg);\n}\n\n.xk-context {\n  display: flex;\n  align-items: center;\n  gap: 5px;\n  font-size: 12px;\n  font-weight: 600;\n  line-height: 16px;\n  color: var(--muted);\n}\n\n.xk-context svg {\n  width: 13px;\n  height: 13px;\n  display: block;\n  flex: none;\n}\n\n.xk-card-text {\n  margin: 0;\n  font-size: 14px;\n  font-weight: 400;\n  line-height: 20px;\n  color: var(--fg);\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n\n.xk-tags {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  flex-wrap: wrap;\n}\n\n.xk-tag {\n  display: inline-flex;\n  align-items: center;\n  gap: 3px;\n  height: 20px;\n  padding: 0 7px;\n  border-radius: 9999px;\n  background: var(--field);\n  color: var(--muted);\n  font-size: 11px;\n  font-weight: 600;\n  line-height: 1;\n}\n\n.xk-tag svg {\n  width: 11px;\n  height: 11px;\n  display: block;\n}\n\n/* Media grids */\n.xk-media {\n  display: grid;\n  gap: 2px;\n  width: 100%;\n  aspect-ratio: 16 / 9;\n  border-radius: 16px;\n  overflow: hidden;\n  border: 1px solid var(--edge);\n  background: var(--field);\n}\n\n.xk-media.n1 {\n  grid-template-columns: 1fr;\n}\n\n.xk-media.n2 {\n  grid-template-columns: 1fr 1fr;\n}\n\n.xk-media.n3 {\n  grid-template-columns: 1fr 1fr;\n  grid-template-rows: 1fr 1fr;\n}\n\n.xk-media.n3 > :first-child {\n  grid-row: 1 / span 2;\n}\n\n.xk-media.n4 {\n  grid-template-columns: 1fr 1fr;\n  grid-template-rows: 1fr 1fr;\n}\n\n.xk-media-tile {\n  position: relative;\n  min-width: 0;\n  min-height: 0;\n  overflow: hidden;\n  background: var(--field);\n}\n\n.xk-media-tile img {\n  width: 100%;\n  height: 100%;\n  display: block;\n  object-fit: cover;\n}\n\n.xk-play {\n  position: absolute;\n  top: 50%;\n  left: 50%;\n  transform: translate(-50%, -50%);\n  width: 36px;\n  height: 36px;\n  border-radius: 9999px;\n  background: #0f1419c7;\n  color: #fff;\n  border: 1px solid rgba(255, 255, 255, .35);\n  display: grid;\n  place-items: center;\n  pointer-events: none;\n}\n\n.xk-play svg {\n  width: 16px;\n  height: 16px;\n  display: block;\n  margin-left: 2px;\n}\n\n/* Quoted tweet */\n.xk-quote {\n  padding: 10px 12px;\n  border-radius: 12px;\n  border: 1px solid var(--edge);\n  background: var(--bg);\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n\n.xk-quote-head {\n  font-size: 13px;\n  font-weight: 700;\n  line-height: 17px;\n  color: var(--fg);\n}\n\n.xk-quote-text {\n  margin: 0;\n  font-size: 13px;\n  font-weight: 400;\n  line-height: 18px;\n  color: var(--muted);\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n\n/* Metrics & actions */\n.xk-metrics {\n  display: flex;\n  align-items: center;\n  gap: 12px;\n  flex-wrap: wrap;\n  color: var(--muted);\n  font-size: 12px;\n  font-weight: 500;\n  line-height: 16px;\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-metric {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n}\n\n.xk-metric svg {\n  width: 14px;\n  height: 14px;\n  display: block;\n  flex: none;\n}\n\n.xk-metric.is-strong {\n  color: var(--fg);\n  font-weight: 700;\n}\n\n.xk-card-actions {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  flex-wrap: wrap;\n  padding-top: 2px;\n}\n\n/* Sticky session divider (Rewind) */\n.xk-sep {\n  position: sticky;\n  top: 0;\n  z-index: 2;\n  padding: 6px 16px;\n  border-bottom: 1px solid var(--line);\n  background: var(--bg);\n  color: var(--muted);\n  font-size: 12px;\n  font-weight: 700;\n  line-height: 16px;\n  font-variant-numeric: tabular-nums;\n}\n\n/* Empty state */\n.xk-note {\n  padding: 40px 24px;\n  text-align: center;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  gap: 8px;\n  color: var(--muted);\n}\n\n.xk-note-title {\n  margin: 0;\n  font-size: 16px;\n  font-weight: 700;\n  line-height: 22px;\n  color: var(--fg);\n}\n\n.xk-note-desc {\n  margin: 0;\n  max-width: 280px;\n  font-size: 13px;\n  font-weight: 400;\n  line-height: 19px;\n  color: var(--muted);\n}\n\n/* Footer / Load more */\n.xk-list-foot {\n  padding: 12px 16px;\n  display: flex;\n  justify-content: center;\n}\n\n/* Downloads tasks */\n.xk-location-card {\n  margin: 12px 16px 0;\n  padding: 12px;\n  border: 1px solid var(--edge);\n  border-radius: 12px;\n  background: var(--field);\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.xk-location-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n}\n\n.xk-location-title {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  font-size: 13px;\n  font-weight: 700;\n  line-height: 18px;\n  color: var(--fg);\n}\n\n.xk-location-title svg {\n  width: 15px;\n  height: 15px;\n  display: block;\n}\n\n.xk-task {\n  padding: 12px 16px;\n  border-bottom: 1px solid var(--line);\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.xk-task-head {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: 8px;\n  min-width: 0;\n}\n\n.xk-task-name {\n  min-width: 0;\n  flex: 1;\n  font-size: 13px;\n  font-weight: 600;\n  line-height: 18px;\n  color: var(--fg);\n  overflow-wrap: anywhere;\n}\n\n.xk-task-state {\n  flex: none;\n  font-size: 12px;\n  font-weight: 700;\n  line-height: 18px;\n  color: var(--muted);\n  white-space: nowrap;\n}\n\n.xk-task[data-state=\"succeeded\"] .xk-task-state {\n  color: var(--ok);\n}\n\n.xk-task[data-state=\"failed\"] .xk-task-state {\n  color: var(--danger);\n}\n\n.xk-task[data-state=\"running\"] .xk-task-state,\n.xk-task[data-state=\"retrying\"] .xk-task-state {\n  color: var(--accent);\n}\n\n.xk-task-meta {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 16px;\n  color: var(--muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-task-err {\n  margin: 0;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 16px;\n  color: var(--danger);\n  overflow-wrap: anywhere;\n}\n\n.xk-task-actions {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  flex-wrap: wrap;\n}\n\n.xk-progress {\n  width: 100%;\n  height: 3px;\n  border-radius: 9999px;\n  background: var(--line);\n  overflow: hidden;\n}\n\n.xk-progress-bar {\n  height: 100%;\n  width: 0;\n  border-radius: 9999px;\n  background: var(--fg);\n  transition: width .18s ease;\n}\n\n.xk-task[data-state=\"running\"] .xk-progress-bar,\n.xk-task[data-state=\"retrying\"] .xk-progress-bar {\n  background: var(--accent);\n}\n\n.xk-task[data-state=\"succeeded\"] .xk-progress-bar {\n  background: var(--ok);\n}\n\n.xk-task[data-state=\"failed\"] .xk-progress-bar {\n  background: var(--danger);\n}\n\n/* Settings form */\n.xk-settings-form {\n  display: flex;\n  flex-direction: column;\n  padding-bottom: 24px;\n}\n\n.xk-settings-group {\n  padding: 14px 16px;\n  border-bottom: 1px solid var(--line);\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n}\n\n.xk-settings-title {\n  margin: 0;\n  font-size: 13px;\n  font-weight: 700;\n  line-height: 18px;\n  color: var(--muted);\n  letter-spacing: .01em;\n}\n\n.xk-field {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.xk-field-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n}\n\n.xk-field-row > span {\n  min-width: 0;\n  flex: 1;\n  font-size: 14px;\n  font-weight: 400;\n  line-height: 20px;\n  color: var(--fg);\n}\n\n.xk-field-row input[type=\"checkbox\"] {\n  width: 18px;\n  height: 18px;\n  flex: none;\n  margin: 0;\n  accent-color: var(--accent);\n  cursor: pointer;\n}\n\n.xk-field-col {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.xk-field-col > label,\n.xk-field-col > span {\n  font-size: 13px;\n  font-weight: 600;\n  line-height: 18px;\n  color: var(--fg);\n}\n\n.xk-help {\n  margin: 0;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 17px;\n  color: var(--muted);\n  overflow-wrap: anywhere;\n}\n\n.xk-preview {\n  margin: 0;\n  padding: 8px 10px;\n  border-radius: 8px;\n  border: 1px solid var(--line);\n  background: var(--field);\n  color: var(--fg);\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 17px;\n  overflow-wrap: anywhere;\n}\n\n.xk-path {\n  display: block;\n  width: 100%;\n  min-height: 52px;\n  padding: 8px 10px;\n  border: 1px solid var(--edge);\n  border-radius: 8px;\n  background: var(--field);\n  color: var(--fg);\n  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 18px;\n  resize: vertical;\n  overflow-wrap: anywhere;\n}\n\n.xk-folder-auth {\n  display: flex;\n  flex-direction: column;\n  align-items: flex-start;\n  gap: 6px;\n}\n\n/* Segmented language switch */\n.xk-seg {\n  display: inline-grid;\n  grid-auto-flow: column;\n  grid-auto-columns: 1fr;\n  padding: 2px;\n  border-radius: 9999px;\n  border: 1px solid var(--edge);\n  background: var(--field);\n}\n\n.xk-seg-btn {\n  height: 28px;\n  padding: 0 12px;\n  border: 0;\n  border-radius: 9999px;\n  background: transparent;\n  color: var(--muted);\n  font-size: 12px;\n  font-weight: 700;\n  line-height: 1;\n  white-space: nowrap;\n  transition: background-color .15s ease, color .15s ease;\n}\n\n.xk-seg-btn:hover {\n  color: var(--fg);\n}\n\n.xk-seg-btn[aria-pressed=\"true\"],\n.xk-seg-btn.is-active {\n  background: var(--fg);\n  color: var(--bg);\n}\n\n/* Modal overlay (scoped inside Shadow DOM for quote chooser / location info) */\n.xk-modal-overlay {\n  position: fixed;\n  inset: 0;\n  z-index: 2147483010;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  padding: 20px;\n  background: rgba(15, 20, 25, .55);\n}\n\n.xk-modal {\n  width: min(440px, 100%);\n  max-height: 85vh;\n  overflow: auto;\n  padding: 18px 20px;\n  border-radius: 16px;\n  border: 1px solid var(--edge);\n  background: var(--bg);\n  color: var(--fg);\n  box-shadow: var(--sheet-shadow);\n  display: flex;\n  flex-direction: column;\n  gap: 12px;\n}\n\n.xk-modal-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 12px;\n}\n\n.xk-modal-title {\n  margin: 0;\n  font-size: 16px;\n  font-weight: 700;\n  line-height: 22px;\n  color: var(--fg);\n}\n\n.xk-modal-body {\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n}\n\n.xk-modal-actions {\n  display: flex;\n  align-items: center;\n  justify-content: flex-end;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n\n.xk-choice {\n  width: 100%;\n  padding: 12px 14px;\n  border: 1px solid var(--edge);\n  border-radius: 12px;\n  background: var(--bg);\n  color: var(--fg);\n  text-align: left;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 10px;\n  font-size: 14px;\n  font-weight: 600;\n  line-height: 20px;\n  transition: background-color .15s ease, border-color .15s ease;\n}\n\n.xk-choice:hover {\n  background: var(--hover);\n  border-color: var(--fg);\n}\n\n.xk-choice small {\n  font-size: 12px;\n  font-weight: 400;\n  color: var(--muted);\n  font-variant-numeric: tabular-nums;\n}\n\n/* Bottom-center pill toast */\n.xk-toast {\n  position: fixed;\n  left: 50%;\n  bottom: 24px;\n  z-index: 2147483020;\n  transform: translateX(-50%);\n  max-width: min(460px, calc(100vw - 32px));\n  padding: 10px 18px;\n  border-radius: 9999px;\n  border: 1px solid var(--edge);\n  background: var(--fg);\n  color: var(--bg);\n  font-size: 13px;\n  font-weight: 600;\n  line-height: 18px;\n  text-align: center;\n  pointer-events: none;\n  overflow-wrap: anywhere;\n}\n\n/* Downloads v1.1 & Batch Download */\n.xk-dl-section-title {\n  margin: 0;\n  padding: 8px 16px;\n  border-bottom: 1px solid var(--line);\n  background: var(--bg);\n  color: var(--muted);\n  font-size: 12px;\n  font-weight: 700;\n  line-height: 16px;\n  letter-spacing: .01em;\n}\n\n.xk-dl-meta-row {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  flex-wrap: wrap;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 16px;\n  color: var(--muted);\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-dl-path {\n  display: block;\n  width: 100%;\n  padding: 8px 10px;\n  border: 1px solid var(--line);\n  border-radius: 8px;\n  background: var(--field);\n  color: var(--fg);\n  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 17px;\n  overflow-wrap: anywhere;\n  user-select: all;\n}\n\n.xk-disk-ok,\n.xk-disk-miss,\n.xk-disk-wait {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  font-size: 12px;\n  font-weight: 600;\n  line-height: 16px;\n  white-space: nowrap;\n}\n\n.xk-disk-ok {\n  color: var(--ok);\n}\n\n.xk-disk-miss {\n  color: var(--danger);\n}\n\n.xk-disk-wait {\n  color: var(--muted);\n}\n\n.xk-cmd-box {\n  display: block;\n  width: 100%;\n  padding: 8px 10px;\n  border: 1px solid var(--edge);\n  border-radius: 8px;\n  background: var(--field);\n  color: var(--fg);\n  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n  font-size: 12px;\n  font-weight: 400;\n  line-height: 17px;\n  overflow-x: auto;\n  overflow-wrap: anywhere;\n  user-select: all;\n}\n\n.xk-preview-wrap {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  justify-content: center;\n  gap: 8px;\n  width: 100%;\n  padding: 10px;\n  border: 1px solid var(--line);\n  border-radius: 12px;\n  background: var(--field);\n}\n\n.xk-preview-media {\n  max-width: 100%;\n  max-height: 55vh;\n  display: block;\n  object-fit: contain;\n  border-radius: 8px;\n  border: 1px solid var(--edge);\n  background: var(--bg);\n}\n\n.xk-batch-grid {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));\n  gap: 8px;\n  width: 100%;\n}\n\n.xk-batch-summary {\n  padding: 10px 12px;\n  border: 1px solid var(--edge);\n  border-radius: 10px;\n  background: var(--field);\n  color: var(--fg);\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  font-size: 13px;\n  font-weight: 600;\n  line-height: 18px;\n  font-variant-numeric: tabular-nums;\n}\n\n.xk-batch-summary small {\n  font-size: 11px;\n  font-weight: 400;\n  line-height: 15px;\n  color: var(--muted);\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .xk-drawer,\n  .xk-drawer.open,\n  .xk-tab,\n  .xk-chip,\n  .xk-btn,\n  .xk-btn-solid,\n  .xk-btn-outline,\n  .xk-btn-accent,\n  .xk-danger-btn,\n  .xk-icon-btn,\n  .xk-card,\n  .xk-progress-bar,\n  .xk-seg-btn,\n  .xk-choice {\n    transition: none !important;\n  }\n}";

const HOST_ID = 'xkit-ui';
const PAGE_CSS_ID = 'xkit-page-css';
const NAV_BTN_ID = 'xkit-nav-btn';
const PROFILE_TOP_BTN_ID = 'xkit-profile-top-btn';
const PREFS_KEY = 'xkit-prefs';
const SETTINGS_KEY = 'xmd-plus-settings';
const HISTORY_KEY = 'xmd-plus-history';
const QUERY_KEY = 'xmd-plus-query';
const TOP_CACHE_PREFIX = 'xtp_cache_v1:';
const TOP_IDB_NAME = 'xkit-top-v1';
const TOP_IDB_STORE = 'authors';
const TOP_SESSION_SLIM_LIMIT = 200;
const MAX_CACHED_PER_USER = 5000;
const TOP_PAGE_SIZE = 50;
const MAX_GQL_BYTES = 5 * 1024 * 1024;
const CLEAR_ARM_MS = 3500;
const TOP_SCAN_RENDER_THROTTLE_MS = 650;
const DL_HISTORY_PAGE_SIZE = 50;
const MAX_BATCH_POSTS = 30;
const BOOKMARKS_HANDLE = '__bookmarks__';

function currentTopCacheKey() {
  return HotPosts.topCacheKey(currentRoute) || '';
}
function isLikesRoute(route = currentRoute) {
  return Boolean(route && route.pageType === 'profile' && route.tab === 'likes');
}
function isTopRankingRoute(route = currentRoute) {
  if (!route || isLikesRoute(route)) return false;
  return route.pageType === 'profile' || route.pageType === 'user_search' || route.pageType === 'bookmarks';
}
function toastLikesUnsupported() {
  toast(t('toastLikesUnsupported'));
}
const FOLLOWING_TAB_RE = /following|正在关注|正在跟隨|フォロー中/i;
const PROMOTED_TEXT_RE = /^(Ad|Promoted|广告|推广|廣告|推廣|プロモーション)$/i;

const mediaDefaults = {
  filename: Core.DEFAULT_TEMPLATE,
  concurrency: 2,
  quality: 'best',
  zip: false,
  alwaysVisible: false,
  saveHistory: true,
  skipSaved: false,
  downloadDir: '',
  downloadDirCleared: false,
  askLocation: false,
};

const prefsDefaults = {
  lang: 'en',
  modules: { top: true, rewind: true, media: true, markdown: true },
  focus: {
    hideAds: false,
    hideSidebarClutter: false,
    forceFollowing: false,
    hideDmDrawer: false,
    eyeCareLight: false,
    wideTimeline: false,
  },
  enhance: {
    exactDate: true,
    dateFormat: Enhancements.DEFAULT_DATE_FORMAT,
    maxVideoQuality: true,
    fullImages: false,
    disableVideoLoop: false,
    autoUnmuteVideo: false,
  },
  lastTab: 'rewind',
  hot: {
    sortBy: 'heat',
    excludeRetweets: true,
    excludeReplies: true,
    scanLimit: 300,
    archiveMinLikes: 1000,
    archiveMediaOnly: false,
  },
};

const i18n = createTranslator('en');
const t = (key, vars) => i18n.t(key, vars);

let prefs = clonePrefs(prefsDefaults);
const videoController = Enhancements.createVideoController(() => prefs.enhance);
let settings = { ...mediaDefaults };
let history = [];
let storageTail = Promise.resolve();

let currentRoute = HotPosts.parseXRoute(location.href);
let lastHref = location.href;
let drawerOpen = false;
let activeTab = 'rewind';

let uiHost = null;
let shadow = null;
let drawerEl = null;
let headerTitleEl = null;
let headerSubEl = null;
let tabsEl = null;
let tabButtons = {};
let tabCounts = {};
let panes = {};
let toastNode = null;
let toastTimer = null;
let modalNode = null;
let scanTimer = null;
let anchorTimer = null;
let resizeTimer = null;
let themeObserver = null;
let pageObserver = null;
let networkHooked = false;
let menuRegistered = false;

const mediaBindings = new WeakMap();
const positionedHosts = new WeakSet();
const dirtyMediaRoots = new Set();
const activeMediaButtons = new Set();
const activeMdButtons = new Set();
const threadCache = new Core.LruCache(40, 600000);
const richPostCache = new Core.LruCache(120, 1800000);
let fullMediaScanNeeded = true;
let inflightGraphqlCount = 0;
let lastTopFullRenderAt = 0;
let lastTopToolbarKey = '';
let dlFilter = 'all';
let dlQuery = '';
let dlSearchTimer = null;
let dlHistoryLimit = DL_HISTORY_PAGE_SIZE;
let dlClearArmed = false;
let dlClearArmTimer = null;
let lastActiveDlCount = -1;
let lastJobSignature = '';
let homeFollowingApplied = false;
let homeFollowingAttempts = 0;

/* ==================== SHARED SAFE DOM & URL HELPERS ==================== */
function clonePrefs(src) {
  const s = src && typeof src === 'object' ? src : {};
  const m = s.modules && typeof s.modules === 'object' ? s.modules : {};
  const f = s.focus && typeof s.focus === 'object' ? s.focus : {};
  const e = s.enhance && typeof s.enhance === 'object' ? s.enhance : {};
  const h = s.hot && typeof s.hot === 'object' ? s.hot : {};
  const validTabs = ['top', 'rewind', 'downloads', 'settings'];
  const validSorts = ['heat', 'likes', 'views', 'retweets', 'bookmarks', 'replies', 'engagementRate', 'newest'];
  return {
    lang: normalizeLang(s.lang || 'en'),
    modules: {
      top: m.top !== false,
      rewind: m.rewind !== false,
      media: m.media !== false,
      markdown: m.markdown !== false,
    },
    focus: {
      hideAds: f.hideAds === true,
      hideSidebarClutter: f.hideSidebarClutter === true,
      forceFollowing: f.forceFollowing === true,
      hideDmDrawer: f.hideDmDrawer === true,
      eyeCareLight: f.eyeCareLight === true,
      wideTimeline: f.wideTimeline === true,
    },
    enhance: {
      exactDate: e.exactDate !== false,
      dateFormat: Enhancements.normalizeDateFormat(e.dateFormat),
      maxVideoQuality: e.maxVideoQuality !== false,
      fullImages: e.fullImages === true,
      disableVideoLoop: e.disableVideoLoop === true,
      autoUnmuteVideo: e.autoUnmuteVideo === true,
    },
    lastTab: validTabs.includes(s.lastTab) ? s.lastTab : 'rewind',
    hot: {
      sortBy: validSorts.includes(h.sortBy) ? h.sortBy : 'heat',
      excludeRetweets: typeof h.excludeRetweets === 'boolean' ? h.excludeRetweets : true,
      excludeReplies: typeof h.excludeReplies === 'boolean' ? h.excludeReplies : true,
      scanLimit: typeof h.scanLimit === 'number' && Number.isFinite(h.scanLimit) && h.scanLimit >= 0 ? h.scanLimit : 300,
      archiveMinLikes: typeof h.archiveMinLikes === 'number' && Number.isFinite(h.archiveMinLikes) && h.archiveMinLikes >= 0 ? h.archiveMinLikes : 1000,
      archiveMediaOnly: h.archiveMediaOnly === true,
    },
  };
}

function persistPrefs() {
  try {
    void setValue(PREFS_KEY, clonePrefs(prefs));
  } catch (_) {}
}

function safeHttpsUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return u.href;
  } catch (_) {
    return '';
  }
}

function makeEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function clearChildren(el) {
  while (el && el.firstChild) el.removeChild(el.firstChild);
}

// Static trusted SVG helper: ONLY reads static markup from Icons.ICONS into dedicated empty wrapper elements.
function setIcon(el, iconName) {
  if (!el) return el;
  clearChildren(el);
  if (Object.prototype.hasOwnProperty.call(Icons.ICONS, iconName)) {
    el.innerHTML = Icons.ICONS[iconName];
  }
  return el;
}

function makeIcon(iconName, cls) {
  const span = makeEl('span', cls || '');
  span.setAttribute('aria-hidden', 'true');
  return setIcon(span, iconName);
}

function makeBtn(cls, text, onClick, iconName) {
  const btn = makeEl('button', cls || '');
  btn.type = 'button';
  if (iconName) btn.appendChild(makeIcon(iconName));
  if (text !== undefined && text !== null && text !== '') {
    btn.appendChild(document.createTextNode(String(text)));
  }
  if (typeof onClick === 'function') btn.addEventListener('click', onClick);
  return btn;
}

function makeSafeLink(cls, url, text, iconName) {
  const href = safeHttpsUrl(url);
  if (!href) {
    const span = makeEl('span', cls || '', text || '');
    span.setAttribute('aria-disabled', 'true');
    return span;
  }
  const a = makeEl('a', cls || '');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  if (iconName) a.appendChild(makeIcon(iconName));
  if (text !== undefined && text !== null && text !== '') {
    a.appendChild(document.createTextNode(String(text)));
  }
  return a;
}

function isHomePath(pathname) {
  const p = pathname !== undefined ? pathname : location.pathname;
  return p === '/home' || p === '/';
}

function isEditableTarget(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  const role = typeof el.getAttribute === 'function' ? el.getAttribute('role') : '';
  return role === 'textbox' || role === 'searchbox' || role === 'combobox';
}

function isInsideOwnNode(node) {
  if (!node || typeof node.closest !== 'function') return false;
  return Boolean(
    node.closest('#' + HOST_ID) ||
    node.closest('#' + NAV_BTN_ID) ||
    node.closest('#' + PROFILE_TOP_BTN_ID)
  );
}

function triggerFileDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.addEventListener('click', e => e.stopPropagation(), { once: true });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function formatHeatTip() {
  return t('topFormulaTip');
}

function formatRelativeOrShort(rawTime) {
  const ms = typeof rawTime === 'number' ? rawTime : Date.parse(rawTime || '');
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const diff = Date.now() - ms;
  if (diff >= 0 && diff < 60 * 1000) return t('justNow');
  if (diff >= 0 && diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + 'm';
  if (diff >= 0 && diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + 'h';
  if (diff >= 0 && diff < 7 * 24 * 60 * 60 * 1000) return Math.floor(diff / 86400000) + 'd';
  return HotPosts.formatDateShort(ms);
}

function formatSessionLabel(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  const yest = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const timeStr = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  if (sameDay(d, now)) return t('today') + ' · ' + timeStr;
  if (sameDay(d, yest)) return t('yesterday') + ' · ' + timeStr;
  return HotPosts.formatDateShort(ts) + ' · ' + timeStr;
}

/* ==================== THEME SYNC (light | dim | dark) ==================== */
function detectXTheme() {
  const html = document.documentElement;
  const hadEyeCare = Boolean(html && html.classList && html.classList.contains('xkit-eyecare'));
  try {
    const target = document.body || html;
    if (!target) return 'dark';
    if (hadEyeCare) html.classList.remove('xkit-eyecare');
    let bg = '';
    try {
      bg = window.getComputedStyle(target).backgroundColor || '';
    } finally {
      if (hadEyeCare) html.classList.add('xkit-eyecare');
    }
    const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (!match) return 'dark';
    const sum = parseInt(match[1], 10) + parseInt(match[2], 10) + parseInt(match[3], 10);
    return sum > 600 ? 'light' : sum < 10 ? 'dark' : 'dim';
  } catch (_) {
    if (hadEyeCare && html && html.classList && !html.classList.contains('xkit-eyecare')) {
      html.classList.add('xkit-eyecare');
    }
    return 'dark';
  }
}

function syncTheme() {
  const theme = detectXTheme();
  if (document.documentElement) document.documentElement.dataset.xkitTheme = theme;
  if (uiHost) uiHost.dataset.theme = theme;
  return theme;
}

function observeTheme() {
  if (themeObserver || !document.body || typeof MutationObserver !== 'function') return;
  themeObserver = new MutationObserver(() => syncTheme());
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
}

/* ==================== SHARED MEDIA RESOLVER ==================== */
function gmJson(url) {
  return new Promise((resolve, reject) => {
    let request;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => {
      finish(Core.fail('TIMEOUT', 'Syndication request timed out'));
      try { request?.abort(); } catch (_) {}
    }, 3500);
    try {
      request = GM_xmlhttpRequest({
        url,
        method: 'GET',
        responseType: 'json',
        timeout: 3500,
        onload: r => {
          try {
            if (r.status === 200) {
              const data = r.response && typeof r.response === 'object'
                ? r.response
                : JSON.parse(r.responseText || '{}');
              finish(null, data);
            } else {
              finish(Core.fail('HTTP_' + r.status, 'Fallback API returned HTTP ' + r.status));
            }
          } catch (_) {
            finish(Core.fail('INVALID_JSON', 'Fallback API returned invalid JSON'));
          }
        },
        onerror: () => finish(Core.fail('NETWORK', 'Fallback API network error')),
        ontimeout: () => finish(Core.fail('TIMEOUT', 'Fallback API timed out')),
      });
    } catch (error) {
      finish(error);
    }
  });
}

const resolver = createResolver(Core, {
  origin: location.origin,
  fetch: nativeFetch,
  cookie: () => document.cookie,
  resources: () => performance.getEntriesByType('resource'),
  language: (navigator.language || 'en').split('-')[0],
  gmJson,
  loadTemplate: () => getValue(QUERY_KEY, null),
  saveTemplate: template => setValue(QUERY_KEY, template),
});

/* ==================== TOP POSTS STATE CONTROLLER ==================== */
const topState = (() => {
  const userStores = new Map();
  const idbLoadedHandles = new Set();
  const pendingSaveHandles = new Set();
  const clearedVersions = new Map();
  let topIdbPromise = null;
  let visibleLimit = TOP_PAGE_SIZE;
  let saveTimer = null;
  let saveIdleId = null;
  let renderTimer = null;
  let deferredFullRenderTimer = null;
  let keywordTimer = null;
  let currentFiltered = [];
  let mediaFilter = 'all';
  let timeRange = 'all';
  let minLikes = '';
  let keyword = '';
  let archiveExpanded = false;
  let clearArmed = false;
  let clearArmTimer = null;
  let prevScanStatus = 'idle';
  let scanState = {
    status: 'idle',
    reason: '',
    handle: '',
    targetCount: 300,
    count: 0,
    ticks: 0,
    stalledTicks: 0,
    maxStalledTicks: 10,
    pagesFetched: 0,
    tweetsPerSec: 0,
  };

  function openTopIdb() {
    if (topIdbPromise) return topIdbPromise;
    if (typeof indexedDB === 'undefined') {
      topIdbPromise = Promise.resolve(null);
      return topIdbPromise;
    }
    topIdbPromise = new Promise(resolve => {
      try {
        const req = indexedDB.open(TOP_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(TOP_IDB_STORE)) {
            db.createObjectStore(TOP_IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return topIdbPromise;
  }

  async function readTopIdb(handleLower) {
    const db = await openTopIdb();
    if (!db) return null;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(TOP_IDB_STORE, 'readonly');
        const req = tx.objectStore(TOP_IDB_STORE).get(handleLower);
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : null);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function writeTopIdb(handleLower, items) {
    const db = await openTopIdb();
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(TOP_IDB_STORE, 'readwrite');
        tx.objectStore(TOP_IDB_STORE).put(items, handleLower);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch (_) {
        resolve(false);
      }
    });
  }

  async function deleteTopIdb(handleLower) {
    const db = await openTopIdb();
    if (!db) return;
    await new Promise(resolve => {
      try {
        const tx = db.transaction(TOP_IDB_STORE, 'readwrite');
        tx.objectStore(TOP_IDB_STORE).delete(handleLower);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  const idbHydratePromises = new Map();

  function hydrateFromIdb(handleLower, store) {
    if (idbLoadedHandles.has(handleLower)) return;
    idbLoadedHandles.add(handleLower);
    const version = clearedVersions.get(handleLower) || 0;
    const promise = readTopIdb(handleLower).then(arr => {
      if (!arr || !arr.length) return;
      if ((clearedVersions.get(handleLower) || 0) !== version) return;
      if (userStores.get(handleLower) !== store) return;
      const res = HotPosts.mergeTweets(store, arr);
      if (res.addedCount > 0 || res.updatedCount > 0) scheduleUpdate();
    }).catch(() => {});
    idbHydratePromises.set(handleLower, promise);
  }

  function getOrCreateStore(handleLower) {
    if (!handleLower) return null;
    let store = userStores.get(handleLower);
    if (store) return store;
    store = new Map();
    userStores.set(handleLower, store);
    try {
      const raw = window.sessionStorage.getItem(TOP_CACHE_PREFIX + handleLower);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) HotPosts.mergeTweets(store, arr);
      }
    } catch (_) {}
    hydrateFromIdb(handleLower, store);
    return store;
  }

  function getTweetById(tweetId) {
    const id = String(tweetId || '');
    if (!id) return null;
    for (const store of userStores.values()) {
      const hit = store.get(id);
      if (hit) return hit;
    }
    return null;
  }

  async function flushPendingSaves() {
    saveTimer = null;
    saveIdleId = null;
    if (!pendingSaveHandles.size) return;
    const handles = Array.from(pendingSaveHandles);
    pendingSaveHandles.clear();
    for (const handleLower of handles) {
      const store = userStores.get(handleLower);
      if (!store) continue;
      const version = clearedVersions.get(handleLower) || 0;
      const hydrate = idbHydratePromises.get(handleLower);
      if (hydrate) await hydrate;
      if ((clearedVersions.get(handleLower) || 0) !== version) continue;
      if (userStores.get(handleLower) !== store) continue;
      let items = Array.from(store.values());
      if (items.length > MAX_CACHED_PER_USER) {
        items.sort((a, b) => HotPosts.computeHeatScore(b) - HotPosts.computeHeatScore(a));
        items = items.slice(0, MAX_CACHED_PER_USER);
      }
      const wroteIdb = await writeTopIdb(handleLower, items);
      if (!wroteIdb && (clearedVersions.get(handleLower) || 0) === version && userStores.get(handleLower) === store) {
        try {
          const slim = items.length > TOP_SESSION_SLIM_LIMIT
            ? items.slice().sort((a, b) => HotPosts.computeHeatScore(b) - HotPosts.computeHeatScore(a)).slice(0, TOP_SESSION_SLIM_LIMIT)
            : items;
          window.sessionStorage.setItem(TOP_CACHE_PREFIX + handleLower, JSON.stringify(slim));
        } catch (_) {}
      }
    }
  }

  function scheduleSave(handleLower) {
    if (!handleLower) return;
    pendingSaveHandles.add(handleLower);
    if (saveTimer !== null || saveIdleId !== null) return;
    const enqueueFlush = () => {
      saveTimer = null;
      if (typeof window.requestIdleCallback === 'function') {
        saveIdleId = window.requestIdleCallback(() => { void flushPendingSaves(); }, { timeout: 2000 });
      } else {
        void flushPendingSaves();
      }
    };
    saveTimer = setTimeout(enqueueFlush, 1000);
  }

  function getAuthorTweetCount(handle) {
    if (!handle) return 0;
    const cacheKey = HotPosts.isBookmarksCacheKey(handle) ? handle : handle.toLowerCase();
    const store = userStores.get(cacheKey);
    if (!store) return 0;
    if (HotPosts.isBookmarksCacheKey(cacheKey)) return store.size;
    let count = 0;
    for (const item of store.values()) {
      if ((item.authorHandle || '').toLowerCase() === cacheKey) count += 1;
    }
    return count;
  }

  function flushFullTopRender() {
    if (deferredFullRenderTimer) {
      clearTimeout(deferredFullRenderTimer);
      deferredFullRenderTimer = null;
    }
    updateProfileTopAnchor();
    updateTabCounts();
    updateHeaderMeta();
    if (drawerOpen && activeTab === 'top') renderTopPane();
  }

  function scheduleUpdate(forceFull = false) {
    if (forceFull) {
      if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
      flushFullTopRender();
      return;
    }
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      updateProfileTopAnchor();
      updateTabCounts();
      updateHeaderMeta();
      if (!drawerOpen || activeTab !== 'top') return;
      if (scanState.status === 'scanning') {
        updateTopStatusBarOnly();
        const elapsed = Date.now() - lastTopFullRenderAt;
        if (elapsed >= TOP_SCAN_RENDER_THROTTLE_MS) {
          renderTopPane();
        } else if (!deferredFullRenderTimer) {
          deferredFullRenderTimer = setTimeout(() => {
            deferredFullRenderTimer = null;
            if (drawerOpen && activeTab === 'top') renderTopPane();
          }, TOP_SCAN_RENDER_THROTTLE_MS - elapsed);
        }
      } else {
        renderTopPane();
      }
    }, 100);
  }

  function ingestTweets(tweets, targetHandleOverride, skipNotify = false) {
    if (!Array.isArray(tweets) || tweets.length === 0) return 0;
    const rawFallback = targetHandleOverride || currentTopCacheKey() || '';
    const fallbackHandle = HotPosts.isBookmarksCacheKey(rawFallback) ? rawFallback : String(rawFallback).toLowerCase();
    const isBookmarksBucket = HotPosts.isBookmarksCacheKey(fallbackHandle);
    const buckets = new Map();

    for (const tweet of tweets) {
      if (!tweet || !tweet.id) continue;
      if (isBookmarksBucket) {
        if (!buckets.has(fallbackHandle)) buckets.set(fallbackHandle, []);
        buckets.get(fallbackHandle).push(tweet);
        continue;
      }
      const authorLower = (tweet.authorHandle || '').toLowerCase();
      if (fallbackHandle && authorLower && authorLower !== fallbackHandle) continue;
      const key = authorLower || fallbackHandle;
      if (!key) continue;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(tweet);
    }

    let totalAdded = 0;
    let totalChanged = 0;
    for (const [handleLower, bucketTweets] of buckets.entries()) {
      const store = getOrCreateStore(handleLower);
      const res = HotPosts.mergeTweets(store, bucketTweets);
      totalAdded += res.addedCount;
      totalChanged += res.addedCount + res.updatedCount;
      if (res.addedCount > 0 || res.updatedCount > 0) scheduleSave(handleLower);
    }

    if (!skipNotify && totalAdded > 0) scanner.notifyNewTweets(totalAdded);
    if (totalChanged > 0) scheduleUpdate();
    return totalAdded;
  }

  function isBookmarksOperation(opName) {
    return (
      opName === 'Bookmarks' ||
      opName === 'BookmarkFolderTimeline' ||
      opName === 'BookmarkTimeline'
    );
  }

  function bookmarksTargetForOp(opName, url) {
    if (opName === 'BookmarkFolderTimeline') {
      const folderId = HotPosts.parseBookmarkFolderId(url) || (currentRoute.pageType === 'bookmarks' ? currentRoute.folderId : '');
      if (!folderId) return '';
      if (currentRoute.pageType !== 'bookmarks' || currentRoute.folderId !== folderId) return '';
      return HotPosts.topCacheKey({ pageType: 'bookmarks', folderId });
    }
    if (opName === 'Bookmarks' || opName === 'BookmarkTimeline') {
      if (currentRoute.pageType !== 'bookmarks' || currentRoute.folderId) return '';
      return BOOKMARKS_HANDLE;
    }
    return '';
  }

  function ingestGraphQL(json, url) {
    try {
      if (isLikesRoute()) return;
      const opName = HotPosts.getGraphQLOperationName(url);
      const isBookmarksOp = isBookmarksOperation(opName);
      if (currentRoute.pageType === 'bookmarks' && !isBookmarksOp) return;
      const extracted = HotPosts.extractTweetsFromGraphQL(json, opName);
      const bookmarkTarget = isBookmarksOp ? bookmarksTargetForOp(opName, url) : '';
      if (isBookmarksOp && !bookmarkTarget) return;
      const targetOverride = bookmarkTarget || undefined;
      const added = extracted.tweets.length > 0 ? ingestTweets(extracted.tweets, targetOverride, true) : 0;
      if (isBookmarksOp && currentRoute.pageType !== 'bookmarks') return;
      if (extracted.hasTimelineEntries || added > 0) {
        scanner.notifyBatchReceived({
          addedCount: added,
          hasBottomCursor: Boolean(extracted.bottomCursor),
          hadTimelineEntries: Boolean(extracted.hasTimelineEntries),
        });
      }
    } catch (_) {}
  }

  function runDomFallbackScan() {
    if (!prefs.modules.top || !currentRoute || !isTopRankingRoute()) return;
    try {
      const domTweets = HotPosts.scanVisibleDomTweets(document);
      if (domTweets.length > 0) ingestTweets(domTweets, currentTopCacheKey());
    } catch (_) {}
  }

  const scanner = HotPosts.createAutoScanner({
    fastDelayMs: 340,
    fastJitterMs: 180,
    idleDelayMs: 720,
    idleJitterMs: 280,
    maxStalledTicks: 10,
    getCurrentHandle: () => currentTopCacheKey(),
    getCount: handle => getAuthorTweetCount(handle),
    getScrollHeight: () => Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0),
    isNetworkBusy: () => inflightGraphqlCount > 0,
    performScroll: ({ stalledTicks } = {}) => {
      const docEl = document.scrollingElement || document.documentElement || document.body;
      const targetTop = Math.max(0, (docEl ? docEl.scrollHeight : 0) - (window.innerHeight || 800));
      if (stalledTicks >= 2) {
        window.scrollTo({ top: Math.max(0, targetTop - 280), behavior: 'auto' });
        setTimeout(() => {
          if (scanner.getState().status !== 'scanning') return;
          const freshEl = document.scrollingElement || document.documentElement || document.body;
          const freshTop = Math.max(0, (freshEl ? freshEl.scrollHeight : 0) - (window.innerHeight || 800));
          window.scrollTo({ top: freshTop, behavior: 'auto' });
        }, 120);
      } else {
        window.scrollTo({ top: targetTop, behavior: 'auto' });
      }
    },
    onDomScan: () => setTimeout(runDomFallbackScan, 180),
    onStateChange: next => {
      const statusChanged = next.status !== prevScanStatus;
      prevScanStatus = next.status;
      scanState = next;
      const forceImmediate = statusChanged && ['paused', 'stopped', 'completed', 'rate_limited'].includes(next.status);
      scheduleUpdate(forceImmediate);
    },
  });

  function getFiltered() {
    const cacheKey = currentTopCacheKey();
    if (!cacheKey || !isTopRankingRoute()) return [];
    const store = getOrCreateStore(cacheKey);
    const allItems = store ? Array.from(store.values()) : [];
    const filtered = HotPosts.filterAndSortTweets(allItems, {
      targetHandle: HotPosts.isBookmarksCacheKey(cacheKey) ? cacheKey : currentRoute.handle,
      excludeRetweets: prefs.hot.excludeRetweets,
      excludeReplies: prefs.hot.excludeReplies,
      mediaFilter,
      timeRange,
      minLikes,
      keyword,
      sortBy: prefs.hot.sortBy,
    });
    currentFiltered = filtered;
    return filtered;
  }

  function resetClearArm() {
    clearArmed = false;
    if (clearArmTimer) {
      clearTimeout(clearArmTimer);
      clearArmTimer = null;
    }
  }

  async function listTopCacheKeys() {
    const keys = new Set(userStores.keys());
    try {
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const raw = window.sessionStorage.key(i);
        if (raw && raw.startsWith(TOP_CACHE_PREFIX)) keys.add(raw.slice(TOP_CACHE_PREFIX.length));
      }
    } catch (_) {}
    const db = await openTopIdb();
    if (db) {
      await new Promise(resolve => {
        try {
          const tx = db.transaction(TOP_IDB_STORE, 'readonly');
          const req = tx.objectStore(TOP_IDB_STORE).getAllKeys();
          req.onsuccess = () => {
            for (const key of req.result || []) keys.add(String(key));
            resolve();
          };
          req.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }
    return Array.from(keys).filter(Boolean);
  }

  async function clearCacheKey(handleLower) {
    if (!handleLower) return;
    clearedVersions.set(handleLower, (clearedVersions.get(handleLower) || 0) + 1);
    pendingSaveHandles.delete(handleLower);
    idbLoadedHandles.delete(handleLower);
    userStores.delete(handleLower);
    try { window.sessionStorage.removeItem(TOP_CACHE_PREFIX + handleLower); } catch (_) {}
    await deleteTopIdb(handleLower);
  }

  async function clearAllCaches() {
    scanner.stop();
    const keys = await listTopCacheKeys();
    for (const key of keys) await clearCacheKey(key);
    visibleLimit = TOP_PAGE_SIZE;
    currentFiltered = [];
    updateProfileTopAnchor();
    updateTabCounts();
    if (drawerOpen && activeTab === 'top') renderTopPane();
  }

  function armOrClear() {
    const cacheKey = currentTopCacheKey();
    if (!cacheKey) return;
    if (!clearArmed) {
      clearArmed = true;
      if (clearArmTimer) clearTimeout(clearArmTimer);
      clearArmTimer = setTimeout(() => {
        clearArmed = false;
        clearArmTimer = null;
        if (drawerOpen && activeTab === 'top') renderTopPane();
      }, CLEAR_ARM_MS);
      if (drawerOpen && activeTab === 'top') renderTopPane();
      return;
    }
    resetClearArm();
    scanner.stop();
    void clearCacheKey(cacheKey).then(() => {
      visibleLimit = TOP_PAGE_SIZE;
      currentFiltered = [];
      runDomFallbackScan();
      updateProfileTopAnchor();
      updateTabCounts();
      renderTopPane();
    });
  }

  return {
    ingestGraphQL,
    runDomFallbackScan,
    getAuthorTweetCount,
    getTweetById,
    getFiltered,
    getCurrentFiltered: () => currentFiltered,
    getScanState: () => scanState,
    notifyRateLimited: () => scanner.notifyRateLimited(),
    startScan: () => {
      if (isLikesRoute()) { toastLikesUnsupported(); return; }
      const cacheKey = currentTopCacheKey();
      if (!cacheKey) { toast(t('toastNeedProfile')); return; }
      const limit = prefs.hot.scanLimit > 0 ? prefs.hot.scanLimit : Infinity;
      scanner.start({ handle: cacheKey, targetCount: limit });
    },
    pauseScan: () => scanner.pause(),
    resumeScan: () => scanner.resume(),
    stopScan: () => scanner.stop(),
    handleRouteChange(prevHandle) {
      if (currentTopCacheKey() !== prevHandle) {
        scanner.stop();
        visibleLimit = TOP_PAGE_SIZE;
        resetClearArm();
      }
      if (prefs.modules.top && isTopRankingRoute()) {
        setTimeout(runDomFallbackScan, 500);
      }
    },
    clearAllCaches,
    getState: () => ({
      visibleLimit,
      mediaFilter,
      timeRange,
      minLikes,
      keyword,
      archiveExpanded,
      clearArmed,
    }),
    setMediaFilter(v) { mediaFilter = v; visibleLimit = TOP_PAGE_SIZE; renderTopPane(); },
    setTimeRange(v) { timeRange = v; visibleLimit = TOP_PAGE_SIZE; renderTopPane(); },
    setMinLikes(v) { minLikes = v; visibleLimit = TOP_PAGE_SIZE; renderTopPane(); },
    setKeyword(v) {
      keyword = v;
      if (keywordTimer) clearTimeout(keywordTimer);
      keywordTimer = setTimeout(() => {
        keywordTimer = null;
        visibleLimit = TOP_PAGE_SIZE;
        if (drawerOpen && activeTab === 'top') renderTopPane();
      }, 150);
    },
    toggleArchive() { archiveExpanded = !archiveExpanded; renderTopPane(); },
    loadMore() { visibleLimit += TOP_PAGE_SIZE; renderTopPane(); },
    armOrClear,
    resetClearArm,
  };
})();

/* ==================== REWIND STATE CONTROLLER ==================== */
const rewindStore = Rewind.createRewindStore({ getValue, setValue });
const rewindMap = new Map();
let rewindLoaded = false;
let rewindHydrated = false;
let rewindPendingSave = false;
let rewindPendingClear = false;
let rewindSaveTimer = null;
let rewindRenderTimer = null;
let rewindFilter = 'all';
let rewindQuery = '';
let rewindVisibleLimit = Rewind.PAGE_SIZE;
let rewindClearArmed = false;
let rewindClearArmTimer = null;

function flushRewindSave() {
  if (!rewindHydrated) {
    rewindPendingSave = true;
    return;
  }
  rewindPendingSave = false;
  void rewindStore.save(Array.from(rewindMap.values()));
}

function scheduleRewindSave() {
  if (rewindSaveTimer) clearTimeout(rewindSaveTimer);
  rewindSaveTimer = setTimeout(() => {
    rewindSaveTimer = null;
    flushRewindSave();
  }, 800);
}

function scheduleRewindRender() {
  if (rewindRenderTimer) return;
  rewindRenderTimer = setTimeout(() => {
    rewindRenderTimer = null;
    updateTabCounts();
    if (drawerOpen && activeTab === 'rewind') renderRewindPane();
  }, 160);
}

function recordRewindArticle(el) {
  if (!prefs.modules.rewind) return;
  try {
    const data = Rewind.extractFromArticle(el);
    if (!data) return;
    const changed = Rewind.mergeItems(rewindMap, [data]);
    if (!changed) return;
    scheduleRewindSave();
    scheduleRewindRender();
  } catch (_) {}
}

const homeObserver = Rewind.createHomeObserver({
  isHomeFn: () => prefs.modules.rewind && isHomePath(location.pathname),
  onRecord: recordRewindArticle,
  doc: document,
});

function syncRewindObserver() {
  if (prefs.modules.rewind) homeObserver.start();
  else homeObserver.stop();
}

async function initRewindStore() {
  if (rewindLoaded) return;
  rewindLoaded = true;
  try {
    const stored = await rewindStore.load();
    if (!rewindPendingClear && Array.isArray(stored) && stored.length > 0) {
      Rewind.mergeItems(rewindMap, stored);
    }
  } catch (_) {}
  finally {
    rewindHydrated = true;
    if (rewindPendingClear) {
      rewindPendingClear = false;
      rewindPendingSave = false;
      void rewindStore.clear();
    } else if (rewindPendingSave) {
      flushRewindSave();
    }
  }
  updateTabCounts();
  if (drawerOpen && activeTab === 'rewind') renderRewindPane();
}

function armOrClearRewind() {
  if (!rewindClearArmed) {
    rewindClearArmed = true;
    if (rewindClearArmTimer) clearTimeout(rewindClearArmTimer);
    rewindClearArmTimer = setTimeout(() => {
      rewindClearArmed = false;
      rewindClearArmTimer = null;
      if (drawerOpen && activeTab === 'rewind') renderRewindPane();
    }, CLEAR_ARM_MS);
    if (drawerOpen && activeTab === 'rewind') renderRewindPane();
    return;
  }
  rewindClearArmed = false;
  if (rewindClearArmTimer) {
    clearTimeout(rewindClearArmTimer);
    rewindClearArmTimer = null;
  }
  if (rewindSaveTimer) {
    clearTimeout(rewindSaveTimer);
    rewindSaveTimer = null;
  }
  rewindMap.clear();
  rewindVisibleLimit = Rewind.PAGE_SIZE;
  if (!rewindHydrated) {
    rewindPendingClear = true;
    rewindPendingSave = false;
  } else {
    void rewindStore.clear();
  }
  updateTabCounts();
  renderRewindPane();
}

/* ==================== UNIFIED NETWORK & SPA OBSERVER ==================== */
function parseGraphQLVarId(url, key) {
  try {
    const u = new URL(url, location.origin);
    const raw = u.searchParams.get('variables');
    if (!raw) return '';
    const parsed = JSON.parse(raw);
    const val = parsed && parsed[key];
    return typeof val === 'string' && /^\d+$/.test(val) ? val : '';
  } catch (_) {
    return '';
  }
}

function cacheThreadFromGraphQL(json, url) {
  try {
    const opName = HotPosts.getGraphQLOperationName(url);
    const isDetail = opName === 'TweetDetail' || opName === 'TweetResultByRestId';
    const isTimeline =
      opName === 'Bookmarks' ||
      opName === 'BookmarkFolderTimeline' ||
      opName === 'BookmarkTimeline' ||
      opName === 'UserTweets' ||
      opName === 'UserOriginalsTimeline' ||
      opName === 'UserMedia' ||
      opName === 'HomeTimeline';
    if (!isDetail && !isTimeline) return;
    if (isTimeline) {
      const richPosts = Markdown.extractThreadFromGraphQL(json, '*');
      if (Array.isArray(richPosts)) {
        for (const p of richPosts) {
          if (p?.id) richPostCache.set(String(p.id), p);
        }
      }
      return;
    }
    const focalId =
      parseGraphQLVarId(url, opName === 'TweetDetail' ? 'focalTweetId' : 'tweetId') ||
      (currentRoute.pageType === 'status' ? currentRoute.tweetId : '') ||
      '';
    const posts = Markdown.extractThreadFromGraphQL(json, focalId);
    if (posts && posts.length > 0) {
      if (focalId) threadCache.set(focalId, posts);
      const firstId = String(posts[0]?.id || '');
      if (firstId && firstId !== focalId) threadCache.set(firstId, posts);
      for (const p of posts) {
        if (p?.id && p.id !== focalId && (p.isArticle || p.quote)) richPostCache.set(String(p.id), p);
      }
    }
  } catch (_) {}
}

function handleRouteChange(newHref) {
  const href = newHref || location.href;
  if (href === lastHref) return;
  lastHref = href;
  const prevHandle = currentTopCacheKey();
  currentRoute = HotPosts.parseXRoute(href);
  if (!isHomePath(location.pathname)) {
    homeFollowingApplied = false;
    homeFollowingAttempts = 0;
  } else {
    maybeForceFollowing();
  }
  fullMediaScanNeeded = true;
  syncTheme();
  topState.handleRouteChange(prevHandle);
  if (prefs.modules.rewind && isHomePath(location.pathname)) {
    homeObserver.scanNow();
  }
  ensureAnchors();
  updateTabCounts();
  updateHeaderMeta();
  if (drawerOpen && activeTab === 'top') renderTopPane();
}

function observePageNetwork() {
  if (networkHooked) return;
  networkHooked = true;
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const xhrUrlMap = new WeakMap();
  const hlsXhrUrlMap = new WeakMap();
  const hlsXhrHooked = new WeakSet();
  const countedXhrs = new WeakSet();
  const isTarget = raw => HotPosts.isXGraphQLUrl(raw, location.origin);
  const isHlsTarget = raw => prefs.enhance.maxVideoQuality && Enhancements.isHlsPlaylistUrl(raw, location.origin);
  const mayContainTweets = text =>
    text.includes('"tweet_results"') ||
    text.includes('"legacy"') ||
    text.includes('"globalObjects"');
  const handleJson = (json, url) => {
    try { resolver.ingest(json, url); } catch (_) {}
    try { topState.ingestGraphQL(json, url); } catch (_) {}
    try { cacheThreadFromGraphQL(json, url); } catch (_) {}
  };

  try {
    const previousFetch = page.fetch;
    if (typeof previousFetch === 'function') {
      page.fetch = function (...args) {
        const url = typeof args[0] === 'string' || args[0] instanceof URL ? String(args[0]) : args[0]?.url;
        const tracked = isTarget(url);
        const hlsTracked = !tracked && isHlsTarget(url);
        if (tracked) inflightGraphqlCount += 1;
        const promise = Reflect.apply(previousFetch, this, args);
        if (tracked) {
          resolver.learn(url);
          void promise.then(response => {
            if (!response) return;
            if (response.status === 429) { topState.notifyRateLimited(); return; }
            if (!response.ok || Number(response.headers?.get('content-length')) > MAX_GQL_BYTES) return;
            return response.clone().text().then(text => {
              if (text && text.length < MAX_GQL_BYTES && mayContainTweets(text)) {
                handleJson(JSON.parse(text), url);
              }
            });
          }).catch(() => {}).finally(() => {
            inflightGraphqlCount = Math.max(0, inflightGraphqlCount - 1);
          });
        } else if (hlsTracked) {
          return promise.then(response => {
            if (!response || !response.ok) return response;
            return response.clone().text().then(text => {
              const rewritten = Enhancements.selectMaxBitrateHlsMaster(text);
              if (rewritten === text) return response;
              const headers = new Headers(response.headers);
              headers.delete('content-length');
              return new Response(rewritten, {
                status: response.status,
                statusText: response.statusText,
                headers,
              });
            }).catch(() => response);
          });
        }
        return promise;
      };
    }

    const proto = page.XMLHttpRequest && page.XMLHttpRequest.prototype;
    if (proto && typeof proto.open === 'function') {
      const previousOpen = proto.open;
      const previousSend = proto.send;
      proto.open = function (method, url, ...rest) {
        const urlStr = typeof url === 'string' || url instanceof URL ? String(url) : String(url || '');
        if (isHlsTarget(urlStr)) {
          hlsXhrUrlMap.set(this, urlStr);
          if (!hlsXhrHooked.has(this)) {
            hlsXhrHooked.add(this);
            // Register before Reflect.apply(previousOpen) so this runs before page listeners registered after open().
            this.addEventListener('readystatechange', function () {
              if (this.readyState !== 4 || this.status !== 200) return;
              if (this.responseType && this.responseType !== 'text') return;
              if (!isHlsTarget(hlsXhrUrlMap.get(this))) return;
              try {
                const raw = this.responseText;
                const rewritten = Enhancements.selectMaxBitrateHlsMaster(raw);
                if (rewritten !== raw) {
                  Object.defineProperties(this, {
                    response: { value: rewritten, configurable: true },
                    responseText: { value: rewritten, configurable: true },
                  });
                }
              } catch (_) {}
            });
          }
        } else {
          hlsXhrUrlMap.delete(this);
        }
        if (isTarget(urlStr)) {
          xhrUrlMap.set(this, urlStr);
          resolver.learn(urlStr);
          this.addEventListener('loadend', () => {
            if (countedXhrs.delete(this)) {
              inflightGraphqlCount = Math.max(0, inflightGraphqlCount - 1);
            }
            try {
              const targetUrl = xhrUrlMap.get(this) || urlStr;
              if (this.status === 429) { topState.notifyRateLimited(); return; }
              if (
                this.status === 200 &&
                (!this.responseType || this.responseType === 'text') &&
                this.responseText &&
                this.responseText.length < MAX_GQL_BYTES &&
                mayContainTweets(this.responseText)
              ) {
                handleJson(JSON.parse(this.responseText), targetUrl);
              } else if (this.status === 200 && this.responseType === 'json' && this.response) {
                handleJson(this.response, targetUrl);
              }
            } catch (_) {}
          }, { once: true });
        }
        return Reflect.apply(previousOpen, this, [method, url, ...rest]);
      };
      if (typeof previousSend === 'function') {
        proto.send = function (...args) {
          if (xhrUrlMap.has(this) && !countedXhrs.has(this)) {
            countedXhrs.add(this);
            inflightGraphqlCount += 1;
          }
          try {
            return Reflect.apply(previousSend, this, args);
          } catch (err) {
            if (countedXhrs.delete(this)) {
              inflightGraphqlCount = Math.max(0, inflightGraphqlCount - 1);
            }
            throw err;
          }
        };
      }
    }

    if (page.history) {
      if (typeof page.history.pushState === 'function') {
        const prevPush = page.history.pushState;
        page.history.pushState = function (...args) {
          const ret = Reflect.apply(prevPush, this, args);
          setTimeout(() => handleRouteChange(page.location.href), 0);
          return ret;
        };
      }
      if (typeof page.history.replaceState === 'function') {
        const prevReplace = page.history.replaceState;
        page.history.replaceState = function (...args) {
          const ret = Reflect.apply(prevReplace, this, args);
          setTimeout(() => handleRouteChange(page.location.href), 0);
          return ret;
        };
      }
    }
    page.addEventListener('popstate', () => {
      setTimeout(() => handleRouteChange(page.location.href), 0);
    });
  } catch (_) {
    /* Manager sandbox may freeze page globals; DOM fallback + on-demand GraphQL remain active. */
  }
}

/* ==================== ZERO-FLOATING NATIVE PAGE ANCHORS ==================== */
function getActiveDownloadCount() {
  return queue.jobs.filter(j => j.state === 'waiting' || j.state === 'running' || j.state === 'retrying').length;
}

function findPrimaryNav() {
  return (
    document.querySelector('header[role="banner"] nav[role="navigation"]') ||
    document.querySelector('nav[aria-label="Primary"]')
  );
}

function detectCompactNav(nav, ownBtn) {
  try {
    const navRect = nav.getBoundingClientRect();
    const candidates = Array.from(nav.querySelectorAll('a[role="link"], button')).filter(el => el !== ownBtn);
    let sawVisibleSibling = false;
    let sawVisibleText = false;
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      sawVisibleSibling = true;
      for (const span of el.querySelectorAll('span')) {
        if (span.children.length > 0) continue;
        const txt = (span.textContent || '').trim();
        if (!txt) continue;
        const sRect = span.getBoundingClientRect();
        if (sRect.width > 0 && sRect.height > 0) {
          sawVisibleText = true;
          break;
        }
      }
      if (sawVisibleText) break;
    }
    if (!sawVisibleSibling) return navRect.width > 0 && navRect.width < 110;
    return !sawVisibleText;
  } catch (_) {
    return false;
  }
}

function updateNavAnchor(opts = {}) {
  const nav = findPrimaryNav();
  let btn = document.getElementById(NAV_BTN_ID);
  if (!nav) return;
  let created = false;
  if (!btn) {
    created = true;
    btn = document.createElement('button');
    btn.id = NAV_BTN_ID;
    btn.type = 'button';
    const iconWrap = makeEl('span', 'xk-nav-icon');
    setIcon(iconWrap, 'BRAND');
    const badge = makeEl('span', 'xk-nav-badge');
    badge.hidden = true;
    iconWrap.appendChild(badge);
    const label = makeEl('span', 'xk-nav-label', t('navLabel'));
    btn.append(iconWrap, label);
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (drawerOpen) closeDrawer();
      else openDrawer(smartDefaultTab());
    });
  }

  const moreEl = nav.querySelector('[data-testid="AppTabBar_More_Menu"]');
  let anchorChild = null;
  if (moreEl) {
    let cur = moreEl;
    while (cur && cur.parentElement && cur.parentElement !== nav) {
      cur = cur.parentElement;
    }
    if (cur && cur.parentElement === nav) anchorChild = cur;
  }
  let moved = false;
  if (anchorChild) {
    if (btn.parentElement !== nav || btn.nextElementSibling !== anchorChild) {
      nav.insertBefore(btn, anchorChild);
      moved = true;
    }
  } else if (btn.parentElement !== nav) {
    nav.appendChild(btn);
    moved = true;
  }

  const nextTitle = t('navTitle');
  if (btn.title !== nextTitle) btn.title = nextTitle;
  if (btn.getAttribute('aria-label') !== nextTitle) btn.setAttribute('aria-label', nextTitle);
  const nextExpanded = drawerOpen ? 'true' : 'false';
  if (btn.getAttribute('aria-expanded') !== nextExpanded) btn.setAttribute('aria-expanded', nextExpanded);
  const labelEl = btn.querySelector('.xk-nav-label');
  const nextLabel = t('navLabel');
  if (labelEl && labelEl.textContent !== nextLabel) labelEl.textContent = nextLabel;
  const badgeEl = btn.querySelector('.xk-nav-badge');
  if (badgeEl) {
    const active = getActiveDownloadCount();
    const nextHidden = active <= 0;
    const nextText = active > 99 ? '99+' : String(active);
    if (badgeEl.hidden !== nextHidden) badgeEl.hidden = nextHidden;
    if (badgeEl.textContent !== nextText) badgeEl.textContent = nextText;
  }
  if (created || moved || opts.checkCompact === true) {
    btn.dataset.compact = detectCompactNav(nav, btn) ? 'true' : 'false';
  }
}

function findProfileActionRow() {
  const col = document.querySelector('[data-testid="primaryColumn"]');
  if (!col) return null;
  const userActions = col.querySelector('[data-testid="userActions"]');
  const seed =
    userActions ||
    col.querySelector('[data-testid="editProfileButton"]') ||
    col.querySelector('[data-testid="placementTracking"]');
  if (!seed) return null;

  let cur = seed.parentElement;
  for (let depth = 0; depth < 6 && cur && cur !== col; depth += 1) {
    const style = window.getComputedStyle(cur);
    if (style.display && style.display.includes('flex') && !style.flexDirection.startsWith('column')) {
      const hasMultiple = cur.children.length >= 2;
      if (hasMultiple || depth >= 1) {
        let beforeChild = null;
        if (userActions && cur.contains(userActions)) {
          let node = userActions;
          while (node && node.parentElement && node.parentElement !== cur) node = node.parentElement;
          if (node && node.parentElement === cur) beforeChild = node;
        }
        return { row: cur, beforeChild, seed };
      }
    }
    cur = cur.parentElement;
  }
  return null;
}

function updateProfileTopAnchor() {
  const existing = document.getElementById(PROFILE_TOP_BTN_ID);
  const shouldShow = prefs.modules.top && currentRoute.pageType === 'profile' && Boolean(currentRoute.handle) && !isLikesRoute();
  if (!shouldShow) {
    if (existing) existing.remove();
    return;
  }
  const found = findProfileActionRow();
  if (!found) return;
  const { row, beforeChild } = found;

  let btn = existing;
  if (!btn) {
    btn = document.createElement('button');
    btn.id = PROFILE_TOP_BTN_ID;
    btn.type = 'button';
    btn.append(makeIcon('TOP'), makeEl('span', 'xk-pill-label'), makeEl('span', 'xk-pill-count'));
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (drawerOpen && activeTab === 'top') closeDrawer();
      else openDrawer('top');
    });
  }

  // Never re-order once mounted inside the row so third-party sibling badges (e.g. data-xguru-ui) cannot ping-pong.
  if (btn.parentElement !== row) {
    let targetBefore = beforeChild && beforeChild !== btn ? beforeChild : null;
    while (targetBefore && targetBefore.previousElementSibling && targetBefore.previousElementSibling.hasAttribute?.('data-xguru-ui')) {
      targetBefore = targetBefore.previousElementSibling;
    }
    if (targetBefore) {
      row.insertBefore(btn, targetBefore);
    } else {
      row.insertBefore(btn, row.firstChild);
    }
    btn.style.marginRight = beforeChild ? '8px' : '';
  }

  const refSibling = beforeChild || Array.from(row.children).find(c => c !== btn);
  if (refSibling) {
    try {
      const mb = window.getComputedStyle(refSibling).marginBottom;
      const nextMb = mb && parseFloat(mb) > 0 ? mb : '';
      if (btn.style.marginBottom !== nextMb) btn.style.marginBottom = nextMb;
    } catch (_) {}
  }

  const count = topState.getAuthorTweetCount(currentRoute.handle);
  const labelEl = btn.querySelector('.xk-pill-label');
  const countEl = btn.querySelector('.xk-pill-count');
  const nextLabel = t('profileTop');
  if (labelEl && labelEl.textContent !== nextLabel) labelEl.textContent = nextLabel;
  if (countEl) {
    if (count > 0) {
      const nextCount = '· ' + HotPosts.formatCompactCount(count, i18n.lang);
      if (countEl.textContent !== nextCount) countEl.textContent = nextCount;
      if (countEl.hidden) countEl.hidden = false;
    } else {
      if (countEl.textContent) countEl.textContent = '';
      if (!countEl.hidden) countEl.hidden = true;
    }
  }
  const nextTitle = t('profileTopTitle');
  if (btn.title !== nextTitle) btn.title = nextTitle;
  const nextAria = count > 0 ? t('profileTopCount', { count }) : t('profileTop');
  if (btn.getAttribute('aria-label') !== nextAria) btn.setAttribute('aria-label', nextAria);
  btn.classList.toggle('is-active', drawerOpen && activeTab === 'top');
}

function ensureAnchors() {
  anchorTimer = null;
  updateNavAnchor();
  updateProfileTopAnchor();
}

function scheduleAnchors() {
  if (!anchorTimer) anchorTimer = setTimeout(ensureAnchors, 120);
}

/* ==================== MEDIA DOWNLOADER ENGINE & QUEUE ==================== */
let historyKeySet = new Set();

function normalizeSettings(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const next = { ...mediaDefaults, ...source };
  const folder = Core.parseDestination(next.downloadDir);
  next.downloadDir = folder.ok ? folder.value : '';
  next.downloadDirCleared = source.downloadDirCleared === true;
  next.filename = typeof next.filename === 'string' ? Core.migrateTemplate(next.filename) : mediaDefaults.filename;
  next.concurrency = Math.max(1, Math.min(4, Number(next.concurrency) || 2));
  next.quality = Core.normalizeQuality(next.quality);
  return next;
}

function applySettings(raw) {
  settings = normalizeSettings(raw);
  queue.concurrency = settings.concurrency;
  queue.pump();
  if (document.documentElement) {
    document.documentElement.classList.toggle('xmd-plus-always', Boolean(settings.alwaysVisible));
  }
  if (drawerOpen && activeTab === 'downloads') renderDownloadsPane();
}

function applyHistory(raw) {
  history = Array.isArray(raw) ? Core.appendHistory([], raw) : [];
  historyKeySet = new Set(history.map(h => h && h.key).filter(Boolean));
}

async function refreshSettings() {
  try { applySettings(await getValue(SETTINGS_KEY, {})); } catch (_) {}
}

function pathBasename(raw) {
  return String(raw || '').split(/[\\/]/).pop() || '';
}

function destinationProblem(error) {
  if (error?.code) return error;
  return Core.fail('FOLDER_WRITE', 'Folder write failed: ' + (error?.message || error?.name || 'unknown error'));
}

async function prepareDestination() {
  const dest = Core.parseDestination(settings.downloadDir);
  if (!dest.ok) throw Core.fail('BAD_FOLDER', t('toastBadFolder'));
  if (!dest.absolute) return dest;
  await FsAccess.ensure(dest.value, true);
  return dest;
}

function folderBlob(url, signal, progress) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    let request;
    let settled = false;
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      error ? reject(error) : resolve(value);
    };
    const cancel = () => { finish(abortError()); try { request?.abort(); } catch (_) {} };
    const kick = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        finish(Object.assign(Core.fail('STALL', 'Download stalled for 45s'), { retryable: true }));
        try { request?.abort(); } catch (_) {}
      }, 45000);
    };
    signal.addEventListener('abort', cancel, { once: true });
    kick();
    try {
      request = GM_xmlhttpRequest({
        url,
        method: 'GET',
        responseType: 'blob',
        timeout: 600000,
        onload: r => {
          if (r.status !== 200) {
            return finish(Object.assign(Core.fail('HTTP_' + r.status, 'HTTP ' + r.status), { retryable: r.status >= 500 }));
          }
          if (!r.response?.size || /text\/html|application\/json/i.test(r.response.type || '')) {
            return finish(Core.fail('INVALID_MEDIA', 'CDN did not return media data'));
          }
          finish(null, r.response);
        },
        onprogress: e => { kick(); if (e.total > 0) progress(Math.min(99, e.loaded / e.total * 100)); },
        onerror: () => finish(Object.assign(Core.fail('NETWORK', 'Network error'), { retryable: true })),
        ontimeout: () => finish(Object.assign(Core.fail('TIMEOUT', 'Request timed out'), { retryable: true })),
        onabort: () => {
          if (!settled) finish(signal.aborted ? abortError() : Object.assign(Core.fail('ABORTED', 'Aborted'), { retryable: true }));
        },
      });
    } catch (error) {
      finish(destinationProblem(error));
    }
  });
}

async function streamMedia(url, file, signal, progress) {
  const controller = new AbortController();
  let timedOut = false;
  let reader;
  let timer;
  let started = false;
  const onAbort = () => controller.abort();
  if (signal.aborted) throw abortError();
  signal.addEventListener('abort', onAbort, { once: true });
  const kick = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { timedOut = true; controller.abort(); }, 45000);
  };
  kick();
  try {
    const response = await nativeFetch(url, { method: 'GET', signal: controller.signal, credentials: 'omit', cache: 'no-store' });
    if (!response.ok) {
      throw Object.assign(Core.fail('HTTP_' + response.status, 'HTTP ' + response.status), { retryable: response.status >= 500 });
    }
    if (/text\/html|application\/json/i.test(response.headers.get('content-type') || '')) {
      throw Core.fail('INVALID_MEDIA', 'CDN did not return media data');
    }
    const total = Number(response.headers.get('content-length')) || 0;
    if (!response.body?.getReader) {
      const blob = await response.blob();
      if (!blob.size) throw Core.fail('INVALID_MEDIA', 'Empty media body');
      await file.write(blob);
      progress(99);
      return blob.size;
    }
    reader = response.body.getReader();
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      kick();
      if (!value?.byteLength) continue;
      started = true;
      await file.write(value);
      loaded += value.byteLength;
      if (total > 0) progress(Math.min(99, loaded / total * 100));
    }
    if (!started) throw Core.fail('INVALID_MEDIA', 'Empty media body');
    return loaded;
  } catch (error) {
    try { await reader?.cancel(); } catch (_) {}
    if (timedOut) throw Object.assign(Core.fail('STALL', 'Download stalled for 45s'), { retryable: true });
    if (signal.aborted) throw abortError();
    if (!started && !error.code && error?.name !== 'AbortError') {
      throw Object.assign(Core.fail('FETCH_FALLBACK', 'Fallback stream fetch'), { fallback: true });
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

async function folderDownload(url, name, signal, progress) {
  const dest = Core.parseDestination(settings.downloadDir);
  if (!dest.ok || !dest.absolute) throw Core.fail('BAD_FOLDER', t('toastBadFolder'));
  const binding = await FsAccess.ensure(dest.value, false);
  const dir = binding.handle;
  const actualName = await FsAccess.reserveName(dir, name);
  let file;
  let writable;
  let opened = false;
  try {
    file = await dir.getFileHandle(actualName, { create: true });
    opened = true;
    writable = await file.createWritable();
    let writtenSize = 0;
    try {
      writtenSize = await streamMedia(url, writable, signal, progress);
    } catch (error) {
      if (!error?.fallback) throw error;
      const blob = await folderBlob(url, signal, p => progress(Math.min(99, p)));
      await writable.write(blob);
      writtenSize = Number(blob?.size) || 0;
      progress(99);
    }
    if (signal.aborted) throw abortError();
    progress(100);
    await writable.close();
    writable = null;
    FsAccess.releaseName(dir, actualName);
    const target = dest.value.replace(/\\$/, '') + '\\' + actualName;
    return { storage: 'folder', filename: target, actualName, requestedPath: target, directoryName: dir.name, size: Number(writtenSize) || 0 };
  } catch (error) {
    try { await writable?.abort(); } catch (_) {}
    if (opened) { try { await dir.removeEntry(actualName); } catch (_) {} }
    FsAccess.releaseName(dir, actualName);
    if (error?.name === 'AbortError' || signal.aborted) throw abortError();
    if (error?.name === 'NotAllowedError') throw Core.fail('FOLDER_DENIED', t('dlLocationMissingDesc'));
    if (error?.name === 'NoModificationAllowedError') throw Core.fail('FOLDER_LOCKED', 'Folder is locked by another app');
    if (error?.name === 'QuotaExceededError') throw Core.fail('DISK_FULL', 'Insufficient disk space or quota');
    throw destinationProblem(error);
  }
}

function getScriptManagerName() {
  try {
    if (typeof GM_info !== 'undefined' && GM_info?.scriptHandler) {
      return String(GM_info.scriptHandler);
    }
  } catch (_) {}
  return 'Tampermonkey';
}

function managerDownload(url, name, signal, progress) {
  const destination = Core.childPath(settings.downloadDir, name);
  if (!destination.ok) return Promise.reject(Core.fail('BAD_FOLDER', t('toastBadFolder')));
  if (destination.absolute) return folderDownload(url, name, signal, progress);
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    let handle;
    let timer;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      error ? reject(error) : resolve(value);
    };
    const cancel = () => { finish(abortError()); try { handle?.abort(); } catch (_) {} };
    const watchdog = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        finish(Object.assign(Core.fail('STALL', 'Download stalled for 45s'), { retryable: true }));
        try { handle?.abort(); } catch (_) {}
      }, 45000);
    };
    signal.addEventListener('abort', cancel, { once: true });
    watchdog();
    try {
      const dlOptions = {
        url,
        name: destination.value,
        saveAs: Boolean(settings.askLocation),
        conflictAction: 'uniquify',
        timeout: 600000,
        onload: e => finish(null, {
          downloadId: e?.downloadId,
          filename: e?.filename || '',
          actualName: pathBasename(e?.filename),
          requestedPath: destination.value,
          size: e?.total > 0 ? e.total : (e?.loaded > 0 ? e.loaded : 0),
        }),
        onabort: () => finish(abortError()),
        onprogress: e => { watchdog(); if (e.total > 0) progress(Math.min(99, e.loaded / e.total * 100)); },
        ontimeout: () => finish(Object.assign(Core.fail('TIMEOUT', 'Download timed out'), { retryable: true })),
        onerror: e => {
          const code = e?.error || 'DOWNLOAD_ERROR';
          const mgr = getScriptManagerName();
          const message = code === 'not_enabled'
            ? `Enable downloads in ${mgr} settings`
            : code === 'not_whitelisted'
              ? `Allow jpg, png, webp, mp4, zip extensions in ${mgr}`
              : code === 'not_permitted'
                ? `Grant downloads permission in ${mgr}`
                : code === 'not_supported'
                  ? `Switch ${mgr} download mode to Browser API`
                  : code === 'user_canceled' || code === 'aborted'
                    ? 'Save cancelled'
                    : `Download failed; check network or ${mgr} download permission`;
          finish(Object.assign(Core.fail(code, message), { retryable: code === 'not_succeeded' || code === 'NETWORK' }));
        },
      };
      const handlerName = (typeof GM_info !== 'undefined' && GM_info?.scriptHandler) ? String(GM_info.scriptHandler) : '';
      if (!String(url || '').startsWith('blob:') && !/tampermonkey/i.test(handlerName)) {
        dlOptions.downloadMode = 'native';
      }
      handle = GM_download(dlOptions);
    } catch (error) {
      finish(error);
    }
  });
}

function mediaBlob(url, signal, progress, remaining) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    let handle;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      error ? reject(error) : resolve(value);
    };
    const cancel = () => { finish(abortError()); try { handle?.abort(); } catch (_) {} };
    const timer = setTimeout(() => {
      finish(Object.assign(Core.fail('TIMEOUT', 'ZIP fetch timed out'), { retryable: true }));
      try { handle?.abort(); } catch (_) {}
    }, 30000);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      handle = GM_xmlhttpRequest({
        url,
        method: 'GET',
        responseType: 'blob',
        timeout: 30000,
        onload: r => {
          if (r.status !== 200) {
            return finish(Object.assign(Core.fail('HTTP_' + r.status, 'HTTP ' + r.status), { retryable: r.status >= 500 }));
          }
          if (!r.response?.size || /text\/html|application\/json/i.test(r.response.type || '')) {
            return finish(Core.fail('INVALID_MEDIA', 'CDN did not return media data'));
          }
          if (r.response.size > remaining) {
            return finish(Core.fail('ZIP_LIMIT', 'ZIP exceeds 128 MB; switch to individual downloads'));
          }
          finish(null, r.response);
        },
        onprogress: e => {
          if (e.loaded > remaining || e.total > remaining) {
            finish(Core.fail('ZIP_LIMIT', 'ZIP exceeds 128 MB; switch to individual downloads'));
            try { handle?.abort(); } catch (_) {}
            return;
          }
          if (e.total > 0) progress(e.loaded / e.total * 100);
        },
        onerror: () => finish(Object.assign(Core.fail('NETWORK', 'Network error'), { retryable: true })),
        ontimeout: () => finish(Object.assign(Core.fail('TIMEOUT', 'Request timed out'), { retryable: true })),
        onabort: () => finish(abortError()),
      });
    } catch (error) {
      finish(error);
    }
  });
}

function tweetUrlFor(author, tweetId) {
  const cleanAuthor = String(author || '').trim().replace(/^@/, '');
  const cleanId = String(tweetId || '').trim();
  if (!/^\d+$/.test(cleanId)) return '';
  return cleanAuthor && cleanAuthor !== 'x' && /^[A-Za-z0-9_]{1,15}$/.test(cleanAuthor)
    ? `https://x.com/${cleanAuthor}/status/${cleanId}`
    : `https://x.com/i/status/${cleanId}`;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

function persistCompleted(items, value) {
  storageTail = storageTail.catch(() => {}).then(async () => {
    if (!settings.saveHistory) return;
    let prior = history;
    try {
      const stored = await getValue(HISTORY_KEY, history);
      if (Array.isArray(stored)) prior = Core.appendHistory([], stored);
    } catch (_) {}
    const completedFile = value?.actualName || value?.requestedPath || '';
    const savedPath = value?.requestedPath || '';
    const storage = value?.storage || 'browser';
    const size = Number(value?.size) || 0;
    const records = items.map(({ group, media, name, entryName }) => ({
      key: Core.historyKey(group, media),
      tweetId: group.tweetId,
      author: group.author,
      authorName: group.name || group.author || '',
      name: entryName || value?.actualName || value?.requestedPath || name,
      savedPath,
      storage,
      fileType: media.type || '',
      size: entryName ? 0 : size,
      tweetUrl: tweetUrlFor(group.author, group.tweetId),
      time: new Date().toISOString(),
      ...(entryName ? { archive: completedFile } : {}),
    }));
    const next = Core.appendHistory(prior, records);
    await setValue(HISTORY_KEY, next);
    applyHistory(next);
  });
  return storageTail;
}

function removeHistoryRecord(key) {
  if (!key) return Promise.resolve();
  storageTail = storageTail.catch(() => {}).then(async () => {
    let prior = history;
    try {
      const stored = await getValue(HISTORY_KEY, history);
      if (Array.isArray(stored)) prior = Core.appendHistory([], stored);
    } catch (_) {}
    const next = prior.filter(h => h && h.key !== key);
    await setValue(HISTORY_KEY, next);
    applyHistory(next);
    updateTabCounts();
    if (drawerOpen && activeTab === 'downloads') renderDownloadsPane();
    toast(t('dlItemRemovedToast'));
  });
  return storageTail;
}

function clearAllDownloadRecords() {
  queue.clearSettled();
  dlClearArmed = false;
  if (dlClearArmTimer) {
    clearTimeout(dlClearArmTimer);
    dlClearArmTimer = null;
  }
  storageTail = storageTail.catch(() => {}).then(async () => {
    await setValue(HISTORY_KEY, []);
    applyHistory([]);
    updateTabCounts();
    if (drawerOpen && activeTab === 'downloads') renderDownloadsPane();
    toast(t('dlClearedToast'));
  });
  return storageTail;
}

function tasksFor(group) {
  const enriched = enrichGroupMetadata(group);
  return enriched.media.map(media => {
    const variant = Core.chooseVariant(media, settings.quality);
    return { group: enriched, media, variant, name: Core.buildFilename(settings.filename, enriched, media, variant) };
  });
}

function enqueue(items, zipped = false, opts = {}) {
  const bypassSkip = Boolean(opts && opts.bypassSkipSaved);
  const useSkip = settings.skipSaved && !bypassSkip;
  let skippedCount = 0;
  const selected = [];
  if (useSkip) {
    for (const x of items) {
      if (historyKeySet.has(Core.historyKey(x.group, x.media))) skippedCount += 1;
      else selected.push(x);
    }
  } else {
    for (const x of items) selected.push(x);
  }
  if (!selected.length) {
    toast(t('toastDupSkip', { count: skippedCount || items.length }));
    return [];
  }
  if (skippedCount > 0) toast(t('toastDupSkip', { count: skippedCount }));

  const folderCheck = Core.parseDestination(settings.downloadDir);
  if (!folderCheck.ok) {
    toast(t('toastBadFolder'));
    return [];
  }

  const collisions = new Map();
  for (const item of selected) {
    const actual = Core.childPath(settings.downloadDir, item.name).value.toLowerCase();
    collisions.set(actual, (collisions.get(actual) || 0) + 1);
  }
  const dupCount = [...collisions.values()].filter(c => c > 1).reduce((a, b) => a + b - 1, 0);
  const archive = zipped && selected.length > 1;
  if (dupCount > 0 && !settings.askLocation) {
    toast(t(archive ? 'toastDupWarnZip' : 'toastDupWarnFile', { count: dupCount }));
  }

  if (archive) {
    const firstGroup = selected[0].group;
    const name = selected[0].name.replace(/\.[^.]+$/, '') + '_media.zip';
    const entryNames = Core.uniqueNames(selected.map(x => x.name));
    return [queue.add({
      key: 'zip:' + selected.map(x => Core.historyKey(x.group, x.media)).sort().join(','),
      name,
      meta: {
        tweetId: firstGroup.tweetId,
        author: firstGroup.author,
        authorName: firstGroup.name || firstGroup.author || '',
        fileType: 'zip',
        tweetUrl: tweetUrlFor(firstGroup.author, firstGroup.tweetId),
      },
      async run(signal, progress) {
        const zip = Zip.createStoreZip();
        let bytes = 0;
        for (let i = 0; i < selected.length; i += 1) {
          const item = selected[i];
          const blob = await mediaBlob(
            item.variant.url,
            signal,
            p => progress((i + p / 100) / selected.length * 90),
            128 * 1024 * 1024 - bytes
          );
          if (signal.aborted) throw abortError();
          bytes += blob.size;
          zip.add(entryNames[i], new Uint8Array(await blob.arrayBuffer()));
        }
        const blob = zip.toBlob();
        if (signal.aborted) throw abortError();
        const url = URL.createObjectURL(blob);
        try { return await managerDownload(url, name, signal, p => progress(90 + p / 10)); }
        finally { URL.revokeObjectURL(url); }
      },
      onSuccess: value => persistCompleted(selected.map((item, i) => ({ ...item, entryName: entryNames[i] })), value),
    })];
  }
  return selected.map(item => queue.add({
    key: 'file:' + Core.historyKey(item.group, item.media),
    name: item.name,
    meta: {
      tweetId: item.group.tweetId,
      author: item.group.author,
      authorName: item.group.name || item.group.author || '',
      fileType: item.media.type || '',
      tweetUrl: tweetUrlFor(item.group.author, item.group.tweetId),
    },
    run: (signal, progress) => managerDownload(item.variant.url, item.name, signal, progress),
    onSuccess: value => persistCompleted([item], value),
  }));
}

async function redownloadHistoryRecord(record) {
  if (!record || !record.tweetId) return;
  await refreshSettings();
  await prepareDestination();
  let group = null;
  const cached = resolver.cache.get(record.tweetId);
  if (Array.isArray(cached)) {
    group = cached.find(g => g.tweetId === record.tweetId && g.media.length) || null;
  }
  if (!group) group = groupFromTopTweet(topState.getTweetById(record.tweetId));
  if (!group) {
    const resolved = await resolver.resolve(record.tweetId);
    group = resolved.find(g => g.tweetId === record.tweetId && g.media.length) || resolved.find(g => g.media.length) || null;
  }
  if (!group || !group.media.length) throw Core.fail('NO_MEDIA', t('toastOpenTweet'));

  const enriched = enrichGroupMetadata(group);
  const allTasks = tasksFor(enriched);
  const targetTasks = record.key && !record.archive
    ? allTasks.filter(task => Core.historyKey(task.group, task.media) === record.key)
    : allTasks;
  const chosen = targetTasks.length > 0 ? targetTasks : allTasks;
  enqueue(chosen, Boolean(record.archive), { bypassSkipSaved: true });
  toast(t('dlRedownloadStarted'));
}

function updateJobProgressInPlace() {
  const pane = panes.downloads;
  if (!pane) return false;
  const rows = pane.querySelectorAll('.xk-task[data-job-key]');
  if (!rows.length) return false;
  const byKey = new Map();
  for (const job of queue.jobs) {
    if (job && job.key) byKey.set(job.key, job);
  }
  for (const row of rows) {
    const job = byKey.get(row.dataset.jobKey);
    if (!job) continue;
    const pct = job.state === 'succeeded' ? 100 : Math.max(0, Math.min(100, Math.round(job.progress || 0)));
    const bar = row.querySelector('.xk-progress-bar');
    if (bar) bar.style.width = pct + '%';
    const pctEl = row.querySelector('[data-xk-role="dl-pct"]');
    if (pctEl) pctEl.textContent = pct + '%';
  }
  return true;
}

const queue = new Queue({
  onChange() {
    const active = getActiveDownloadCount();
    if (active !== lastActiveDlCount) {
      lastActiveDlCount = active;
      updateNavAnchor();
    }
    updateTabCounts();
    updateHeaderMeta();
    if (drawerOpen && activeTab === 'downloads') {
      const sig = queue.jobs.map(j => `${j.key}:${j.state}`).join('|');
      if (sig === lastJobSignature && updateJobProgressInPlace()) {
        return;
      }
      lastJobSignature = sig;
      renderDownloadsPane();
    }
  },
});

function groupFromTopTweet(tweet) {
  if (!tweet || !tweet.id || !Array.isArray(tweet.media) || !tweet.media.length) return null;
  const normalized = tweet.media
    .map((m, idx) => Core.normalizeMedia({
      type: m.type,
      media_url_https: m.media_url_https || m.thumbUrl || m.url,
      video_info: m.video_info || (m.type !== 'photo' && /\.mp4/i.test(m.url || '') ? { variants: [{ content_type: 'video/mp4', url: m.url }] } : undefined),
    }, idx))
    .filter(m => m && (m.type === 'photo' || (Array.isArray(m.variants) && m.variants.length > 0)));
  if (!normalized.length) return null;
  return {
    tweetId: tweet.id,
    author: tweet.authorHandle || 'x',
    name: tweet.authorName || tweet.authorHandle || 'x',
    date: tweet.createdAtIso || '',
    text: tweet.text || '',
    relatedIds: [],
    media: normalized,
  };
}

async function downloadTweetFromSidebar(tweet) {
  await refreshSettings();
  await prepareDestination();

  let group = null;
  const cached = resolver.cache.get(tweet.id);
  if (Array.isArray(cached)) {
    group = cached.find(g => g.tweetId === tweet.id && g.media.length) || null;
  }
  if (!group) {
    group = groupFromTopTweet(tweet);
  }
  if (!group) {
    const resolved = await resolver.resolve(tweet.id);
    group = resolved.find(g => g.tweetId === tweet.id && g.media.length) || resolved.find(g => g.media.length) || null;
  }
  if (!group || !group.media.length) throw Core.fail('NO_MEDIA', t('toastOpenTweet'));

  const jobs = enqueue(tasksFor(enrichGroupMetadata(group)), settings.zip);
  const settled = await Promise.all(jobs.map(j => j.done));
  const failed = settled.find(j => j.state === 'failed');
  if (failed) throw failed.error;
}

async function downloadRewindItem(item) {
  await refreshSettings();
  await prepareDestination();

  let group = null;
  const cached = resolver.cache.get(item.id);
  if (Array.isArray(cached)) {
    group = cached.find(g => g.tweetId === item.id && g.media.length) || null;
  }
  if (!group) {
    try {
      const resolved = await resolver.resolve(item.id);
      group = resolved.find(g => g.tweetId === item.id && g.media.length) || resolved.find(g => g.media.length) || null;
    } catch (err) {
      const photoUrls = (item.media || []).filter(Rewind.isImage).map(src => Core.originalImage(src)).filter(Boolean);
      if (photoUrls.length > 0) {
        group = {
          tweetId: item.id,
          author: item.handle || 'x',
          name: item.name || item.handle || 'x',
          date: item.postedAt || '',
          text: item.text || '',
          relatedIds: [],
          media: photoUrls.map((url, idx) => Core.normalizeMedia({ type: 'photo', media_url_https: url }, idx)).filter(Boolean),
        };
      } else {
        throw err;
      }
    }
  }
  if (!group || !group.media.length) throw Core.fail('NO_MEDIA', t('toastOpenTweet'));

  const jobs = enqueue(tasksFor(enrichGroupMetadata(group)), settings.zip);
  const settled = await Promise.all(jobs.map(j => j.done));
  const failed = settled.find(j => j.state === 'failed');
  if (failed) throw failed.error;
}

const MEDIA_SCOPE_SELECTOR = 'article, div[role="article"][data-href], li[role="listitem"], [role="dialog"]';

function isPromotedDec2026Post(root) {
  if (!root || !root.matches?.('div[role="article"][data-href]')) return false;
  return Array.from(root.querySelectorAll('[id$="-promoted"]')).some(el => {
    const q = el.closest('div[role="link"]');
    return !q || q === root || !root.contains(q);
  });
}

function isLegacyPromotedAd(root) {
  if (!root || !root.matches?.('article[data-testid="tweet"]')) return false;
  const hasOwnTime = Array.from(root.querySelectorAll('a[href*="/status/"] time')).some(el => {
    const q = el.closest('div[role="link"]');
    return !q || q === root || !root.contains(q);
  });
  if (hasOwnTime) return false;
  return Array.from(root.querySelectorAll('span')).some(span => {
    if (span.children?.length > 0) return false;
    const q = span.closest('div[role="link"]');
    if (q && q !== root && root.contains(q)) return false;
    return PROMOTED_TEXT_RE.test((span.textContent || '').trim());
  });
}

function isPromotedPost(root) {
  return isPromotedDec2026Post(root) || isLegacyPromotedAd(root);
}

const TIME_SELECTOR = 'time[datetime]';

function applyExactDatesInScope(root) {
  if (!root || !prefs.enhance.exactDate) return;
  const fmt = prefs.enhance.dateFormat;
  const list = [];
  if (root.matches?.(TIME_SELECTOR)) list.push(root);
  if (typeof root.querySelectorAll === 'function') {
    for (const el of root.querySelectorAll(TIME_SELECTOR)) list.push(el);
  }
  for (const timeEl of list) {
    if (isInsideOwnNode(timeEl)) continue;
    const iso = timeEl.getAttribute?.('datetime');
    if (!iso) continue;
    const formatted = Enhancements.formatExactDate(iso, fmt);
    if (!formatted) continue;
    const parent = timeEl.parentElement;
    if (!parent) continue;
    let span = timeEl.nextElementSibling;
    if (!span || !span.classList?.contains('xkit-exact-time')) {
      span = makeEl('span', 'xkit-exact-time');
      parent.insertBefore(span, timeEl.nextSibling);
    }
    if (
      span.dataset.xkitForDt !== iso ||
      span.dataset.xkitFmt !== fmt ||
      span.textContent !== formatted
    ) {
      span.textContent = formatted;
      span.dataset.xkitForDt = iso;
      span.dataset.xkitFmt = fmt;
      const tip = Enhancements.formatFullTooltip(iso);
      if (tip) span.title = tip;
    }
    if (timeEl.getAttribute('data-xkit-time-hidden') !== '1') {
      timeEl.setAttribute('data-xkit-time-hidden', '1');
    }
  }
}

function removeExactDates() {
  for (const el of document.querySelectorAll('.xkit-exact-time')) el.remove();
  for (const el of document.querySelectorAll('time[data-xkit-time-hidden]')) {
    el.removeAttribute('data-xkit-time-hidden');
  }
}

function refreshExactDates() {
  if (document.documentElement) {
    document.documentElement.classList.toggle('xkit-exact-time', Boolean(prefs.enhance.exactDate));
  }
  if (!prefs.enhance.exactDate) {
    removeExactDates();
  } else {
    applyExactDatesInScope(document);
  }
}

function applyFocusPrefs() {
  const root = document.documentElement;
  const hadExactTime = Boolean(root && root.classList.contains('xkit-exact-time'));
  if (root) {
    root.classList.toggle('xkit-hide-ads', Boolean(prefs.focus.hideAds));
    root.classList.toggle('xkit-hide-clutter', Boolean(prefs.focus.hideSidebarClutter));
    root.classList.toggle('xkit-hide-dm', Boolean(prefs.focus.hideDmDrawer));
    root.classList.toggle('xkit-eyecare', Boolean(prefs.focus.eyeCareLight));
    root.classList.toggle('xkit-wide-timeline', Boolean(prefs.focus.wideTimeline));
    root.classList.toggle('xkit-exact-time', Boolean(prefs.enhance.exactDate));
    root.classList.toggle('xkit-full-images', Boolean(prefs.enhance.fullImages));
  }
  if (!prefs.enhance.exactDate) {
    removeExactDates();
  } else if (!hadExactTime) {
    fullMediaScanNeeded = true;
    scheduleMediaScan();
  }
  if (!prefs.focus.hideAds) {
    for (const el of document.querySelectorAll('[data-xkit-ad]')) {
      el.removeAttribute('data-xkit-ad');
    }
  } else {
    fullMediaScanNeeded = true;
    scheduleMediaScan();
  }
  if (prefs.focus.forceFollowing && isHomePath(location.pathname)) {
    maybeForceFollowing();
  }
}

function maybeForceFollowing() {
  if (!prefs.focus.forceFollowing || !isHomePath(location.pathname)) return;
  if (homeFollowingApplied || homeFollowingAttempts >= 8) return;
  const col = document.querySelector('[data-testid="primaryColumn"]');
  if (!col) return;
  const tabs = col.querySelectorAll('[role="tablist"] [role="tab"]');
  if (!tabs.length) return;
  homeFollowingAttempts += 1;
  for (const tab of tabs) {
    const label = (tab.textContent || '').trim();
    if (!FOLLOWING_TAB_RE.test(label)) continue;
    homeFollowingApplied = true;
    if (tab.getAttribute('aria-selected') !== 'true') {
      try { tab.click(); } catch (_) {}
    }
    return;
  }
}

function normalizeRewindToMarkdownPost(item) {
  if (!item || typeof item !== 'object') return null;
  const media = (item.media || []).map(src => {
    if (Rewind.isVideo(src)) {
      return { type: 'video', url: '', thumbUrl: src, media_url_https: src };
    }
    const orig = Core.originalImage(src) || src;
    return { type: 'photo', url: orig, thumbUrl: orig, media_url_https: orig };
  });
  return {
    id: item.id || '',
    url: item.url || tweetUrlFor(item.handle, item.id),
    authorHandle: item.handle || '',
    authorName: item.name || item.handle || '',
    text: item.text || '',
    quote: item.quote || null,
    isQuote: Boolean(item.quote),
    media,
    hasMedia: media.length > 0,
    createdAtIso: item.postedAt || '',
  };
}

function buildPostMarkdown({ tweetId, tweet, rewindItem, root }) {
  const id = String(tweetId || tweet?.id || rewindItem?.id || '').trim();
  if (id) {
    const cachedPosts = threadCache.get(id);
    if (Array.isArray(cachedPosts) && cachedPosts.length > 0) {
      const isThread = cachedPosts.length > 1;
      const md = isThread
        ? Markdown.threadToMarkdown(cachedPosts, { lang: i18n.lang })
        : Markdown.tweetToMarkdown(cachedPosts[0], { lang: i18n.lang });
      return { markdown: md, isThread, posts: cachedPosts };
    }
    const richPost = richPostCache.get(id);
    if (richPost) {
      const md = Markdown.tweetToMarkdown(richPost, { lang: i18n.lang });
      if (md) return { markdown: md, isThread: false, posts: [richPost] };
    }
  }
  if (currentRoute.pageType === 'status' && id && currentRoute.tweetId === id) {
    const domPosts = Markdown.extractThreadFromDom(document, id);
    if (Array.isArray(domPosts) && domPosts.length > 1) {
      return {
        markdown: Markdown.threadToMarkdown(domPosts, { lang: i18n.lang }),
        isThread: true,
        posts: domPosts,
      };
    }
  }
  if (tweet) {
    const md = Markdown.tweetToMarkdown(tweet, { lang: i18n.lang });
    if (md) return { markdown: md, isThread: false, posts: [tweet] };
  }
  if (rewindItem) {
    const post = normalizeRewindToMarkdownPost(rewindItem);
    const md = post ? Markdown.tweetToMarkdown(post, { lang: i18n.lang }) : '';
    if (md) return { markdown: md, isThread: false, posts: [post] };
  }
  if (id) {
    const stored = topState.getTweetById(id);
    if (stored) {
      const md = Markdown.tweetToMarkdown(stored, { lang: i18n.lang });
      if (md) return { markdown: md, isThread: false, posts: [stored] };
    }
  }
  const scopeDoc = root
    ? {
        querySelectorAll(sel) {
          const out = [];
          if (root.matches?.(sel)) out.push(root);
          if (root.querySelectorAll) {
            for (const el of root.querySelectorAll(sel)) out.push(el);
          }
          return out;
        },
      }
    : document;
  const domPosts = Markdown.extractThreadFromDom(scopeDoc, id);
  if (Array.isArray(domPosts) && domPosts.length > 0) {
    const isThread = domPosts.length > 1;
    const md = isThread
      ? Markdown.threadToMarkdown(domPosts, { lang: i18n.lang })
      : Markdown.tweetToMarkdown(domPosts[0], { lang: i18n.lang });
    return { markdown: md, isThread, posts: domPosts };
  }
  return { markdown: '', isThread: false, posts: [] };
}

async function handleMarkdownAction(opts, exportAsFile = false) {
  const { markdown, isThread, posts } = buildPostMarkdown(opts || {});
  if (!markdown) {
    toast(t('mdEmpty'));
    return;
  }
  if (exportAsFile) {
    const first = posts && posts[0];
    const handle = Core.cleanSegment(first?.authorHandle || opts?.tweet?.authorHandle || opts?.rewindItem?.handle || 'post');
    const id = Core.cleanSegment(first?.id || opts?.tweetId || opts?.tweet?.id || opts?.rewindItem?.id || Date.now());
    triggerFileDownload(markdown, `x-kit-${handle}-${id}.md`, 'text/markdown;charset=utf-8');
    toast(t('mdExported'));
    return;
  }
  await copyText(markdown, null, t(isThread ? 'mdThreadCopied' : 'mdCopied'));
}

function tweetIdFrom(raw) {
  return String(raw || '').match(/\/status\/(\d{5,25})/)?.[1] || '';
}

function tweetHandleFrom(raw) {
  const str = String(raw || '');
  let pathname = str;
  try {
    if (/^https?:\/\//i.test(str)) pathname = new URL(str).pathname;
  } catch (_) {}
  return pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/\d+/)?.[1] || '';
}

function contextFor(media, root) {
  const linked = media?.closest('a[href*="/status/"]');
  const quote = media?.closest('[data-testid="quoteTweet"], [data-testid="quotedTweet"], [role="link"]');
  const scope = (quote?.querySelector('a[href*="/status/"]') || quote?.getAttribute?.('data-href')) ? quote : root;
  const anchor = linked || scope?.querySelector('a[href*="/status/"] time')?.closest('a') || scope?.querySelector('a[href*="/status/"]');
  const scopeHref = scope?.getAttribute?.('data-href') || scope?.dataset?.href || '';
  const rootHref = root?.getAttribute?.('data-href') || root?.dataset?.href || '';
  const tweetId =
    tweetIdFrom(anchor?.href) ||
    tweetIdFrom(scopeHref) ||
    tweetIdFrom(rootHref) ||
    (root?.getAttribute('role') === 'dialog' ? tweetIdFrom(location.pathname) : '');
  const href = linked?.href || scopeHref || rootHref || '';
  const ownMedia = media && scope
    ? [...scope.querySelectorAll('img[src*="pbs.twimg.com/media/"], video')].filter(el => !el.closest?.('.x-avatar'))
    : [];
  const position = media ? ownMedia.indexOf(media) + 1 : 0;
  const index = Number(href.match(/\/(?:photo|video)\/(\d+)/)?.[1]) || position || undefined;
  const type = media?.tagName === 'VIDEO' ? 'video' : 'photo';
  const hint = type === 'video' ? media.poster || media.currentSrc || media.src : media?.currentSrc || media?.src;
  const direct = type === 'video' ? Core.safeMediaUrl(media?.currentSrc || media?.src, 'video') : Core.originalImage(hint);
  return { tweetId, index, type, hint, direct, scope: scope || root, root };
}

function extractTextWithEmojiAlt(el) {
  if (!el) return '';
  let out = '';
  const walk = node => {
    if (!node) return;
    if (node.nodeType === 3) {
      out += node.nodeValue || '';
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.matches?.('[class*="immersive-translate-target"]')) return;
    if (node.tagName === 'IMG') {
      const alt = node.getAttribute?.('alt');
      if (alt) out += alt;
      return;
    }
    for (const child of node.childNodes || []) walk(child);
  };
  walk(el);
  return out.replace(/\s+/g, ' ').trim();
}

function getProfileHeaderName(handleLower) {
  if (!handleLower) return '';
  if (currentRoute.pageType !== 'profile' || currentRoute.handleLower !== handleLower) return '';
  const col = document.querySelector('[data-testid="primaryColumn"]') || document;
  const header = col.querySelector('[data-testid="UserName"]');
  if (!header) return '';
  const spans = header.querySelectorAll('h1, span, a, div[dir="auto"]');
  for (const el of spans) {
    if (el.closest?.('[class*="immersive-translate-target"]')) continue;
    const text = extractTextWithEmojiAlt(el);
    if (!text || text.startsWith('@') || text.toLowerCase() === '@' + handleLower) continue;
    if (text.includes('@' + handleLower)) continue;
    return text;
  }
  const fallback = extractTextWithEmojiAlt(header).split('@')[0].trim();
  return fallback && !fallback.startsWith('@') ? fallback : '';
}

function enrichGroupMetadata(group) {
  if (!group || typeof group !== 'object') return group;
  const tweetId = String(group.tweetId || '');
  let author = group.author && group.author !== 'x' ? group.author : '';
  let name = group.name && group.name !== 'x' ? group.name : '';
  let date = group.date || '';
  let text = group.text || '';

  const isWeakName = () => !name || name === 'x' || (author && name.toLowerCase() === author.toLowerCase());

  if (tweetId) {
    const cachedList = resolver.cache.get(tweetId);
    const cached = Array.isArray(cachedList) ? cachedList.find(g => g.tweetId === tweetId) : null;
    if (cached) {
      if (!author && cached.author && cached.author !== 'x') author = cached.author;
      if (cached.name && cached.name !== 'x' && (isWeakName() || (cached.author && cached.name.toLowerCase() !== cached.author.toLowerCase()))) {
        if (isWeakName()) name = cached.name;
      }
      if (!date && cached.date) date = cached.date;
      if (!text && cached.text) text = cached.text;
    }

    const topTweet = topState.getTweetById(tweetId);
    if (topTweet) {
      if (!author && topTweet.authorHandle) author = topTweet.authorHandle;
      if (topTweet.authorName && isWeakName()) name = topTweet.authorName;
      if (!date && topTweet.createdAtIso) date = topTweet.createdAtIso;
      if (!text && topTweet.text) text = topTweet.text;
    }
  }

  if (author && isWeakName()) {
    const headerName = getProfileHeaderName(author.toLowerCase());
    if (headerName) name = headerName;
  }

  if (!date && tweetId) {
    try {
      date = new Date(Number((BigInt(tweetId) >> 22n) + 1288834974657n)).toISOString();
    } catch (_) {}
  }

  if (!author) author = group.author || 'x';
  if (!name) name = group.name || author;
  return { ...group, author, name, date, text };
}

function domGroup(context) {
  const scope = context.scope;
  const userNameLinks = scope ? [...scope.querySelectorAll('[data-testid="User-Name"] a')] : [];
  const nameLink = userNameLinks.find(a => {
    const t = extractTextWithEmojiAlt(a);
    return t && !t.startsWith('@');
  }) || userNameLinks[0] || null;
  const dataHref = scope?.getAttribute?.('data-href') || scope?.dataset?.href || context.root?.getAttribute?.('data-href') || context.root?.dataset?.href || '';
  const author =
    nameLink?.pathname?.split('/').filter(Boolean)[0] ||
    scope?.querySelector('a[href*="/status/"]')?.pathname?.split('/')[1] ||
    tweetHandleFrom(dataHref) ||
    (currentRoute.pageType === 'profile' && currentRoute.tab === 'media' && currentRoute.handle ? currentRoute.handle : '') ||
    'x';
  const rawLinkName = extractTextWithEmojiAlt(nameLink);
  const linkName = rawLinkName && !rawLinkName.startsWith('@') ? rawLinkName : '';
  const decAuthorEl = scope?.querySelector('[id$="-author"] [dir="auto"]') || scope?.querySelector('[id$="-author"]');
  const rawDecName = extractTextWithEmojiAlt(decAuthorEl).split('\n')[0].trim();
  const decName = rawDecName && !rawDecName.startsWith('@') ? rawDecName : '';
  const profileName = (!linkName && !decName && author !== 'x') ? getProfileHeaderName(author.toLowerCase()) : '';
  const timeEl = scope?.querySelector('time') || scope?.querySelector('[id$="-time"] time');
  let date = timeEl?.dateTime || timeEl?.getAttribute?.('datetime') || '';
  try {
    if (!date && context.tweetId) {
      date = new Date(Number((BigInt(context.tweetId) >> 22n) + 1288834974657n)).toISOString();
    }
  } catch (_) {}
  const media = context.type === 'photo'
    ? Core.normalizeMedia({ type: 'photo', media_url_https: context.direct }, (context.index || 1) - 1)
    : Core.normalizeMedia({ type: 'video', media_url_https: context.hint, video_info: { variants: [{ content_type: 'video/mp4', url: context.direct }] } }, (context.index || 1) - 1);
  const text =
    scope?.querySelector('[data-testid="tweetText"]')?.textContent ||
    scope?.querySelector('[id$="-text"]')?.textContent ||
    '';
  const mediaCount = scope
    ? [...scope.querySelectorAll('img[src*="pbs.twimg.com/media/"], video')].filter(el => !el.closest?.('.x-avatar')).length || 1
    : 1;
  return {
    tweetId: context.tweetId,
    author,
    name: linkName || decName || profileName || author,
    date,
    text,
    relatedIds: [],
    mediaCount,
    media: media ? [media] : [],
  };
}

async function singleDownload(media, btn) {
  await refreshSettings();
  await prepareDestination();
  const root = media.closest(MEDIA_SCOPE_SELECTOR);
  const context = contextFor(media, root);
  if (!context.tweetId) throw Core.fail('NO_TWEET_ID', t('toastOpenTweet'));
  let selection;
  const cached = resolver.cache.get(context.tweetId);
  if (cached) {
    try { selection = Core.selectMedia(cached, context); } catch (_) {}
  }
  if (!selection) {
    const topGroup = groupFromTopTweet(topState.getTweetById(context.tweetId));
    if (topGroup) {
      try { selection = Core.selectMedia([topGroup], context); } catch (_) {}
    }
  }
  if (!selection && context.type === 'photo' && context.direct) {
    const group = domGroup(context);
    selection = { group, media: group.media[0] };
  }
  if (!selection) {
    try { selection = Core.selectMedia(await resolver.resolve(context.tweetId), context); }
    catch (error) {
      if (!context.direct) throw error;
      const group = domGroup(context);
      selection = { group, media: group.media[0] };
      toast(t('toastFallbackCurrent'));
    }
  }
  if (!selection.media) throw Core.fail('NO_MEDIA', t('toastOpenTweet'));
  const group = enrichGroupMetadata(selection.group);
  const selected = selection.media;
  const variant = Core.chooseVariant(selected, settings.quality);
  const item = { group, media: selected, variant, name: Core.buildFilename(settings.filename, group, selected, variant) };
  btn.title = `${variant.quality} · ${item.name}`;
  const jobs = enqueue([item]);
  if (jobs.length) {
    const job = await jobs[0].done;
    if (job.state === 'failed') throw job.error;
    btn.dataset.state = job.state;
  }
}

async function allDownload(root, btn) {
  await refreshSettings();
  await prepareDestination();
  const context = contextFor(null, root);
  const groups = (await resolver.resolve(context.tweetId)).filter(g => g.media.length);
  let group;
  if (groups.length === 1) {
    group = groups[0];
  } else {
    group = await new Promise(resolve => {
      const { body, close } = openModal(t('dlChooseQuoteTitle'));
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        resolve(value);
        close();
      };
      for (const g of groups) {
        const label = g.tweetId === context.tweetId ? t('dlQuoteSelf') : t('dlQuoteQuote');
        const choice = makeEl('button', 'xk-choice');
        choice.type = 'button';
        choice.append(
          makeEl('span', '', `${label} · @${g.author}`),
          makeEl('small', '', t('dlMediaCount', { count: g.media.length }))
        );
        choice.addEventListener('click', () => finish(g));
        body.appendChild(choice);
      }
      const mo = new MutationObserver(() => {
        if (!body.isConnected) {
          mo.disconnect();
          if (!settled) { settled = true; resolve(null); }
        }
      });
      mo.observe(shadow, { childList: true, subtree: true });
    });
  }
  if (!group) return;
  const jobs = enqueue(tasksFor(group), settings.zip);
  const settled = await Promise.all(jobs.map(j => j.done));
  btn.dataset.state = settled.length && settled.every(j => j.state === 'succeeded') ? 'succeeded' : 'idle';
  const failed = settled.find(j => j.state === 'failed');
  if (failed) throw failed.error;
}

function guarded(btn, fn) {
  return async e => {
    e.preventDefault();
    e.stopPropagation();
    if (btn.disabled) return;
    btn.disabled = true;
    btn.dataset.state = 'running';
    try {
      await fn();
    } catch (error) {
      btn.dataset.state = 'failed';
      btn.title = error?.message || 'Error';
      toast(error?.message || 'Error');
    } finally {
      btn.disabled = false;
      if (btn.dataset.state === 'running') btn.dataset.state = 'idle';
    }
  };
}

function ensureActionCluster(actionGroup, root) {
  if (!actionGroup) return root;
  let cluster = [...actionGroup.children].find(el => el.classList?.contains('xkit-action-cluster'));
  if (!cluster) {
    cluster = makeEl('div', 'xkit-action-cluster');
    actionGroup.appendChild(cluster);
  }
  return cluster;
}

function pruneEmptyActionClusters() {
  for (const cluster of document.querySelectorAll('.xkit-action-cluster')) {
    if (!cluster.children.length) cluster.remove();
  }
}

function removeMediaButtons() {
  for (const btn of activeMediaButtons) btn.remove();
  activeMediaButtons.clear();
  for (const el of document.querySelectorAll('.xmd-plus-download, .xmd-plus-all')) el.remove();
  pruneEmptyActionClusters();
}

function removeMarkdownButtons() {
  for (const btn of activeMdButtons) btn.remove();
  activeMdButtons.clear();
  for (const el of document.querySelectorAll('.xmd-plus-md')) el.remove();
  pruneEmptyActionClusters();
}

function refreshMediaButtonTitles() {
  for (const btn of activeMediaButtons) {
    if (!btn.isConnected) continue;
    if (btn.classList.contains('xmd-plus-all')) {
      btn.title = t('dlAllTitle');
      btn.setAttribute('aria-label', btn.title);
    } else if (btn.xmdMedia) {
      btn.title = btn.xmdMedia.tagName === 'VIDEO' ? t('dlSingleTitleVideo') : t('dlSingleTitlePhoto');
      btn.setAttribute('aria-label', btn.title);
    }
  }
  for (const btn of activeMdButtons) {
    if (!btn.isConnected) continue;
    btn.title = t('mdBtnTitle');
    btn.setAttribute('aria-label', btn.title);
  }
}

function collectMediaScopes() {
  if (fullMediaScanNeeded) {
    fullMediaScanNeeded = false;
    dirtyMediaRoots.clear();
    return {
      fullScan: true,
      scopes: document.querySelectorAll(MEDIA_SCOPE_SELECTOR),
      standaloneTimes: [],
    };
  }
  const scopes = new Set();
  const standaloneTimes = [];
  for (const node of dirtyMediaRoots) {
    if (!node || !node.isConnected) continue;
    if (node.matches?.(MEDIA_SCOPE_SELECTOR)) {
      scopes.add(node);
      continue;
    }
    const parentScope = node.closest?.(MEDIA_SCOPE_SELECTOR);
    if (parentScope) {
      scopes.add(parentScope);
      continue;
    }
    let foundScope = false;
    if (node.querySelectorAll) {
      for (const found of node.querySelectorAll(MEDIA_SCOPE_SELECTOR)) {
        scopes.add(found);
        foundScope = true;
      }
    }
    if (prefs.enhance.exactDate && !foundScope && (node.matches?.(TIME_SELECTOR) || node.querySelector?.(TIME_SELECTOR))) {
      standaloneTimes.push(node);
    }
  }
  dirtyMediaRoots.clear();
  return { fullScan: false, scopes, standaloneTimes };
}

function scanMediaButtons() {
  scanTimer = null;
  if (!prefs.modules.media) removeMediaButtons();
  if (!prefs.modules.markdown) removeMarkdownButtons();
  if (!prefs.enhance.exactDate) removeExactDates();
  if (!prefs.modules.media && !prefs.modules.markdown && !prefs.focus.hideAds && !prefs.enhance.exactDate) {
    dirtyMediaRoots.clear();
    return;
  }

  const { fullScan, scopes, standaloneTimes } = collectMediaScopes();
  if (prefs.enhance.exactDate) {
    if (fullScan) {
      applyExactDatesInScope(document);
    } else {
      for (const node of standaloneTimes) applyExactDatesInScope(node);
    }
  }
  for (const root of scopes) {
    if (isInsideOwnNode(root)) continue;
    if (prefs.enhance.exactDate && !fullScan) {
      applyExactDatesInScope(root);
    }
    if (isPromotedPost(root)) {
      if (prefs.focus.hideAds && root.getAttribute?.('data-xkit-ad') !== '1') {
        root.setAttribute('data-xkit-ad', '1');
      }
      continue;
    }
    const actionGroup = (prefs.modules.media || prefs.modules.markdown)
      ? [...root.querySelectorAll('[role="group"]')].filter(g => g.closest(MEDIA_SCOPE_SELECTOR) === root).pop()
      : null;

    if (prefs.modules.media) {
      const mediaList = [...root.querySelectorAll('img[src*="pbs.twimg.com/media/"], video')].filter(el => !el.closest?.('.x-avatar'));
      let hasOwnMedia = false;
      for (const media of mediaList) {
        if (media.closest(MEDIA_SCOPE_SELECTOR) !== root) continue;
        hasOwnMedia = true;
        if (mediaBindings.get(media)?.isConnected) continue;
        const host = media.closest('[data-testid="tweetPhoto"], [data-testid="videoPlayer"]') || media.parentElement;
        if (!host) continue;
        if (!positionedHosts.has(host)) {
          positionedHosts.add(host);
          if (window.getComputedStyle(host).position === 'static') host.style.position = 'relative';
        }
        host.classList.add('xmd-plus-host');
        const btn = makeEl('button', 'xmd-plus-download');
        btn.type = 'button';
        setIcon(btn, 'DOWNLOAD');
        btn.title = media.tagName === 'VIDEO' ? t('dlSingleTitleVideo') : t('dlSingleTitlePhoto');
        btn.setAttribute('aria-label', btn.title);
        btn.addEventListener('click', guarded(btn, () => singleDownload(media, btn)), true);
        for (const ev of ['pointerdown', 'mousedown', 'mouseup']) {
          btn.addEventListener(ev, e => e.stopPropagation(), true);
        }
        btn.xmdMedia = media;
        host.appendChild(btn);
        mediaBindings.set(media, btn);
        activeMediaButtons.add(btn);
      }
      const hasAllBtn = [...root.querySelectorAll('.xmd-plus-all')].some(b => b.closest(MEDIA_SCOPE_SELECTOR) === root);
      if (hasOwnMedia && !hasAllBtn) {
        const btn = makeEl('button', 'xmd-plus-all');
        btn.type = 'button';
        setIcon(btn, 'DOWNLOAD');
        btn.title = t('dlAllTitle');
        btn.setAttribute('aria-label', btn.title);
        btn.addEventListener('click', guarded(btn, () => allDownload(root, btn)), true);
        for (const ev of ['pointerdown', 'mousedown', 'mouseup']) {
          btn.addEventListener(ev, e => e.stopPropagation(), true);
        }
        const host = ensureActionCluster(actionGroup, root);
        const existingMd = [...host.children].find(el => el.classList?.contains('xmd-plus-md'));
        if (existingMd) host.insertBefore(btn, existingMd);
        else host.appendChild(btn);
        activeMediaButtons.add(btn);
      }
    }

    if (prefs.modules.markdown) {
      const hasMdBtn = [...root.querySelectorAll('.xmd-plus-md')].some(b => b.closest(MEDIA_SCOPE_SELECTOR) === root);
      if (!hasMdBtn && (root.matches?.('article[data-testid="tweet"], div[role="article"][data-href]') || actionGroup)) {
        const mdBtn = makeEl('button', 'xmd-plus-md');
        mdBtn.type = 'button';
        setIcon(mdBtn, 'MARKDOWN');
        mdBtn.title = t('mdBtnTitle');
        mdBtn.setAttribute('aria-label', mdBtn.title);
        mdBtn.addEventListener('click', e => {
          e.preventDefault();
          e.stopPropagation();
          const ctx = contextFor(null, root);
          void handleMarkdownAction({ tweetId: ctx.tweetId, root }, Boolean(e.shiftKey));
        }, true);
        for (const ev of ['pointerdown', 'mousedown', 'mouseup']) {
          mdBtn.addEventListener(ev, e => e.stopPropagation(), true);
        }
        const host = ensureActionCluster(actionGroup, root);
        host.appendChild(mdBtn);
        activeMdButtons.add(mdBtn);
      }
    }
  }
  for (const btn of activeMediaButtons) {
    if (!btn.isConnected || (btn.xmdMedia && !btn.xmdMedia.isConnected)) {
      btn.remove();
      activeMediaButtons.delete(btn);
    }
  }
  for (const btn of activeMdButtons) {
    if (!btn.isConnected) {
      btn.remove();
      activeMdButtons.delete(btn);
    }
  }
  pruneEmptyActionClusters();
}

function scheduleMediaScan() {
  if (!scanTimer) scanTimer = setTimeout(scanMediaButtons, 120);
}

function sanitizeHistoryCsvCell(value, neutralizeFormula) {
  let str = value === null || value === undefined ? '' : String(value);
  if (neutralizeFormula && /^[\s\u00a0\x0b\x0c]*[=+\-@\t\r]/.test(str)) str = "'" + str;
  str = str.replace(/\r\n|\r|\n/g, ' ');
  if (neutralizeFormula && /^[\s\u00a0\x0b\x0c]*[=+\-@\t\r]/.test(str)) str = "'" + str;
  return /[",\n\r]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
}

function exportHistory(format = 'md') {
  const fmt = format === 'csv' || format === 'json' ? format : 'md';
  if (fmt === 'json') {
    triggerFileDownload(JSON.stringify(history, null, 2), 'x-kit-downloads.json', 'application/json;charset=utf-8');
    return;
  }
  if (fmt === 'csv') {
    const header = i18n.lang === 'zh'
      ? '推文ID,作者,昵称,文件名,类型,大小(字节),存储方式,保存路径,压缩包,时间,链接'
      : 'TweetID,Author,AuthorName,Filename,Type,SizeBytes,Storage,SavedPath,Archive,Time,URL';
    const lines = [header];
    for (const h of history) {
      const safeUrl = safeHttpsUrl(h.tweetUrl || tweetUrlFor(h.author, h.tweetId));
      const row = [
        h.tweetId || '',
        h.author ? '@' + String(h.author).replace(/^@/, '') : '',
        h.authorName || '',
        h.name || '',
        h.fileType || '',
        Number(h.size) || 0,
        h.storage || 'browser',
        h.savedPath || '',
        h.archive || '',
        h.time || '',
        safeUrl,
      ].map((cell, idx) => sanitizeHistoryCsvCell(cell, idx !== 5));
      lines.push(row.join(','));
    }
    triggerFileDownload('\uFEFF' + lines.join('\r\n'), 'x-kit-downloads.csv', 'text/csv;charset=utf-8');
    return;
  }
  const clean = raw => String(raw || '').replace(/[\r\n\[\]`]/g, '_');
  const lines = history.map(
    h => `- [${clean(h.tweetId || '')}](${safeHttpsUrl(h.tweetUrl || tweetUrlFor(h.author, h.tweetId)) || 'https://x.com'}) · ${clean(h.name || '')}${h.archive ? ' · ZIP: ' + clean(h.archive) : ''} · ${clean(h.time || '')}`
  );
  triggerFileDownload('# X Kit Download History\n\n' + lines.join('\n'), 'x-kit-downloads.md', 'text/markdown;charset=utf-8');
}

/* ==================== SHADOW DOM DRAWER, MODALS & TOAST ==================== */
function injectPageCss() {
  if (document.getElementById(PAGE_CSS_ID) || !document.head) return;
  const style = document.createElement('style');
  style.id = PAGE_CSS_ID;
  style.textContent = PAGE_STYLE;
  document.head.appendChild(style);
}

function mountShell() {
  if (shadow) return;
  injectPageCss();
  const parent = document.body || document.documentElement;
  if (!parent) return;

  uiHost = document.getElementById(HOST_ID) || document.createElement('div');
  uiHost.id = HOST_ID;
  if (!uiHost.parentElement) parent.appendChild(uiHost);
  shadow = uiHost.shadowRoot || uiHost.attachShadow({ mode: 'open' });
  clearChildren(shadow);

  const styleEl = document.createElement('style');
  styleEl.textContent = SHADOW_STYLE;
  shadow.appendChild(styleEl);

  drawerEl = makeEl('aside', 'xk-drawer');
  drawerEl.setAttribute('role', 'dialog');
  drawerEl.setAttribute('aria-modal', 'false');
  drawerEl.setAttribute('aria-label', t('brandName'));

  // Header
  const header = makeEl('header', 'xk-header');
  const brand = makeEl('div', 'xk-brand');
  const logo = makeIcon('BRAND', 'xk-brand-logo');
  const meta = makeEl('div', 'xk-brand-meta');
  headerTitleEl = makeEl('h2', 'xk-brand-title', t('brandName'));
  headerSubEl = makeEl('p', 'xk-brand-sub', '');
  meta.append(headerTitleEl, headerSubEl);
  brand.append(logo, meta);

  const hActions = makeEl('div', 'xk-header-actions');
  const closeBtn = makeBtn('xk-icon-btn is-muted', '', () => closeDrawer(), 'CLOSE');
  closeBtn.title = t('close');
  closeBtn.setAttribute('aria-label', t('close'));
  closeBtn.dataset.xkClose = '1';
  hActions.appendChild(closeBtn);
  header.append(brand, hActions);
  drawerEl.appendChild(header);

  // Tabs
  tabsEl = makeEl('div', 'xk-tabs');
  tabsEl.setAttribute('role', 'tablist');
  for (const id of ['top', 'rewind', 'downloads', 'settings']) {
    const btn = makeEl('button', 'xk-tab');
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.dataset.tab = id;
    const labelSpan = makeEl('span', 'xk-tab-label');
    const countSpan = makeEl('span', 'xk-tab-count');
    countSpan.hidden = true;
    btn.append(labelSpan, countSpan);
    btn.addEventListener('click', () => selectTab(id));
    tabButtons[id] = btn;
    tabCounts[id] = countSpan;
    tabsEl.appendChild(btn);

    const pane = makeEl('section', 'xk-pane');
    pane.id = 'xk-pane-' + id;
    pane.setAttribute('role', 'tabpanel');
    pane.hidden = true;
    panes[id] = pane;
  }
  drawerEl.appendChild(tabsEl);
  for (const id of ['top', 'rewind', 'downloads', 'settings']) drawerEl.appendChild(panes[id]);
  shadow.appendChild(drawerEl);

  toastNode = makeEl('div', 'xk-toast');
  toastNode.hidden = true;
  toastNode.setAttribute('role', 'status');
  toastNode.setAttribute('aria-live', 'polite');
  shadow.appendChild(toastNode);

  // Keep key events inside Shadow DOM isolated from X's global keyboard shortcuts.
  for (const ev of ['keydown', 'keyup', 'keypress']) {
    shadow.addEventListener(ev, e => {
      if (ev === 'keydown' && e.key === 'Escape') {
        e.preventDefault();
        if (modalNode) {
          const closer = modalNode._close;
          if (typeof closer === 'function') closer();
        } else if (drawerOpen) {
          closeDrawer();
        }
      }
      e.stopPropagation();
    });
  }

  syncTheme();
  updateTabLabels();
  updateTabCounts();
}

function toast(text) {
  mountShell();
  if (!toastNode) return;
  toastNode.textContent = String(text || '');
  toastNode.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastNode.hidden = true; }, 4500);
}

function openModal(title) {
  mountShell();
  if (modalNode && typeof modalNode._close === 'function') modalNode._close();
  const previous = shadow.activeElement || document.activeElement;
  const overlay = makeEl('div', 'xk-modal-overlay');
  const modal = makeEl('div', 'xk-modal');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);

  const head = makeEl('div', 'xk-modal-head');
  const close = () => {
    overlay.remove();
    if (modalNode === overlay) modalNode = null;
    try { previous?.focus?.(); } catch (_) {}
  };
  overlay._close = close;
  const invokeClose = () => {
    if (typeof overlay._close === 'function') overlay._close();
    else close();
  };
  head.appendChild(makeEl('h3', 'xk-modal-title', title));
  const closeBtn = makeBtn('xk-icon-btn is-muted', '', invokeClose, 'CLOSE');
  closeBtn.title = t('close');
  closeBtn.setAttribute('aria-label', t('close'));
  head.appendChild(closeBtn);

  const body = makeEl('div', 'xk-modal-body');
  const actions = makeEl('div', 'xk-modal-actions');
  modal.append(head, body, actions);
  overlay.appendChild(modal);
  shadow.appendChild(overlay);
  modalNode = overlay;

  overlay.addEventListener('click', e => { if (e.target === overlay) invokeClose(); });
  overlay.addEventListener('keydown', e => {
    if (e.key === 'Tab') {
      const nodes = [...modal.querySelectorAll('button, input, select, textarea, a[href]')].filter(n => !n.disabled);
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && shadow.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && shadow.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
  });
  queueMicrotask(() => closeBtn.focus());
  return { modal, body, actions, close };
}

async function copyText(text, button, customToast) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {}
  if (!ok) {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(area);
      area.select();
      ok = document.execCommand('copy');
      area.remove();
    } catch (_) {
      ok = false;
    }
  }
  if (button) button.textContent = t(ok ? 'copied' : 'copyFailed');
  toast(ok ? (customToast || t('copied')) : t('copyFailed'));
  return ok;
}

function showLocationModal(entry) {
  const isJob = Boolean(entry && typeof entry === 'object' && Object.prototype.hasOwnProperty.call(entry, 'state'));
  const val = isJob ? (entry.value || {}) : entry || {};
  let fullPath = val.requestedPath || val.savedPath || val.filename || '';
  if (!fullPath && !val.storage && typeof val.name === 'string' && /[\\/]/.test(val.name)) {
    fullPath = val.name;
  }
  const storage = val.storage || (fullPath && /^[a-zA-Z]:[\\/]/.test(fullPath) ? 'folder' : 'browser');
  const actualName = pathBasename(val.actualName || val.archive || val.name || fullPath);

  let previewObjectUrl = null;
  const { modal, body, actions, close } = openModal(t('dlLocationTitle'));
  const overlay = modal.parentElement;
  const originalClose = overlay._close;
  overlay._close = () => {
    if (previewObjectUrl) {
      try { URL.revokeObjectURL(previewObjectUrl); } catch (_) {}
      previewObjectUrl = null;
    }
    if (typeof originalClose === 'function') originalClose();
  };

  if (!fullPath && !actualName) {
    body.appendChild(makeEl('p', 'xk-help', t('dlLocationRelativeDesc')));
    actions.appendChild(makeBtn('xk-btn-outline', t('close'), overlay._close));
    return;
  }

  const isFolder = storage === 'folder';
  body.appendChild(makeEl('p', 'xk-help', t(isFolder ? 'dlLocationFolderDesc' : 'dlLocationRelativeDesc')));

  let statusEl = null;
  let previewBtn = null;
  const previewWrap = makeEl('div', 'xk-preview-wrap');
  previewWrap.hidden = true;

  if (isFolder) {
    statusEl = makeEl('span', 'xk-disk-wait', t('dlFileChecking'));
    body.appendChild(statusEl);
  }

  const pathBox = makeEl('textarea', 'xk-path');
  pathBox.readOnly = true;
  pathBox.rows = 2;
  pathBox.spellcheck = false;
  pathBox.value = fullPath || actualName;
  body.appendChild(pathBox);

  const validDest = isFolder && fullPath ? Core.parseDestination(fullPath) : { ok: false };
  const explorerCmd = isFolder && validDest.ok && validDest.absolute
    ? FsAccess.buildExplorerCommand(validDest.value)
    : '';
  if (isFolder && explorerCmd) {
    const cmdBox = makeEl('code', 'xk-cmd-box', explorerCmd);
    body.appendChild(cmdBox);
    body.appendChild(makeEl('p', 'xk-help', t('dlExplorerHint')));
  } else if (isFolder) {
    body.appendChild(makeEl('p', 'xk-help', t('dlExplorerUnavailable')));
  } else {
    body.appendChild(makeEl('p', 'xk-help', t('dlOpenEdgeHint')));
  }

  body.appendChild(previewWrap);

  const copyPathBtn = makeBtn('xk-btn-solid', t('dlCopyPath'), () => { void copyText(pathBox.value, copyPathBtn); }, 'COPY');
  const editLabel = isFolder
    ? t('dlChangeLocation')
    : (settings.downloadDir ? t('dlEditSubfolder') : t('dlSetSubfolder'));
  const editBtn = makeBtn('xk-btn-outline', editLabel, () => {
    overlay._close();
    selectTab('settings');
  });

  if (isFolder && explorerCmd) {
    const copyCmdBtn = makeBtn('xk-btn-outline', t('dlCopyExplorerCmd'), () => {
      void copyText(explorerCmd, copyCmdBtn);
    }, 'COPY');
    actions.append(copyCmdBtn);
  }

  if (isFolder) {
    previewBtn = makeBtn('xk-btn-outline', t('dlPreviewLocal'), () => {}, 'PREVIEW');
    previewBtn.hidden = true;
    actions.appendChild(previewBtn);
  }

  actions.append(editBtn, copyPathBtn, makeBtn('xk-btn-outline', t('close'), overlay._close));
  queueMicrotask(() => { pathBox.focus(); pathBox.select(); });

  if (isFolder && statusEl) {
    const fullPathDir = fullPath && /^[a-zA-Z]:[\\/]/.test(fullPath) ? fullPath.replace(/[\\/][^\\/]+$/, '') : '';
    const dirToInspect = fullPathDir || settings.downloadDir || '';
    void FsAccess.inspectFile(dirToInspect, actualName).then(res => {
      if (!overlay.isConnected) return;
      if (res && res.exists && res.file) {
        const sizeLabel = formatBytes(res.size);
        statusEl.className = 'xk-disk-ok';
        statusEl.textContent = sizeLabel ? `${t('dlFileExists')} · ${sizeLabel}` : t('dlFileExists');
        if (previewBtn) {
          previewBtn.hidden = false;
          previewBtn.addEventListener('click', () => {
            if (!previewWrap.hidden) {
              previewWrap.hidden = true;
              clearChildren(previewWrap);
              if (previewObjectUrl) {
                try { URL.revokeObjectURL(previewObjectUrl); } catch (_) {}
                previewObjectUrl = null;
              }
              return;
            }
            clearChildren(previewWrap);
            const mime = String(res.type || '').toLowerCase();
            const lowerName = String(actualName || '').toLowerCase();
            const isImg = mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif)$/.test(lowerName);
            const isVid = mime.startsWith('video/') || /\.(mp4|webm|mov)$/.test(lowerName);
            if (!isImg && !isVid) {
              previewWrap.appendChild(makeEl('p', 'xk-help', t('dlPreviewUnsupported')));
              previewWrap.hidden = false;
              return;
            }
            if (previewObjectUrl) {
              try { URL.revokeObjectURL(previewObjectUrl); } catch (_) {}
            }
            previewObjectUrl = URL.createObjectURL(res.file);
            if (isImg) {
              const img = document.createElement('img');
              img.className = 'xk-preview-media';
              img.src = previewObjectUrl;
              img.alt = actualName;
              previewWrap.appendChild(img);
            } else {
              const vid = document.createElement('video');
              vid.className = 'xk-preview-media';
              vid.src = previewObjectUrl;
              vid.controls = true;
              vid.playsInline = true;
              previewWrap.appendChild(vid);
            }
            previewWrap.hidden = false;
          });
        }
      } else if (res && (res.reason === 'no_permission' || res.reason === 'mismatch' || res.reason === 'unsupported')) {
        statusEl.className = 'xk-disk-wait';
        statusEl.textContent = t('dlFileNoPerm');
      } else {
        statusEl.className = 'xk-disk-miss';
        statusEl.textContent = t('dlFileMissing');
      }
    }).catch(() => {
      if (!overlay.isConnected) return;
      statusEl.className = 'xk-disk-miss';
      statusEl.textContent = t('dlFileMissing');
    });
  }
}

function smartDefaultTab() {
  if (prefs.modules.top && isTopRankingRoute()) {
    return 'top';
  }
  if (prefs.modules.rewind && isHomePath(location.pathname)) {
    return 'rewind';
  }
  const pref = prefs.lastTab;
  if (pref === 'top' && prefs.modules.top) return 'top';
  if (pref === 'rewind' && prefs.modules.rewind) return 'rewind';
  if (pref === 'downloads' && prefs.modules.media) return 'downloads';
  if (prefs.modules.top) return 'top';
  if (prefs.modules.rewind) return 'rewind';
  if (prefs.modules.media) return 'downloads';
  return 'settings';
}

function isTabEnabled(id) {
  if (id === 'settings') return true;
  return Boolean(prefs.modules[id === 'downloads' ? 'media' : id]);
}

function updateTabLabels() {
  if (!tabsEl) return;
  const labels = {
    top: t('tabTop'),
    rewind: t('tabRewind'),
    downloads: t('tabDownloads'),
    settings: t('tabSettings'),
  };
  let visibleCount = 0;
  for (const id of ['top', 'rewind', 'downloads', 'settings']) {
    const btn = tabButtons[id];
    const enabled = isTabEnabled(id);
    btn.hidden = !enabled;
    if (enabled) visibleCount += 1;
    const labelSpan = btn.querySelector('.xk-tab-label');
    if (labelSpan) labelSpan.textContent = labels[id];
    const isSel = id === activeTab;
    btn.classList.toggle('is-active', isSel);
    btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
    btn.setAttribute('tabindex', isSel ? '0' : '-1');
    panes[id].hidden = !isSel;
  }
  tabsEl.style.gridTemplateColumns = `repeat(${Math.max(1, visibleCount)}, minmax(0, 1fr))`;
  const closeBtn = drawerEl?.querySelector('[data-xk-close]');
  if (closeBtn) {
    closeBtn.title = t('close');
    closeBtn.setAttribute('aria-label', t('close'));
  }
  if (headerTitleEl) headerTitleEl.textContent = t('brandName');
}

function updateTabCounts() {
  if (!tabsEl) return;
  const topN = currentTopCacheKey() ? topState.getAuthorTweetCount(currentTopCacheKey()) : 0;
  const rewN = rewindMap.size;
  const dlN = getActiveDownloadCount();
  const map = { top: topN, rewind: rewN, downloads: dlN, settings: 0 };
  for (const id of ['top', 'rewind', 'downloads', 'settings']) {
    const el = tabCounts[id];
    const n = map[id];
    if (n > 0) {
      el.textContent = n > 999 ? '999+' : String(n);
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }
}

function updateHeaderMeta() {
  if (!headerSubEl) return;
  if (activeTab === 'top') {
    if (isLikesRoute()) {
      headerSubEl.textContent = t('toastLikesUnsupported');
    } else if (currentRoute.pageType === 'bookmarks') {
      const count = topState.getAuthorTweetCount(currentTopCacheKey());
      headerSubEl.textContent = `${t('bmTitle')} · ${t('bmCaptured', { count })}`;
    } else if (currentRoute.handle) {
      const count = topState.getAuthorTweetCount(currentRoute.handle);
      headerSubEl.textContent = `@${currentRoute.handle} · ${t('topCaptured', { count })}`;
    } else {
      headerSubEl.textContent = t('topStatusIdle');
    }
  } else if (activeTab === 'rewind') {
    headerSubEl.textContent = `${rewindMap.size} · ${t('rewindTitle')}`;
  } else if (activeTab === 'downloads') {
    const count = st => queue.jobs.filter(j => j.state === st).length;
    headerSubEl.textContent = t('dlSummary', {
      active: count('waiting') + count('running') + count('retrying'),
      done: count('succeeded'),
      failed: count('failed'),
    });
  } else {
    headerSubEl.textContent = 'v1.2.1';
  }
}

function renderActiveTab() {
  if (activeTab === 'top') renderTopPane();
  else if (activeTab === 'rewind') renderRewindPane();
  else if (activeTab === 'downloads') renderDownloadsPane();
  else renderSettingsPane();
}

function selectTab(id) {
  mountShell();
  const target = isTabEnabled(id) ? id : 'settings';
  activeTab = target;
  prefs.lastTab = target;
  persistPrefs();
  updateTabLabels();
  updateHeaderMeta();
  if (target === 'top' && prefs.modules.top && isLikesRoute()) {
    toastLikesUnsupported();
  } else if (target === 'top' && prefs.modules.top && currentTopCacheKey()) {
    topState.runDomFallbackScan();
  }
  if (target === 'rewind') void initRewindStore();
  renderActiveTab();
  updateProfileTopAnchor();
}

function openDrawer(tabId) {
  mountShell();
  syncTheme();
  drawerOpen = true;
  drawerEl.classList.add('open');
  selectTab(tabId || smartDefaultTab());
  updateNavAnchor();
  updateProfileTopAnchor();
}

function closeDrawer() {
  if (!drawerEl) return;
  drawerOpen = false;
  drawerEl.classList.remove('open');
  updateNavAnchor();
  updateProfileTopAnchor();
}

/* ==================== MEDIA GRID HELPER ==================== */
function renderMediaGrid(items, isVideoFn) {
  const valid = (items || []).slice(0, 4).filter(m => safeHttpsUrl(m.thumb || m.url));
  if (!valid.length) return null;
  const grid = makeEl('div', 'xk-media n' + valid.length);
  for (const m of valid) {
    const tile = makeEl('div', 'xk-media-tile');
    const img = document.createElement('img');
    img.src = safeHttpsUrl(m.thumb || m.url);
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    tile.appendChild(img);
    if (isVideoFn(m)) {
      tile.appendChild(makeIcon('PLAY', 'xk-play'));
    }
    grid.appendChild(tile);
  }
  return grid;
}

/* ==================== TAB 1: TOP POSTS ==================== */
const topSortOptions = () => [
  ['heat', t('topSortHeat')],
  ['likes', t('topSortLikes')],
  ['views', t('topSortViews')],
  ['retweets', t('topSortRetweets')],
  ['bookmarks', t('topSortBookmarks')],
  ['replies', t('topSortReplies')],
  ['engagementRate', t('topSortEngagement')],
  ['newest', t('topSortNewest')],
];

const topTimeOptions = () => [
  ['all', t('topTimeAll')],
  ['7d', t('topTime7d')],
  ['30d', t('topTime30d')],
  ['90d', t('topTime90d')],
  ['1y', t('topTime1y')],
];

const topFilterOptions = () => [
  ['all', t('topFilterAll')],
  ['media', t('topFilterMedia')],
  ['photo', t('topFilterPhotos')],
  ['video', t('topFilterVideos')],
  ['article', t('topFilterArticles')],
];

const topCapOptions = () => [
  [100, t('topScanCap100')],
  [300, t('topScanCap300')],
  [800, t('topScanCap800')],
  [2000, t('topScanCap2000')],
  [0, t('topScanCapAll')],
];

function formatTopStatusInfo(st, totalCount) {
  let cls = 'xk-status-bar';
  let text = t('topStatusIdle');
  if (st.status === 'scanning') {
    const cap = Number.isFinite(st.targetCount) ? ' / ' + st.targetCount : '';
    const rate = st.tweetsPerSec > 0 ? ` · ${st.tweetsPerSec}/s` : '';
    text = `${t('topStatusScanning')} ${totalCount}${cap}${rate}`;
  } else if (st.status === 'paused') {
    cls += ' is-warn';
    text = t('topStatusPaused');
  } else if (st.status === 'rate_limited') {
    cls += ' is-warn';
    text = t('topStatusRateLimited');
  } else if (st.status === 'completed') {
    cls += ' is-ok';
    text = st.reason === 'timeline_end' ? t('topStatusEnd') : t('topStatusTargetReached');
  } else if (currentRoute.pageType === 'bookmarks') {
    text = t('bmStatusHint');
  } else if (currentRoute.tab === 'search') {
    text = t('topStatusSearchMode');
  }
  return {
    cls,
    text,
    showArchiveLink:
      currentRoute.pageType !== 'bookmarks' &&
      st.status === 'completed' &&
      st.reason === 'timeline_end',
  };
}

function openBatchDownloadModal() {
  const mediaPosts = topState.getCurrentFiltered().filter(tw => Array.isArray(tw.media) && tw.media.length > 0);
  if (!mediaPosts.length) {
    toast(t('topBatchNone'));
    return;
  }
  const capped = mediaPosts.slice(0, MAX_BATCH_POSTS);
  const options = [];
  for (const n of [5, 10, 20]) {
    if (n <= capped.length) options.push(n);
  }
  if (!options.includes(capped.length)) options.push(capped.length);
  let selectedCount = options[0];

  const { body, actions, close } = openModal(t('topBatchTitle'));
  const summary = makeEl('div', 'xk-batch-summary');
  const summaryMain = makeEl('div', '', '');
  const summaryCap = makeEl('p', 'xk-help', t('topBatchCap', { count: MAX_BATCH_POSTS }));
  summary.append(summaryMain, summaryCap);

  const grid = makeEl('div', 'xk-batch-grid');
  const choiceBtns = [];
  const confirmBtn = makeBtn('xk-btn-solid', ' ', async () => {
    const batch = capped.slice(0, selectedCount);
    close();
    await refreshSettings();
    try {
      await prepareDestination();
    } catch (err) {
      toast(err?.message || t('toastBadFolder'));
      return;
    }
    let queuedFiles = 0;
    let queuedPosts = 0;
    let skippedFiles = 0;
    let failedPosts = 0;
    let lastErrorMsg = '';
    for (const tw of batch) {
      let group = null;
      const cached = resolver.cache.get(tw.id);
      if (Array.isArray(cached)) {
        group = cached.find(g => g.tweetId === tw.id && g.media.length) || null;
      }
      if (!group) group = groupFromTopTweet(tw);
      if (!group) {
        try {
          const resolved = await resolver.resolve(tw.id);
          group = resolved.find(g => g.tweetId === tw.id && g.media.length) || resolved.find(g => g.media.length) || null;
        } catch (err) {
          failedPosts += 1;
          lastErrorMsg = err?.message || lastErrorMsg;
          continue;
        }
      }
      if (group && group.media.length) {
        try {
          const tasks = tasksFor(enrichGroupMetadata(group));
          const jobs = enqueue(tasks, settings.zip);
          if (jobs.length > 0) {
            queuedPosts += 1;
            queuedFiles += settings.zip && tasks.length > 1 ? tasks.length : jobs.length;
          } else if (tasks.length > 0) {
            skippedFiles += tasks.length;
          }
        } catch (err) {
          failedPosts += 1;
          lastErrorMsg = err?.message || lastErrorMsg;
        }
      } else {
        failedPosts += 1;
      }
    }
    if (queuedFiles > 0) {
      toast(t('topBatchStarted', { posts: queuedPosts, files: queuedFiles }));
    } else if (skippedFiles > 0) {
      toast(t('toastDupSkip', { count: skippedFiles }));
    } else if (failedPosts > 0 && lastErrorMsg) {
      toast(lastErrorMsg);
    } else {
      toast(t('topBatchNone'));
    }
  }, 'BATCH');

  function updateBatchSelection() {
    const slice = capped.slice(0, selectedCount);
    const fileCount = slice.reduce((sum, tw) => sum + (Array.isArray(tw.media) ? tw.media.length : 0), 0);
    summaryMain.textContent = `${selectedCount} / ${mediaPosts.length} · ${t('dlMediaCount', { count: fileCount })}`;
    confirmBtn.lastChild.textContent = t('topBatchConfirm', { files: fileCount });
    for (const { count, btn } of choiceBtns) {
      const active = count === selectedCount;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-active', active);
    }
  }

  for (const n of options) {
    const fileCount = capped.slice(0, n).reduce((sum, tw) => sum + (Array.isArray(tw.media) ? tw.media.length : 0), 0);
    const btn = makeEl('button', 'xk-choice');
    btn.type = 'button';
    btn.append(
      makeEl('span', '', String(n)),
      makeEl('small', '', t('dlMediaCount', { count: fileCount }))
    );
    btn.addEventListener('click', () => {
      selectedCount = n;
      updateBatchSelection();
    });
    choiceBtns.push({ count: n, btn });
    grid.appendChild(btn);
  }

  body.append(summary, grid);
  actions.append(makeBtn('xk-btn-outline', t('cancel'), close), confirmBtn);
  updateBatchSelection();
}

function updateTopStatusBarOnly() {
  const pane = panes.top;
  if (!pane) return;
  const statusBar = pane.querySelector('.xk-status-bar');
  if (!statusBar) return;
  const st = topState.getScanState();
  const isBookmarks = currentRoute.pageType === 'bookmarks';
  const onSupported = isTopRankingRoute();
  const totalCount = onSupported && currentTopCacheKey() ? topState.getAuthorTweetCount(currentTopCacheKey()) : 0;
  const filteredCount = topState.getCurrentFiltered().length;
  const info = formatTopStatusInfo(st, totalCount);
  statusBar.className = info.cls;
  const textEl = statusBar.querySelector('[data-xk-role="top-status-text"]');
  if (textEl && textEl.textContent !== info.text) textEl.textContent = info.text;
  const countEl = statusBar.querySelector('[data-xk-role="top-status-count"]');
  const nextCount = `${filteredCount} / ${totalCount}`;
  if (countEl && countEl.textContent !== nextCount) countEl.textContent = nextCount;
}

function renderTopPane() {
  const pane = panes.top;
  if (!pane) return;
  lastTopFullRenderAt = Date.now();
  if (isLikesRoute()) {
    clearChildren(pane);
    lastTopToolbarKey = '';
    const body = makeEl('div', 'xk-body');
    const note = makeEl('div', 'xk-note');
    note.append(
      makeEl('p', 'xk-note-title', t('topLikesUnsupportedTitle')),
      makeEl('p', 'xk-note-desc', t('topLikesUnsupportedDesc'))
    );
    body.appendChild(note);
    pane.appendChild(body);
    updateHeaderMeta();
    return;
  }
  const prevScroll = pane.querySelector('.xk-body')?.scrollTop || 0;
  const st = topState.getScanState();
  const uiSt = topState.getState();
  const isBookmarks = currentRoute.pageType === 'bookmarks';
  const onProfile = isTopRankingRoute();
  const toolbarKey = `${st.status}|${currentRoute.pageType}|${currentRoute.handle || ''}|${currentRoute.tab || ''}|${currentRoute.folderId || ''}|${uiSt.archiveExpanded}|${uiSt.clearArmed}|${uiSt.mediaFilter}|${uiSt.timeRange}|${prefs.hot.sortBy}|${prefs.modules.media}|${i18n.lang}`;
  const existingToolbar = pane.querySelector('.xk-toolbar');
  const focusInToolbar = Boolean(existingToolbar && shadow?.activeElement && existingToolbar.contains(shadow.activeElement));
  const reuseToolbar = Boolean(existingToolbar && focusInToolbar && toolbarKey === lastTopToolbarKey);

  const focusSearch = shadow?.activeElement?.dataset?.xkRole === 'top-search';
  const focusMin = shadow?.activeElement?.dataset?.xkRole === 'top-min';
  const focusArchMin = shadow?.activeElement?.dataset?.xkRole === 'top-arch-min';
  const selStart = focusSearch || focusMin || focusArchMin ? shadow.activeElement.selectionStart : null;

  const filtered = onProfile ? topState.getFiltered() : [];
  const totalCount = onProfile && currentTopCacheKey() ? topState.getAuthorTweetCount(currentTopCacheKey()) : 0;
  const mediaPostCount = filtered.filter(tw => Array.isArray(tw.media) && tw.media.length > 0).length;

  if (!reuseToolbar) {
    clearChildren(pane);
    lastTopToolbarKey = toolbarKey;
  } else {
    pane.querySelector('.xk-status-bar')?.remove();
    pane.querySelector('.xk-body')?.remove();
  }

  let toolbar;
  let searchInput;
  let minInput;
  if (!reuseToolbar) {
  // Toolbar
  toolbar = makeEl('div', 'xk-toolbar');

  // Row 1: scan controls + Batch download
  const scanRow = makeEl('div', 'xk-row');
  let scanLabel = isBookmarks ? t('bmScanStart') : t('topScanStart');
  let scanAction = () => topState.startScan();
  if (st.status === 'scanning') {
    scanLabel = t('topScanPause');
    scanAction = () => topState.pauseScan();
  } else if (st.status === 'paused') {
    scanLabel = t('topScanResume');
    scanAction = () => topState.resumeScan();
  }
  const scanBtn = makeBtn('xk-btn-solid xk-btn-sm', scanLabel, scanAction);
  scanBtn.disabled = !onProfile;
  scanRow.appendChild(scanBtn);

  if (st.status === 'scanning' || st.status === 'paused') {
    scanRow.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('topScanStop'), () => topState.stopScan()));
  }

  const capSelect = makeEl('select', 'xk-select');
  capSelect.style.height = '28px';
  for (const [val, lbl] of topCapOptions()) {
    const o = makeEl('option', '', lbl);
    o.value = String(val);
    capSelect.appendChild(o);
  }
  capSelect.value = String(prefs.hot.scanLimit);
  capSelect.addEventListener('change', () => {
    prefs.hot.scanLimit = parseInt(capSelect.value, 10) || 0;
    persistPrefs();
  });
  scanRow.appendChild(capSelect);

  if (!isBookmarks && onProfile && currentRoute.handle && currentRoute.tab !== 'media') {
    scanRow.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('topGoMedia'), () => {
      location.href = location.origin + '/' + currentRoute.handle + '/media';
    }));
  }

  scanRow.appendChild(makeEl('span', 'xk-spacer'));
  if (prefs.modules.media) {
    const batchBtn = makeBtn('xk-btn-outline xk-btn-sm', t('topBatchBtn'), () => openBatchDownloadModal(), 'BATCH');
    batchBtn.disabled = mediaPostCount === 0;
    scanRow.appendChild(batchBtn);
  }
  toolbar.appendChild(scanRow);

  // Row 2: search + CSV/JSON/MD/Clear
  const searchRow = makeEl('div', 'xk-row-nowrap');
  const searchWrap = makeEl('div', 'xk-search-wrap');
  searchWrap.style.flex = '1';
  searchWrap.appendChild(makeIcon('SEARCH', 'xk-search-icon'));
  searchInput = makeEl('input', 'xk-search');
  searchInput.type = 'search';
  searchInput.dataset.xkRole = 'top-search';
  searchInput.placeholder = t('topSearchPlaceholder');
  searchInput.value = uiSt.keyword;
  searchInput.style.height = '34px';
  searchInput.addEventListener('input', () => {
    topState.setKeyword(searchInput.value);
    clearBtn.hidden = !searchInput.value;
  });
  const clearBtn = makeBtn('xk-search-clear', '', () => {
    searchInput.value = '';
    clearBtn.hidden = true;
    topState.setKeyword('');
    searchInput.focus();
  }, 'CLOSE');
  clearBtn.hidden = !uiSt.keyword;
  clearBtn.setAttribute('aria-label', t('clear'));
  searchWrap.append(searchInput, clearBtn);

  const exportStem = isBookmarks
    ? (currentRoute.folderId ? `bookmarks-${currentRoute.folderId}` : 'bookmarks')
    : (currentRoute.handle || 'top');
  const csvBtn = makeBtn('xk-icon-btn is-muted', '', () => {
    if (!currentRoute.handle || !filtered.length) return;
    const csv = HotPosts.exportToCSV(filtered, i18n.lang, isBookmarks ? { includeAuthor: true } : undefined);
    triggerFileDownload(csv, `x-kit-${exportStem}-${HotPosts.formatDateShort(Date.now())}.csv`, 'text/csv;charset=utf-8');
  }, 'CSV');
  csvBtn.title = 'CSV';
  csvBtn.disabled = !filtered.length;

  const jsonBtn = makeBtn('xk-icon-btn is-muted', '', () => {
    if (!currentRoute.handle || !filtered.length) return;
    const json = HotPosts.exportToJSON(filtered, i18n.lang);
    triggerFileDownload(json, `x-kit-${exportStem}-${HotPosts.formatDateShort(Date.now())}.json`, 'application/json;charset=utf-8');
  }, 'JSON');
  jsonBtn.title = 'JSON';
  jsonBtn.disabled = !filtered.length;

  const mdExportBtn = makeBtn('xk-icon-btn is-muted', '', () => {
    if (!filtered.length) return;
    const md = Markdown.collectionToMarkdown(filtered, {
      title: isBookmarks ? `X Kit ${t('bmTitle')}` : `X Kit @${currentRoute.handle || 'top'}`,
      lang: i18n.lang,
    });
    triggerFileDownload(md, `x-kit-${exportStem}-${HotPosts.formatDateShort(Date.now())}.md`, 'text/markdown;charset=utf-8');
    toast(t('mdExported'));
  }, 'MARKDOWN');
  mdExportBtn.title = t('mdExport');
  mdExportBtn.disabled = !filtered.length;

  const clearStoreBtn = makeBtn(
    'xk-danger-btn xk-btn-sm' + (uiSt.clearArmed ? ' armed' : ''),
    uiSt.clearArmed ? t('confirmClear') : t('clear'),
    () => topState.armOrClear()
  );
  clearStoreBtn.disabled = !totalCount && !uiSt.clearArmed;

  searchRow.append(searchWrap, csvBtn, jsonBtn, mdExportBtn, clearStoreBtn);
  toolbar.appendChild(searchRow);

  // Filter chips
  const chips = makeEl('div', 'xk-chips');
  for (const [val, lbl] of topFilterOptions()) {
    const chip = makeBtn('xk-chip' + (uiSt.mediaFilter === val ? ' is-active' : ''), lbl, () => topState.setMediaFilter(val));
    chip.setAttribute('aria-pressed', uiSt.mediaFilter === val ? 'true' : 'false');
    chips.appendChild(chip);
  }
  toolbar.appendChild(chips);

  // Sort / Time / checkboxes / min likes
  const optRow = makeEl('div', 'xk-row');
  const sortSelect = makeEl('select', 'xk-select');
  sortSelect.title = formatHeatTip();
  sortSelect.setAttribute('aria-label', t('topSortLabel'));
  for (const [val, lbl] of topSortOptions()) {
    const o = makeEl('option', '', lbl);
    o.value = val;
    sortSelect.appendChild(o);
  }
  sortSelect.value = prefs.hot.sortBy;
  sortSelect.addEventListener('change', () => {
    prefs.hot.sortBy = sortSelect.value;
    persistPrefs();
    renderTopPane();
  });

  const timeSelect = makeEl('select', 'xk-select');
  for (const [val, lbl] of topTimeOptions()) {
    const o = makeEl('option', '', lbl);
    o.value = val;
    timeSelect.appendChild(o);
  }
  timeSelect.value = uiSt.timeRange;
  timeSelect.addEventListener('change', () => topState.setTimeRange(timeSelect.value));

  minInput = makeEl('input', 'xk-input xk-input-num');
  minInput.type = 'number';
  minInput.min = '0';
  minInput.dataset.xkRole = 'top-min';
  minInput.placeholder = t('topMinLikesPlaceholder');
  minInput.value = uiSt.minLikes;
  minInput.addEventListener('input', () => topState.setMinLikes(minInput.value));

  optRow.append(sortSelect, timeSelect, minInput);
  toolbar.appendChild(optRow);

  const checkRow = makeEl('div', 'xk-row');
  const noRtLabel = makeEl('label', 'xk-check');
  const noRt = document.createElement('input');
  noRt.type = 'checkbox';
  noRt.checked = prefs.hot.excludeRetweets;
  noRt.addEventListener('change', () => {
    prefs.hot.excludeRetweets = noRt.checked;
    persistPrefs();
    renderTopPane();
  });
  noRtLabel.append(noRt, document.createTextNode(t('topNoReposts')));

  const noRepLabel = makeEl('label', 'xk-check');
  const noRep = document.createElement('input');
  noRep.type = 'checkbox';
  noRep.checked = prefs.hot.excludeReplies;
  noRep.addEventListener('change', () => {
    prefs.hot.excludeReplies = noRep.checked;
    persistPrefs();
    renderTopPane();
  });
  noRepLabel.append(noRep, document.createTextNode(t('topNoReplies')));

  checkRow.append(noRtLabel, noRepLabel);
  if (!isBookmarks) {
    const archToggle = makeBtn(
      'xk-btn-outline xk-btn-sm',
      t('topArchiveToggle'),
      () => topState.toggleArchive(),
      uiSt.archiveExpanded ? 'CHEVRON_UP' : 'CHEVRON_DOWN'
    );
    archToggle.disabled = !onProfile || !currentRoute.handle;
    checkRow.append(makeEl('span', 'xk-spacer'), archToggle);
  }
  toolbar.appendChild(checkRow);

  // Collapsible Deep Archive Search (profile routes only)
  if (!isBookmarks && uiSt.archiveExpanded && onProfile && currentRoute.handle) {
    const box = makeEl('div', 'xk-archive');
    box.appendChild(makeEl('p', 'xk-archive-hint', t('topArchiveHint')));
    const presetsRow = makeEl('div', 'xk-row');
    for (const val of [500, 1000, 5000, 10000]) {
      const lbl = val >= 1000 ? val / 1000 + 'K+' : val + '+';
      const active = prefs.hot.archiveMinLikes === val;
      const chip = makeBtn('xk-chip' + (active ? ' is-active' : ''), lbl, () => {
        prefs.hot.archiveMinLikes = val;
        persistPrefs();
        renderTopPane();
      });
      chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      presetsRow.appendChild(chip);
    }
    const archMin = makeEl('input', 'xk-input xk-input-num');
    archMin.type = 'number';
    archMin.min = '0';
    archMin.dataset.xkRole = 'top-arch-min';
    archMin.value = String(prefs.hot.archiveMinLikes);
    archMin.addEventListener('input', () => {
      prefs.hot.archiveMinLikes = parseInt(archMin.value, 10) || 0;
      persistPrefs();
    });
    presetsRow.appendChild(archMin);
    box.appendChild(presetsRow);

    const goRow = makeEl('div', 'xk-row');
    const archMediaLabel = makeEl('label', 'xk-check');
    const archMedia = document.createElement('input');
    archMedia.type = 'checkbox';
    archMedia.checked = prefs.hot.archiveMediaOnly;
    archMedia.addEventListener('change', () => {
      prefs.hot.archiveMediaOnly = archMedia.checked;
      persistPrefs();
    });
    archMediaLabel.append(archMedia, document.createTextNode(t('topArchiveMediaOnly')));
    const goBtn = makeBtn('xk-btn-solid xk-btn-sm', t('topArchiveGo'), () => {
      location.href = HotPosts.buildAdvancedSearchUrl(currentRoute.handle, {
        origin: location.origin,
        excludeRetweets: prefs.hot.excludeRetweets,
        excludeReplies: prefs.hot.excludeReplies,
        minLikes: prefs.hot.archiveMinLikes,
        mediaOnly: prefs.hot.archiveMediaOnly ? 'media' : false,
      });
    }, 'EXTERNAL');
    goRow.append(archMediaLabel, makeEl('span', 'xk-spacer'), goBtn);
    box.appendChild(goRow);
    toolbar.appendChild(box);
  }
  pane.appendChild(toolbar);
  }

  // Status bar
  const info = formatTopStatusInfo(st, totalCount);
  const statusBar = makeEl('div', info.cls);
  const statusMain = makeEl('span', 'xk-status-main');
  const statusTextEl = makeEl('span', '', info.text);
  statusTextEl.dataset.xkRole = 'top-status-text';
  statusMain.appendChild(statusTextEl);
  if (info.showArchiveLink && onProfile && currentRoute.handle) {
    statusMain.appendChild(makeBtn('xk-status-action', t('topArchiveToggle'), () => {
      if (!uiSt.archiveExpanded) topState.toggleArchive();
      else {
        location.href = HotPosts.buildAdvancedSearchUrl(currentRoute.handle, {
          origin: location.origin,
          excludeRetweets: prefs.hot.excludeRetweets,
          excludeReplies: prefs.hot.excludeReplies,
          minLikes: prefs.hot.archiveMinLikes,
          mediaOnly: prefs.hot.archiveMediaOnly ? 'media' : false,
        });
      }
    }));
  }
  const statusCountEl = makeEl('span', '', `${filtered.length} / ${totalCount}`);
  statusCountEl.dataset.xkRole = 'top-status-count';
  statusBar.append(statusMain, statusCountEl);
  pane.appendChild(statusBar);

  // Scrollable list
  const body = makeEl('div', 'xk-body');
  if (!onProfile || !currentRoute.handle || totalCount === 0) {
    const note = makeEl('div', 'xk-note');
    note.append(
      makeEl('p', 'xk-note-title', isBookmarks ? t('bmEmptyTitle') : t('topEmptyTitle')),
      makeEl('p', 'xk-note-desc', isBookmarks ? t('bmEmptyDesc') : (onProfile ? t('topEmptyDesc') : t('toastNeedProfile')))
    );
    body.appendChild(note);
  } else if (!filtered.length) {
    const note = makeEl('div', 'xk-note');
    note.append(
      makeEl('p', 'xk-note-title', t('topNoMatchTitle')),
      makeEl('p', 'xk-note-desc', t('topNoMatchDesc'))
    );
    body.appendChild(note);
  } else {
    const slice = filtered.slice(0, uiSt.visibleLimit);
    for (let i = 0; i < slice.length; i += 1) {
      body.appendChild(renderTopCard(slice[i], i + 1));
    }
    if (filtered.length > uiSt.visibleLimit) {
      const foot = makeEl('div', 'xk-list-foot');
      foot.appendChild(makeBtn('xk-btn-outline', `${t('loadMore')} (+${Math.min(TOP_PAGE_SIZE, filtered.length - uiSt.visibleLimit)})`, () => topState.loadMore()));
      body.appendChild(foot);
    }
  }
  pane.appendChild(body);
  updateHeaderMeta();

  if (prevScroll > 0) body.scrollTop = prevScroll;
  if (!reuseToolbar) {
    if (focusSearch && searchInput) {
      searchInput.focus();
      if (selStart !== null) { try { searchInput.setSelectionRange(selStart, selStart); } catch (_) {} }
    } else if (focusMin && minInput) {
      minInput.focus();
    } else if (focusArchMin) {
      const am = pane.querySelector('[data-xk-role="top-arch-min"]');
      if (am) am.focus();
    }
  }
}

function renderTopCard(tweet, rank) {
  const card = makeEl('article', 'xk-card');

  const head = makeEl('div', 'xk-card-head');
  const avatarSrc = safeHttpsUrl(tweet.authorAvatar);
  if (avatarSrc) {
    const av = document.createElement('img');
    av.className = 'xk-avatar';
    av.src = avatarSrc;
    av.alt = '';
    av.loading = 'lazy';
    av.referrerPolicy = 'no-referrer';
    head.appendChild(av);
  }
  const author = makeEl('div', 'xk-author');
  author.append(
    makeEl('span', 'xk-author-name', tweet.authorName || tweet.authorHandle || ''),
    makeEl('span', 'xk-author-handle', tweet.authorHandle ? '@' + tweet.authorHandle : '')
  );
  const dateStr = HotPosts.formatDateShort(tweet.createdAtMs);
  if (dateStr) author.appendChild(makeEl('span', 'xk-card-time', '· ' + dateStr));
  head.appendChild(author);

  const rankBadge = makeEl('span', 'xk-rank' + (rank <= 3 ? ' is-top' : ''), '#' + rank);
  rankBadge.title = formatHeatTip();
  head.appendChild(rankBadge);
  card.appendChild(head);

  const tags = makeEl('div', 'xk-tags');
  if (tweet.isPinned) tags.appendChild(makeEl('span', 'xk-tag', t('topTagPinned')));
  if (tweet.isArticle) tags.appendChild(makeEl('span', 'xk-tag', t('topTagArticle')));
  if (tweet.hasVideo) tags.appendChild(makeEl('span', 'xk-tag', t('topTagVideo')));
  else if (tweet.hasPhoto) tags.appendChild(makeEl('span', 'xk-tag', t('topTagPhoto')));
  if (tweet.isRetweet) tags.appendChild(makeEl('span', 'xk-tag', t('topTagRepost')));
  if (tweet.isReply) tags.appendChild(makeEl('span', 'xk-tag', tweet.isSelfThread ? t('topTagThread') : t('topTagReply')));
  if (tweet.fromSearch) tags.appendChild(makeEl('span', 'xk-tag', t('topTagSearch')));
  if (tweet.source === 'dom') tags.appendChild(makeEl('span', 'xk-tag', t('topTagDom')));
  if (tags.children.length > 0) card.appendChild(tags);

  if (tweet.articleTitle) {
    const titleEl = makeEl('div', 'xk-quote-head', tweet.articleTitle);
    card.appendChild(titleEl);
  }
  if (tweet.text) {
    card.appendChild(makeEl('p', 'xk-card-text', tweet.text));
  }

  if (Array.isArray(tweet.media) && tweet.media.length > 0) {
    const grid = renderMediaGrid(
      tweet.media.map(m => ({ thumb: m.thumbUrl || m.url, url: m.url, type: m.type })),
      m => m.type === 'video' || m.type === 'animated_gif'
    );
    if (grid) card.appendChild(grid);
  }

  const metrics = makeEl('div', 'xk-metrics');
  const addMetric = (icon, value, strong, title) => {
    const m = makeEl('span', 'xk-metric' + (strong ? ' is-strong' : ''));
    if (title) m.title = title;
    m.append(makeIcon(icon), document.createTextNode(value));
    metrics.appendChild(m);
  };
  addMetric('SPARK', HotPosts.formatCompactCount(tweet._heatScore, i18n.lang), true, formatHeatTip());
  addMetric('HEART', HotPosts.formatCompactCount(tweet.likes, i18n.lang), false, t('topMetricLikes'));
  addMetric('EYE', HotPosts.formatCompactCount(tweet.views, i18n.lang), false, t('topMetricViews'));
  addMetric('REPOST', HotPosts.formatCompactCount(tweet.retweets, i18n.lang), false, t('topMetricReposts'));
  addMetric('BOOKMARK', HotPosts.formatCompactCount(tweet.bookmarks, i18n.lang), false, t('topMetricBookmarks'));
  addMetric('COMMENT', HotPosts.formatCompactCount(tweet.replies, i18n.lang), false, t('topMetricReplies'));
  if (tweet._engagementRate > 0) {
    metrics.appendChild(makeEl('span', 'xk-metric', `${t('topMetricEr')} ${tweet._engagementRate}%`));
  }
  card.appendChild(metrics);

  const actions = makeEl('div', 'xk-card-actions');
  if (tweet.hasMedia && prefs.modules.media) {
    const dlBtn = makeBtn(
      'xk-btn-outline xk-btn-sm',
      t('downloadCount', { count: tweet.media.length }),
      async () => {
        if (dlBtn.disabled) return;
        dlBtn.disabled = true;
        dlBtn.lastChild.textContent = t('downloading');
        try {
          await downloadTweetFromSidebar(tweet);
          dlBtn.lastChild.textContent = t('downloaded');
        } catch (err) {
          dlBtn.lastChild.textContent = t('retryDownload');
          toast(err?.message || 'Download failed');
        } finally {
          dlBtn.disabled = false;
        }
      },
      'DOWNLOAD'
    );
    actions.appendChild(dlBtn);
  }
  if (prefs.modules.markdown) {
    const mdBtn = makeBtn(
      'xk-btn-outline xk-btn-sm',
      t('mdCopy'),
      e => {
        e.preventDefault();
        e.stopPropagation();
        void handleMarkdownAction({ tweetId: tweet.id, tweet }, Boolean(e.shiftKey));
      },
      'MARKDOWN'
    );
    mdBtn.title = t('mdBtnTitle');
    actions.appendChild(mdBtn);
  }
  actions.appendChild(makeEl('span', 'xk-spacer'));
  actions.appendChild(makeSafeLink('xk-btn-outline xk-btn-sm', tweet.url, t('openPost'), 'EXTERNAL'));
  card.appendChild(actions);
  return card;
}

/* ==================== TAB 2: HOME REWIND ==================== */
function renderRewindPane() {
  const pane = panes.rewind;
  if (!pane) return;
  const prevScroll = pane.querySelector('.xk-body')?.scrollTop || 0;
  const hadFocus = shadow?.activeElement?.dataset?.xkRole === 'rewind-search';
  const selStart = hadFocus ? shadow.activeElement.selectionStart : null;

  clearChildren(pane);

  const toolbar = makeEl('div', 'xk-toolbar');
  const searchRow = makeEl('div', 'xk-row-nowrap');
  const searchWrap = makeEl('div', 'xk-search-wrap');
  searchWrap.style.flex = '1';
  searchWrap.appendChild(makeIcon('SEARCH', 'xk-search-icon'));
  const searchInput = makeEl('input', 'xk-search');
  searchInput.type = 'search';
  searchInput.dataset.xkRole = 'rewind-search';
  searchInput.placeholder = t('rewindSearchPlaceholder');
  searchInput.value = rewindQuery;
  searchInput.style.height = '34px';
  searchInput.addEventListener('input', () => {
    rewindQuery = searchInput.value;
    rewindVisibleLimit = Rewind.PAGE_SIZE;
    clearIconBtn.hidden = !rewindQuery;
    renderRewindListOnly();
  });
  const clearIconBtn = makeBtn('xk-search-clear', '', () => {
    rewindQuery = '';
    searchInput.value = '';
    clearIconBtn.hidden = true;
    rewindVisibleLimit = Rewind.PAGE_SIZE;
    renderRewindListOnly();
    searchInput.focus();
  }, 'CLOSE');
  clearIconBtn.hidden = !rewindQuery;
  clearIconBtn.setAttribute('aria-label', t('clear'));
  searchWrap.append(searchInput, clearIconBtn);

  const clearStoreBtn = makeBtn(
    'xk-danger-btn xk-btn-sm' + (rewindClearArmed ? ' armed' : ''),
    rewindClearArmed ? t('confirmClear') : t('clear'),
    () => armOrClearRewind()
  );
  clearStoreBtn.disabled = rewindMap.size === 0 && !rewindClearArmed;
  searchRow.append(searchWrap, clearStoreBtn);
  toolbar.appendChild(searchRow);

  const chips = makeEl('div', 'xk-chips');
  const filters = [
    ['all', t('rewindFilterAll')],
    ['images', t('rewindFilterImages')],
    ['videos', t('rewindFilterVideos')],
    ['quotes', t('rewindFilterQuotes')],
    ['reposts', t('rewindFilterReposts')],
  ];
  for (const [val, lbl] of filters) {
    const active = rewindFilter === val;
    const chip = makeBtn('xk-chip' + (active ? ' is-active' : ''), lbl, () => {
      rewindFilter = val;
      rewindVisibleLimit = Rewind.PAGE_SIZE;
      renderRewindPane();
    });
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    chips.appendChild(chip);
  }
  toolbar.appendChild(chips);
  pane.appendChild(toolbar);

  const body = makeEl('div', 'xk-body');
  body.dataset.xkRole = 'rewind-body';
  body.addEventListener('scroll', () => {
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 180) {
      const total = Rewind.filterAndSearch([...rewindMap.values()], { filter: rewindFilter, query: rewindQuery }).length;
      if (rewindVisibleLimit < total) {
        rewindVisibleLimit += Rewind.PAGE_SIZE;
        renderRewindListOnly();
      }
    }
  });
  pane.appendChild(body);
  renderRewindListOnly();
  updateHeaderMeta();

  if (prevScroll > 0) body.scrollTop = prevScroll;
  if (hadFocus) {
    searchInput.focus();
    if (selStart !== null) { try { searchInput.setSelectionRange(selStart, selStart); } catch (_) {} }
  }
}

function renderRewindListOnly() {
  const body = panes.rewind?.querySelector('[data-xk-role="rewind-body"]');
  if (!body) return;
  clearChildren(body);

  if (!prefs.modules.rewind) {
    const note = makeEl('div', 'xk-note');
    note.append(makeEl('p', 'xk-note-desc', t('rewindPausedNote')));
    body.appendChild(note);
    return;
  }

  const all = [...rewindMap.values()];
  const filtered = Rewind.filterAndSearch(all, { filter: rewindFilter, query: rewindQuery });
  if (all.length === 0) {
    const note = makeEl('div', 'xk-note');
    note.append(makeEl('p', 'xk-note-desc', t('rewindEmpty')));
    body.appendChild(note);
    return;
  }
  if (filtered.length === 0) {
    const note = makeEl('div', 'xk-note');
    note.append(makeEl('p', 'xk-note-desc', t('rewindNoMatch')));
    body.appendChild(note);
    return;
  }

  const slice = filtered.slice(0, rewindVisibleLimit);
  const groups = Rewind.groupBySession(slice);
  for (const group of groups) {
    body.appendChild(makeEl('div', 'xk-sep', formatSessionLabel(group.sessionAt)));
    for (const item of group.items) {
      body.appendChild(renderRewindCard(item));
    }
  }
  if (filtered.length > rewindVisibleLimit) {
    const foot = makeEl('div', 'xk-list-foot');
    foot.appendChild(makeBtn(
      'xk-btn-outline',
      `${t('loadMore')} (+${Math.min(Rewind.PAGE_SIZE, filtered.length - rewindVisibleLimit)})`,
      () => {
        rewindVisibleLimit += Rewind.PAGE_SIZE;
        renderRewindListOnly();
      }
    ));
    body.appendChild(foot);
  }
}

function renderRewindCard(item) {
  const card = makeEl('article', 'xk-card');
  const url = safeHttpsUrl(item.url);
  if (url) {
    card.style.cursor = 'pointer';
    card.addEventListener('click', e => {
      if (e.target.closest('button, a')) return;
      const sel = shadow?.getSelection?.() || window.getSelection?.();
      if (sel && String(sel).trim().length > 0) return;
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  }

  if (item.context) {
    const ctx = makeEl('div', 'xk-context');
    ctx.append(makeIcon('REPOST'), makeEl('span', '', item.context));
    card.appendChild(ctx);
  }

  const head = makeEl('div', 'xk-card-head');
  const avatarSrc = safeHttpsUrl(item.avatar);
  if (avatarSrc) {
    const av = document.createElement('img');
    av.className = 'xk-avatar';
    av.src = avatarSrc;
    av.alt = '';
    av.loading = 'lazy';
    av.referrerPolicy = 'no-referrer';
    head.appendChild(av);
  }
  const author = makeEl('div', 'xk-author');
  author.append(
    makeEl('span', 'xk-author-name', item.name || item.handle || ''),
    makeEl('span', 'xk-author-handle', item.handle ? '@' + item.handle : '')
  );
  const when = formatRelativeOrShort(item.postedAt || item.seenAt);
  if (when) author.appendChild(makeEl('span', 'xk-card-time', '· ' + when));
  head.appendChild(author);
  card.appendChild(head);

  if (item.text) card.appendChild(makeEl('p', 'xk-card-text', item.text));

  if (item.quote && (item.quote.name || item.quote.text)) {
    const qBox = makeEl('div', 'xk-quote');
    if (item.quote.name) qBox.appendChild(makeEl('div', 'xk-quote-head', item.quote.name));
    if (item.quote.text) qBox.appendChild(makeEl('p', 'xk-quote-text', item.quote.text));
    card.appendChild(qBox);
  }

  if (Array.isArray(item.media) && item.media.length > 0) {
    const grid = renderMediaGrid(
      item.media.map(src => ({ thumb: src, url: src })),
      m => Rewind.isVideo(m.url)
    );
    if (grid) card.appendChild(grid);
  }

  const actions = makeEl('div', 'xk-card-actions');
  if (Array.isArray(item.media) && item.media.length > 0 && prefs.modules.media) {
    const dlBtn = makeBtn(
      'xk-btn-outline xk-btn-sm',
      t('downloadCount', { count: item.media.length }),
      async () => {
        if (dlBtn.disabled) return;
        dlBtn.disabled = true;
        dlBtn.lastChild.textContent = t('downloading');
        try {
          await downloadRewindItem(item);
          dlBtn.lastChild.textContent = t('downloaded');
        } catch (err) {
          dlBtn.lastChild.textContent = t('retryDownload');
          toast(err?.message || 'Download failed');
        } finally {
          dlBtn.disabled = false;
        }
      },
      'DOWNLOAD'
    );
    actions.appendChild(dlBtn);
  }
  if (prefs.modules.markdown) {
    const mdBtn = makeBtn(
      'xk-btn-outline xk-btn-sm',
      t('mdCopy'),
      e => {
        e.preventDefault();
        e.stopPropagation();
        void handleMarkdownAction({ tweetId: item.id, rewindItem: item }, Boolean(e.shiftKey));
      },
      'MARKDOWN'
    );
    mdBtn.title = t('mdBtnTitle');
    actions.appendChild(mdBtn);
  }
  actions.appendChild(makeEl('span', 'xk-spacer'));
  actions.appendChild(makeSafeLink('xk-btn-outline xk-btn-sm', item.url, t('openPost'), 'EXTERNAL'));
  card.appendChild(actions);
  return card;
}

/* ==================== TAB 3: DOWNLOADS ==================== */
function dlStateLabel(state) {
  switch (state) {
    case 'waiting': return t('dlStateWaiting');
    case 'running': return t('dlStateRunning');
    case 'retrying': return t('dlStateRetrying');
    case 'succeeded': return t('dlStateSucceeded');
    case 'failed': return t('dlStateFailed');
    default: return t('dlStateCancelled');
  }
}

function matchesDownloadQuery(needle, fields) {
  if (!needle) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return hay.includes(needle);
}

function armOrClearDownloads() {
  if (!dlClearArmed) {
    dlClearArmed = true;
    if (dlClearArmTimer) clearTimeout(dlClearArmTimer);
    dlClearArmTimer = setTimeout(() => {
      dlClearArmed = false;
      dlClearArmTimer = null;
      if (drawerOpen && activeTab === 'downloads') renderDownloadsPane();
    }, CLEAR_ARM_MS);
    if (drawerOpen && activeTab === 'downloads') renderDownloadsPane();
    return;
  }
  void clearAllDownloadRecords();
}

let lastDlToolbarKey = '';

function renderDownloadsBodyOnly() {
  const pane = panes.downloads;
  if (!pane) return;
  const prevScroll = pane.querySelector('.xk-body')?.scrollTop || 0;
  pane.querySelector('.xk-body')?.remove();

  const jobs = queue.jobs;
  const q = dlQuery.trim().toLowerCase();
  const body = makeEl('div', 'xk-body');

  // Destination card
  const dest = Core.parseDestination(settings.downloadDir);
  const locCard = makeEl('div', 'xk-location-card');
  const locHead = makeEl('div', 'xk-location-head');
  const locTitle = makeEl('span', 'xk-location-title');
  locTitle.append(makeIcon('FOLDER'), makeEl('span', '', t('dlLocation')));
  const locEditBtn = makeBtn(
    'xk-btn-outline xk-btn-sm',
    dest.ok && dest.absolute ? t('dlChangeLocation') : (settings.downloadDir ? t('dlEditSubfolder') : t('dlSetSubfolder')),
    () => selectTab('settings')
  );
  locHead.append(locTitle, locEditBtn);
  locCard.appendChild(locHead);
  locCard.appendChild(makeEl('p', 'xk-help', dest.ok && dest.absolute ? dest.value : (settings.downloadDir || t('dlLocationRelativeDesc'))));
  body.appendChild(locCard);

  const showSession = dlFilter === 'all' || dlFilter === 'active' || dlFilter === 'failed';
  const showHistory = dlFilter === 'all' || dlFilter === 'history';

  const filteredJobs = showSession
    ? jobs.slice().reverse().filter(job => {
        if (dlFilter === 'active' && !['waiting', 'running', 'retrying'].includes(job.state)) return false;
        if (dlFilter === 'failed' && job.state !== 'failed' && job.state !== 'cancelled') return false;
        const displayName = job.value?.actualName || job.name || '';
        return matchesDownloadQuery(q, [
          displayName,
          job.meta?.author,
          job.meta?.authorName,
          job.meta?.tweetId,
          job.value?.requestedPath,
        ]);
      })
    : [];

  const displayedJobKeys = new Set();
  const displayedNames = new Set();
  for (const job of filteredJobs) {
    if (job.key) {
      const rawKey = String(job.key);
      if (rawKey.startsWith('zip:')) {
        for (const part of rawKey.slice(4).split(',')) {
          if (part) displayedJobKeys.add(part);
        }
      } else {
        displayedJobKeys.add(rawKey.replace(/^file:/, ''));
      }
    }
    const dn = job.value?.actualName || job.name;
    if (dn) displayedNames.add(`${job.meta?.tweetId || ''}|${dn}`);
  }

  const filteredHistory = showHistory
    ? history.slice().reverse().filter(rec => {
        if (!rec || typeof rec !== 'object') return false;
        if (dlFilter === 'all') {
          if (rec.key && displayedJobKeys.has(rec.key)) return false;
          if (rec.tweetId && rec.name && displayedNames.has(`${rec.tweetId}|${rec.name}`)) return false;
        }
        return matchesDownloadQuery(q, [
          rec.name,
          rec.author,
          rec.authorName,
          rec.tweetId,
          rec.savedPath,
          rec.archive,
        ]);
      })
    : [];

  let renderedAny = false;

  if (filteredJobs.length > 0) {
    renderedAny = true;
    body.appendChild(makeEl('h4', 'xk-dl-section-title', `${t('dlSessionSection')} (${filteredJobs.length})`));
    for (const job of filteredJobs) {
      const row = makeEl('div', 'xk-task');
      row.dataset.state = job.state;
      if (job.key) row.dataset.jobKey = job.key;
      const head = makeEl('div', 'xk-task-head');
      const displayName = job.value?.actualName || job.name;
      const nameEl = makeEl('div', 'xk-task-name', displayName);
      nameEl.title = displayName;
      head.append(nameEl, makeEl('span', 'xk-task-state', dlStateLabel(job.state)));
      row.appendChild(head);

      const barWrap = makeEl('div', 'xk-progress');
      const bar = makeEl('div', 'xk-progress-bar');
      const pct = job.state === 'succeeded' ? 100 : Math.max(0, Math.min(100, Math.round(job.progress || 0)));
      bar.style.width = pct + '%';
      barWrap.appendChild(bar);
      row.appendChild(barWrap);

      const meta = makeEl('div', 'xk-dl-meta-row');
      const pctEl = makeEl('span', '', `${pct}%`);
      pctEl.dataset.xkRole = 'dl-pct';
      meta.appendChild(pctEl);
      if (job.meta?.author) meta.appendChild(makeEl('span', '', '@' + String(job.meta.author).replace(/^@/, '')));
      if (job.value?.size) meta.appendChild(makeEl('span', '', formatBytes(job.value.size)));
      if (job.warning) meta.appendChild(makeEl('span', '', job.warning));
      row.appendChild(meta);

      if (job.state === 'failed' && job.error) {
        row.appendChild(makeEl('p', 'xk-task-err', job.error.message || job.error.code || 'Error'));
      }

      const actions = makeEl('div', 'xk-task-actions');
      const isActive = job.state === 'waiting' || job.state === 'running' || job.state === 'retrying';
      if (isActive) {
        actions.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('cancel'), () => queue.cancel(job)));
      }
      if (job.state === 'failed' || job.state === 'cancelled') {
        actions.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('dlRetryOne'), () => { queue.retry(job); }, 'RETRY'));
      }
      if (job.state === 'succeeded') {
        actions.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('dlLocate'), () => showLocationModal(job), 'FOLDER'));
      }
      const postUrl = job.meta?.tweetUrl || tweetUrlFor(job.meta?.author, job.meta?.tweetId);
      if (postUrl) {
        actions.appendChild(makeSafeLink('xk-btn-outline xk-btn-sm', postUrl, t('openPost'), 'EXTERNAL'));
      }
      if (!isActive) {
        actions.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('dlRemoveItem'), () => { queue.remove(job); }, 'TRASH'));
      }
      if (actions.children.length > 0) row.appendChild(actions);
      body.appendChild(row);
    }
  }

  if (showHistory) {
    if (filteredHistory.length > 0) {
      renderedAny = true;
      body.appendChild(makeEl('h4', 'xk-dl-section-title', `${t('dlHistorySection')} (${filteredHistory.length})`));
      const slice = filteredHistory.slice(0, dlHistoryLimit);
      for (const rec of slice) {
        const row = makeEl('div', 'xk-task');
        row.dataset.state = 'succeeded';
        const head = makeEl('div', 'xk-task-head');
        const displayName = rec.name || rec.archive || rec.tweetId || '';
        const nameEl = makeEl('div', 'xk-task-name', displayName);
        nameEl.title = displayName;
        head.append(nameEl, makeEl('span', 'xk-task-state', t('dlStateSucceeded')));
        row.appendChild(head);

        const meta = makeEl('div', 'xk-dl-meta-row');
        const leftParts = [];
        if (rec.authorName) leftParts.push(rec.authorName);
        if (rec.author) leftParts.push('@' + String(rec.author).replace(/^@/, ''));
        if (leftParts.length) meta.appendChild(makeEl('span', '', leftParts.join(' · ')));
        const tags = makeEl('div', 'xk-tags');
        if (rec.fileType) tags.appendChild(makeEl('span', 'xk-tag', rec.fileType));
        if (rec.size) tags.appendChild(makeEl('span', 'xk-tag', formatBytes(rec.size)));
        if (rec.time) tags.appendChild(makeEl('span', 'xk-tag', formatRelativeOrShort(rec.time)));
        if (tags.children.length) meta.appendChild(tags);
        row.appendChild(meta);

        if (rec.savedPath) {
          row.appendChild(makeEl('span', 'xk-dl-path', rec.savedPath));
        }

        const actions = makeEl('div', 'xk-task-actions');
        actions.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('dlLocate'), () => showLocationModal(rec), 'FOLDER'));
        const postUrl = rec.tweetUrl || tweetUrlFor(rec.author, rec.tweetId);
        if (postUrl) {
          actions.appendChild(makeSafeLink('xk-btn-outline xk-btn-sm', postUrl, t('openPost'), 'EXTERNAL'));
        }
        if (rec.tweetId) {
          actions.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('dlRedownload'), () => {
            void redownloadHistoryRecord(rec).catch(err => toast(err?.message || 'Download failed'));
          }, 'RETRY'));
        }
        actions.appendChild(makeBtn('xk-btn-outline xk-btn-sm', t('dlRemoveItem'), () => {
          void removeHistoryRecord(rec.key);
        }, 'TRASH'));
        row.appendChild(actions);
        body.appendChild(row);
      }
      if (filteredHistory.length > dlHistoryLimit) {
        const foot = makeEl('div', 'xk-list-foot');
        foot.appendChild(makeBtn(
          'xk-btn-outline',
          `${t('loadMore')} (+${Math.min(DL_HISTORY_PAGE_SIZE, filteredHistory.length - dlHistoryLimit)})`,
          () => {
            dlHistoryLimit += DL_HISTORY_PAGE_SIZE;
            renderDownloadsBodyOnly();
          }
        ));
        body.appendChild(foot);
      }
    } else if (dlFilter === 'history' && !renderedAny) {
      const note = makeEl('div', 'xk-note');
      note.appendChild(makeEl('p', 'xk-note-desc', t('dlHistoryEmpty')));
      body.appendChild(note);
      renderedAny = true;
    }
  }

  if (!renderedAny) {
    const note = makeEl('div', 'xk-note');
    note.append(
      makeEl('p', 'xk-note-title', t('dlEmptyTitle')),
      makeEl('p', 'xk-note-desc', t('dlEmptyDesc'))
    );
    body.appendChild(note);
  }
  pane.appendChild(body);
  updateHeaderMeta();
  if (prevScroll > 0) body.scrollTop = prevScroll;
}

function renderDownloadsPane() {
  const pane = panes.downloads;
  if (!pane) return;

  const jobs = queue.jobs;
  lastJobSignature = jobs.map(j => `${j.key}:${j.state}`).join('|');
  const count = st => jobs.filter(j => j.state === st).length;
  const activeCount = count('waiting') + count('running') + count('retrying');
  const doneCount = count('succeeded');
  const failedCount = count('failed');
  const settledCount = jobs.filter(j => !['waiting', 'running', 'retrying'].includes(j.state)).length;
  const toolbarKey = `${dlFilter}|${dlClearArmed}|${activeCount}|${doneCount}|${failedCount}|${settledCount}|${history.length}|${i18n.lang}`;
  const existingToolbar = pane.querySelector('.xk-toolbar');
  const focusInSearch = shadow?.activeElement?.dataset?.xkRole === 'dl-search';

  if (existingToolbar && focusInSearch && toolbarKey === lastDlToolbarKey) {
    renderDownloadsBodyOnly();
    return;
  }

  const selStart = focusInSearch ? shadow.activeElement.selectionStart : null;
  clearChildren(pane);
  lastDlToolbarKey = toolbarKey;

  const toolbar = makeEl('div', 'xk-toolbar');
  toolbar.appendChild(makeEl('div', 'xk-help', t('dlSummary', { active: activeCount, done: doneCount, failed: failedCount })));

  // Search (debounced 120ms, preserves IME composition & focus)
  const searchWrap = makeEl('div', 'xk-search-wrap');
  searchWrap.appendChild(makeIcon('SEARCH', 'xk-search-icon'));
  const searchInput = makeEl('input', 'xk-search');
  searchInput.type = 'search';
  searchInput.dataset.xkRole = 'dl-search';
  searchInput.placeholder = t('dlSearchPlaceholder');
  searchInput.value = dlQuery;
  searchInput.style.height = '34px';
  searchInput.addEventListener('input', () => {
    dlQuery = searchInput.value;
    dlHistoryLimit = DL_HISTORY_PAGE_SIZE;
    clearSearchBtn.hidden = !dlQuery;
    if (dlSearchTimer) clearTimeout(dlSearchTimer);
    dlSearchTimer = setTimeout(() => {
      dlSearchTimer = null;
      if (drawerOpen && activeTab === 'downloads') renderDownloadsBodyOnly();
    }, 120);
  });
  const clearSearchBtn = makeBtn('xk-search-clear', '', () => {
    dlQuery = '';
    searchInput.value = '';
    clearSearchBtn.hidden = true;
    dlHistoryLimit = DL_HISTORY_PAGE_SIZE;
    if (dlSearchTimer) { clearTimeout(dlSearchTimer); dlSearchTimer = null; }
    renderDownloadsBodyOnly();
    searchInput.focus();
  }, 'CLOSE');
  clearSearchBtn.hidden = !dlQuery;
  clearSearchBtn.setAttribute('aria-label', t('clear'));
  searchWrap.append(searchInput, clearSearchBtn);
  toolbar.appendChild(searchWrap);

  // Filter chips
  const chips = makeEl('div', 'xk-chips');
  for (const [val, lbl] of [
    ['all', t('dlFilterAll')],
    ['active', t('dlFilterActive')],
    ['history', t('dlFilterHistory')],
    ['failed', t('dlFilterFailed')],
  ]) {
    const active = dlFilter === val;
    const chip = makeBtn('xk-chip' + (active ? ' is-active' : ''), lbl, () => {
      dlFilter = val;
      dlHistoryLimit = DL_HISTORY_PAGE_SIZE;
      renderDownloadsPane();
    });
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    chips.appendChild(chip);
  }
  toolbar.appendChild(chips);

  // Actions
  const btnRow = makeEl('div', 'xk-row');
  const retryBtn = makeBtn('xk-btn-outline xk-btn-sm', t('dlRetryFailed'), () => queue.retryFailed(), 'RETRY');
  retryBtn.disabled = failedCount === 0;
  const cancelAllBtn = makeBtn('xk-btn-outline xk-btn-sm', t('dlCancelAll'), () => queue.cancelAll());
  cancelAllBtn.disabled = activeCount === 0;
  const exportMdBtn = makeBtn('xk-btn-outline xk-btn-sm', 'MD', () => exportHistory('md'));
  exportMdBtn.title = t('dlExportMd');
  const exportCsvBtn = makeBtn('xk-btn-outline xk-btn-sm', 'CSV', () => exportHistory('csv'));
  exportCsvBtn.title = t('dlExportCsv');
  const exportJsonBtn = makeBtn('xk-btn-outline xk-btn-sm', 'JSON', () => exportHistory('json'));
  exportJsonBtn.title = t('dlExportJson');
  const clearAllBtn = makeBtn(
    'xk-danger-btn xk-btn-sm' + (dlClearArmed ? ' armed' : ''),
    dlClearArmed ? t('confirmClear') : t('dlClearRecords'),
    () => armOrClearDownloads()
  );
  clearAllBtn.disabled = settledCount === 0 && history.length === 0 && !dlClearArmed;
  btnRow.append(retryBtn, cancelAllBtn, exportMdBtn, exportCsvBtn, exportJsonBtn, makeEl('span', 'xk-spacer'), clearAllBtn);
  toolbar.appendChild(btnRow);
  pane.appendChild(toolbar);

  renderDownloadsBodyOnly();
  if (focusInSearch) {
    searchInput.focus();
    if (selStart !== null) { try { searchInput.setSelectionRange(selStart, selStart); } catch (_) {} }
  }
}

/* ==================== TAB 4: SETTINGS ==================== */
function renderSettingsPane() {
  const pane = panes.settings;
  if (!pane) return;
  clearChildren(pane);

  const body = makeEl('div', 'xk-body');
  const form = makeEl('form', 'xk-settings-form');

  // 1. Language
  const langGroup = makeEl('div', 'xk-settings-group');
  langGroup.appendChild(makeEl('h3', 'xk-settings-title', t('setLanguage')));
  const seg = makeEl('div', 'xk-seg');
  for (const [code, label] of [['en', t('setLangEn')], ['zh', t('setLangZh')]]) {
    const active = i18n.lang === code;
    const b = makeBtn('xk-seg-btn' + (active ? ' is-active' : ''), label, () => {
      if (i18n.lang === code) return;
      i18n.setLang(code);
      prefs.lang = code;
      persistPrefs();
      updateTabLabels();
      updateHeaderMeta();
      updateNavAnchor();
      updateProfileTopAnchor();
      refreshMediaButtonTitles();
      renderActiveTab();
    });
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
    seg.appendChild(b);
  }
  langGroup.appendChild(seg);
  form.appendChild(langGroup);

  // 2. Modules
  const modGroup = makeEl('div', 'xk-settings-group');
  modGroup.appendChild(makeEl('h3', 'xk-settings-title', t('setModulesTitle')));
  const addModToggle = (key, label) => {
    const row = makeEl('label', 'xk-field-row');
    row.appendChild(makeEl('span', '', label));
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(prefs.modules[key]);
    input.addEventListener('change', () => {
      prefs.modules[key] = input.checked;
      persistPrefs();
      if (key === 'top' && !input.checked) topState.stopScan();
      if (key === 'rewind') syncRewindObserver();
      if (key === 'media') {
        if (input.checked) { fullMediaScanNeeded = true; scheduleMediaScan(); }
        else removeMediaButtons();
      }
      if (key === 'markdown') {
        if (input.checked) { fullMediaScanNeeded = true; scheduleMediaScan(); }
        else removeMarkdownButtons();
      }
      updateProfileTopAnchor();
      if (!isTabEnabled(activeTab)) activeTab = 'settings';
      updateTabLabels();
      if (activeTab === 'settings') updateHeaderMeta();
    });
    row.appendChild(input);
    modGroup.appendChild(row);
  };
  addModToggle('top', t('setModTop'));
  addModToggle('rewind', t('setModRewind'));
  addModToggle('media', t('setModMedia'));
  addModToggle('markdown', t('setModuleMarkdown'));
  form.appendChild(modGroup);

  // 2b. Reading & Playback Enhancements (M1-M4)
  const enhanceGroup = makeEl('div', 'xk-settings-group');
  enhanceGroup.appendChild(makeEl('h3', 'xk-settings-title', t('setEnhanceTitle')));
  enhanceGroup.appendChild(makeEl('p', 'xk-help', t('setEnhanceHint')));

  const dateFmtSelect = makeEl('select', 'xk-select');
  for (const [val, key] of [
    ['compact_dow', 'setDateFmtCompactDow'],
    ['iso_min', 'setDateFmtIsoMin'],
    ['iso_sec', 'setDateFmtIsoSec'],
    ['ymd_dow', 'setDateFmtYmdDow'],
  ]) {
    const opt = makeEl('option', '', t(key));
    opt.value = val;
    dateFmtSelect.appendChild(opt);
  }
  dateFmtSelect.value = prefs.enhance.dateFormat;
  dateFmtSelect.disabled = !prefs.enhance.exactDate;
  dateFmtSelect.addEventListener('change', () => {
    prefs.enhance.dateFormat = Enhancements.normalizeDateFormat(dateFmtSelect.value);
    persistPrefs();
    refreshExactDates();
  });

  const exactDateRow = makeEl('label', 'xk-field-row');
  exactDateRow.appendChild(makeEl('span', '', t('setExactDate')));
  const exactDateInput = document.createElement('input');
  exactDateInput.type = 'checkbox';
  exactDateInput.checked = Boolean(prefs.enhance.exactDate);
  exactDateInput.addEventListener('change', () => {
    prefs.enhance.exactDate = exactDateInput.checked;
    dateFmtSelect.disabled = !exactDateInput.checked;
    persistPrefs();
    refreshExactDates();
  });
  exactDateRow.appendChild(exactDateInput);
  enhanceGroup.appendChild(exactDateRow);

  const dateFmtCol = makeEl('div', 'xk-field-col');
  dateFmtCol.append(makeEl('label', '', t('setDateFormat')), dateFmtSelect);
  enhanceGroup.appendChild(dateFmtCol);

  const addEnhanceToggle = (key, label) => {
    const row = makeEl('label', 'xk-field-row');
    row.appendChild(makeEl('span', '', label));
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(prefs.enhance[key]);
    input.addEventListener('change', () => {
      prefs.enhance[key] = input.checked;
      persistPrefs();
      applyFocusPrefs();
    });
    row.appendChild(input);
    enhanceGroup.appendChild(row);
  };
  addEnhanceToggle('maxVideoQuality', t('setMaxVideoQuality'));
  addEnhanceToggle('fullImages', t('setFullImages'));
  addEnhanceToggle('disableVideoLoop', t('setDisableVideoLoop'));
  addEnhanceToggle('autoUnmuteVideo', t('setAutoUnmuteVideo'));
  form.appendChild(enhanceGroup);

  // 2c. Clean Focus (opt-in, all OFF by default)
  const focusGroup = makeEl('div', 'xk-settings-group');
  focusGroup.appendChild(makeEl('h3', 'xk-settings-title', t('setFocusTitle')));
  focusGroup.appendChild(makeEl('p', 'xk-help', t('setFocusHint')));
  const addFocusToggle = (key, label) => {
    const row = makeEl('label', 'xk-field-row');
    row.appendChild(makeEl('span', '', label));
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(prefs.focus[key]);
    input.addEventListener('change', () => {
      prefs.focus[key] = input.checked;
      persistPrefs();
      if (key === 'forceFollowing' && input.checked) {
        homeFollowingApplied = false;
        homeFollowingAttempts = 0;
      }
      applyFocusPrefs();
    });
    row.appendChild(input);
    focusGroup.appendChild(row);
  };
  addFocusToggle('hideAds', t('setHideAds'));
  addFocusToggle('hideSidebarClutter', t('setHideSidebarClutter'));
  addFocusToggle('forceFollowing', t('setForceFollowing'));
  addFocusToggle('hideDmDrawer', t('setHideDmDrawer'));
  addFocusToggle('eyeCareLight', t('setEyeCareLight'));
  addFocusToggle('wideTimeline', t('setWideTimeline'));
  form.appendChild(focusGroup);

  // 3. Media Downloads settings
  const mediaGroup = makeEl('div', 'xk-settings-group');
  mediaGroup.appendChild(makeEl('h3', 'xk-settings-title', t('setMediaTitle')));

  const fields = {};
  const addCol = (key, label, input) => {
    const col = makeEl('div', 'xk-field-col');
    const lbl = makeEl('label', '', label);
    col.append(lbl, input);
    fields[key] = input;
    mediaGroup.appendChild(col);
    return input;
  };
  const addToggle = (key, label) => {
    const row = makeEl('label', 'xk-field-row');
    row.appendChild(makeEl('span', '', label));
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = Boolean(settings[key]);
    fields[key] = input;
    row.appendChild(input);
    mediaGroup.appendChild(row);
    return input;
  };

  const fnInput = makeEl('input', 'xk-input');
  fnInput.type = 'text';
  fnInput.value = settings.filename;
  addCol('filename', t('setFilename'), fnInput);
  mediaGroup.appendChild(makeEl('p', 'xk-help', t('setFilenameHelp')));
  const preview = makeEl('p', 'xk-preview');
  const updatePreview = () => {
    const sample = { tweetId: '1234567890123456789', author: 'jack', name: 'Jack', date: '2026-11-14T12:00:00Z', media: [{}, {}] };
    preview.textContent = Core.buildFilename(fnInput.value, sample, { type: 'video', index: 1 }, { url: 'https://video.twimg.com/a.mp4', ext: 'mp4' });
  };
  fnInput.addEventListener('input', updatePreview);
  updatePreview();
  mediaGroup.appendChild(preview);

  const concSelect = makeEl('select', 'xk-select');
  for (const [v, l] of [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']]) {
    const o = makeEl('option', '', l);
    o.value = v;
    concSelect.appendChild(o);
  }
  concSelect.value = String(settings.concurrency);
  addCol('concurrency', t('setConcurrency'), concSelect);

  const qualSelect = makeEl('select', 'xk-select');
  for (const [v, l] of [['best', t('setQualityBest')], ['small', t('setQualitySmall')]]) {
    const o = makeEl('option', '', l);
    o.value = v;
    qualSelect.appendChild(o);
  }
  qualSelect.value = settings.quality;
  addCol('quality', t('setQuality'), qualSelect);

  const dirInput = makeEl('input', 'xk-input');
  dirInput.type = 'text';
  dirInput.placeholder = t('setSaveDirPlaceholder');
  dirInput.spellcheck = false;
  dirInput.value = settings.downloadDir;
  addCol('downloadDir', t('setSaveDir'), dirInput);

  const authWrap = makeEl('div', 'xk-folder-auth');
  const authStatus = makeEl('p', 'xk-help');
  authStatus.setAttribute('role', 'status');
  const authBtn = makeBtn('xk-btn-outline xk-btn-sm', t('setAuthorizeBtn'), async () => {
    const dest = Core.parseDestination(dirInput.value);
    if (!dest.ok) { toast(t('toastBadFolder')); dirInput.focus(); return; }
    if (!dest.absolute) { toast(t('toastRelNoAuth')); return; }
    authBtn.disabled = true;
    try {
      const result = await FsAccess.authorize(dest.value);
      authStatus.textContent = result.persisted ? t('setAuthGranted') : t('setAuthSessionOnly');
      toast(t('toastFolderReady', { folder: result.label }));
    } catch (err) {
      authStatus.textContent = err?.code === 'FOLDER_CANCELLED' ? t('toastCancelPick') : (err?.message || t('setAuthMissing'));
      toast(authStatus.textContent);
    } finally {
      authBtn.disabled = false;
    }
  }, 'FOLDER');

  async function updateAuthStatus() {
    const dest = Core.parseDestination(dirInput.value);
    if (!dest.ok) { authStatus.textContent = t('setAuthInvalid'); authBtn.hidden = true; return; }
    if (!dest.absolute) { authStatus.textContent = t('setAuthRelative'); authBtn.hidden = true; return; }
    authBtn.hidden = false;
    if (!FsAccess.supported()) { authStatus.textContent = t('setAuthUnsupported'); return; }
    try {
      const binding = await FsAccess.getBinding();
      authStatus.textContent = binding?.handle && FsAccess.sameLabel(binding.label, dest.value)
        ? t('setAuthGranted')
        : t('setAuthNeedClick');
    } catch (_) {
      authStatus.textContent = t('setAuthMissing');
    }
  }
  dirInput.addEventListener('input', () => { void updateAuthStatus(); });
  authWrap.append(authBtn, authStatus);
  mediaGroup.appendChild(authWrap);

  addToggle('askLocation', t('setAskLocation'));
  addToggle('zip', t('setZip'));
  addToggle('alwaysVisible', t('setAlwaysVisible'));
  addToggle('saveHistory', t('setSaveHistory'));
  addToggle('skipSaved', t('setSkipSaved'));

  const btnRow = makeEl('div', 'xk-row');
  const saveBtn = makeBtn('xk-btn-solid', t('save'), async () => {
    const next = { ...settings };
    for (const [key, input] of Object.entries(fields)) {
      next[key] = input.type === 'checkbox' ? input.checked : input.value;
    }
    next.filename = String(next.filename || '').trim() || mediaDefaults.filename;
    next.concurrency = Number(next.concurrency) || 2;
    const folder = Core.parseDestination(next.downloadDir);
    if (!folder.ok) { toast(t('toastBadFolder')); dirInput.focus(); return; }
    next.downloadDir = folder.value;
    next.downloadDirCleared = !folder.value;
    try {
      await setValue(SETTINGS_KEY, next);
      applySettings(next);
      toast(t('setSavedToast'));
      void updateAuthStatus();
    } catch (_) {
      toast(t('setSaveFailToast'));
    }
  });
  saveBtn.type = 'submit';
  const exportBtn = makeBtn('xk-btn-outline', t('dlExportLog'), () => exportHistory('md'));
  const clearHistBtn = makeBtn('xk-danger-btn', t('setClearHistory'), () => {
    storageTail = storageTail.catch(() => {}).then(async () => {
      try {
        await setValue(HISTORY_KEY, []);
        applyHistory([]);
        updateTabCounts();
        if (drawerOpen && activeTab === 'downloads') renderDownloadsPane();
        toast(t('setHistoryCleared'));
      } catch (_) {}
    });
  });
  btnRow.append(saveBtn, exportBtn, clearHistBtn);
  mediaGroup.appendChild(btnRow);
  form.appendChild(mediaGroup);

  // 3b. Migration & backup (Tampermonkey <-> ScriptCat)
  const backupGroup = makeEl('div', 'xk-settings-group');
  backupGroup.appendChild(makeEl('h3', 'xk-settings-title', t('setBackupTitle')));
  backupGroup.appendChild(makeEl('p', 'xk-help', t('setBackupHint')));
  const backupRow = makeEl('div', 'xk-row');
  const exportBackupBtn = makeBtn('xk-btn-outline', t('setExportBackup'), () => {
    void (async () => {
      try {
        const payload = {
          app: 'x-kit',
          version: '1.2.1',
          exportedAt: new Date().toISOString(),
          prefs: clonePrefs(await getValue(PREFS_KEY, prefs)),
          settings: normalizeSettings(await getValue(SETTINGS_KEY, settings)),
          history: Array.isArray(await getValue(HISTORY_KEY, history))
            ? Core.appendHistory([], await getValue(HISTORY_KEY, history))
            : history,
        };
        triggerFileDownload(JSON.stringify(payload, null, 2), 'x-kit-backup.json', 'application/json;charset=utf-8');
        toast(t('setBackupExported'));
      } catch (_) {
        toast(t('setBackupInvalid'));
      }
    })();
  });
  const importInput = document.createElement('input');
  importInput.type = 'file';
  importInput.accept = 'application/json,.json';
  importInput.hidden = true;
  importInput.addEventListener('click', e => e.stopPropagation());
  importInput.addEventListener('change', () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { toast(t('setBackupInvalid')); return; }
    void file.text().then(text => {
      let data;
      try { data = JSON.parse(text); } catch (_) { toast(t('setBackupInvalid')); return; }
      if (!data || typeof data !== 'object' || data.app !== 'x-kit') {
        toast(t('setBackupInvalid'));
        return;
      }
      storageTail = storageTail.catch(() => {}).then(async () => {
        try {
          const nextPrefs = data.prefs && typeof data.prefs === 'object' ? clonePrefs(data.prefs) : clonePrefs(prefs);
          const nextSettings = data.settings && typeof data.settings === 'object' ? normalizeSettings(data.settings) : settings;
          const nextHistory = Array.isArray(data.history) ? Core.appendHistory([], data.history) : history;
          await setValue(PREFS_KEY, nextPrefs);
          await setValue(SETTINGS_KEY, nextSettings);
          await setValue(HISTORY_KEY, nextHistory);
          prefs = nextPrefs;
          i18n.setLang(prefs.lang);
          applySettings(nextSettings);
          applyHistory(nextHistory);
          syncRewindObserver();
          applyFocusPrefs();
          refreshExactDates();
          fullMediaScanNeeded = true;
          if (prefs.modules.media || prefs.modules.markdown || prefs.focus.hideAds || prefs.enhance.exactDate) scheduleMediaScan();
          else removeMediaButtons();
          updateTabLabels();
          updateTabCounts();
          updateNavAnchor();
          updateProfileTopAnchor();
          refreshMediaButtonTitles();
          if (drawerOpen) renderActiveTab();
          toast(t('setBackupImported', { count: nextHistory.length }));
        } catch (_) {
          toast(t('setBackupInvalid'));
        }
      });
    }).catch(() => toast(t('setBackupInvalid')));
  });
  const importBackupBtn = makeBtn('xk-btn-outline', t('setImportBackup'), () => importInput.click());
  backupRow.append(exportBackupBtn, importBackupBtn, importInput);
  backupGroup.appendChild(backupRow);
  form.appendChild(backupGroup);

  // 4. Keyboard shortcuts reference
  const kbGroup = makeEl('div', 'xk-settings-group');
  kbGroup.appendChild(makeEl('h3', 'xk-settings-title', t('setShortcutsHint')));
  const shortcuts = [
    ['Alt+T', t('tabTop')],
    ['Alt+R', t('tabRewind')],
    ['Alt+D', t('tabDownloads')],
    ['Alt+X', t('brandName')],
    ['Esc', t('close')],
  ];
  for (const [combo, desc] of shortcuts) {
    const row = makeEl('div', 'xk-field-row');
    row.append(makeEl('span', '', desc), makeEl('span', 'xk-tag', combo));
    kbGroup.appendChild(row);
  }
  form.appendChild(kbGroup);

  form.addEventListener('submit', e => {
    e.preventDefault();
    saveBtn.click();
  });

  body.appendChild(form);
  pane.appendChild(body);
  updateHeaderMeta();
  void updateAuthStatus();
}

/* ==================== GLOBAL SHORTCUTS & OUTSIDE CLICK ==================== */
function bindGlobalEvents() {
  document.addEventListener('keydown', e => {
    if (!e) return;
    if (e.key === 'Escape' && (drawerOpen || modalNode)) {
      if (modalNode && typeof modalNode._close === 'function') modalNode._close();
      else closeDrawer();
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (uiHost && path.includes(uiHost)) return;
    if (isEditableTarget(e.target)) return;
    const key = String(e.key || '').toLowerCase();
    if (key === 't') {
      e.preventDefault();
      if (prefs.modules.top) openDrawer('top');
    } else if (key === 'r') {
      e.preventDefault();
      if (prefs.modules.rewind) openDrawer('rewind');
    } else if (key === 'd') {
      e.preventDefault();
      if (prefs.modules.media) openDrawer('downloads');
    } else if (key === 'x') {
      e.preventDefault();
      if (drawerOpen) closeDrawer();
      else openDrawer(smartDefaultTab());
    }
  });

  document.addEventListener('click', e => {
    if (!drawerOpen || !drawerEl) return;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (uiHost && path.includes(uiHost)) return;
    for (const node of path) {
      if (!node || typeof node.nodeType !== 'number' || node.nodeType !== 1) continue;
      if (
        node.id === NAV_BTN_ID ||
        node.id === PROFILE_TOP_BTN_ID ||
        node.classList?.contains('xmd-plus-download') ||
        node.classList?.contains('xmd-plus-all') ||
        node.classList?.contains('xmd-plus-md') ||
        node.classList?.contains('xkit-action-cluster')
      ) {
        return;
      }
    }
    closeDrawer();
  });

  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => updateNavAnchor({ checkCompact: true }), 150);
  });

  // M4 delegated capture-phase video playback listeners (attached once).
  const onGesture = () => {
    if (prefs.enhance.disableVideoLoop || prefs.enhance.autoUnmuteVideo) {
      videoController.markUserGesture();
    }
  };
  document.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  document.addEventListener('keydown', onGesture, { capture: true, passive: true });
  document.addEventListener('play', e => {
    if (e.target && e.target.tagName === 'VIDEO' && (prefs.enhance.disableVideoLoop || prefs.enhance.autoUnmuteVideo)) {
      videoController.onPlay(e.target);
    }
  }, true);
  document.addEventListener('ended', e => {
    if (e.target && e.target.tagName === 'VIDEO' && prefs.enhance.disableVideoLoop) {
      videoController.onEnded(e.target);
    }
  }, true);
  document.addEventListener('volumechange', e => {
    if (e.target && e.target.tagName === 'VIDEO' && prefs.enhance.autoUnmuteVideo) {
      videoController.onVolumeChange(e.target);
    }
  }, true);
}

function registerMenus() {
  if (menuRegistered || typeof GM_registerMenuCommand !== 'function') return;
  menuRegistered = true;
  GM_registerMenuCommand(t('menuTop'), () => openDrawer('top'));
  GM_registerMenuCommand(t('bmMenu'), () => {
    if (currentRoute.pageType === 'bookmarks') openDrawer('top');
    else location.href = location.origin + '/i/bookmarks';
  });
  GM_registerMenuCommand(t('menuRewind'), () => openDrawer('rewind'));
  GM_registerMenuCommand(t('menuDownloads'), () => openDrawer('downloads'));
  GM_registerMenuCommand(t('menuSettings'), () => openDrawer('settings'));
  GM_registerMenuCommand(t('menuExportHistory'), () => exportHistory('md'));
}

/* ==================== BOOTSTRAP ==================== */
// Install network & history hooks synchronously at document-start.
observePageNetwork();

async function init() {
  try {
    const savedPrefs = await getValue(PREFS_KEY, null);
    if (savedPrefs && typeof savedPrefs === 'object') {
      prefs = clonePrefs(savedPrefs);
      i18n.setLang(prefs.lang);
    }
    const rawSettings = await getValue(SETTINGS_KEY, {});
    const rawDirEmpty = !rawSettings || typeof rawSettings !== 'object' || !String(rawSettings.downloadDir || '').trim();
    applySettings(rawSettings);
    applyHistory(await getValue(HISTORY_KEY, []));
    if (rawDirEmpty && !settings.downloadDirCleared && FsAccess.supported()) {
      try {
        const binding = await FsAccess.getBinding();
        if (binding?.handle && binding.label) {
          const check = Core.parseDestination(binding.label);
          if (check.ok && check.absolute) {
            const inherited = { ...settings, downloadDir: check.value };
            applySettings(inherited);
            void setValue(SETTINGS_KEY, inherited).catch(() => {});
          }
        }
      } catch (_) {}
    }
  } catch (_) {
    applySettings({});
  }

  if (typeof GM_addValueChangeListener === 'function') {
    GM_addValueChangeListener(SETTINGS_KEY, (_k, _o, v) => applySettings(v));
    GM_addValueChangeListener(HISTORY_KEY, (_k, _o, v) => applyHistory(v));
    GM_addValueChangeListener(PREFS_KEY, (_k, _o, v) => {
      if (!v || typeof v !== 'object') return;
      const prevScanKey = `${prefs.modules.media}|${prefs.modules.markdown}|${prefs.focus.hideAds}|${prefs.enhance.exactDate}|${prefs.enhance.dateFormat}`;
      const prevExactKey = `${prefs.enhance.exactDate}|${prefs.enhance.dateFormat}`;
      const prevForceFollowing = prefs.focus.forceFollowing;
      prefs = clonePrefs(v);
      if (!prevForceFollowing && prefs.focus.forceFollowing) {
        homeFollowingApplied = false;
        homeFollowingAttempts = 0;
      }
      i18n.setLang(prefs.lang);
      syncRewindObserver();
      applyFocusPrefs();
      const nextExactKey = `${prefs.enhance.exactDate}|${prefs.enhance.dateFormat}`;
      if (nextExactKey !== prevExactKey) refreshExactDates();
      const nextScanKey = `${prefs.modules.media}|${prefs.modules.markdown}|${prefs.focus.hideAds}|${prefs.enhance.exactDate}|${prefs.enhance.dateFormat}`;
      if (!prefs.modules.media) removeMediaButtons();
      if (!prefs.modules.markdown) removeMarkdownButtons();
      if (!prefs.enhance.exactDate) removeExactDates();
      if (!prefs.modules.media && !prefs.modules.markdown && !prefs.focus.hideAds && !prefs.enhance.exactDate) {
        dirtyMediaRoots.clear();
      } else if (nextScanKey !== prevScanKey) {
        fullMediaScanNeeded = true;
        scheduleMediaScan();
      }
      updateTabLabels();
      updateNavAnchor();
      updateProfileTopAnchor();
      refreshMediaButtonTitles();
      if (drawerOpen) renderActiveTab();
    });
  }

  if (!document.body) {
    await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  }

  injectPageCss();
  mountShell();
  syncTheme();
  observeTheme();
  applyFocusPrefs();
  refreshExactDates();
  bindGlobalEvents();
  registerMenus();
  if (window.__xkitTest) {
    window.__xkitTest.clearAllTopCaches = () => topState.clearAllCaches();
  }

  void initRewindStore();
  syncRewindObserver();

  pageObserver = new MutationObserver(changes => {
    const scanEnabled = prefs.modules.media || prefs.modules.markdown || prefs.focus.hideAds || prefs.enhance.exactDate;
    let relevantAnchors = false;
    let relevantMedia = false;
    for (const m of changes) {
      const target = m.target;
      if (target && target.nodeType === 1 && isInsideOwnNode(target)) continue;
      if (m.type === 'attributes') {
        if (!scanEnabled) continue;
        if (target && target.nodeType === 1) {
          const attr = m.attributeName;
          if (attr === 'datetime') {
            if (target.tagName !== 'TIME') continue;
          } else if (attr === 'src' || attr === 'poster') {
            const tag = target.tagName;
            const srcVal = target.getAttribute?.('src') || target.currentSrc || '';
            const isMediaEl = tag === 'VIDEO' || (tag === 'IMG' && String(srcVal).includes('pbs.twimg.com/media/'));
            if (!isMediaEl) continue;
          } else if (attr === 'href') {
            if (!target.closest?.(MEDIA_SCOPE_SELECTOR)) continue;
          }
          relevantMedia = true;
          const scope = target.closest?.(MEDIA_SCOPE_SELECTOR);
          if (scope) dirtyMediaRoots.add(scope);
          else dirtyMediaRoots.add(target);
        }
        continue;
      }
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (
          n.id === HOST_ID ||
          n.id === NAV_BTN_ID ||
          n.id === PROFILE_TOP_BTN_ID ||
          n.classList?.contains('xmd-plus-download') ||
          n.classList?.contains('xmd-plus-all') ||
          n.classList?.contains('xmd-plus-md') ||
          n.classList?.contains('xkit-action-cluster') ||
          n.classList?.contains('xkit-exact-time')
        ) continue;
        relevantAnchors = true;
        if (scanEnabled) {
          relevantMedia = true;
          dirtyMediaRoots.add(n);
        }
      }
    }
    if (relevantAnchors) {
      scheduleAnchors();
      if (prefs.focus.forceFollowing && isHomePath(location.pathname) && !homeFollowingApplied && homeFollowingAttempts < 8) {
        maybeForceFollowing();
      }
    }
    if (relevantMedia && scanEnabled) scheduleMediaScan();
  });
  pageObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'poster', 'href', 'datetime'],
  });

  setInterval(() => {
    if (document.visibilityState !== 'hidden') handleRouteChange(location.href);
  }, 600);

  if (prefs.modules.top && isTopRankingRoute()) {
    topState.runDomFallbackScan();
  }
  maybeForceFollowing();
  fullMediaScanNeeded = true;
  ensureAnchors();
  scanMediaButtons();
}

void init().catch(error => {
  console.warn('[X Kit]', error?.code || error?.name || error);
});

})();
