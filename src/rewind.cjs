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

module.exports = createRewind;
