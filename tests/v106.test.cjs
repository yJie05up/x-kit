const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../src/core.cjs')();

test('v1.0.6 默认名含全角【】；旧默认可迁移，自定义模板不变', () => {
  const group = { tweetId: '2133067795621716022', author: 'budingPu', name: '夹心饼干', date: '2026-12-16T05:12:47Z', media: [{}] };
  const media = { type: 'video', index: 1 };
  const variant = { url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/a.mp4', ext: 'mp4' };
  assert.equal(Core.buildFilename('', group, media, variant), 'X_【夹心饼干】(@budingPu)_20261216-051247_2133067795621716022_video.mp4');
  // v1.0.5 的自动迁移只认精确的旧默认，不重写用户自定义措辞。
  assert.equal(Core.LEGACY_DEFAULT_TEMPLATE, 'X_{user-name}(@{user-id})_{date-time}_{status-id}_{file-type}');
  assert.equal(Core.migrateTemplate(Core.LEGACY_DEFAULT_TEMPLATE), Core.DEFAULT_TEMPLATE);
  assert.equal(Core.migrateTemplate('我的_{user-name}_{status-id}'), '我的_{user-name}_{status-id}');
});

test('v1.0.6 明确区分相对子文件夹和 Windows 绝对保存位置', () => {
  assert.deepEqual(Core.parseDestination('  X媒体/视频  '), { ok: true, absolute: false, value: 'X媒体/视频' });
  assert.deepEqual(Core.parseDestination(''), { ok: true, absolute: false, value: '' });
  assert.deepEqual(Core.parseDestination('F:/图片 收藏/未整理/'), { ok: true, absolute: true, value: 'F:\\图片 收藏\\未整理' });
  assert.deepEqual(Core.parseDestination('F:\\'), { ok: false, reason: 'invalid' });
  for (const bad of ['X/../secret', 'F:\\Pictures\\..\\secret', '\\\\server\\share', 'F:\\Pictures<bad>', 'F:\\Pictures\\bad.', 'F:\\Pictures\\a:b']) {
    assert.equal(Core.parseDestination(bad).ok, false, bad);
  }
  assert.deepEqual(Core.childPath('X媒体/视频', 'A.mp4'), { ok: true, absolute: false, value: 'X媒体/视频/A.mp4' });
  assert.deepEqual(Core.childPath('F:\\图片收藏\\未整理', 'A.mp4'), { ok: true, absolute: true, value: 'F:\\图片收藏\\未整理\\A.mp4' });
  assert.equal(Core.childPath('F:\\Pictures\\..', 'A.mp4').ok, false);
});

test('v1.0.6 直接下载的帖子与精确匹配组仍具有一致的媒体 key', () => {
  const group = { tweetId: '2133067795621716022', author: 'budingPu', name: '夹心饼干', date: '2026-12-16T05:12:47Z', media: [{ type: 'video' }, { type: 'photo' }] };
  const names = group.media.map((m, i) => Core.buildFilename('', group, m, { url: `https://video.twimg.com/a${i}.mp4`, ext: i ? 'jpg' : 'mp4' }));
  assert.deepEqual(names, [
    'X_【夹心饼干】(@budingPu)_20261216-051247_2133067795621716022_video.mp4',
    'X_【夹心饼干】(@budingPu)_20261216-051247_2133067795621716022_photo.jpg',
  ]);
});

test('v1.0.6 绝对路径重复分隔符会规范化；共享盘与盘符根目录不会被误当作可选文件夹', () => {
  assert.deepEqual(Core.parseDestination('F:\\\\Pictures//视频'), { ok: true, absolute: true, value: 'F:\\Pictures\\视频' });
  assert.equal(Core.parseDestination('\\\\server\\share\\Pictures').ok, false);
});
