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
module.exports = createCore;
