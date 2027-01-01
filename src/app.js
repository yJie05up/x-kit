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

const PAGE_STYLE = '__XKIT_PAGE_STYLE__';
const SHADOW_STYLE = '__XKIT_SHADOW_STYLE__';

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
