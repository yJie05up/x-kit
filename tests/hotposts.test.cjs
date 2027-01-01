'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const createHotPosts = require('../src/hotposts.cjs');

const HP = createHotPosts();

function makeEl({
  tagName = 'DIV',
  attrs = {},
  dataset = {},
  textContent = '',
  childNodes = null,
  selectors = {},
  selectorAll = {},
  closestMap = {},
  containsSet = null,
  src = '',
  currentSrc = '',
  className = '',
  nodeType = 1,
  nodeValue = '',
} = {}) {
  const el = {
    nodeType,
    nodeValue,
    tagName,
    dataset,
    textContent,
    src,
    currentSrc,
    className: className || attrs.class || '',
    childNodes: childNodes || [],
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    matches(sel) {
      if (sel === '[class*="immersive-translate-target"]') {
        return typeof el.className === 'string' && el.className.includes('immersive-translate-target');
      }
      return false;
    },
    closest(sel) {
      return Object.prototype.hasOwnProperty.call(closestMap, sel) ? closestMap[sel] : null;
    },
    contains(target) {
      return containsSet ? containsSet.has(target) : false;
    },
    querySelector(sel) {
      if (Object.prototype.hasOwnProperty.call(selectors, sel)) return selectors[sel];
      if (Object.prototype.hasOwnProperty.call(selectorAll, sel) && selectorAll[sel].length > 0) {
        return selectorAll[sel][0];
      }
      return null;
    },
    querySelectorAll(sel) {
      if (Object.prototype.hasOwnProperty.call(selectorAll, sel)) return selectorAll[sel];
      if (Object.prototype.hasOwnProperty.call(selectors, sel) && selectors[sel]) return [selectors[sel]];
      return [];
    },
  };
  return el;
}

function makeText(value) {
  return { nodeType: 3, nodeValue: value };
}

test('factory exports clean CommonJS module without missing helpers', () => {
  assert.equal(typeof createHotPosts, 'function');
  assert.ok(HP.RESERVED_PATHS instanceof Set);
  assert.ok(HP.RESERVED_PATHS.has('home'));
  assert.ok(HP.RESERVED_PATHS.has('explore'));
  for (const name of [
    'isXGraphQLUrl',
    'getGraphQLOperationName',
    'parseCompactNumber',
    'snowflakeToMs',
    'normalizeTweetNode',
    'extractTweetsFromGraphQL',
    'parseXRoute',
    'topCacheKey',
    'isBookmarksCacheKey',
    'isBookmarksFolderCacheKey',
    'parseBookmarkFolderId',
    'computeHeatScore',
    'computeEngagementRate',
    'mergeTweets',
    'filterAndSortTweets',
    'buildAdvancedSearchUrl',
    'formatCompactCount',
    'formatDateShort',
    'exportToCSV',
    'exportToJSON',
    'scanVisibleDomTweets',
    'createAutoScanner',
  ]) {
    assert.equal(typeof HP[name], 'function', `expected ${name} to be a function`);
  }
});

test('isXGraphQLUrl & getGraphQLOperationName cover all allowed hosts and endpoints', () => {
  const allowedUrls = [
    ['https://x.com/i/api/graphql/h1/UserTweets?variables=%7B%7D', 'UserTweets'],
    ['https://www.x.com/i/api/graphql/h2/UserMedia', 'UserMedia'],
    ['https://mobile.x.com/i/api/graphql/h3/SearchTimeline', 'SearchTimeline'],
    ['https://twitter.com/i/api/graphql/h4/UserTweets', 'UserTweets'],
    ['https://www.twitter.com/graphql/h5/UserOriginalsTimeline', 'UserOriginalsTimeline'],
    ['https://mobile.twitter.com/graphql/h6/UserMedia', 'UserMedia'],
    ['https://api.x.com/graphql/JPHh5YxR8-2_Y5zRE0FHrQ/UserOriginalsTimeline?variables=%7B%7D', 'UserOriginalsTimeline'],
    ['https://api.twitter.com/graphql/h7/UserMedia', 'UserMedia'],
    ['https://x.com/i/api/2/search/adaptive.json?q=from%3Ajack', 'AdaptiveSearch'],
    ['https://api.x.com/2/search/adaptive.json?q=test', 'AdaptiveSearch'],
    ['https://twitter.com/i/api/2/search/adaptive.json', 'AdaptiveSearch'],
    ['https://api.twitter.com/2/search/adaptive.json', 'AdaptiveSearch'],
  ];
  for (const [url, expectedOp] of allowedUrls) {
    assert.equal(HP.isXGraphQLUrl(url), true, `should allow ${url}`);
    assert.equal(HP.getGraphQLOperationName(url), expectedOp, `op mismatch for ${url}`);
  }

  assert.equal(HP.isXGraphQLUrl('https://example.com/graphql/hash/UserTweets'), false);
  assert.equal(HP.isXGraphQLUrl('https://x.com/home'), false);
  assert.equal(HP.isXGraphQLUrl('https://x.com/evil/2/search/adaptive.json'), false);
  assert.equal(HP.isXGraphQLUrl('https://api.x.com/2/search/adaptive.json.bak'), false);
  assert.equal(HP.isXGraphQLUrl(''), false);
});

