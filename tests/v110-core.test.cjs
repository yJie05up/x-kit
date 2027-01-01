'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createHotPosts = require('../src/hotposts.cjs');
const createCore = require('../src/core.cjs');
const createQueue = require('../src/queue.cjs');
const createFsAccess = require('../src/fsaccess.cjs');
const createResolver = require('../src/resolver.cjs');

const HP = createHotPosts();
const Core = createCore();
const { Queue } = createQueue(Core);

function withMockFsGlobals(record, pickerFn, fn) {
  const prevIndexedDb = global.indexedDB;
  const prevWindow = global.window;
  const storeData = new Map();
  if (record !== undefined && record !== null) {
    storeData.set('default-root', record);
  }
  const fakeDb = {
    objectStoreNames: { contains: () => true },
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null };
      return Object.assign(tx, {
        objectStore() {
          return {
            get(key) {
              const req = { result: storeData.get(key) };
              queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
              return req;
            },
            put(val, key) {
              storeData.set(key, val);
              const req = { result: key };
              queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
              return req;
            },
          };
        },
        abort() { if (tx.onabort) tx.onabort(); },
      });
    },
    close() {},
  };
  global.indexedDB = {
    open() {
      const req = { result: fakeDb, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => { if (req.onsuccess) req.onsuccess(); });
      return req;
    },
  };
  global.window = pickerFn ? { showDirectoryPicker: pickerFn } : {};
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevIndexedDb === undefined) delete global.indexedDB;
      else global.indexedDB = prevIndexedDb;
      if (prevWindow === undefined) delete global.window;
      else global.window = prevWindow;
    });
}

test('parseXRoute recognizes bookmarks, bookmark folders, status pages, and preserves existing routes', () => {
  assert.deepEqual(HP.parseXRoute('https://x.com/i/bookmarks'), {
    pageType: 'bookmarks',
    handle: '__bookmarks__',
    handleLower: '__bookmarks__',
    tab: 'bookmarks',
    folderId: '',
    query: '',
  });
  assert.deepEqual(HP.parseXRoute('https://x.com/i/bookmarks/'), {
    pageType: 'bookmarks',
    handle: '__bookmarks__',
    handleLower: '__bookmarks__',
    tab: 'bookmarks',
    folderId: '',
    query: '',
  });
  assert.deepEqual(HP.parseXRoute('https://x.com/i/bookmarks/folder_987-a'), {
    pageType: 'bookmarks',
    handle: '__bookmarks__',
    handleLower: '__bookmarks__',
    tab: 'bookmarks',
    folderId: 'folder_987-a',
    query: '',
  });
  assert.deepEqual(HP.parseXRoute('https://x.com/AliceDev/status/1850000000000000001'), {
    pageType: 'status',
    handle: 'AliceDev',
    handleLower: 'alicedev',
    tab: 'status',
    tweetId: '1850000000000000001',
    query: '',
  });
  assert.deepEqual(HP.parseXRoute('https://x.com/AliceDev/status/1850000000000000001/'), {
    pageType: 'status',
    handle: 'AliceDev',
    handleLower: 'alicedev',
    tab: 'status',
    tweetId: '1850000000000000001',
    query: '',
  });
  assert.equal(HP.parseXRoute('https://x.com/i/status/1850000000000000001').pageType, 'other');
  assert.equal(HP.parseXRoute('https://x.com/status/1850000000000000001').pageType, 'other');
  assert.equal(HP.parseXRoute('https://x.com/jack').pageType, 'profile');
  assert.equal(HP.parseXRoute('https://x.com/jack/media').tab, 'media');
  assert.equal(HP.parseXRoute('https://x.com/jack/likes').pageType, 'profile');
  assert.equal(HP.parseXRoute('https://x.com/jack/likes').tab, 'likes');
  assert.equal(HP.parseXRoute('https://x.com/search?q=from%3Ajack').pageType, 'user_search');
  assert.equal(HP.parseXRoute('https://x.com/home').pageType, 'other');
});

