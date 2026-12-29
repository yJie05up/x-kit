import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const createCore = require('../src/core.cjs');
const createHotPosts = require('../src/hotposts.cjs');
const createRewind = require('../src/rewind.cjs');

const Core = createCore();
const HP = createHotPosts();
const Rewind = createRewind();

function makeGraphQLPayload(count = 500) {
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const id = String(1900000000000000000n + BigInt(i));
    entries.push({
      entryId: `tweet-${id}`,
      content: {
        entryType: 'TimelineTimelineItem',
        itemContent: {
          tweet_results: {
            result: {
              __typename: 'Tweet',
              rest_id: id,
              core: {
                user_results: {
                  result: {
                    __typename: i % 5 === 0 ? 'UserWithVisibilityResults' : 'User',
                    ...(i % 5 === 0
                      ? { user: { core: { screen_name: 'bench_user', name: 'Bench User 🌸' } } }
                      : { core: { screen_name: 'bench_user', name: 'Bench User 🌸' } }),
                  },
                },
              },
              views: { count: String(1000 + i * 37) },
              legacy: {
                id_str: id,
                full_text: `Benchmark post #${i} testing 中文检索 and media extraction https://t.co/xyz${i}`,
                created_at: new Date(Date.UTC(2026, 0, 1 + (i % 360), i % 24, i % 60, 0)).toUTCString(),
                favorite_count: (i * 13) % 5000,
                retweet_count: (i * 7) % 900,
                reply_count: (i * 3) % 400,
                bookmark_count: (i * 11) % 1200,
                quote_count: i % 150,
                extended_entities: {
                  media: [
                    {
                      type: i % 4 === 0 ? 'video' : 'photo',
                      media_url_https: `https://pbs.twimg.com/media/Bench${i}.jpg`,
                      ...(i % 4 === 0
                        ? {
                            video_info: {
                              duration_millis: 15000,
                              variants: [
                                { content_type: 'video/mp4', bitrate: 832000, url: `https://video.twimg.com/ext_tw_video/${id}/vid/720x1280/a.mp4` },
                                { content_type: 'video/mp4', bitrate: 2176000, url: `https://video.twimg.com/ext_tw_video/${id}/vid/1080x1920/b.mp4` },
                              ],
                            },
                          }
                        : {}),
                    },
                  ],
                },
              },
            },
          },
        },
      },
    });
  }
  entries.push({
    entryId: 'cursor-bottom-1',
    content: { cursorType: 'Bottom', value: 'cursor-next' },
  });
  return {
    data: {
      user: {
        result: {
          timeline_v2: {
            timeline: {
              instructions: [{ type: 'TimelineAddEntries', entries }],
            },
          },
        },
      },
    },
  };
}

function makeTweetCorpus(count = 3000) {
  const now = Date.now();
  const list = [];
  for (let i = 0; i < count; i += 1) {
    list.push({
      id: String(2000000000000000000n + BigInt(i)),
      authorHandle: 'prolific',
      authorName: 'Prolific Creator',
      text: i % 3 === 0 ? `深入理解架构设计与性能优化 ${i}` : `Performance engineering note ${i}`,
      likes: (i * 19) % 10000,
      views: (i * 101) % 500000,
      retweets: (i * 5) % 1500,
      bookmarks: (i * 7) % 2500,
      replies: (i * 3) % 600,
      quotes: i % 100,
      createdAtMs: now - (i % 365) * 86400000,
      isRetweet: i % 17 === 0,
      isReply: i % 13 === 0,
      hasMedia: i % 2 === 0,
      hasPhoto: i % 2 === 0 && i % 4 !== 0,
      hasVideo: i % 4 === 0,
      isArticle: i % 29 === 0,
      media: [],
    });
  }
  return list;
}

function makeRewindCorpus(count = 3000) {
  const now = Date.now();
  const items = [];
  for (let i = 0; i < count; i += 1) {
    items.push({
      id: String(2100000000000000000n + BigInt(i)),
      handle: 'user' + (i % 100),
      name: i % 2 === 0 ? '中文创作者' : 'English Author',
      text: i % 2 === 0 ? `这是一条关于性能调优与工具链的回看记录 ${i}` : `Timeline rewind entry discussing fast caching ${i}`,
      url: `https://x.com/user${i % 100}/status/${2100000000000000000n + BigInt(i)}`,
      media: i % 3 === 0 ? [`https://pbs.twimg.com/media/R${i}.jpg`] : [],
      seenAt: now - i * 60000,
      postedAt: new Date(now - i * 120000).toISOString(),
      isQuote: i % 11 === 0,
      isRepost: i % 9 === 0,
    });
  }
  return items;
}