test('extractTweetsFromGraphQL handles UserOriginalsTimeline, direct Tweet, TweetWithVisibilityResults, note_tweet, article, TimelinePinEntry, bottomCursor, and blocks quote/RT leaks', () => {
  const payload = {
    data: {
      user: {
        result: {
          timeline_v2: {
            timeline: {
              instructions: [
                {
                  type: 'TimelinePinEntry',
                  entry: {
                    entryId: 'pinned-tweet-10',
                    content: {
                      entryType: 'TimelinePinEntry',
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '10',
                            core: { user_results: { result: { core: { screen_name: 'Jack', name: 'Jack' }, avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/a.jpg' } } } },
                            views: { count: '12000' },
                            legacy: {
                              id_str: '10',
                              full_text: 'Pinned post',
                              created_at: 'Mon Nov 02 00:00:00 +0000 2026',
                              favorite_count: 800,
                              retweet_count: 50,
                            },
                          },
                        },
                      },
                    },
                  },
                },
                {
                  type: 'TimelineAddEntries',
                  entries: [
                    {
                      entryId: 'tweet-11',
                      content: {
                        itemContent: {
                          __typename: 'Tweet',
                          rest_id: '11',
                          core: { user_results: { result: { legacy: { screen_name: 'Jack', name: 'Jack Legacy', profile_image_url_https: 'https://pbs.twimg.com/p.jpg' } } } },
                          note_tweet: { note_tweet_results: { result: { text: 'Direct tweet node full note text' } } },
                          views: { count: '50000' },
                          legacy: {
                            id_str: '11',
                            full_text: 'short',
                            created_at: 'Tue Nov 03 00:00:00 +0000 2026',
                            favorite_count: 1500,
                            retweet_count: 100,
                            bookmark_count: 300,
                            reply_count: 40,
                            quote_count: 25,
                            is_quote_status: true,
                          },
                          quoted_status_result: {
                            result: {
                              rest_id: '999',
                              core: { user_results: { result: { core: { screen_name: 'Stranger' } } } },
                              legacy: { id_str: '999', full_text: 'Must never leak quote', favorite_count: 99999 },
                            },
                          },
                        },
                      },
                    },
                    {
                      entryId: 'tweet-12',
                      content: {
                        itemContent: {
                          __typename: 'TweetWithVisibilityResults',
                          tweet: {
                            __typename: 'Tweet',
                            rest_id: '12',
                            core: { user_results: { result: { core: { screen_name: 'Jack', name: 'Jack' } } } },
                            views: { count: '8000' },
                            article: {
                              article_results: {
                                result: {
                                  title: 'Deep Architecture Notes',
                                  cover_media: {
                                    media_info: {
                                      original_img_url: 'https://pbs.twimg.com/media/cover12.jpg',
                                    },
                                  },
                                },
                              },
                            },
                            legacy: {
                              id_str: '12',
                              full_text: 'Article body excerpt',
                              created_at: 'Wed Nov 04 00:00:00 +0000 2026',
                              favorite_count: 420,
                            },
                          },
                        },
                      },
                    },
                    {
                      entryId: 'tweet-13',
                      content: {
                        itemContent: {
                          tweet_results: {
                            result: {
                              __typename: 'TweetWithVisibilityResults',
                              tweet: {
                                __typename: 'Tweet',
                                rest_id: '13',
                                core: { user_results: { result: { core: { screen_name: 'Jack', name: 'Jack' } } } },
                                legacy: {
                                  id_str: '13',
                                  full_text: 'RT @Other: original text',
                                  created_at: 'Thu Nov 05 00:00:00 +0000 2026',
                                  retweeted_status_id_str: '888',
                                },
                                retweeted_status_result: {
                                  result: {
                                    rest_id: '888',
                                    core: { user_results: { result: { core: { screen_name: 'Other' } } } },
                                    legacy: { id_str: '888', full_text: 'Must never leak RT', favorite_count: 77777 },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                    {
                      entryId: 'cursor-bottom',
                      content: { cursorType: 'Bottom', value: 'CUR_BOT_2026' },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  };

  const res = HP.extractTweetsFromGraphQL(payload, 'UserOriginalsTimeline');
  assert.equal(res.hasTimelineEntries, true);
  assert.equal(res.bottomCursor, 'CUR_BOT_2026');
  assert.equal(res.tweets.length, 4);

  const pinned = res.tweets.find((t) => t.id === '10');
  assert.equal(pinned.isPinned, true);
  assert.equal(pinned.authorAvatar, 'https://pbs.twimg.com/profile_images/1/a.jpg');

  const note = res.tweets.find((t) => t.id === '11');
  assert.equal(note.text, 'Direct tweet node full note text');
  assert.equal(note.isQuote, true);
  assert.equal(note.bookmarks, 300);

  const article = res.tweets.find((t) => t.id === '12');
  assert.equal(article.isArticle, true);
  assert.equal(article.articleTitle, 'Deep Architecture Notes');
  assert.equal(article.hasPhoto, true);
  assert.equal(article.media[0].url, 'https://pbs.twimg.com/media/cover12.jpg');

  const rt = res.tweets.find((t) => t.id === '13');
  assert.equal(rt.isRetweet, true);

  assert.equal(res.tweets.find((t) => t.id === '999'), undefined);
  assert.equal(res.tweets.find((t) => t.id === '888'), undefined);
});

test('extractTweetsFromGraphQL parses AdaptiveSearch globalObjects payload', () => {
  const payload = {
    globalObjects: {
      users: {
        u1: { screen_name: 'Alice', name: 'Alice Dev', profile_image_url_https: 'https://pbs.twimg.com/u1.jpg' },
      },
      tweets: {
        '2001': {
          id_str: '2001',
          user_id_str: 'u1',
          full_text: 'Adaptive search result',
          created_at: 'Fri Nov 06 12:00:00 +0000 2026',
          favorite_count: 120,
          retweet_count: 15,
          reply_count: 4,
          quote_count: 2,
          bookmark_count: 30,
          ext_views: { count: '4500' },
          extended_entities: {
            media: [
              {
                type: 'video',
                media_url_https: 'https://pbs.twimg.com/video_thumb/2001.jpg',
                video_info: {
                  duration_millis: 5000,
                  variants: [
                    { content_type: 'video/mp4', bitrate: 500000, url: 'https://video.twimg.com/low.mp4' },
                    { content_type: 'video/mp4', bitrate: 2000000, url: 'https://video.twimg.com/high.mp4' },
                  ],
                },
              },
            ],
          },
        },
      },
    },
    timeline: {
      instructions: [
        {
          addEntries: {
            entries: [
              { entryId: 'sq-cursor-bottom', content: { cursor_type: 'Bottom', value: 'ADAPT_CUR' } },
            ],
          },
        },
      ],
    },
  };

  const res = HP.extractTweetsFromGraphQL(payload, 'AdaptiveSearch');
  assert.equal(res.hasTimelineEntries, true);
  assert.equal(res.bottomCursor, 'ADAPT_CUR');
  assert.equal(res.tweets.length, 1);
  assert.equal(res.tweets[0].authorHandle, 'Alice');
  assert.equal(res.tweets[0].fromSearch, true);
  assert.equal(res.tweets[0].views, 4500);
  assert.equal(res.tweets[0].hasVideo, true);
  assert.equal(res.tweets[0].media[0].url, 'https://video.twimg.com/high.mp4');
});

test('scanVisibleDomTweets supports dual layout (legacy + Dec 2026), ignores extension UI, strips immersive-translate, skips ads, and computes snowflake createdAtMs', () => {
  // Legacy article inside #xkit-ui (must be ignored)
  const ignoredLegacy = makeEl({
    tagName: 'ARTICLE',
    attrs: { 'data-testid': 'tweet' },
    closestMap: { '#xkit-ui': {} },
  });
  // Legacy article inside #xmd-plus-ui (must be ignored)
  const ignoredXmd = makeEl({
    tagName: 'ARTICLE',
    attrs: { 'data-testid': 'tweet' },
    closestMap: { '#xmd-plus-ui': {} },
  });
  // Dec 2026 inside #xtp-suite-ui (must be ignored)
  const ignoredXtp = makeEl({
    tagName: 'DIV',
    attrs: { role: 'article', 'data-href': '/ghost/status/1900000000000000000' },
    closestMap: { '#xtp-suite-ui': {} },
  });

  // Valid legacy article with immersive-translate span and quote subtree isolation
  const legacyTime = makeEl({
    tagName: 'TIME',
    attrs: { datetime: '2026-11-01T10:00:00.000Z' },
  });
  const legacyAnchor = makeEl({
    tagName: 'A',
    attrs: { href: '/alice/status/1000000000000000001' },
    selectors: { time: legacyTime },
  });
  const quoteLink = makeEl({ tagName: 'DIV', attrs: { role: 'link' } });
  const quoteText = makeEl({
    tagName: 'DIV',
    textContent: 'Quoted text should not replace main text',
    closestMap: { 'div[role="link"]': quoteLink },
  });
  const legacyText = makeEl({
    tagName: 'DIV',
    childNodes: [
      makeText('Original post '),
      makeEl({
        tagName: 'SPAN',
        attrs: { class: 'immersive-translate-target-wrapper' },
        textContent: '翻译内容',
        childNodes: [makeText('翻译内容')],
      }),
      makeText('end'),
      makeEl({ tagName: 'IMG', attrs: { alt: '!' } }),
    ],
  });
  const legacyUserName = makeEl({
    tagName: 'DIV',
    selectors: { span: makeEl({ tagName: 'SPAN', textContent: 'Alice' }) },
  });
  const legacyPhoto = makeEl({
    tagName: 'IMG',
    attrs: { src: 'https://pbs.twimg.com/media/legacy1.jpg' },
  });
  const legacyContains = new Set([quoteLink]);
  const legacyArticle = makeEl({
    tagName: 'ARTICLE',
    attrs: { 'data-testid': 'tweet' },
    containsSet: legacyContains,
    selectorAll: {
      'a[href*="/status/"]': [legacyAnchor],
      '[data-testid="User-Name"]': [legacyUserName],
      '[data-testid="Tweet-User-Avatar"] img': [makeEl({ tagName: 'IMG', attrs: { src: 'https://pbs.twimg.com/av1.jpg' } })],
      '[data-testid="tweetText"]': [legacyText, quoteText],
      '[data-testid="socialContext"]': [makeEl({ tagName: 'SPAN', textContent: 'Pinned' })],
      '[data-testid="like"]': [makeEl({ tagName: 'BUTTON', textContent: '1.2K' })],
      '[data-testid="retweet"]': [makeEl({ tagName: 'BUTTON', textContent: '200' })],
      '[data-testid="reply"]': [makeEl({ tagName: 'BUTTON', textContent: '15' })],
      '[data-testid="bookmark"]': [makeEl({ tagName: 'BUTTON', attrs: { 'aria-label': '85 Bookmarks' } })],
      'a[href*="/status/1000000000000000001/analytics"], a[href*="/analytics"]': [makeEl({ tagName: 'A', textContent: '4.5万' })],
      '[data-testid="tweetPhoto"] img': [legacyPhoto],
      video: [],
    },
  });

  // Dec 2026 promoted ad (must be skipped)
  const decAd = makeEl({
    tagName: 'DIV',
    attrs: { role: 'article', 'data-href': '/sponsor/status/1900000000000000002' },
    selectorAll: {
      '[id$="-promoted"]': [makeEl({ tagName: 'SPAN', textContent: 'Ad' })],
      '[id$="-time"]': [makeEl({ tagName: 'SPAN', textContent: '1h' })],
    },
  });

  // Dec 2026 missing -time (must be skipped)
  const decNoTime = makeEl({
    tagName: 'DIV',
    attrs: { role: 'article', 'data-href': '/nottime/status/1900000000000000003' },
    selectorAll: {
      '[id$="-promoted"]': [],
      '[id$="-time"]': [],
    },
  });

  // Valid Dec 2026 post with avatar exclusion, video poster, social repost, and immersive-translate strip
  const decSnowflakeId = '1950000000000000000';
  const expectedSnowflakeMs = HP.snowflakeToMs(decSnowflakeId);
  assert.ok(expectedSnowflakeMs > Date.UTC(2024, 0, 1));

  const decText = makeEl({
    tagName: 'DIV',
    childNodes: [
      makeText('New layout '),
      makeEl({
        tagName: 'FONT',
        attrs: { class: 'immersive-translate-target-inner' },
        childNodes: [makeText('新布局译文')],
      }),
      makeText('post'),
      makeEl({ tagName: 'BR' }),
      makeText('line 2'),
    ],
  });
  const decAvatarInsideVideo = makeEl({
    tagName: 'IMG',
    attrs: { src: 'https://pbs.twimg.com/media/should_skip_avatar.jpg' },
    closestMap: { '.x-avatar': {} },
  });
  const decPhoto = makeEl({
    tagName: 'IMG',
    attrs: { src: 'https://pbs.twimg.com/media/dec_photo.jpg' },
  });
  const decVideo = makeEl({
    tagName: 'VIDEO',
    attrs: { poster: 'https://pbs.twimg.com/video_thumb/dec_vid.jpg' },
  });
  const decAuthor = makeEl({
    tagName: 'DIV',
    selectors: { '[dir="auto"]': makeEl({ tagName: 'SPAN', textContent: 'Bob Builder\n@bob' }) },
  });
  const decPost = makeEl({
    tagName: 'DIV',
    attrs: { role: 'article', 'data-href': `https://x.com/bob/status/${decSnowflakeId}` },
    dataset: { href: `https://x.com/bob/status/${decSnowflakeId}` },
    selectorAll: {
      '[id$="-promoted"]': [],
      '[id$="-time"]': [makeEl({ tagName: 'SPAN', textContent: '2h' })],
      '[id$="-author"]': [decAuthor],
      '[id$="-text"]': [decText],
      '[id$="-social"]': [makeEl({ tagName: 'SPAN', textContent: 'Bob reposted' })],
      img: [makeEl({ tagName: 'IMG', attrs: { alt: '@bob', src: 'https://pbs.twimg.com/bob_av.jpg' } })],
      '[id$="-attachments"] img:not(.x-avatar img), [id$="-attachments"] video[poster]': [
        decAvatarInsideVideo,
        decPhoto,
        decVideo,
      ],
    },
    selectors: {
      'div[role="link"]': makeEl({
        tagName: 'DIV',
        selectors: { '[dir="auto"][lang]': makeEl({ tagName: 'DIV', textContent: 'Quoted body' }) },
      }),
    },
  });

  const fakeDoc = {
    querySelectorAll(sel) {
      assert.equal(sel, 'article[data-testid="tweet"], div[role="article"][data-href]');
      return [ignoredLegacy, ignoredXmd, ignoredXtp, legacyArticle, decAd, decNoTime, decPost];
    },
  };

  const scanned = HP.scanVisibleDomTweets(fakeDoc);
  assert.equal(scanned.length, 2);

  const [t1, t2] = scanned;
  assert.equal(t1.id, '1000000000000000001');
  assert.equal(t1.authorHandle, 'alice');
  assert.equal(t1.authorName, 'Alice');
  assert.equal(t1.text, 'Original post end!');
  assert.equal(t1.isPinned, true);
  assert.equal(t1.isQuote, true);
  assert.equal(t1.likes, 1200);
  assert.equal(t1.retweets, 200);
  assert.equal(t1.replies, 15);
  assert.equal(t1.bookmarks, 85);
  assert.equal(t1.views, 45000);
  assert.equal(t1.createdAtIso, '2026-11-01T10:00:00.000Z');
  assert.equal(t1.hasPhoto, true);
  assert.equal(t1.media.length, 1);

  assert.equal(t2.id, decSnowflakeId);
  assert.equal(t2.authorHandle, 'bob');
  assert.equal(t2.authorName, 'Bob Builder');
  assert.equal(t2.authorAvatar, 'https://pbs.twimg.com/bob_av.jpg');
  assert.equal(t2.text, 'New layout post\nline 2');
  assert.equal(t2.isRetweet, true);
  assert.equal(t2.isQuote, true);
  assert.equal(t2.createdAtMs, expectedSnowflakeMs);
  assert.equal(t2.createdAtIso, new Date(expectedSnowflakeMs).toISOString());
  assert.equal(t2.media.length, 2);
  assert.deepEqual(
    t2.media.map((m) => [m.type, m.url]),
    [
      ['photo', 'https://pbs.twimg.com/media/dec_photo.jpg'],
      ['video', 'https://pbs.twimg.com/video_thumb/dec_vid.jpg'],
    ]
  );
});

test('formatCompactCount formats accurately in both en and zh', () => {
  assert.equal(HP.formatCompactCount(0), '0');
  assert.equal(HP.formatCompactCount(950, 'en'), '950');
  assert.equal(HP.formatCompactCount(1200, 'en'), '1.2K');
  assert.equal(HP.formatCompactCount(34000, 'en'), '34K');
  assert.equal(HP.formatCompactCount(1100000, 'en'), '1.1M');
  assert.equal(HP.formatCompactCount(1200000000, 'en'), '1.2B');

  assert.equal(HP.formatCompactCount(950, 'zh'), '950');
  assert.equal(HP.formatCompactCount(1200, 'zh'), '1.2K');
  assert.equal(HP.formatCompactCount(34000, 'zh'), '3.4万');
  assert.equal(HP.formatCompactCount(110000000, 'zh'), '1.1亿');
  assert.equal(HP.formatCompactCount(1000000000, 'zh-CN'), '10亿');
});

test('exportToCSV supports en and zh headers with UTF-8 BOM, formula neutralization, and quote escaping', () => {
  const sample = [
    {
      id: '1',
      url: 'https://x.com/jack/status/1',
      authorHandle: 'jack',
      likes: 10,
      views: 1000,
      retweets: 2,
      bookmarks: 3,
      replies: 1,
      quotes: 0,
      createdAtMs: Date.UTC(2026, 10, 5),
      isPinned: true,
      hasPhoto: true,
      text: '=CMD() "hi"\nline2',
      media: [{ type: 'photo', url: 'https://pbs.twimg.com/a.jpg' }],
    },
  ];

  const enCsv = HP.exportToCSV(sample);
  assert.equal(enCsv.startsWith('\uFEFF'), true);
  assert.equal(
    enCsv.split('\r\n')[0],
    '\uFEFFRank,HeatScore,Likes,Views,Reposts,Bookmarks,Replies,Quotes,EngagementRate(%),Date,Type,MediaCount,Summary,URL'
  );
  assert.match(enCsv, /Pinned\/Photo/);
  assert.match(enCsv, /"'=CMD\(\) ""hi"" line2"/);

  const zhCsv = HP.exportToCSV(sample, 'zh');
  assert.equal(zhCsv.startsWith('\uFEFF'), true);
  assert.equal(
    zhCsv.split('\r\n')[0],
    '\uFEFF排名,综合热度,点赞,浏览,转发,收藏,评论,引用,互动率(%),发布时间,类型,媒体数,内容摘要,推文链接'
  );
  assert.match(zhCsv, /置顶\/图片/);
  assert.match(zhCsv, /"'=CMD\(\) ""hi"" line2"/);

  const jsonOut = JSON.parse(HP.exportToJSON(sample));
  assert.equal(jsonOut.length, 1);
  assert.equal(jsonOut[0].rank, 1);
  assert.equal(jsonOut[0].type, 'Pinned/Photo');
  assert.equal(jsonOut[0].mediaCount, 1);
});

test('filterAndSortTweets covers all 8 sort modes, filters, and author isolation', () => {
  const nowMs = Date.UTC(2026, 10, 10);
  const day = 24 * 60 * 60 * 1000;
  const tweets = [
    {
      id: '1', authorHandle: 'jack', text: 'alpha launch', likes: 100, views: 10000,
      retweets: 5, bookmarks: 10, replies: 2, quotes: 1, createdAtMs: nowMs - 2 * day,
      isRetweet: false, isReply: false, hasMedia: true, hasPhoto: true, hasVideo: false, isArticle: false,
    },
    {
      id: '2', authorHandle: 'jack', text: 'beta video', likes: 50, views: 2000,
      retweets: 40, bookmarks: 5, replies: 1, quotes: 0, createdAtMs: nowMs - 10 * day,
      isRetweet: false, isReply: false, hasMedia: true, hasPhoto: false, hasVideo: true, isArticle: false,
    },
    {
      id: '3', authorHandle: 'jack', text: 'gamma guide', likes: 20, views: 500,
      retweets: 2, bookmarks: 80, replies: 30, quotes: 3, createdAtMs: nowMs - 1 * day,
      isRetweet: false, isReply: false, hasMedia: false, hasPhoto: false, hasVideo: false, isArticle: true,
      articleTitle: 'Deep Guide',
    },
    {
      id: '4', authorHandle: 'other', text: 'other author huge', likes: 9999, views: 999999,
      retweets: 999, bookmarks: 999, replies: 999, quotes: 999, createdAtMs: nowMs,
      isRetweet: false, isReply: false, hasMedia: false, hasPhoto: false, hasVideo: false, isArticle: false,
    },
    {
      id: '5', authorHandle: 'jack', text: 'RT @other', likes: 500, views: 50000,
      createdAtMs: nowMs - 1 * day, isRetweet: true, isReply: false,
    },
    {
      id: '6', authorHandle: 'jack', text: 'reply text', likes: 300, views: 30000,
      createdAtMs: nowMs - 1 * day, isRetweet: false, isReply: true,
    },
  ];

  const base = { targetHandle: '@Jack', nowMs };
  const byHeat = HP.filterAndSortTweets(tweets, { ...base, sortBy: 'heat' });
  assert.equal(byHeat.length, 3);
  assert.deepEqual(
    byHeat.map((t) => t.id),
    ['3', '1', '2']
  );

  assert.deepEqual(HP.filterAndSortTweets(tweets, { ...base, sortBy: 'likes' }).map((t) => t.id), ['1', '2', '3']);
  assert.deepEqual(HP.filterAndSortTweets(tweets, { ...base, sortBy: 'views' }).map((t) => t.id), ['1', '2', '3']);
  assert.deepEqual(HP.filterAndSortTweets(tweets, { ...base, sortBy: 'retweets' }).map((t) => t.id), ['2', '1', '3']);
  assert.deepEqual(HP.filterAndSortTweets(tweets, { ...base, sortBy: 'bookmarks' }).map((t) => t.id), ['3', '1', '2']);
  assert.deepEqual(HP.filterAndSortTweets(tweets, { ...base, sortBy: 'replies' }).map((t) => t.id), ['3', '1', '2']);
  assert.deepEqual(HP.filterAndSortTweets(tweets, { ...base, sortBy: 'engagementRate' }).map((t) => t.id), ['3', '2', '1']);
  assert.deepEqual(HP.filterAndSortTweets(tweets, { ...base, sortBy: 'newest' }).map((t) => t.id), ['3', '1', '2']);

  assert.equal(HP.filterAndSortTweets(tweets, { ...base, mediaFilter: 'photo' }).length, 1);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, mediaFilter: 'video' }).length, 1);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, mediaFilter: 'article' }).length, 1);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, mediaFilter: 'media' }).length, 3);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, timeRange: '7d' }).length, 2);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, minLikes: 50 }).length, 2);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, keyword: 'deep guide' }).length, 1);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, excludeRetweets: false }).length, 4);
  assert.equal(HP.filterAndSortTweets(tweets, { ...base, excludeReplies: false }).length, 4);
});