test('bookmark folder cache keys stay isolated while all-bookmarks keeps __bookmarks__', () => {
  assert.equal(typeof HP.topCacheKey, 'function');
  assert.equal(typeof HP.isBookmarksCacheKey, 'function');
  assert.equal(HP.topCacheKey(HP.parseXRoute('https://x.com/i/bookmarks')), '__bookmarks__');
  assert.equal(HP.topCacheKey(HP.parseXRoute('https://x.com/i/bookmarks/')), '__bookmarks__');
  assert.equal(HP.topCacheKey(HP.parseXRoute('https://x.com/i/bookmarks/folder_987-a')), '__bookmarks__:folder_987-a');
  assert.equal(HP.topCacheKey(HP.parseXRoute('https://x.com/i/bookmarks/FolderB')), '__bookmarks__:FolderB');
  assert.equal(HP.topCacheKey(HP.parseXRoute('https://x.com/jack')), 'jack');
  assert.equal(HP.isBookmarksCacheKey('__bookmarks__'), true);
  assert.equal(HP.isBookmarksCacheKey('__bookmarks__:folder_987-a'), true);
  assert.equal(HP.isBookmarksCacheKey('jack'), false);
  assert.equal(HP.isBookmarksFolderCacheKey('__bookmarks__:folder_987-a'), true);
  assert.equal(HP.isBookmarksFolderCacheKey('__bookmarks__'), false);
});

test('parseBookmarkFolderId reads bookmark_collection_id from BookmarkFolderTimeline URLs', () => {
  assert.equal(typeof HP.parseBookmarkFolderId, 'function');
  const vars = encodeURIComponent(JSON.stringify({ bookmark_collection_id: 'folder_987-a', count: 20 }));
  assert.equal(
    HP.parseBookmarkFolderId(`https://x.com/i/api/graphql/hash/BookmarkFolderTimeline?variables=${vars}`),
    'folder_987-a'
  );
  assert.equal(HP.parseBookmarkFolderId('https://x.com/i/api/graphql/hash/Bookmarks?variables=%7B%7D'), '');
  assert.equal(HP.parseBookmarkFolderId(''), '');
});

test('normalizeTweetNode and mergeTweets preserve conversationId and inReplyToStatusId', () => {
  const gql = HP.normalizeTweetNode({
    rest_id: '202',
    core: { user_results: { result: { core: { screen_name: 'alice', name: 'Alice' } } } },
    legacy: {
      id_str: '202',
      full_text: 'Thread part 2',
      conversation_id_str: '201',
      in_reply_to_status_id_str: '201',
      in_reply_to_screen_name: 'alice',
      favorite_count: 10,
    },
  });
  assert.equal(gql.conversationId, '201');
  assert.equal(gql.inReplyToStatusId, '201');

  const store = new Map();
  HP.mergeTweets(store, [{ id: '202', authorHandle: 'alice', text: 'dom', source: 'dom', likes: 5 }]);
  HP.mergeTweets(store, [gql]);
  assert.equal(store.get('202').conversationId, '201');
  assert.equal(store.get('202').inReplyToStatusId, '201');

  // Incoming DOM record must not clear GraphQL thread linkage
  HP.mergeTweets(store, [{
    id: '202',
    authorHandle: 'alice',
    text: 'dom again',
    source: 'dom',
    conversationId: '',
    inReplyToStatusId: '',
    likes: 12,
  }]);
  assert.equal(store.get('202').conversationId, '201');
  assert.equal(store.get('202').inReplyToStatusId, '201');
  assert.equal(store.get('202').likes, 12);

  // Two DOM records merge thread fields cleanly when incoming provides them
  HP.mergeTweets(store, [{ id: '303', authorHandle: 'bob', text: 'first', source: 'dom', conversationId: '', inReplyToStatusId: '' }]);
  HP.mergeTweets(store, [{ id: '303', authorHandle: 'bob', text: 'second', source: 'dom', conversationId: '300', inReplyToStatusId: '302' }]);
  assert.equal(store.get('303').conversationId, '300');
  assert.equal(store.get('303').inReplyToStatusId, '302');
});

