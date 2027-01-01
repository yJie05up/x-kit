const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../src/core.cjs')();
const { DICTS } = require('../src/i18n.cjs')();
const { Queue } = require('../src/queue.cjs')(Core);
const createResolver = require('../src/resolver.cjs');
const id = '1111111111111111111', quoteId = '2222222222222222222';
const photo = (name = 'IMAGE_A') => ({ type: 'photo', media_url_https: `https://pbs.twimg.com/media/${name}.jpg`, media_key: name });
const video = (key = '111', variants) => ({ type: 'video', id_str: key, media_url_https: `https://pbs.twimg.com/ext_tw_video_thumb/${key}/pu/img/cover.jpg`, video_info: { variants: variants || [
  { content_type: 'application/x-mpegURL', url: `https://video.twimg.com/ext_tw_video/${key}/pu/pl/a.m3u8` },
  { content_type: 'video/mp4', bitrate: 256000, url: `https://video.twimg.com/ext_tw_video/${key}/pu/vid/320x180/a.mp4` },
  { content_type: 'video/mp4', bitrate: 2176000, url: `https://video.twimg.com/ext_tw_video/${key}/pu/vid/1280x720/a.mp4?tag=12` }
] } });
function tweet(tweetId = id, media = [photo(), video()], quoted) {
  return { __typename: 'Tweet', rest_id: tweetId, core: { user_results: { result: { core: { screen_name: 'jack', name: 'Jack / 名字' } } } }, legacy: { id_str: tweetId, created_at: 'Sat Nov 14 12:00:00 +0000 2026', full_text: 'hello', extended_entities: { media } }, ...(quoted ? { quoted_status_result: { result: quoted } } : {}) };
}
const gql = t => ({ data: { tweetResult: { result: t } } });
function makeEnv(overrides = {}) {
  const calls = [];
  const env = { origin: 'https://x.com', cookie: () => 'lang=zh; ct0=local-fixture-token', resources: () => [], loadTemplate: async () => null, saveTemplate: async () => {},
    fetch: async (url, opts) => { calls.push({ url, opts }); return { ok: true, json: async () => gql(tweet()) }; }, ...overrides };
  return { resolver: createResolver(Core, env), calls };
}
const waitTurn = () => new Promise(resolve => setImmediate(resolve));