test('mergeTweets preserves GraphQL priority, parseXRoute & buildAdvancedSearchUrl work, and AutoScanner handles lifecycle + timeline_end + 429 halt', () => {
  const store = new Map();
  const r1 = HP.mergeTweets(store, [{ id: '1', authorHandle: 'jack', text: 'dom', likes: 10, views: 200, source: 'dom', media: [] }]);
  assert.equal(r1.addedCount, 1);
  const r2 = HP.mergeTweets(store, [{ id: '1', authorHandle: 'jack', text: 'graphql full', likes: 50, views: 5000, source: 'graphql', media: [{ type: 'photo', url: 'https://pbs.twimg.com/1.jpg' }] }]);
  assert.equal(r2.updatedCount, 1);
  const r3 = HP.mergeTweets(store, [{ id: '1', authorHandle: 'jack', text: 'short dom overwrite attempt', likes: 5, views: 100, source: 'dom', media: [] }]);
  assert.equal(r3.updatedCount, 0);
  assert.equal(store.get('1').source, 'graphql');
  assert.equal(store.get('1').text, 'graphql full');
  assert.equal(store.get('1').likes, 50);
  assert.equal(store.get('1').media.length, 1);

  assert.equal(HP.parseXRoute('https://x.com/jack/media').pageType, 'profile');
  assert.equal(HP.parseXRoute('https://x.com/jack/media').tab, 'media');
  assert.equal(HP.parseXRoute('https://x.com/home').pageType, 'other');
  assert.equal(HP.parseXRoute('https://x.com/search?q=from%3Ajack%20min_faves%3A50').pageType, 'user_search');
  assert.equal(
    HP.buildAdvancedSearchUrl('@jack', { minLikes: 50, mediaOnly: 'images', since: '2026-01-01' }),
    'https://x.com/search?q=from%3Ajack%20-filter%3Aretweets%20-filter%3Areplies%20min_faves%3A50%20filter%3Aimages%20since%3A2026-01-01&src=typed_query&f=top'
  );

  // Lifecycle: start -> pause -> resume -> timeline_end
  let timerFn = null;
  let currentCount = 0;
  let scrolls = 0;
  const states = [];
  const scanner = HP.createAutoScanner({
    minDelayMs: 5,
    jitterMs: 0,
    maxStalledTicks: 2,
    scheduleFn: (fn) => { timerFn = fn; return 1; },
    cancelFn: () => { timerFn = null; },
    getCurrentHandle: () => 'jack',
    getCount: () => currentCount,
    performScroll: () => { scrolls += 1; },
    onStateChange: (s) => states.push(s.status + ':' + s.reason),
  });

  scanner.start({ handle: 'jack', targetCount: 5 });
  assert.equal(scanner.getState().status, 'scanning');
  scanner.pause();
  assert.equal(scanner.getState().status, 'paused');
  assert.equal(timerFn, null);
  scanner.resume();
  assert.equal(scanner.getState().status, 'scanning');
  assert.ok(timerFn);

  // 2 stalled ticks hit timeline_end
  timerFn();
  assert.equal(scanner.getState().status, 'scanning');
  timerFn();
  assert.equal(scanner.getState().status, 'completed');
  assert.equal(scanner.getState().reason, 'timeline_end');
  assert.equal(scrolls, 2);

  // Target reached via notifyNewTweets
  scanner.start({ handle: 'jack', targetCount: 2 });
  currentCount = 2;
  scanner.notifyNewTweets(2);
  assert.equal(scanner.getState().status, 'completed');
  assert.equal(scanner.getState().reason, 'target_reached');

  // Stop & HTTP 429 halt
  currentCount = 0;
  scanner.start({ handle: 'jack', targetCount: 100 });
  scanner.notifyRateLimited();
  assert.equal(scanner.getState().status, 'rate_limited');
  assert.equal(scanner.getState().reason, 'http_429');
  assert.equal(timerFn, null);

  scanner.start({ handle: 'jack', targetCount: 100 });
  scanner.stop();
  assert.equal(scanner.getState().status, 'stopped');
  assert.equal(scanner.getState().reason, 'user_stopped');
  assert.equal(timerFn, null);
  assert.ok(states.length > 0);
});
