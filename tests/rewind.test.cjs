const test = require('node:test');
const assert = require('node:assert/strict');
const createRewind = require('../src/rewind.cjs');

// Minimal fake DOM with selector matching sufficient for legacy & Dec 2026 layouts.
function parseAttrs(attrs = {}) {
  const map = new Map();
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) map.set(k.toLowerCase(), String(v));
  }
  return map;
}

function makeText(value) {
  return { nodeType: 3, nodeValue: String(value), parentElement: null };
}

function makeEl(tag, attrs = {}, children = []) {
  const attrMap = parseAttrs(attrs);
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    attrs: attrMap,
    childNodes: [],
    parentElement: null,
    isConnected: true,
    dataset: {},
    get src() { return attrMap.get('src') || ''; },
    get currentSrc() { return attrMap.get('currentsrc') || attrMap.get('src') || ''; },
    get poster() { return attrMap.get('poster') || ''; },
    get href() { return attrMap.get('href') || ''; },
    get alt() { return attrMap.get('alt') || ''; },
    get className() { return attrMap.get('class') || ''; },
    get firstElementChild() { return el.childNodes.find((c) => c.nodeType === 1) || null; },
    getAttribute(name) {
      const k = name.toLowerCase();
      return attrMap.has(k) ? attrMap.get(k) : null;
    },
    matches(selector) {
      return matchesAny(el, selector);
    },
    closest(selector) {
      let cur = el;
      while (cur) {
        if (matchesAny(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    querySelectorAll(selector) {
      const results = [];
      (function walk(node) {
        for (const c of node.childNodes) {
          if (c.nodeType !== 1) continue;
          if (matchesAny(c, selector)) results.push(c);
          walk(c);
        }
      })(el);
      return results;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] || null;
    },
  };
  for (const [k, v] of attrMap.entries()) {
    if (k.startsWith('data-')) {
      const prop = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[prop] = v;
    }
  }
  for (const child of children) {
    if (!child) continue;
    const node = typeof child === 'string' ? makeText(child) : child;
    node.parentElement = el;
    el.childNodes.push(node);
  }
  return el;
}

function matchesSimple(el, part) {
  let s = part.trim();
  if (!s) return false;

  const negations = [];
  s = s.replace(/:not\(([^)]+)\)/g, (_, inner) => {
    negations.push(inner.trim());
    return '';
  });

  const attrs = [];
  s = s.replace(/\[([^\]]+)\]/g, (_, expr) => {
    attrs.push(expr.trim());
    return '';
  });

  const idMatch = s.match(/#([\w-]+)/);
  if (idMatch) {
    if (el.getAttribute('id') !== idMatch[1]) return false;
    s = s.replace(idMatch[0], '');
  }

  const classes = [];
  s = s.replace(/\.([\w-]+)/g, (_, cls) => {
    classes.push(cls);
    return '';
  });

  const tag = s.trim();
  if (tag && tag !== '*' && el.tagName !== tag.toUpperCase()) return false;

  const elClasses = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean);
  for (const cls of classes) {
    if (!elClasses.includes(cls)) return false;
  }

  for (const expr of attrs) {
    const m = expr.match(/^([\w-]+)(?:([*^$]?=)"?([^"]*)"?)?$/);
    if (!m) return false;
    const [, name, op, val] = m;
    const actual = el.getAttribute(name);
    if (actual === null) return false;
    if (!op) continue;
    if (op === '=' && actual !== val) return false;
    if (op === '*=' && !actual.includes(val)) return false;
    if (op === '$=' && !actual.endsWith(val)) return false;
    if (op === '^=' && !actual.startsWith(val)) return false;
  }

  for (const neg of negations) {
    if (matchesCompoundChain(el, neg)) return false;
  }
  return true;
}