test('filterAndSortTweets supports multi-author bookmarks mode and matches authorHandle/authorName/CJK keywords', () => {
  const tweets = [
    { id: '1', authorHandle: 'alice', authorName: 'Alice 开发者', text: 'Rust notes', likes: 20, views: 500, isRetweet: false, isReply: false },
    { id: '2', authorHandle: 'bob_dev', authorName: 'Bob', text: 'TypeScript tips', articleTitle: 'TS Handbook', likes: 50, views: 1000, isRetweet: false, isReply: false },
    { id: '3', authorHandle: 'carol', authorName: 'Carol', text: 'Design systems', likes: 35, views: 800, isRetweet: false, isReply: false },
  ];

  assert.equal(HP.filterAndSortTweets(tweets, { targetHandle: '' }).length, 3);
  assert.equal(HP.filterAndSortTweets(tweets, { targetHandle: '__bookmarks__' }).length, 3);
  assert.equal(HP.filterAndSortTweets(tweets, { targetHandle: '__BOOKMARKS__' }).length, 3);
  assert.equal(HP.filterAndSortTweets(tweets, { targetHandle: '__bookmarks__:folder_987-a' }).length, 3);
  assert.equal(HP.filterAndSortTweets(tweets, { targetHandle: 'alice' }).length, 1);

  assert.deepEqual(
    HP.filterAndSortTweets(tweets, { targetHandle: '__bookmarks__', keyword: 'bob_dev' }).map((t) => t.id),
    ['2']
  );
  assert.deepEqual(
    HP.filterAndSortTweets(tweets, { targetHandle: '__bookmarks__', keyword: '开发者' }).map((t) => t.id),
    ['1']
  );
  assert.deepEqual(
    HP.filterAndSortTweets(tweets, { targetHandle: '__bookmarks__', keyword: 'handbook' }).map((t) => t.id),
    ['2']
  );
});

