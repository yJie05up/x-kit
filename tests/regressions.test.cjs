const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../src/core.cjs')();
const variant = { url: 'https://video.twimg.com/ext_tw_video/111/pu/vid/1280x720/a.mp4', ext: 'mp4' };
test('设置预览不依赖可选 full_text 字段', () => {
  assert.equal(Core.buildFilename('', { tweetId: '123', author: 'jack', name: 'Jack', date: '2026-11-14T12:00:00Z', media: [{}] }, { type: 'video', index: 1 }, variant), 'X_【Jack】(@jack)_20261114-120000_123_video.mp4');
});
// Regression for the user's real downloads: Tampermonkey reported
// "..._video_2.mp4", "..._video_1.mp4", "..._photo_1.jpg" even though the chosen
// mode had no {index}. The manager received that suffixed name from us.
test('回归：用户模式不含 {index} 时多文件不偷偷追加 _1/_2', () => {
  const group = { name: 'Jack', author: 'jack', tweetId: '123', date: '2026-11-14T12:00:00Z', media: [{ type: 'video', index: 1 }, { type: 'photo', index: 2 }], mediaCount: 2 };
  assert.equal(Core.buildFilename(Core.DEFAULT_TEMPLATE, group, group.media[0], variant), 'X_【Jack】(@jack)_20261114-120000_123_video.mp4');
  assert.equal(Core.buildFilename(Core.DEFAULT_TEMPLATE, group, group.media[1], { ...variant, ext: 'jpg' }), 'X_【Jack】(@jack)_20261114-120000_123_photo.jpg');
  // Long display names must not trigger a hidden suffix either.
  const long = { ...group, name: 'a'.repeat(300) };
  assert.equal(Core.buildFilename('{user-name}', long, { type: 'video', index: 1 }, variant), 'a'.repeat(138) + '.mp4');
  assert.equal(Core.buildFilename('{user-name}', long, { type: 'video', index: 2 }, variant), 'a'.repeat(138) + '.mp4');
  // Explicit fields remain the only source of variation.
  assert.equal(Core.buildFilename('{user-name}_{index}.{file-ext}', long, { type: 'video', index: 1 }, variant), 'a'.repeat(138) + '.mp4');
  assert.equal(Core.buildFilename('{user-name}_{index}', long, { type: 'video', index: 2 }, variant), 'a'.repeat(138) + '.mp4');
  assert.match(Core.buildFilename('{index}_{file-type}.{file-ext}', group, group.media[1], { ...variant, ext: 'jpg' }), /^2_photo\.jpg$/);
});
test('DOM 直接下载与接口媒体使用相同稳定历史 key', () => {
  const dom = Core.normalizeMedia({ type: 'video', media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/111/pu/img/a.jpg', variants: [{url:variant.url}] },0);
  const api = Core.normalizeMedia({ type: 'video', id_str:'111', media_key:'7_111', media_url_https:'https://pbs.twimg.com/ext_tw_video_thumb/111/pu/img/a.jpg', variants:[{url:variant.url}] },0);
  assert.equal(Core.historyKey({tweetId:'123'},dom),Core.historyKey({tweetId:'123'},api));
});
test('图片直接下载知道同帖数量也不再自动补序号', () => {
  const group = { name: 'Jack', author: 'jack', tweetId: '123', date:'2026-11-14T12:00:00Z', media:[{}], mediaCount:4 };
  assert.equal(Core.buildFilename('',group,{type:'photo',index:3},{url:'https://pbs.twimg.com/media/A?format=jpg&name=orig',ext:'jpg'}),'X_【Jack】(@jack)_20261114-120000_123_photo.jpg');
});
test('未知日期明确占位，不生成 1970 年日期', () => {
  assert.equal(Core.formatDate(''),'unknown-date');
});
