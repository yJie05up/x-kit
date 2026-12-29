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
module.exports = createMarkdown;
