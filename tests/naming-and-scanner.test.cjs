'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createCore = require('../src/core.cjs');
const createResolver = require('../src/resolver.cjs');
const createHotPosts = require('../src/hotposts.cjs');

const Core = createCore();
const HP = createHotPosts();

test('Core.groupsFromJson unwraps UserWithVisibilityResults (user.user) for filename naming', () => {
  const payload = {
    data: {
      tweetResult: {
        result: {
          __typename: 'TweetWithVisibilityResults',
          tweet: {
            __typename: 'Tweet',
            rest_id: '2075764675963494698',
            core: {
              user_results: {
                result: {
                  __typename: 'UserWithVisibilityResults',
                  user: {
                    __typename: 'User',
                    core: { screen_name: 'gut_instinct', name: 'Daisyyyy_' },
                    legacy: { screen_name: 'gut_instinct', name: 'Daisyyyy_' },
                  },
                },
              },
            },
            legacy: {
              id_str: '2075764675963494698',
              full_text: 'Sample post',
              created_at: 'Sat Jul 11 02:10:39 +0000 2026',
              extended_entities: {
                media: [
                  {
                    type: 'photo',
                    media_url_https: 'https://pbs.twimg.com/media/AbCdEf123.jpg',
                  },
                ],
              },
            },
          },
        },
      },
    },
  };

  const groups = Core.groupsFromJson(payload);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].author, 'gut_instinct');
  assert.equal(groups[0].name, 'Daisyyyy_');

  const variant = Core.chooseVariant(groups[0].media[0], 'best');
  const name = Core.buildFilename(Core.DEFAULT_TEMPLATE, groups[0], groups[0].media[0], variant);
  assert.equal(name, 'X_【Daisyyyy_】(@gut_instinct)_20260711-021039_2075764675963494698_photo.jpg');
});

test('Core.buildFilename preserves emoji and CJK display names safely', () => {
  const group = {
    tweetId: '1900000000000000001',
    author: 'alice_dev',
    name: 'Alice 🌸 中文测试',
    date: '2026-01-02T03:04:05.000Z',
    text: 'hello',
    media: [{ id: 'media:xyz', type: 'photo', index: 1, url: 'https://pbs.twimg.com/media/xyz?format=png&name=orig', variants: [] }],
  };
  const variant = Core.chooseVariant(group.media[0], 'best');
  const name = Core.buildFilename(Core.DEFAULT_TEMPLATE, group, group.media[0], variant);
  assert.equal(name, 'X_【Alice 🌸 中文测试】(@alice_dev)_20260102-030405_1900000000000000001_photo.png');
});

test('resolver cache retains at least 1,500 tweets without evicting the oldest entry', () => {
  const resolver = createResolver(Core, {
    origin: 'https://x.com',
    fetch: async () => { throw new Error('unexpected fetch'); },
    cookie: () => '',
    resources: () => [],
    language: 'en',
    loadTemplate: async () => null,
    saveTemplate: async () => {},
  });

  for (let i = 1; i <= 1500; i += 1) {
    const id = String(100000000000 + i);
    resolver.ingest({
      data: {
        tweetResult: {
          result: {
            __typename: 'Tweet',
            rest_id: id,
            core: { user_results: { result: { core: { screen_name: 'author' + i, name: 'Display ' + i } } } },
            legacy: {
              id_str: id,
              full_text: 'post ' + i,
              created_at: 'Sat Jul 11 02:10:39 +0000 2026',
              extended_entities: { media: [{ type: 'photo', media_url_https: `https://pbs.twimg.com/media/M${i}.jpg` }] },
            },
          },
        },
      },
    });
  }

  const first = resolver.cache.get('100000000001');
  assert.ok(Array.isArray(first) && first.length === 1, 'oldest entry should remain cached above old 120-item limit');
  assert.equal(first[0].author, 'author1');
  assert.equal(first[0].name, 'Display 1');
});

test('AutoScanner supports reactive fast pacing, scrollHeight growth, isNetworkBusy, 2-streak empty cursor, metrics, and 429 halt', () => {
  const scheduled = [];
  let timerIdSeq = 0;
  let count = 0;
  let scrollHeight = 2000;
  let busy = false;
  const scrollArgs = [];

  const scanner = HP.createAutoScanner({
    fastDelayMs: 340,
    fastJitterMs: 180,
    idleDelayMs: 720,
    idleJitterMs: 280,
    maxStalledTicks: 10,
    randomFn: () => 0,
    scheduleFn: (fn, ms) => {
      const id = ++timerIdSeq;
      scheduled.push({ id, fn, ms });
      return id;
    },
    cancelFn: (id) => {
      const idx = scheduled.findIndex(x => x.id === id);
      if (idx >= 0) scheduled.splice(idx, 1);
    },
    getCurrentHandle: () => 'prolific_user',
    getCount: () => count,
    getScrollHeight: () => scrollHeight,
    isNetworkBusy: () => busy,
    performScroll: (info) => { scrollArgs.push(info); },
  });

  scanner.start({ handle: 'prolific_user', targetCount: 100 });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 720, 'initial tick uses idle delay');

  // Batch arrives -> accelerates to fastDelayMs immediately
  count = 20;
  scanner.notifyBatchReceived({ addedCount: 20, hasBottomCursor: true, hadTimelineEntries: true });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 340, 'incoming batch switches immediately to fast delay');
  assert.equal(scanner.getState().pagesFetched, 1);
  assert.ok(scanner.getState().tweetsPerSec > 0);

  // Tick runs and scrollHeight grows -> stalledTicks stays 0
  let next = scheduled.shift();
  next.fn();
  assert.equal(scrollArgs[0].tick, 1);
  assert.equal(scrollArgs[0].stalledTicks, 0);
  assert.equal(scanner.getState().stalledTicks, 0);

  // Network busy -> stalledTicks must NOT increment
  busy = true;
  next = scheduled.shift();
  next.fn();
  assert.equal(scanner.getState().stalledTicks, 0);
  busy = false;

  // Empty timeline tick increments stalledTicks when height unchanged and idle
  next = scheduled.shift();
  next.fn();
  assert.equal(scanner.getState().stalledTicks, 1);

  // Scroll height growth resets stalledTicks
  scrollHeight = 4500;
  next = scheduled.shift();
  next.fn();
  assert.equal(scanner.getState().stalledTicks, 0);

  // Single empty-cursor batch does NOT stop early
  scanner.notifyBatchReceived({ addedCount: 0, hasBottomCursor: false, hadTimelineEntries: true });
  assert.equal(scanner.getState().status, 'scanning');

  // Valid cursor resets emptyCursorStreak
  scanner.notifyBatchReceived({ addedCount: 0, hasBottomCursor: true, hadTimelineEntries: true });
  scanner.notifyBatchReceived({ addedCount: 0, hasBottomCursor: false, hadTimelineEntries: true });
  assert.equal(scanner.getState().status, 'scanning');

  // Second consecutive empty-cursor batch triggers timeline_end
  scanner.notifyBatchReceived({ addedCount: 0, hasBottomCursor: false, hadTimelineEntries: true });
  assert.equal(scanner.getState().status, 'completed');
  assert.equal(scanner.getState().reason, 'timeline_end');

  // HTTP 429 halts immediately
  scanner.start({ handle: 'prolific_user', targetCount: 100 });
  scanner.notifyRateLimited();
  assert.equal(scanner.getState().status, 'rate_limited');
  assert.equal(scanner.getState().reason, 'http_429');
  assert.equal(scheduled.length, 0);
});
