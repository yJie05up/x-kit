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

module.exports = createEnhancements;