function splitCombinators(chain) {
  const tokens = [];
  let cur = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  for (const ch of chain.trim()) {
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    if (/\s/.test(ch) && parenDepth === 0 && bracketDepth === 0) {
      if (cur) { tokens.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function matchesCompoundChain(el, chain) {
  const tokens = splitCombinators(chain);
  if (!matchesSimple(el, tokens[tokens.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = tokens.length - 2; i >= 0; i--) {
    let found = false;
    while (cur) {
      if (matchesSimple(cur, tokens[i])) {
        found = true;
        cur = cur.parentElement;
        break;
      }
      cur = cur.parentElement;
    }
    if (!found) return false;
  }
  return true;
}

function matchesAny(el, selector) {
  if (!el || el.nodeType !== 1) return false;
  return selector.split(',').some((part) => matchesCompoundChain(el, part));
}

function makeFakeDoc(rootChildren = []) {
  const body = makeEl('body', {}, rootChildren);
  return {
    body,
    documentElement: makeEl('html', {}, [body]),
    querySelectorAll(sel) { return body.querySelectorAll(sel); },
    querySelector(sel) { return body.querySelector(sel); },
  };
}

const Rewind = createRewind();

test('exports required constants and helpers', () => {
  assert.equal(Rewind.MAX_ITEMS, 3000);
  assert.equal(Rewind.PAGE_SIZE, 80);
  assert.equal(Rewind.SESSION_GAP, 600000);
  assert.equal(Rewind.TWEET_SELECTOR, 'article[data-testid="tweet"], div[role="article"][data-href]');
  for (const name of [
    'isVideo', 'isImage', 'idTime', 'sizedMediaUrl', 'normText',
    'extractFromArticle', 'mergeItems', 'filterAndSearch', 'groupBySession',
    'createRewindStore', 'createHomeObserver',
  ]) {
    assert.equal(typeof Rewind[name], 'function', `expected ${name} to be a function`);
  }
});

test('idTime decodes X snowflake IDs and rejects invalid values', () => {
  const ts = Date.parse('2026-11-09T10:00:00.000Z');
  const id = ((BigInt(ts - 1288834974657) << 22n) | 12345n).toString();
  assert.equal(Rewind.idTime(id), '2026-11-09T10:00:00.000Z');
  assert.equal(Rewind.idTime(''), '');
  assert.equal(Rewind.idTime('not-a-snowflake'), '');
  assert.equal(Rewind.idTime(null), '');
  assert.equal(Rewind.idTime(-1), '');
});

test('isVideo, isImage, and sizedMediaUrl enforce media classification and https validation', () => {
  const photoLarge = 'https://pbs.twimg.com/media/ABC123.jpg?format=jpg&name=large';
  const photoSmall = 'https://pbs.twimg.com/media/ABC123.jpg?format=jpg&name=small';
  const videoPoster = 'https://pbs.twimg.com/ext_tw_video_thumb/999/pu/img/thumb.jpg';
  const cardImg = 'https://pbs.twimg.com/card_img/12345/preview?format=jpg&name=600x314';

  assert.equal(Rewind.sizedMediaUrl(photoLarge), photoSmall);
  assert.equal(Rewind.sizedMediaUrl(videoPoster), videoPoster);
  assert.equal(Rewind.sizedMediaUrl('http://pbs.twimg.com/media/ABC.jpg?name=large'), '');
  assert.equal(Rewind.sizedMediaUrl('blob:https://x.com/uuid-123'), '');
  assert.equal(Rewind.sizedMediaUrl('data:image/svg+xml,<svg/>'), '');
  assert.equal(Rewind.sizedMediaUrl('https://user:pass@pbs.twimg.com/media/ABC.jpg'), '');
  assert.equal(Rewind.sizedMediaUrl('javascript:alert(1)'), '');
  assert.equal(Rewind.sizedMediaUrl('  https://pbs.twimg.com/media/ABC123.jpg?format=jpg&name=large  '), photoSmall);
  assert.equal(Rewind.sizedMediaUrl('https://pbs.twimg.com/media/\nABC.jpg?name=large'), '');
  assert.equal(Rewind.sizedMediaUrl('https://pbs.twimg.com/media/\rABC.jpg?name=large'), '');
  assert.equal(Rewind.sizedMediaUrl('https://pbs.twimg.com/media/\tABC.jpg?name=large'), '');
  assert.equal(Rewind.sizedMediaUrl('https://pbs.twimg.com/media/\x00ABC.jpg?name=large'), '');
  assert.equal(Rewind.sizedMediaUrl('https://pbs.twimg.com/media/ABC\x7f.jpg?name=large'), '');

  assert.equal(Rewind.isVideo(videoPoster), true);
  assert.equal(Rewind.isImage(videoPoster), false);
  assert.equal(Rewind.isVideo(photoSmall), false);
  assert.equal(Rewind.isImage(photoSmall), true);
  assert.equal(Rewind.isVideo(cardImg), false);
  assert.equal(Rewind.isImage(cardImg), false);
});

test('legacy article[data-testid="tweet"] extracts fields, strips translation, separates quote, validates https, caps 4 media', () => {
  const tweetId = '1999999999999999999';
  const article = makeEl('article', { 'data-testid': 'tweet', role: 'article' }, [
    makeEl('span', { 'data-testid': 'socialContext' }, ['Alice reposted']),
    makeEl('div', { 'data-testid': 'Tweet-User-Avatar' }, [
      makeEl('img', { src: 'https://pbs.twimg.com/profile_images/1/avatar.jpg' }),
    ]),
    makeEl('div', { 'data-testid': 'User-Name' }, [
      makeEl('div', {}, [
        makeEl('span', {}, ['Bob', makeEl('img', { alt: '🔥', src: '' })]),
      ]),
      makeEl('div', {}, [
        makeEl('a', { href: '/bob' }, ['@bob']),
        makeEl('a', { href: `/bob/status/${tweetId}` }, [
          makeEl('time', { datetime: '2026-11-09T10:00:00.000Z' }, ['1h']),
        ]),
      ]),
    ]),
    makeEl('div', { 'data-testid': 'tweetText' }, [
      makeEl('span', {}, [
        'Hello ',
        makeEl('br'),
        'world',
        makeEl('font', { class: 'notranslate immersive-translate-target-wrapper' }, [
          makeEl('br'),
          makeEl('font', { class: 'notranslate immersive-translate-target-translation-block-wrapper' }, ['你好世界']),
        ]),
      ]),
    ]),
    makeEl('div', { 'data-testid': 'tweetPhoto' }, [makeEl('img', { src: 'https://pbs.twimg.com/media/P1.jpg?format=jpg&name=large' })]),
    makeEl('div', { 'data-testid': 'tweetPhoto' }, [makeEl('img', { src: 'https://pbs.twimg.com/media/P1.jpg?format=jpg&name=small' })]),
    makeEl('div', { 'data-testid': 'tweetPhoto' }, [makeEl('img', { src: 'blob:https://x.com/temp' })]),
    makeEl('div', { 'data-testid': 'tweetPhoto' }, [makeEl('img', { src: 'http://pbs.twimg.com/media/INSECURE.jpg' })]),
    makeEl('div', { 'data-testid': 'tweetPhoto' }, [makeEl('img', { src: 'https://pbs.twimg.com/media/P2.jpg?format=jpg&name=medium' })]),
    makeEl('div', { 'data-testid': 'videoPlayer' }, [makeEl('video', { poster: 'https://pbs.twimg.com/ext_tw_video_thumb/42/pu/img/v.jpg' })]),
    makeEl('div', { 'data-testid': 'card.wrapper' }, [makeEl('img', { src: 'https://pbs.twimg.com/card_img/7/card.jpg' })]),
    makeEl('div', { 'data-testid': 'tweetPhoto' }, [makeEl('img', { src: 'https://pbs.twimg.com/media/P5.jpg?format=jpg&name=orig' })]),
    makeEl('div', { role: 'link', tabindex: '0' }, [
      makeEl('div', { 'data-testid': 'User-Name' }, [makeEl('div', {}, ['Quoted Person'])]),
      makeEl('a', { href: '/qp/status/888' }, [makeEl('time', { datetime: '2026-11-08T08:00:00.000Z' }, ['1d'])]),
      makeEl('div', { 'data-testid': 'tweetText' }, [
        makeEl('span', {}, [
          'Quoted body',
          makeEl('span', { class: 'immersive-translate-target-inner' }, ['引用译文']),
        ]),
      ]),
      makeEl('div', { 'data-testid': 'tweetPhoto' }, [makeEl('img', { src: 'https://pbs.twimg.com/media/QUOTED.jpg?format=jpg&name=small' })]),
    ]),
  ]);

  const item = Rewind.extractFromArticle(article);
  assert.ok(item);
  assert.equal(item.id, tweetId);
  assert.equal(item.handle, 'bob');
  assert.equal(item.name, 'Bob🔥');
  assert.equal(item.url, `https://x.com/bob/status/${tweetId}`);
  assert.equal(item.avatar, 'https://pbs.twimg.com/profile_images/1/avatar.jpg');
  assert.equal(item.text, 'Hello \nworld');
  assert.equal(item.context, 'Alice reposted');
  assert.equal(item.postedAt, '2026-11-09T10:00:00.000Z');
  assert.deepEqual(item.quote, { name: 'Quoted Person', text: 'Quoted body' });
  assert.deepEqual(item.media, [
    'https://pbs.twimg.com/media/P1.jpg?format=jpg&name=small',
    'https://pbs.twimg.com/media/P2.jpg?format=jpg&name=small',
    'https://pbs.twimg.com/ext_tw_video_thumb/42/pu/img/v.jpg',
    'https://pbs.twimg.com/card_img/7/card.jpg',
  ]);
});

test('legacy ad without timestamp link is skipped and elements inside #xkit-ui / #xmd-plus-ui are ignored', () => {
  const adArticle = makeEl('article', { 'data-testid': 'tweet', role: 'article' }, [
    makeEl('div', { 'data-testid': 'User-Name' }, [
      makeEl('div', {}, ['Sponsor']),
      makeEl('div', {}, [makeEl('span', {}, ['Ad'])]),
    ]),
    makeEl('div', { 'data-testid': 'tweetText' }, ['Buy now']),
    makeEl('div', { role: 'link' }, [
      makeEl('a', { href: '/quoted/status/123456' }, [makeEl('time', { datetime: '2026-11-09T09:00:00.000Z' }, ['2h'])]),
    ]),
  ]);
  assert.equal(Rewind.extractFromArticle(adArticle), null);

  const validTweet = (id) => makeEl('article', { 'data-testid': 'tweet' }, [
    makeEl('a', { href: `/u/status/${id}` }, [makeEl('time', { datetime: '2026-11-09T10:00:00.000Z' }, ['1h'])]),
  ]);
  const insideXkit = makeEl('div', { id: 'xkit-ui' }, [validTweet('100001')]).childNodes[0];
  const insideXmd = makeEl('div', { id: 'xmd-plus-ui' }, [validTweet('100002')]).childNodes[0];
  assert.equal(Rewind.extractFromArticle(insideXkit), null);
  assert.equal(Rewind.extractFromArticle(insideXmd), null);
});

test('Dec 2026 div[role="article"][data-href] extracts fields, excludes video avatar, skips ads, and rejects http avatar', () => {
  const ts = Date.parse('2026-12-10T12:00:00.000Z');
  const id = ((BigInt(ts - 1288834974657) << 22n) | 7n).toString();
  const prefix = `_r_${id}_`;

  const post = makeEl('div', { role: 'article', tabindex: '0', 'data-href': `/carol/status/${id}` }, [
    makeEl('article', { role: 'none' }, [
      makeEl('div', { id: `${prefix}-social` }, [makeEl('a', { href: '/rt' }, ['Dave reposted'])]),
      makeEl('div', { class: 'x-avatar' }, [makeEl('img', { alt: '@carol', src: 'https://pbs.twimg.com/profile_images/9/carol.jpg' })]),
      makeEl('div', { id: `${prefix}-author` }, [
        makeEl('div', { dir: 'auto' }, ['Carol']),
      ]),
      makeEl('a', { id: `${prefix}-time`, href: `/carol/status/${id}` }, ['1h']),
      makeEl('div', { class: 'letterforms-chirp', dir: 'auto', lang: 'en' }, [
        makeEl('span', { id: `${prefix}-text` }, [
          'New layout post',
          makeEl('font', { class: 'immersive-translate-target-wrapper' }, ['新布局帖子']),
        ]),
      ]),
      makeEl('div', { id: `${prefix}-attachments` }, [
        makeEl('div', { 'aria-label': 'Video', role: 'group' }, [
          makeEl('video', { poster: 'https://pbs.twimg.com/ext_tw_video_thumb/55/pu/img/p.jpg' }),
          makeEl('img', { alt: 'Video thumbnail', src: 'https://pbs.twimg.com/ext_tw_video_thumb/55/pu/img/p.jpg' }),
          makeEl('div', { class: 'x-avatar' }, [makeEl('img', { alt: '@src', src: 'https://pbs.twimg.com/profile_images/5/src.jpg' })]),
        ]),
        makeEl('a', { 'aria-label': 'Image', href: `/carol/status/${id}/photo/1` }, [
          makeEl('img', { alt: 'Image', src: 'https://pbs.twimg.com/media/NEW1.jpg?format=jpg&name=large' }),
        ]),
        makeEl('div', { 'data-slot': 'embedded-tweet-frame', role: 'link', tabindex: '0', 'data-href': '/qp/status/999' }, [
          makeEl('div', { class: 'x-avatar' }, [makeEl('img', { alt: '@qp', src: 'https://pbs.twimg.com/profile_images/3/qp.jpg' })]),
          makeEl('div', { dir: 'auto' }, ['QP Name']),
          makeEl('div', { class: 'letterforms-chirp', dir: 'auto', lang: 'en' }, ['QP Text']),
          makeEl('img', { alt: 'Image', src: 'https://pbs.twimg.com/media/QP_IMG.jpg?format=jpg&name=small' }),
        ]),
      ]),
    ]),
  ]);

  const item = Rewind.extractFromArticle(post);
  assert.ok(item);
  assert.equal(item.id, id);
  assert.equal(item.handle, 'carol');
  assert.equal(item.name, 'Carol');
  assert.equal(item.avatar, 'https://pbs.twimg.com/profile_images/9/carol.jpg');
  assert.equal(item.text, 'New layout post');
  assert.equal(item.context, 'Dave reposted');
  assert.equal(item.postedAt, '2026-12-10T12:00:00.000Z');
  assert.deepEqual(item.quote, { name: 'QP Name', text: 'QP Text' });
  assert.deepEqual(item.media, [
    'https://pbs.twimg.com/ext_tw_video_thumb/55/pu/img/p.jpg',
    'https://pbs.twimg.com/media/NEW1.jpg?format=jpg&name=small',
  ]);

  // Promoted post and post missing -time are skipped.
  const promoted = makeEl('div', { role: 'article', 'data-href': `/ad/status/${id}` }, [
    makeEl('a', { id: `${prefix}-promoted`, href: '/ad' }, ['Ad']),
    makeEl('a', { id: `${prefix}-time`, href: `/ad/status/${id}` }, ['1h']),
  ]);
  const noTime = makeEl('div', { role: 'article', 'data-href': `/ad/status/${id}` }, [
    makeEl('div', { id: `${prefix}-author` }, [makeEl('div', { dir: 'auto' }, ['Ghost'])]),
  ]);
  assert.equal(Rewind.extractFromArticle(promoted), null);
  assert.equal(Rewind.extractFromArticle(noTime), null);

  // Non-HTTPS avatar is stripped to empty string.
  const insecureAvatar = makeEl('div', { role: 'article', 'data-href': `/eve/status/${id}` }, [
    makeEl('div', { class: 'x-avatar' }, [makeEl('img', { alt: '@eve', src: 'http://pbs.twimg.com/profile_images/1/eve.jpg' })]),
    makeEl('a', { id: `${prefix}-time`, href: `/eve/status/${id}` }, ['1h']),
  ]);
  assert.equal(Rewind.extractFromArticle(insecureAvatar).avatar, '');
});

test('mergeItems keeps earliest seenAt, fills newly loaded fields, and caps at 3000 newest items', () => {
  const map = new Map();
  const changed1 = Rewind.mergeItems(map, [
    { id: '1', handle: 'a', name: 'A', avatar: '', text: '', quote: null, media: ['https://pbs.twimg.com/media/1.jpg'], context: '', postedAt: '', seenAt: 2000 },
  ]);
  assert.equal(changed1, true);

  const changed2 = Rewind.mergeItems(map, [
    {
      id: '1', handle: 'a', name: 'A',
      avatar: 'https://pbs.twimg.com/profile_images/1/a.jpg',
      text: 'Loaded text',
      quote: { name: 'Q', text: 'QT' },
      media: ['https://pbs.twimg.com/media/1.jpg', 'https://pbs.twimg.com/media/2.jpg'],
      context: 'Reposted',
      postedAt: '2026-11-09T10:00:00.000Z',
      seenAt: 1500,
    },
  ]);
  assert.equal(changed2, true);
  assert.equal(map.get('1').seenAt, 1500);
  assert.equal(map.get('1').avatar, 'https://pbs.twimg.com/profile_images/1/a.jpg');
  assert.equal(map.get('1').text, 'Loaded text');
  assert.deepEqual(map.get('1').quote, { name: 'Q', text: 'QT' });
  assert.equal(map.get('1').media.length, 2);

  // Later seenAt and shorter media do not overwrite existing richer data.
  const changed3 = Rewind.mergeItems(map, [
    { id: '1', handle: 'a', name: 'A', avatar: '', text: '', quote: null, media: ['https://pbs.twimg.com/media/1.jpg'], seenAt: 5000 },
  ]);
  assert.equal(changed3, false);
  assert.equal(map.get('1').seenAt, 1500);
  assert.equal(map.get('1').media.length, 2);

  // Cap at MAX_ITEMS (3000) keeping the newest by seenAt.
  const bulk = Array.from({ length: 3050 }, (_, idx) => ({
    id: `bulk-${idx}`,
    handle: 'u',
    name: 'U',
    media: [],
    seenAt: 10000 + idx,
  }));
  Rewind.mergeItems(map, bulk);
  assert.equal(map.size, 3000);
  assert.equal(map.has('1'), false);
  assert.equal(map.has('bulk-0'), false);
  assert.equal(map.has('bulk-50'), true);
  assert.equal(map.has('bulk-3049'), true);
});

test('normText and filterAndSearch support CJK-aware matching and all 5 filters sorted newest-seen first', () => {
  assert.equal(Rewind.normText('用 AI 写代码 2026'), '用ai写代码2026');
  assert.equal(Rewind.normText('Hello World'), 'hello world');
  assert.equal(Rewind.normText('中文 测试'), '中文测试');

  const items = [
    { id: '1', name: 'Alpha', handle: 'alpha', text: 'Plain text', media: [], quote: null, context: '', seenAt: 1000 },
    { id: '2', name: 'Beta', handle: 'beta', text: '用AI写代码 2026 指南', media: ['https://pbs.twimg.com/media/IMG.jpg?format=jpg&name=small'], quote: null, context: '', seenAt: 3000 },
    { id: '3', name: 'Gamma', handle: 'gamma', text: 'Video clip', media: ['https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/v.jpg'], quote: null, context: '', seenAt: 2000 },
    { id: '4', name: 'Delta', handle: 'delta', text: 'Commentary', media: ['https://pbs.twimg.com/card_img/99/c.jpg'], quote: { name: 'QAuthor', text: 'Quoted 精华' }, context: '', seenAt: 5000 },
    { id: '5', name: 'Epsilon', handle: 'eps', text: 'Shared post', media: [], quote: null, context: 'Bob reposted', seenAt: 4000 },
  ];

  assert.deepEqual(Rewind.filterAndSearch(items, { filter: 'all' }).map((i) => i.id), ['4', '5', '2', '3', '1']);
  assert.deepEqual(Rewind.filterAndSearch(items, { filter: 'images' }).map((i) => i.id), ['2']);
  assert.deepEqual(Rewind.filterAndSearch(items, { filter: 'videos' }).map((i) => i.id), ['3']);
  assert.deepEqual(Rewind.filterAndSearch(items, { filter: 'quotes' }).map((i) => i.id), ['4']);
  assert.deepEqual(Rewind.filterAndSearch(items, { filter: 'reposts' }).map((i) => i.id), ['5']);

  assert.deepEqual(Rewind.filterAndSearch(items, { query: '用 ai 写代码2026' }).map((i) => i.id), ['2']);
  assert.deepEqual(Rewind.filterAndSearch(items, { query: 'quoted精华' }).map((i) => i.id), ['4']);
  assert.deepEqual(Rewind.filterAndSearch(items, { filter: 'images', query: 'video' }).map((i) => i.id), []);
});

test('groupBySession splits on gaps greater than sessionGapMs', () => {
  const items = [
    { id: 'a', seenAt: 2000000 },
    { id: 'b', seenAt: 1500000 }, // gap 500s <= 600s
    { id: 'c', seenAt: 900000 },  // gap 600s == 600s (same session)
    { id: 'd', seenAt: 299999 },  // gap 600.001s > 600s (new session)
  ];
  const groups = Rewind.groupBySession(items, 600000);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].sessionAt, 2000000);
  assert.deepEqual(groups[0].items.map((i) => i.id), ['a', 'b', 'c']);
  assert.equal(groups[1].sessionAt, 299999);
  assert.deepEqual(groups[1].items.map((i) => i.id), ['d']);
  assert.deepEqual(Rewind.groupBySession([]), []);
});

test('createRewindStore falls back to getValue/setValue when IndexedDB is unavailable or fails', async () => {
  const kv = new Map();
  const storeNoIdb = Rewind.createRewindStore({
    indexedDB: null,
    getValue: async (k, def) => (kv.has(k) ? kv.get(k) : def),
    setValue: async (k, val) => { kv.set(k, val); },
  });

  assert.deepEqual(await storeNoIdb.load(), []);
  await storeNoIdb.save([{ id: '1', seenAt: 10 }, { id: '2', seenAt: 20 }]);
  assert.deepEqual((await storeNoIdb.load()).map((i) => i.id), ['2', '1']);
  assert.ok(kv.has('xkit-rewind-items'));
  await storeNoIdb.clear();
  assert.deepEqual(await storeNoIdb.load(), []);

  // Throwing IDB open triggers fallback automatically.
  const kv2 = new Map();
  const storeBrokenIdb = Rewind.createRewindStore({
    indexedDB: { open() { throw new Error('blocked'); } },
    getValue: (k, def) => (kv2.has(k) ? kv2.get(k) : def),
    setValue: (k, val) => { kv2.set(k, val); },
  });
  await storeBrokenIdb.save([{ id: 'x', seenAt: 99 }]);
  assert.deepEqual((await storeBrokenIdb.load()).map((i) => i.id), ['x']);
  await storeBrokenIdb.clear();
  assert.deepEqual(await storeBrokenIdb.load(), []);
});

test('createRewindStore uses origin-scoped IndexedDB xkit-rewind-v1 / kv / items when available', async () => {
  const backing = new Map();
  let openedSpec = null;
  let fallbackCalls = 0;
  const fakeIdb = {
    open(name, version) {
      openedSpec = { name, version };
      const req = {
        result: {
          objectStoreNames: { contains: () => false },
          createObjectStore() {},
          close() {},
          transaction(_store, mode) {
            const tx = { oncomplete: null, onerror: null, onabort: null };
            tx.objectStore = () => ({
              get(key) {
                const r = { result: undefined, onsuccess: null, onerror: null };
                queueMicrotask(() => { r.result = backing.get(key); r.onsuccess?.(); });
                return r;
              },
              put(val, key) {
                const r = { result: undefined, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  backing.set(key, val);
                  r.onsuccess?.();
                  if (mode === 'readwrite') tx.oncomplete?.();
                });
                return r;
              },
              delete(key) {
                const r = { result: undefined, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  backing.delete(key);
                  r.onsuccess?.();
                  if (mode === 'readwrite') tx.oncomplete?.();
                });
                return r;
              },
            });
            return tx;
          },
        },
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };

  const store = Rewind.createRewindStore({
    indexedDB: fakeIdb,
    getValue: () => { fallbackCalls++; return []; },
    setValue: () => { fallbackCalls++; },
  });
  await store.save([{ id: '1', seenAt: 5 }]);
  assert.deepEqual(openedSpec, { name: 'xkit-rewind-v1', version: 1 });
  assert.deepEqual((await store.load()).map((i) => i.id), ['1']);
  assert.ok(backing.has('items'));
  await store.clear();
  assert.deepEqual(await store.load(), []);
  assert.equal(fallbackCalls, 0);
});

test('createHomeObserver observes tweets, enforces visibility threshold, schedules 1500ms re-check, and batches mutations via rAF', () => {
  let ioCallback = null;
  let ioOptions = null;
  let moCallback = null;
  let rafQueue = [];
  const timers = [];
  const observed = [];
  const recorded = [];
  let isHome = true;

  class FakeIO {
    constructor(cb, opts) { ioCallback = cb; ioOptions = opts; }
    observe(el) { observed.push(el); }
    unobserve() {}
    disconnect() {}
  }
  class FakeMO {
    constructor(cb) { moCallback = cb; }
    observe() {}
    disconnect() {}
  }

  const localRewind = createRewind({
    win: { innerHeight: 800 },
    IntersectionObserver: FakeIO,
    MutationObserver: FakeMO,
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    cancelAnimationFrame: () => { rafQueue = []; },
    setTimeout: (cb, ms) => { const t = { cb, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
  });

  const t1 = makeEl('article', { 'data-testid': 'tweet' });
  const uiTweet = makeEl('div', { id: 'xkit-ui' }, [makeEl('article', { 'data-testid': 'tweet' })]).childNodes[0];
  const doc = makeFakeDoc([t1, uiTweet.parentElement]);
  const obs = localRewind.createHomeObserver({
    isHomeFn: () => isHome,
    onRecord: (el) => recorded.push(el),
    doc,
  });

  obs.start();
  assert.deepEqual(ioOptions.threshold, [0, 0.25, 0.5, 0.75, 1]);
  assert.equal(observed.length, 1);
  assert.equal(observed[0], t1);

  // Below threshold (height 100 of 300 -> need >= min(150, 320) = 150).
  ioCallback([{ isIntersecting: true, target: t1, intersectionRect: { height: 100 }, boundingClientRect: { height: 300 } }]);
  assert.equal(recorded.length, 0);

  // Meets threshold for tall post (height 320 >= min(500, 320) = 320).
  ioCallback([{ isIntersecting: true, target: t1, intersectionRect: { height: 320 }, boundingClientRect: { height: 1000 } }]);
  assert.equal(recorded.length, 1);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 1500);
  timers[0].cb();
  assert.equal(recorded.length, 2);

  // Ignored when not on Home.
  isHome = false;
  ioCallback([{ isIntersecting: true, target: t1, intersectionRect: { height: 400 }, boundingClientRect: { height: 400 } }]);
  assert.equal(recorded.length, 2);

  // Off-/home mutations and scanNow() perform zero scans and queue no rAF.
  let docQueries = 0;
  const origQsa = doc.querySelectorAll.bind(doc);
  doc.querySelectorAll = (sel) => { docQueries++; return origQsa(sel); };
  const t2 = makeEl('article', { 'data-testid': 'tweet' });
  const t3 = makeEl('article', { 'data-testid': 'tweet' });
  const wrapper = makeEl('div', { 'data-testid': 'cellInnerDiv' }, [t3]);
  moCallback([{ target: doc.body, addedNodes: [t2, wrapper] }]);
  obs.scanNow();
  assert.equal(rafQueue.length, 0);
  assert.equal(docQueries, 0);

  // Own UI targets and IDs are ignored even when on /home.
  isHome = true;
  const ownTarget = makeEl('div', { id: 'xkit-ui' });
  const navBtn = makeEl('button', { id: 'xkit-nav-btn' });
  const profileBtn = makeEl('button', { id: 'xkit-profile-top-btn' });
  const xmdUi = makeEl('div', { id: 'xmd-plus-ui' });
  moCallback([
    { target: ownTarget, addedNodes: [t2] },
    { target: doc.body, addedNodes: [ownTarget, xmdUi, navBtn, profileBtn, makeText('ignored')] },
  ]);
  assert.equal(rafQueue.length, 0);
  assert.equal(docQueries, 0);

  // Multiple on-/home added-element mutations coalesce into one rAF and skip full-doc querySelectorAll.
  moCallback([{ target: doc.body, addedNodes: [t2] }]);
  moCallback([{ target: doc.body, addedNodes: [wrapper] }]);
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(docQueries, 0);
  assert.deepEqual(observed, [t1, t2, t3]);

  // Explicit scanNow() on /home still runs a full-document scan.
  obs.scanNow();
  assert.equal(docQueries, 1);

  obs.stop();
});

test('invalid handles and control-char URLs are rejected in both layouts', () => {
  const id = '1999999999999999999';
  const prefix = `_r_${id}_`;

  const makeLegacyWithHandle = (handle, avatar = 'https://pbs.twimg.com/profile_images/1/a.jpg') =>
    makeEl('article', { 'data-testid': 'tweet' }, [
      makeEl('div', { 'data-testid': 'Tweet-User-Avatar' }, [makeEl('img', { src: avatar })]),
      makeEl('a', { href: `/${handle}/status/${id}` }, [
        makeEl('time', { datetime: '2026-11-09T10:00:00.000Z' }, ['1h']),
      ]),
    ]);

  const makeNewWithHandle = (handle, avatar = 'https://pbs.twimg.com/profile_images/1/a.jpg') =>
    makeEl('div', { role: 'article', 'data-href': `/${handle}/status/${id}` }, [
      makeEl('div', { class: 'x-avatar' }, [makeEl('img', { alt: `@${handle}`, src: avatar })]),
      makeEl('a', { id: `${prefix}-time`, href: `/${handle}/status/${id}` }, ['1h']),
    ]);

  for (const bad of ['toolonghandle1234', 'bad-handle', 'bad.handle', 'bad%20name']) {
    assert.equal(Rewind.extractFromArticle(makeLegacyWithHandle(bad)), null, `legacy should reject ${bad}`);
    assert.equal(Rewind.extractFromArticle(makeNewWithHandle(bad)), null, `dec2026 should reject ${bad}`);
  }

  assert.equal(Rewind.extractFromArticle(makeLegacyWithHandle('Valid_Handle_15')).handle, 'Valid_Handle_15');
  assert.equal(Rewind.extractFromArticle(makeNewWithHandle('Valid_Handle_15')).handle, 'Valid_Handle_15');
  assert.equal(
    Rewind.extractFromArticle(makeLegacyWithHandle('alice', 'https://pbs.twimg.com/\navatar.jpg')).avatar,
    ''
  );
  assert.equal(
    Rewind.extractFromArticle(makeNewWithHandle('alice', 'https://pbs.twimg.com/a\x00.jpg')).avatar,
    ''
  );
});

test('module strips cleanly for single-closure userscript bundling', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const raw = fs.readFileSync(path.join(__dirname, '..', 'src', 'rewind.cjs'), 'utf8');
  assert.doesNotMatch(raw, /chrome\.(storage|i18n|runtime)/);
  const stripped = raw.replace(/module\.exports\s*=\s*createRewind;?\s*$/, '');
  const factory = new Function(`${stripped}\nreturn createRewind;`)();
  const api = factory();
  assert.equal(api.MAX_ITEMS, 3000);
  assert.equal(typeof api.extractFromArticle, 'function');
});