test('图片使用原图 URL，拒绝伪造域名和非 HTTPS', () => {
  assert.equal(Core.originalImage('https://pbs.twimg.com/media/A.jpg?name=small'), 'https://pbs.twimg.com/media/A?format=jpg&name=orig');
  assert.equal(Core.originalImage('https://pbs.twimg.com.evil.test/media/A.jpg'), '');
  assert.equal(Core.originalImage('http://pbs.twimg.com/media/A.jpg'), '');
  assert.equal(Core.safeMediaUrl('https://video.twimg.com@evil.test/a.mp4', 'video'), '');
});
test('视频严格选择最高码率 MP4，小文件选最低码率', () => {
  const m = Core.normalizeMedia(video(), 1);
  assert.equal(Core.chooseVariant(m).height, 720);
  assert.equal(Core.chooseVariant(m, 'small').height, 180);
  assert.equal(Core.chooseVariant(m).ext, 'mp4');
});
test('已保存的 current 画质按最高画质处理，非法值也回落到 best', () => {
  assert.equal(typeof Core.normalizeQuality, 'function');
  assert.equal(Core.normalizeQuality('current'), 'best');
  assert.equal(Core.normalizeQuality('best'), 'best');
  assert.equal(Core.normalizeQuality('small'), 'small');
  assert.equal(Core.normalizeQuality(''), 'best');
  assert.equal(Core.normalizeQuality('nope'), 'best');
  const m = Core.normalizeMedia(video(), 1);
  assert.equal(Core.chooseVariant(m, Core.normalizeQuality('current')).height, 720);
});
test('只有 HLS 时明确报错，不伪装成 MP4', () => {
  const m = Core.normalizeMedia(video('111', [{ content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/a.m3u8' }]), 0);
  assert.throws(() => Core.chooseVariant(m), { code: 'HLS_ONLY' });
});
test('animated_gif 使用 MP4；variants 支持 src/contentType', () => {
  const m = Core.normalizeMedia({ ...video(), type: 'animated_gif' }, 0);
  assert.equal(m.type, 'gif'); assert.equal(Core.chooseVariant(m).ext, 'mp4');
  assert.equal(Core.normalizeMedia({ type: 'video', variants: [{ src: 'https://video.twimg.com/a.mp4', contentType: 'video/mp4' }] }, 0).variants.length, 1);
});
test('解析 visibility 包装与现代用户名字段', () => {
  const result = Core.groupsFromJson(gql({ __typename: 'TweetWithVisibilityResults', tweet: tweet() }));
  assert.equal(result.length, 1); assert.equal(result[0].author, 'jack'); assert.equal(result[0].media.length, 2);
});
test('删除推文无媒体结果，不错误接受用户对象', () => {
  assert.deepEqual(Core.groupsFromJson(gql({ __typename: 'TweetTombstone', tombstone: {} })), []);
  assert.deepEqual(Core.groupsFromJson({ rest_id: id, legacy: { screen_name: 'a' } }), []);
});
test('媒体 ID 优先于序号，混合图文、引用推文不下错视频', () => {
  const groups = Core.groupsFromJson(gql(tweet(id, [photo(), video('111')], tweet(quoteId, [video('222')]))));
  const picked = Core.selectMedia(groups, { tweetId: id, type: 'video', index: 1, hint: 'https://pbs.twimg.com/ext_tw_video_thumb/222/pu/img/a.jpg' });
  assert.equal(picked.group.tweetId, quoteId);
  assert.throws(() => Core.selectMedia(groups, { tweetId: id, type: 'video', hint: 'https://pbs.twimg.com/ext_tw_video_thumb/333/pu/img/a.jpg' }), { code: 'MEDIA_MISMATCH' });
});
test('无原帖媒体时使用引用媒体，多个不明确媒体要求明确选择', () => {
  const groups = Core.groupsFromJson(gql(tweet(id, [], tweet(quoteId, [video('222')]))));
  assert.equal(Core.selectMedia(groups, { tweetId: id, type: 'video' }).group.tweetId, quoteId);
  const many = Core.groupsFromJson(gql(tweet(id, [video('111'), video('333')])));
  assert.throws(() => Core.selectMedia(many, { tweetId: id, type: 'video' }), { code: 'AMBIGUOUS_MEDIA' });
});
test('用户指定文件名模板严格原样输出，不自动拼接序号', () => {
  const group = Core.groupsFromJson(gql(tweet()))[0], media = group.media[1], variant = Core.chooseVariant(media);
  assert.equal(Core.DEFAULT_TEMPLATE, 'X_【{user-name}】(@{user-id})_{date-time}_{status-id}_{file-type}');
  assert.equal(Core.buildFilename('', group, media, variant), `X_【Jack _ 名字】(@jack)_20261114-120000_${id}_video.mp4`);
  const multiVideo = Core.groupsFromJson(gql(tweet(id, [video('111'), video('112')])))[0];
  const names = multiVideo.media.map(m => Core.buildFilename('', multiVideo, m, variant));
  assert.deepEqual(names, Array(2).fill(`X_【Jack _ 名字】(@jack)_20261114-120000_${id}_video.mp4`));
  assert.deepEqual(multiVideo.media.map(m => Core.buildFilename('..._{index}.{file-ext}', multiVideo, m, variant)), ['..._1.mp4', '..._2.mp4']);
  // Opt-in fields still work when the user explicitly puts them in the mode.
  assert.equal(Core.buildFilename('{date-time:YYYY-MM-DD_hh-mm-ss}_{index}.{file-ext}', group, media, variant), '2026-11-14_12-00-00_2.mp4');
  assert.equal(Core.buildFilename('{date-time}_{file-type}_{index}', group, { type: 'photo', index: 2 }, { url: 'https://pbs.twimg.com/media/X?format=jpg&name=orig', ext: 'jpg' }), '20261114-120000_photo_2.jpg');
});
test('文件名去目录穿越、Windows 保留名与非法字符', () => {
  const group = Core.groupsFromJson(gql(tweet(id, [photo()])))[0], media = group.media[0], variant = Core.chooseVariant(media);
  assert.equal(Core.buildFilename('../{user-name}/CON', group, media, variant).includes('/'), false);
  assert.equal(Core.cleanSegment('CON'), '_CON');
  assert.equal(Core.buildFilename('fixed.{file-ext}', group, media, variant), 'fixed.jpg');
});
test('LRU 有界、访问更新顺序、TTL 到期失效', () => {
  let now = 0; const cache = new Core.LruCache(2, 10, () => now);
  cache.set('a', 1); cache.set('b', 2); cache.get('a'); cache.set('c', 3);
  assert.equal(cache.get('b'), null); now = 11; assert.equal(cache.get('a'), null);
});
test('历史按媒体去重并限量，不记录未完成任务', () => {
  assert.deepEqual(Core.appendHistory([{ key: 'a', name: 'old' }], [{ key: 'a', name: 'new' }, { key: 'b' }, { key: 'c' }], 2).map(x => x.key), ['b','c']);
});
test('队列同时运行最多 2 个，释放后才启动下一任务', async () => {
  let active = 0, max = 0; const gates = [];
  const q = new Queue({ concurrency: 2 });
  const jobs = Array.from({ length: 4 }, (_, i) => q.add({ key: String(i), name: String(i), run: () => new Promise(resolve => { active++; max = Math.max(max, active); gates.push(() => { active--; resolve(); }); }) }));
  assert.equal(q.active, 2); assert.equal(jobs[2].state, 'waiting');
  gates.shift()(); await waitTurn(); assert.equal(jobs[2].state, 'running');
  while (gates.length) { gates.shift()(); await waitTurn(); }
  await Promise.all(jobs.map(j => j.done)); assert.equal(max, 2); assert.equal(q.active, 0);
});
test('同一媒体进行中去重；只在完成后写成功记录', async () => {
  let complete, writes = 0; const q = new Queue();
  const job = q.add({ key: 'a', name: 'a', run: () => new Promise(r => { complete = r; }), onSuccess: () => writes++ });
  assert.equal(q.add({ key: 'a', name: 'b', run: () => {} }), job); assert.equal(writes, 0);
  complete(); await job.done; assert.equal(writes, 1); assert.equal(job.state, 'succeeded');
});
test('失败释放队列槽位，后续任务仍完成且失败无历史', async () => {
  let writes = 0; const q = new Queue({ concurrency: 1 });
  const a = q.add({ key: 'a', name: 'a', run: () => { throw new Error('fixture'); }, onSuccess: () => writes++ });
  const b = q.add({ key: 'b', name: 'b', run: async () => {} });
  await Promise.all([a.done,b.done]); assert.equal(a.state, 'failed'); assert.equal(b.state, 'succeeded'); assert.equal(writes, 0);
});
test('取消等待及运行任务，不写完成历史', async () => {
  let writes = 0; const q = new Queue({ concurrency: 1 });
  const a = q.add({ key: 'a', name: 'a', run: signal => new Promise((resolve,reject) => signal.addEventListener('abort', () => reject(Core.fail('CANCELLED','cancel')))), onSuccess: () => writes++ });
  const b = q.add({ key: 'b', name: 'b', run: async () => { throw new Error('must not run'); } });
  q.cancel(b); q.cancel(a); await Promise.all([a.done,b.done]); assert.equal(a.state, 'cancelled'); assert.equal(b.state, 'cancelled'); assert.equal(q.active, 0); assert.equal(writes, 0);
});
test('可重试错误只重试一次，手动重试后可完成', async () => {
  let attempts = 0; const q = new Queue({ retryDelay: 1 });
  const job = q.add({ key: 'a', name: 'a', run: async () => { attempts++; if (attempts <= 2) throw Object.assign(new Error('network'), { retryable: true }); } });
  await job.done; assert.equal(attempts, 2); assert.equal(job.state, 'failed');
  const retried = q.retryFailed(); await retried[0].done; assert.equal(retried[0].state, 'succeeded');
});
test('取消重试退避中的任务会释放槽位', async () => {
  const q = new Queue({ retryDelay: 10000 });
  const job = q.add({ key: 'a', name: 'a', run: async () => { throw Object.assign(new Error('net'), { retryable: true }); } });
  await waitTurn(); assert.equal(job.state, 'retrying'); q.cancel(job); await job.done; assert.equal(q.active, 0);
});
test('页面媒体命中缓存：零 API / CDN 请求', async () => {
  const { resolver, calls } = makeEnv(); resolver.ingest(gql(tweet()));
  assert.equal((await resolver.resolve(id))[0].tweetId, id); assert.equal(calls.length, 0); assert.equal(resolver.metrics.cacheHits, 1);
});
test('并发解析同帖合并请求，成功后复用缓存', async () => {
  const { resolver, calls } = makeEnv();
  await Promise.all([resolver.resolve(id), resolver.resolve(id)]); await resolver.resolve(id);
  assert.equal(calls.length, 1); assert.equal(calls[0].opts.credentials, 'include'); assert.equal(calls[0].opts.headers['x-csrf-token'], 'local-fixture-token');
});
test('时间线缓存不混入无关推文，仅保留本帖和引用关联', async () => {
  const { resolver } = makeEnv(); resolver.ingest({ timeline: [tweet(id, [video()], tweet(quoteId, [photo()])), tweet('3333333333333333333', [photo('unrelated')])] });
  assert.deepEqual((await resolver.resolve(id)).map(g => g.tweetId), [id, quoteId]);
});
test('动态 GraphQL 模板继承 features，不保存 Cookie 或请求头', async () => {
  let saved; const { resolver, calls } = makeEnv({ saveTemplate: async x => { saved = x; } });
  resolver.learn('https://x.com/i/api/graphql/observed-query/TweetDetail?features=%7B%22flag%22%3Atrue%7D');
  await resolver.resolve(id);
  assert.match(calls[0].url, /observed-query\/TweetDetail/); assert.equal(new URL(calls[0].url).searchParams.get('features').includes('"flag":true'), true);
  assert.equal(JSON.stringify(saved).includes('fixture-token'), false);
});
test('429 不反复打接口或切备用域', async () => {
  let cdn = 0; const { resolver, calls } = makeEnv({ fetch: async () => { calls.push(1); return { ok: false, status: 429 }; }, gmJson: async () => { cdn++; } });
  await assert.rejects(resolver.resolve(id), { code: 'HTTP_429' }); assert.equal(calls.length, 1); assert.equal(cdn, 0);
});
test('主 API 超时明确结束，备用失败进入冷却', async () => {
  let cdn = 0;
  const { resolver } = makeEnv({ timeout: 5, fetch: (url, { signal }) => new Promise((resolve,reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))), gmJson: async () => { cdn++; throw new Error('fixture'); } });
  await assert.rejects(resolver.resolve(id), { code: 'TIMEOUT' });
  await assert.rejects(resolver.resolve(quoteId), { code: 'TIMEOUT' }); assert.equal(cdn, 1);
});
test('旧 query 404 后尝试内置路径，缓存成功模板', async () => {
  let saved; const { resolver, calls } = makeEnv({ fetch: async (url, opts) => { calls.push({url,opts}); return url.includes('old-query') ? { ok: false, status: 404 } : { ok: true, json: async () => gql(tweet()) }; }, saveTemplate: async x => { saved = x; } });
  resolver.learn('https://x.com/i/api/graphql/old-query/TweetResultByRestId'); await resolver.resolve(id);
  assert.equal(calls.length, 2); assert.notEqual(saved.queryId, 'old-query');
});
test('真实保存子目录：只接受相对路径并实际拼到交给管理器的文件名', () => {
  const { Core } = { Core: require('../src/core.cjs')() };
  assert.deepEqual(Core.withSubfolder('X媒体', 'a_b.mp4'), { ok: true, value: 'X媒体/a_b.mp4' });
  assert.equal(Core.withSubfolder('X媒体\\视频', 'a_b.mp4').value, 'X媒体/视频/a_b.mp4');
  assert.equal(Core.withSubfolder('  X媒体 / 收藏/ ', 'a_b.mp4').value, 'X媒体/收藏/a_b.mp4');
  assert.equal(Core.withSubfolder('  ', 'a.mp4').value, 'a.mp4');
  for (const bad of ['C:\\Users\\me\\Downloads', 'C:/dl', 'D:\\dl\\', '/home/me/Downloads', '\\\\server\\share', '~/dl', 'X://foo', 'foo/../bar', '..', 'a:b']) {
    assert.equal(Core.subfolder(bad).ok, false, bad);
    assert.equal(Core.withSubfolder(bad, 'a.mp4').ok, false);
  }
  assert.equal(Core.withSubfolder('X媒体', 'a/b.mp4').value, 'X媒体/a_b.mp4');
});
test('ZIP 重名条目用可见的标准 (1) 后缀保留，比较不区分大小写', () => {
  const { uniqueNames } = require('../src/core.cjs')();
  assert.deepEqual(uniqueNames(['X_pic.jpg', 'X_video.mp4', 'X_video.mp4']), ['X_pic.jpg', 'X_video.mp4', 'X_video (1).mp4']);
  assert.deepEqual(uniqueNames(['X_V.mp4', 'x_v.mp4', 'X_V.MP4']), ['X_V.mp4', 'x_v (1).mp4', 'X_V (2).MP4']);
  assert.deepEqual(uniqueNames(['readme']), ['readme']);
});
test('原生 STORE ZIP 归档保留同名视频的全部内容，不静默覆盖', () => {
  const { createStoreZip, parseStoreZip } = require('../src/zip.cjs')();
  const names = require('../src/core.cjs')().uniqueNames(['X.mp4', 'X.mp4', 'X.mp4']);
  const zip = createStoreZip();
  for (let i = 0; i < names.length; i++) zip.add(names[i], Buffer.from(`video-${i + 1}`));
  const entries = parseStoreZip(zip.toUint8Array());
  assert.deepEqual(entries.map(entry => entry.name), ['X.mp4', 'X (1).mp4', 'X (2).mp4']);
  assert.deepEqual(entries.map(entry => Buffer.from(entry.bytes).toString('utf8')), ['video-1', 'video-2', 'video-3']);
});
test('画质文案不再提供当前流地址选项', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(DICTS.en, 'setQualityCurrent'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(DICTS.zh, 'setQualityCurrent'), false);
  assert.equal(DICTS.en.setQualityBest, 'Best MP4');
  assert.equal(DICTS.zh.setQualityBest, '最高画质 MP4');
});
test('喜欢页排行暂不支持的中英文案齐全', () => {
  assert.equal(typeof DICTS.en.toastLikesUnsupported, 'string');
  assert.equal(typeof DICTS.zh.toastLikesUnsupported, 'string');
  assert.match(DICTS.zh.toastLikesUnsupported, /暂不支持/);
  assert.ok(DICTS.en.toastLikesUnsupported.length > 0);
  assert.equal(DICTS.zh.topLikesUnsupportedTitle, '暂不支持');
  assert.match(DICTS.zh.topLikesUnsupportedDesc, /暂不支持/);
});