// 1. 500-tweet GraphQL parse (HotPosts + Core)
const payload = makeGraphQLPayload(500);
// Warmup
HP.extractTweetsFromGraphQL(payload, 'UserTweets');
Core.groupsFromJson(payload);

const t0 = performance.now();
const hpRes = HP.extractTweetsFromGraphQL(payload, 'UserTweets');
const coreRes = Core.groupsFromJson(payload);
const parseMs = performance.now() - t0;
assert.equal(hpRes.tweets.length, 500);
assert.equal(coreRes.length, 500);
assert.equal(coreRes[0].author, 'bench_user');
assert.ok(parseMs < 60, `500-tweet GraphQL parse exceeded 60ms: ${parseMs.toFixed(2)}ms`);

// 2. 3,000-tweet filter + sort across all 8 modes
const tweets = makeTweetCorpus(3000);
const modes = ['heat', 'likes', 'views', 'retweets', 'bookmarks', 'replies', 'engagementRate', 'newest'];
const t1 = performance.now();
for (const sortBy of modes) {
  const out = HP.filterAndSortTweets(tweets, {
    targetHandle: 'prolific',
    excludeRetweets: true,
    excludeReplies: true,
    sortBy,
  });
  assert.ok(out.length > 2000);
}
const filterSortMs = performance.now() - t1;
assert.ok(filterSortMs < 35, `3,000-tweet filter+sort across 8 modes exceeded 35ms: ${filterSortMs.toFixed(2)}ms`);

// 3. 3,000-item Rewind CJK + EN search
const rewindItems = makeRewindCorpus(3000);
const t2 = performance.now();
const zhHits = Rewind.filterAndSearch(rewindItems, { filter: 'all', query: '性能调优' });
const enHits = Rewind.filterAndSearch(rewindItems, { filter: 'all', query: 'fast caching' });
const rewindSearchMs = performance.now() - t2;
assert.equal(zhHits.length, 1500);
assert.equal(enHits.length, 1500);
assert.ok(rewindSearchMs < 35, `3,000-item Rewind search exceeded 35ms: ${rewindSearchMs.toFixed(2)}ms`);

// 4. 50-page (1,000-tweet) reactive AutoScanner sim
let timer = null;
let count = 0;
let height = 2000;
let prematureStops = 0;
const delays = [];
const scanner = HP.createAutoScanner({
  fastDelayMs: 340,
  fastJitterMs: 180,
  idleDelayMs: 720,
  idleJitterMs: 280,
  maxStalledTicks: 10,
  randomFn: () => 0.5,
  scheduleFn: (fn, ms) => { timer = fn; delays.push(ms); return 1; },
  cancelFn: () => { timer = null; },
  getCurrentHandle: () => 'prolific',
  getCount: () => count,
  getScrollHeight: () => height,
  isNetworkBusy: () => false,
  onStateChange: (s) => {
    if (s.status === 'completed' && s.reason === 'timeline_end' && count < 1000) {
      prematureStops += 1;
    }
  },
});

scanner.start({ handle: 'prolific', targetCount: 1000 });
for (let page = 1; page <= 50; page += 1) {
  if (timer) {
    const fn = timer;
    timer = null;
    fn();
  }
  height += 2400;
  count += 20;
  scanner.notifyBatchReceived({ addedCount: 20, hasBottomCursor: true, hadTimelineEntries: true });
}
const finalScan = scanner.getState();
assert.equal(finalScan.status, 'completed');
assert.equal(finalScan.reason, 'target_reached');
assert.equal(finalScan.pagesFetched, 50);
assert.equal(prematureStops, 0);

console.log(JSON.stringify({
  ok: true,
  parse500Ms: Number(parseMs.toFixed(2)),
  filterSort3000All8Ms: Number(filterSortMs.toFixed(2)),
  rewindSearch3000CjkEnMs: Number(rewindSearchMs.toFixed(2)),
  scannerSim: {
    pagesFetched: finalScan.pagesFetched,
    totalTweets: count,
    prematureStops,
    avgDelayMs: Number((delays.reduce((a, b) => a + b, 0) / delays.length).toFixed(1)),
  },
}, null, 2));