test('exportToCSV preserves 14-column default and inserts formula-safe Author column when includeAuthor is true', () => {
  const sample = [
    {
      id: '1',
      url: 'https://x.com/jack/status/1',
      authorHandle: 'jack',
      authorName: 'Jack Dorsey',
      likes: 10,
      views: 1000,
      retweets: 2,
      bookmarks: 3,
      replies: 1,
      quotes: 0,
      createdAtMs: Date.UTC(2026, 10, 5),
      text: 'hello',
      media: [],
    },
    {
      id: '2',
      url: 'https://x.com/evil/status/2',
      authorHandle: 'evil',
      authorName: '=SUM(1,2) "X"',
      likes: 5,
      views: 500,
      retweets: 0,
      bookmarks: 0,
      replies: 0,
      quotes: 0,
      createdAtMs: Date.UTC(2026, 10, 5),
      text: '+cmd',
      media: [],
    },
    {
      id: '3',
      url: 'https://x.com/solo/status/3',
      authorHandle: 'solo',
      authorName: 'solo',
      likes: 1,
      views: 200,
      retweets: 0,
      bookmarks: 0,
      replies: 0,
      quotes: 0,
      createdAtMs: Date.UTC(2026, 10, 5),
      text: 'plain',
      media: [],
    },
  ];

  const defaultEn = HP.exportToCSV(sample, 'en').split('\r\n');
  assert.equal(defaultEn[0], '\uFEFFRank,HeatScore,Likes,Views,Reposts,Bookmarks,Replies,Quotes,EngagementRate(%),Date,Type,MediaCount,Summary,URL');
  assert.equal(defaultEn[1].split(',').length, 14);

  const authorEn = HP.exportToCSV(sample, 'en', { includeAuthor: true }).split('\r\n');
  assert.equal(authorEn[0], '\uFEFFRank,Author,HeatScore,Likes,Views,Reposts,Bookmarks,Replies,Quotes,EngagementRate(%),Date,Type,MediaCount,Summary,URL');
  assert.match(authorEn[1], /^1,Jack Dorsey \(@jack\),/);
  assert.match(authorEn[2], /^2,"'=SUM\(1,2\) ""X"" \(@evil\)",/);
  assert.match(authorEn[2], /,'\+cmd,/);
  assert.match(authorEn[3], /^3,'@solo,/);

  const authorZh = HP.exportToCSV(sample, 'zh', { includeAuthor: true }).split('\r\n');
  assert.equal(authorZh[0], '\uFEFF排名,作者,综合热度,点赞,浏览,转发,收藏,评论,引用,互动率(%),发布时间,类型,媒体数,内容摘要,推文链接');
});

test('Queue supports meta, remove, retry (failed/cancelled), retryFailed meta forwarding, and clearSettled', async () => {
  let changes = 0;
  const q = new Queue({ concurrency: 1, retries: 0, onChange: () => { changes++; } });

  // Hold job 1 running so job 2 stays waiting
  let releaseFirst;
  const gate = new Promise((r) => { releaseFirst = r; });
  const j1 = q.add({ key: 'k1', name: 'one.jpg', meta: { dir: 'D:\\DL', kind: 'photo' }, run: async () => { await gate; return 'ok1'; } });
  const j2 = q.add({ key: 'k2', name: 'two.jpg', meta: { dir: 'D:\\DL', kind: 'video' }, run: async () => 'ok2' });
  assert.deepEqual(j1.meta, { dir: 'D:\\DL', kind: 'photo' });
  assert.equal(j1.state, 'running');
  assert.equal(j2.state, 'waiting');
  assert.equal(q.remove(j1), false);
  assert.equal(q.remove(j2), false);
  assert.equal(q.retry(j1), null);
  assert.equal(q.clearSettled(), 0);

  // Cancel waiting job and retry it
  q.cancel(j2);
  assert.equal(j2.state, 'cancelled');
  const j2Retry = q.retry(j2);
  assert.ok(j2Retry);
  assert.notEqual(j2Retry, j2);
  assert.deepEqual(j2Retry.meta, { dir: 'D:\\DL', kind: 'video' });
  assert.equal(q.jobs.includes(j2), false);
  assert.equal(q.jobs.includes(j2Retry), true);

  // Release job 1 and verify settled removal
  releaseFirst();
  await j1.done;
  await j2Retry.done;
  assert.equal(j1.state, 'succeeded');
  assert.equal(j2Retry.state, 'succeeded');
  assert.equal(q.retry(j1), null);

  // Add a failing job and retry it
  let shouldFail = true;
  const j3 = q.add({
    key: 'k3',
    name: 'three.jpg',
    meta: { tag: 'retry-me' },
    run: async () => {
      if (shouldFail) throw new Error('boom');
      return 'recovered';
    },
  });
  await j3.done;
  assert.equal(j3.state, 'failed');
  shouldFail = false;
  const j3Retry = q.retry(j3);
  assert.ok(j3Retry);
  assert.deepEqual(j3Retry.meta, { tag: 'retry-me' });
  assert.equal(q.jobs.includes(j3), false);
  await j3Retry.done;
  assert.equal(j3Retry.state, 'succeeded');

  // Remove one settled job, then clearSettled remaining
  const beforeRemoveChanges = changes;
  assert.equal(q.remove(j1), true);
  assert.equal(q.remove(j1), false);
  assert.ok(changes > beforeRemoveChanges);
  assert.equal(q.clearSettled(), 2);
  assert.equal(q.jobs.length, 0);
  const idleChanges = changes;
  assert.equal(q.clearSettled(), 0);
  assert.equal(changes, idleChanges);

  // retryFailed forwards meta
  let failOnce = true;
  const jf = q.add({
    key: 'kf',
    name: 'fail.jpg',
    meta: { source: 'batch' },
    run: async () => { if (failOnce) throw new Error('tmp'); return 'done'; },
  });
  await jf.done;
  failOnce = false;
  const retried = q.retryFailed();
  assert.equal(retried.length, 1);
  assert.deepEqual(retried[0].meta, { source: 'batch' });
  await retried[0].done;
  assert.equal(retried[0].state, 'succeeded');
});

test('fsaccess buildExplorerCommand validates strict safe Windows paths and rejects injection', () => {
  const fsApi = createFsAccess();
  assert.equal(fsApi.buildExplorerCommand('D:\\Downloads\\a.mp4'), 'explorer /select,"D:\\Downloads\\a.mp4"');
  assert.equal(fsApi.buildExplorerCommand('C:\\My Folder\\clip (1).mp4'), 'explorer /select,"C:\\My Folder\\clip (1).mp4"');
  assert.equal(fsApi.buildExplorerCommand('D:\\"bad"\r\n\0path.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\$(calc).jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\%VAR%\\a.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\a!VAR!.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\a&whoami.jpg'), 'explorer /select,"D:\\a&whoami.jpg"');
  assert.equal(fsApi.buildExplorerCommand('D:\\Media&Clips 收藏集\\X\\Inbox\\a.jpg'), 'explorer /select,"D:\\Media&Clips 收藏集\\X\\Inbox\\a.jpg"');
  assert.equal(fsApi.buildExplorerCommand('D:\\a|dir.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\a;b.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\a^b.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\a`id`.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\a<b>c.jpg'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\'), '');
  assert.equal(fsApi.buildExplorerCommand('D:\\Downloads\\'), '');
  assert.equal(fsApi.buildExplorerCommand('D:/Downloads/a.mp4'), '');
  assert.equal(fsApi.buildExplorerCommand('Downloads\\a.mp4'), '');
  assert.equal(fsApi.buildExplorerCommand('\\\\server\\share\\a.mp4'), '');
  assert.equal(fsApi.buildExplorerCommand(''), '');
  assert.equal(fsApi.buildExplorerCommand('  \r\n"  '), '');
  assert.equal(fsApi.buildExplorerCommand(null), '');
  assert.equal(fsApi.buildExplorerCommand(123), '');
});

test('security hardening: reserved __bookmarks__ routes, safeHttpsUrl/safeMediaUrl, GraphQL/resolver scheme checks, handle validation, CSV whitespace formula neutralization', () => {
  // Reserved __bookmarks__ routes cannot collide with Bookmarks storage
  assert.equal(HP.RESERVED_PATHS.has('__bookmarks__'), true);
  assert.equal(HP.parseXRoute('https://x.com/__bookmarks__').pageType, 'other');
  assert.equal(HP.parseXRoute('https://x.com/__bookmarks__/status/123').pageType, 'other');
  assert.equal(HP.parseXRoute('https://x.com/search?q=from:__bookmarks__').pageType, 'other');
  assert.equal(HP.parseXRoute('https://x.com/i/bookmarks').pageType, 'bookmarks');

  // isXGraphQLUrl rejects http: and embedded credentials
  assert.equal(HP.isXGraphQLUrl('http://x.com/i/api/graphql/abc/UserTweets'), false);
  assert.equal(HP.isXGraphQLUrl('https://user:pass@api.x.com/graphql/abc/UserTweets'), false);
  assert.equal(HP.isXGraphQLUrl('https://api.x.com/graphql/abc/UserTweets'), true);

  // resolver.learn rejects http: and embedded credentials
  const resolver = createResolver(Core, {
    origin: 'https://x.com',
    fetch: async () => { throw new Error('unused'); },
    cookie: () => '',
    resources: () => [],
    language: 'en',
    loadTemplate: async () => null,
    saveTemplate: async () => {},
  });
  assert.equal(resolver.learn('http://x.com/i/api/graphql/QueryHash123456/TweetDetail?features=%7B%7D'), null);
  assert.equal(resolver.learn('https://user:pass@api.x.com/graphql/QueryHash123456/TweetDetail?features=%7B%7D'), null);
  assert.ok(resolver.learn('https://api.x.com/graphql/QueryHash123456/TweetDetail?features=%7B%7D'));

  // safeHttpsUrl & safeMediaUrl checks
  assert.equal(HP.safeHttpsUrl('javascript:alert(1)'), '');
  assert.equal(HP.safeHttpsUrl('https://user:pass@x.com/a'), '');
  assert.equal(HP.safeHttpsUrl('http://x.com/a'), '');
  assert.equal(HP.safeHttpsUrl('https://x.com/a\nb'), '');
  assert.equal(HP.safeHttpsUrl('  https://x.com/ok  '), 'https://x.com/ok');
  assert.equal(HP.safeMediaUrl('https://evil.example/a.jpg', 'photo'), '');
  assert.equal(HP.safeMediaUrl('https://pbs.twimg.com/media/a.jpg', 'photo'), 'https://pbs.twimg.com/media/a.jpg');
  assert.equal(HP.safeMediaUrl('https://video.twimg.com/ext_tw_video/1/vid.mp4', 'video'), 'https://video.twimg.com/ext_tw_video/1/vid.mp4');

  // Invalid authorHandle & unsafe avatar/media dropped in normalizeTweetNode & exportToJSON
  const badNode = HP.normalizeTweetNode({
    rest_id: '555',
    core: {
      user_results: {
        result: {
          core: { screen_name: 'bad/handle?x=1', name: 'Bad' },
          avatar: { image_url: 'javascript:alert(1)' },
        },
      },
    },
    legacy: {
      id_str: '555',
      full_text: 'test',
      extended_entities: {
        media: [
          { type: 'photo', media_url_https: 'https://evil.example/x.jpg' },
          { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/good.jpg' },
        ],
      },
    },
  });
  assert.equal(badNode.url, 'https://x.com/i/status/555');
  assert.equal(badNode.authorAvatar, '');
  assert.equal(badNode.media.length, 1);
  assert.equal(badNode.media[0].url, 'https://pbs.twimg.com/media/good.jpg');

  const jsonParsed = JSON.parse(HP.exportToJSON([{
    id: '556',
    url: 'javascript:alert(1)',
    authorHandle: 'alice',
    text: 'x',
    media: [
      { type: 'photo', url: 'https://evil.example/bad.jpg', thumbUrl: 'http://pbs.twimg.com/a.jpg' },
      { type: 'photo', url: 'https://pbs.twimg.com/media/ok.jpg', thumbUrl: 'https://pbs.twimg.com/media/ok.jpg' },
    ],
  }]));
  assert.equal(jsonParsed[0].url, '');
  assert.equal(jsonParsed[0].media.length, 1);
  assert.equal(jsonParsed[0].media[0].url, 'https://pbs.twimg.com/media/ok.jpg');

  // sanitizeCsvCell handles leading whitespace, NBSP, VT, FF, bare CR, and validates URL
  const csv = HP.exportToCSV([
    { id: '1', url: 'javascript:alert(1)', text: '  =SUM(1,2)', media: [] },
    { id: '2', url: 'https://x.com/a/status/2', text: '\u00a0+1\rline2', media: [] },
    { id: '3', url: 'https://x.com/a/status/3', text: '\x0b-2', media: [] },
    { id: '4', url: 'https://x.com/a/status/4', text: '\x0c@cmd', media: [] },
  ], 'en').split('\r\n');
  assert.match(csv[1], /,'  =SUM\(1,2\),$|,"'  =SUM\(1,2\)",$/);
  assert.match(csv[2], /,'[\s\u00a0]\+1 line2,https:\/\/x\.com\/a\/status\/2$/);
  assert.match(csv[3], /,'\x0b-2,https:\/\/x\.com\/a\/status\/3$/);
  assert.match(csv[4], /,'\x0c@cmd,https:\/\/x\.com\/a\/status\/4$/);
});

test('Queue throttles progress emit calls to >=125ms or >=1% integer delta while emitting transitions', async () => {
  const events = [];
  const q = new Queue({
    concurrency: 1,
    retries: 0,
    onChange: (jobs) => {
      const j = jobs[0];
      if (j) events.push({ state: j.state, progress: j.progress });
    },
  });

  const job = q.add({
    key: 'throttle-1',
    name: 'video.mp4',
    run: async (_signal, onProgress) => {
      for (let i = 0; i < 40; i++) onProgress(10 + i * 0.01); // stays at integer 10%
      onProgress(11.2); // >= 1% integer delta -> emits
      for (let i = 0; i < 20; i++) onProgress(11.2 + i * 0.01); // stays at integer 11%
      await new Promise((r) => setTimeout(r, 140));
      onProgress(11.5); // >= 125ms elapsed -> emits even within 11%
      return 'done';
    },
  });
  await job.done;

  const progressEmits = events.filter((e) => e.state === 'running' && e.progress > 0);
  assert.equal(progressEmits.length, 3);
  assert.equal(Math.floor(progressEmits[0].progress), 10);
  assert.equal(Math.floor(progressEmits[1].progress), 11);
  assert.equal(progressEmits[2].progress, 11.5);
  assert.equal(events[events.length - 1].state, 'succeeded');
  assert.equal(events[events.length - 1].progress, 100);
});

test('fsaccess inspectFile is strictly read-only and covers all status branches', async () => {
  // 1. Unsupported environment
  await withMockFsGlobals(null, null, async () => {
    const fsApi = createFsAccess();
    assert.deepEqual(await fsApi.inspectFile('D:\\DL', 'a.jpg'), { exists: false, reason: 'unsupported' });
  });

  // 2. Missing binding / mismatch label
  let pickerCalls = 0;
  const picker = async () => { pickerCalls++; throw new Error('must not open picker'); };
  await withMockFsGlobals(null, picker, async () => {
    const fsApi = createFsAccess();
    assert.deepEqual(await fsApi.inspectFile('D:\\DL', 'a.jpg'), { exists: false, reason: 'mismatch' });
  });
  await withMockFsGlobals({
    label: 'D:\\Other',
    handle: { queryPermission: async () => 'granted', requestPermission: async () => { throw new Error('must not prompt'); } },
  }, picker, async () => {
    const fsApi = createFsAccess();
    assert.deepEqual(await fsApi.inspectFile('D:\\DL', 'a.jpg'), { exists: false, reason: 'mismatch' });
  });

  // 3. No permission (prompt / denied) without calling requestPermission
  let requestCalls = 0;
  await withMockFsGlobals({
    label: 'D:\\DL',
    handle: {
      queryPermission: async (opts) => {
        assert.deepEqual(opts, { mode: 'read' });
        return 'prompt';
      },
      requestPermission: async () => { requestCalls++; return 'granted'; },
    },
  }, picker, async () => {
    const fsApi = createFsAccess();
    assert.deepEqual(await fsApi.inspectFile('D:\\DL', 'a.jpg'), { exists: false, reason: 'no_permission' });
  });
  assert.equal(requestCalls, 0);
  assert.equal(pickerCalls, 0);

  // 4. Fallback to readwrite queryPermission when read mode throws, then file found
  const seenModes = [];
  const fakeFile = { size: 4096, type: 'image/jpeg', lastModified: 1700000000000 };
  await withMockFsGlobals({
    label: 'd:/DL/',
    handle: {
      queryPermission: async (opts) => {
        seenModes.push(opts.mode);
        if (opts.mode === 'read') throw new TypeError('unsupported mode');
        return 'granted';
      },
      requestPermission: async () => { requestCalls++; return 'granted'; },
      getFileHandle: async (name) => {
        assert.equal(name, 'a.jpg');
        return { getFile: async () => fakeFile };
      },
    },
  }, picker, async () => {
    const fsApi = createFsAccess();
    const res = await fsApi.inspectFile('D:\\DL', 'a.jpg');
    assert.deepEqual(res, {
      exists: true,
      size: 4096,
      type: 'image/jpeg',
      lastModified: 1700000000000,
      file: fakeFile,
    });
  });
  assert.deepEqual(seenModes, ['read', 'readwrite']);
  assert.equal(requestCalls, 0);
  assert.equal(pickerCalls, 0);

  // 5. NotFoundError and generic error
  await withMockFsGlobals({
    label: 'D:\\DL',
    handle: {
      queryPermission: async () => 'granted',
      getFileHandle: async (name) => {
        if (name === 'missing.jpg') throw Object.assign(new Error('nope'), { name: 'NotFoundError' });
        throw new Error('disk offline');
      },
    },
  }, picker, async () => {
    const fsApi = createFsAccess();
    assert.deepEqual(await fsApi.inspectFile('D:\\DL', 'missing.jpg'), { exists: false, reason: 'not_found' });
    assert.deepEqual(await fsApi.inspectFile('D:\\DL', 'bad.jpg'), { exists: false, reason: 'error' });
  });
});
