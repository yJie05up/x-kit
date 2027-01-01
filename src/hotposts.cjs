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
module.exports = createHotPosts;
