'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const createMarkdown = require('../src/markdown.cjs');

const MD = createMarkdown();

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

test('factory exports exactly the 6 required functions and strips module.exports cleanly', () => {
  assert.equal(typeof createMarkdown, 'function');
  const expected = [
    'extractArticleBlocks',
    'extractThreadFromGraphQL',
    'extractThreadFromDom',
    'tweetToMarkdown',
    'threadToMarkdown',
    'collectionToMarkdown',
  ];
  assert.deepEqual(Object.keys(MD).sort(), expected.slice().sort());
  for (const name of expected) {
    assert.equal(typeof MD[name], 'function', `expected ${name} to be a function`);
  }

  const src = fs.readFileSync(path.join(__dirname, '../src/markdown.cjs'), 'utf8');
  const stripped = src.replace(/^module\.exports\s*=.*;\s*$/m, '');
  assert.notEqual(stripped, src, 'tools/build.mjs regex must match trailing module.exports line');
  assert.ok(!stripped.includes('module.exports'), 'no remaining module.exports after strip');
  assert.ok(!stripped.includes('require('), 'zero CommonJS require dependencies');
  const sandbox = {};
  vm.runInNewContext(stripped + '\nthis.factory = createMarkdown;', sandbox);
  assert.equal(typeof sandbox.factory, 'function');
  assert.deepEqual(Object.keys(sandbox.factory()).sort(), expected.slice().sort());
});

test('extractArticleBlocks converts DraftJS blocks, safe https links, rejects javascript: links and raw HTML', () => {
  const article = {
    title: 'Design Notes <b>v2</b>',
    content_state: {
      blocks: [
        { type: 'header-one', text: 'Intro' },
        { type: 'header-two', text: 'Architecture' },
        { type: 'header-three', text: 'Details' },
        {
          type: 'unstyled',
          text: 'Visit Docs and avoid BadLink plus <script>alert(1)</script> <em>tags</em>.',
          entityRanges: [
            { offset: 6, length: 4, key: 0 },
            { offset: 21, length: 7, key: 1 },
          ],
        },
        { type: 'unordered-list-item', text: 'First bullet' },
        { type: 'unordered-list-item', text: 'Second bullet' },
        { type: 'ordered-list-item', text: 'Step one' },
        { type: 'ordered-list-item', text: 'Step two' },
        { type: 'blockquote', text: 'Quoted wisdom' },
        { type: 'code-block', text: 'const x = 1;', data: { language: 'js' } },
        { type: 'code-block', text: 'console.log(x);' },
      ],
      entityMap: [
        { key: '0', value: { type: 'LINK', data: { url: 'https://example.com/docs(v1)' } } },
        { key: '1', value: { type: 'LINK', data: { url: 'javascript:alert(1)' } } },
      ],
    },
  };

  const md = MD.extractArticleBlocks(article);
  assert.ok(md.includes('# Design Notes v2'));
  assert.ok(md.includes('# Intro'));
  assert.ok(md.includes('## Architecture'));
  assert.ok(md.includes('### Details'));
  assert.ok(md.includes('[Docs](https://example.com/docs%28v1%29)'));
  assert.ok(md.includes('avoid BadLink'));
  assert.ok(!md.toLowerCase().includes('javascript:'));
  assert.ok(!md.includes('<script'));
  assert.ok(!md.includes('alert(1)'));
  assert.ok(!md.includes('<em>'));
  assert.ok(!md.includes('<b>'));
  assert.ok(md.includes('- First bullet\n- Second bullet'));
  assert.ok(md.includes('1. Step one\n2. Step two'));
  assert.ok(md.includes('> Quoted wisdom'));
  assert.ok(md.includes('```js\nconst x = 1;\nconsole.log(x);\n```'));
});

test('extractArticleBlocks supports object entityMap, deduplicates matching H1 title, and falls back to preview_text / body', () => {
  const dedup = MD.extractArticleBlocks({
    title: 'Main Heading',
    content_state: {
      blocks: [
        { type: 'header-one', text: 'Main Heading' },
        {
          type: 'unstyled',
          text: 'Read more',
          entityRanges: [{ offset: 5, length: 4, key: 0 }],
        },
      ],
      entityMap: {
        0: { type: 'LINK', data: { url: 'https://x.com/guide' } },
      },
    },
  });
  assert.equal(dedup.match(/^# Main Heading$/gm).length, 1);
  assert.ok(dedup.includes('[more](https://x.com/guide)'));

  const fbPreview = MD.extractArticleBlocks({
    title: 'Preview Title',
    preview_text: 'Short preview <img src=x onerror=alert(1)> text.',
    body: 'Ignored body when preview exists',
  });
  assert.equal(fbPreview, '# Preview Title\n\nShort preview  text.');
  assert.ok(!fbPreview.includes('<img'));

  const fbBody = MD.extractArticleBlocks({
    title: 'Body Title',
    body: 'Fallback [click](javascript:void(0)) and [deep](JaVaScRiPt:eval(void(0))) body.',
  });
  assert.equal(fbBody, '# Body Title\n\nFallback click and deep body.');
  assert.ok(!fbBody.toLowerCase().includes('javascript:'));
  assert.equal(MD.extractArticleBlocks(null), '');

  const unsafeScheme = MD.extractArticleBlocks({
    content_state: {
      blocks: [
        {
          type: 'unstyled',
          text: 'PlainHttp DataUrl Obfuscated',
          entityRanges: [
            { offset: 0, length: 9, key: 0 },
            { offset: 10, length: 7, key: 1 },
            { offset: 18, length: 10, key: 2 },
          ],
        },
      ],
      entityMap: {
        0: { type: 'LINK', data: { url: 'http://insecure.example/a' } },
        1: { type: 'LINK', data: { url: 'data:text/html,<script>alert(1)</script>' } },
        2: { type: 'LINK', data: { url: 'java\tscript:alert(1)' } },
      },
    },
  });
  assert.equal(unsafeScheme, 'PlainHttp DataUrl Obfuscated');
});

test('extractThreadFromGraphQL extracts contiguous self-thread, unwraps visibility nodes, normalizes media & quotes, and blocks other-author leaks', () => {
  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-100',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'TweetWithVisibilityResults',
                        tweet: {
                          __typename: 'Tweet',
                          rest_id: '100',
                          core: {
                            user_results: {
                              result: {
                                __typename: 'UserWithVisibilityResults',
                                user: {
                                  rest_id: 'u1',
                                  core: { screen_name: 'Alice', name: 'Alice Dev' },
                                  avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/a.jpg' },
                                },
                              },
                            },
                          },
                          note_tweet: {
                            note_tweet_results: {
                              result: { text: '1/ Long note tweet opening the thread.' },
                            },
                          },
                          views: { count: '45000' },
                          legacy: {
                            id_str: '100',
                            conversation_id_str: '100',
                            full_text: 'truncated...',
                            created_at: 'Mon Dec 28 08:00:00 +0000 2026',
                            favorite_count: 1200,
                            retweet_count: 340,
                            reply_count: 56,
                            bookmark_count: 789,
                            quote_count: 12,
                            extended_entities: {
                              media: [
                                {
                                  type: 'photo',
                                  media_url_https: 'https://pbs.twimg.com/media/AbCdEf123.jpg?name=small',
                                },
                                {
                                  type: 'video',
                                  media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/99/img/poster.jpg',
                                  video_info: {
                                    duration_millis: 15000,
                                    variants: [
                                      { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/ext_tw_video/99/pu/pl/master.m3u8' },
                                      { content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/ext_tw_video/99/pu/vid/640x360/low.mp4' },
                                      { content_type: 'video/mp4', bitrate: 2176000, url: 'https://video.twimg.com/ext_tw_video/99/pu/vid/1280x720/high.mp4' },
                                    ],
                                  },
                                },
                              ],
                            },
                          },
                          quoted_status_result: {
                            result: {
                              __typename: 'Tweet',
                              rest_id: '50',
                              core: {
                                user_results: {
                                  result: { core: { screen_name: 'Carol', name: 'Carol' } },
                                },
                              },
                              legacy: {
                                id_str: '50',
                                full_text: 'Original quoted insight',
                                created_at: 'Sun Dec 27 08:00:00 +0000 2026',
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
              // Deliberately placed out of chronological order (102 before 101)
              {
                entryId: 'tweet-102',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '102',
                        core: {
                          user_results: {
                            result: { rest_id: 'u1', legacy: { screen_name: 'Alice', name: 'Alice Dev' } },
                          },
                        },
                        article: {
                          article_results: {
                            result: {
                              title: 'Deep Dive Article',
                              content_state: {
                                blocks: [{ type: 'unstyled', text: 'Full article body.' }],
                              },
                            },
                          },
                        },
                        legacy: {
                          id_str: '102',
                          conversation_id_str: '100',
                          in_reply_to_status_id_str: '101',
                          in_reply_to_user_id_str: 'u1',
                          in_reply_to_screen_name: 'Alice',
                          full_text: '3/ Final post with article.',
                          created_at: 'Mon Dec 28 08:05:00 +0000 2026',
                          favorite_count: 300,
                        },
                      },
                    },
                  },
                },
              },
              {
                entryId: 'tweet-101',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '101',
                        core: {
                          user_results: {
                            result: { rest_id: 'u1', legacy: { screen_name: 'Alice', name: 'Alice Dev' } },
                          },
                        },
                        legacy: {
                          id_str: '101',
                          conversation_id_str: '100',
                          in_reply_to_status_id_str: '100',
                          in_reply_to_user_id_str: 'u1',
                          in_reply_to_screen_name: 'Alice',
                          full_text: '2/ Middle post continuing the self-thread.',
                          created_at: 'Mon Dec 28 08:02:00 +0000 2026',
                          favorite_count: 500,
                        },
                      },
                    },
                  },
                },
              },
              // Other author reply to 100 — MUST NOT leak
              {
                entryId: 'tweet-200',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '200',
                        core: {
                          user_results: {
                            result: { rest_id: 'u2', core: { screen_name: 'Bob', name: 'Bob' } },
                          },
                        },
                        legacy: {
                          id_str: '200',
                          conversation_id_str: '100',
                          in_reply_to_status_id_str: '100',
                          in_reply_to_user_id_str: 'u1',
                          in_reply_to_screen_name: 'Alice',
                          full_text: 'Nice post!',
                          created_at: 'Mon Dec 28 08:03:00 +0000 2026',
                        },
                      },
                    },
                  },
                },
              },
              // Same author answering Bob — MUST NOT leak into self-thread
              {
                entryId: 'tweet-201',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '201',
                        core: {
                          user_results: {
                            result: { rest_id: 'u1', core: { screen_name: 'Alice', name: 'Alice Dev' } },
                          },
                        },
                        legacy: {
                          id_str: '201',
                          conversation_id_str: '100',
                          in_reply_to_status_id_str: '200',
                          in_reply_to_user_id_str: 'u2',
                          in_reply_to_screen_name: 'Bob',
                          full_text: 'Thanks Bob!',
                          created_at: 'Mon Dec 28 08:04:00 +0000 2026',
                        },
                      },
                    },
                  },
                },
              },
              // Tombstone — MUST be ignored cleanly
              {
                entryId: 'tweet-202',
                content: {
                  itemContent: {
                    tweet_results: { result: { __typename: 'TweetTombstone' } },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };

  // Should produce the exact same chain whether focal is 100, 101, or 102
  for (const focal of ['100', '101', '102']) {
    const chain = MD.extractThreadFromGraphQL(payload, focal);
    assert.deepEqual(chain.map((p) => p.id), ['100', '101', '102']);
  }

  const chain = MD.extractThreadFromGraphQL(payload, '101');
  const first = chain[0];
  assert.equal(first.authorHandle, 'Alice');
  assert.equal(first.authorName, 'Alice Dev');
  assert.equal(first.text, '1/ Long note tweet opening the thread.');
  assert.equal(first.likes, 1200);
  assert.equal(first.retweets, 340);
  assert.equal(first.replies, 56);
  assert.equal(first.bookmarks, 789);
  assert.equal(first.quotes, 12);
  assert.equal(first.views, 45000);
  assert.equal(first.createdAtIso, '2026-12-28T08:00:00.000Z');
  assert.equal(first.quote.authorHandle, 'Carol');
  assert.equal(first.quote.text, 'Original quoted insight');
  assert.equal(first.media[0].url, 'https://pbs.twimg.com/media/AbCdEf123?format=jpg&name=orig');
  assert.equal(first.media[1].url, 'https://video.twimg.com/ext_tw_video/99/pu/vid/1280x720/high.mp4');
  assert.equal(chain[2].articleTitle, 'Deep Dive Article');
  assert.ok(chain[2].articleMarkdown.includes('Full article body.'));

  assert.deepEqual(MD.extractThreadFromGraphQL(payload, '999999'), []);
});

test('extractThreadFromGraphQL supports Bookmarks style payload and handles circular references safely', () => {
  const tweet = {
    __typename: 'Tweet',
    rest_id: '777',
    core: { user_results: { result: { core: { screen_name: 'BookAuthor', name: 'Book' } } } },
    legacy: {
      id_str: '777',
      conversation_id_str: '777',
      full_text: 'Saved bookmark note',
      created_at: 'Mon Dec 28 09:00:00 +0000 2026',
    },
  };
  const payload = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              entries: [
                { content: { itemContent: { tweet_results: { result: tweet } } } },
              ],
            },
          ],
        },
      },
    },
  };
  payload.self = payload;
  const chain = MD.extractThreadFromGraphQL(payload, '777');
  assert.equal(chain.length, 1);
  assert.equal(chain[0].id, '777');
  assert.equal(chain[0].text, 'Saved bookmark note');
});

test('extractThreadFromDom handles legacy + Dec 2026 layouts, strips immersive-translate, preserves emoji alt, and skips promoted ads', () => {
  // Legacy tweet 1 with immersive-translate node and emoji img
  const legacyText = makeEl({
    tagName: 'DIV',
    childNodes: [
      makeText('Hello '),
      makeEl({ tagName: 'IMG', attrs: { alt: '🔥', src: 'https://abs-0.twimg.com/emoji/v2/svg/1f525.svg' } }),
      makeEl({ tagName: 'DIV', className: 'immersive-translate-target-wrapper', textContent: '你好' }),
      makeText(' world'),
    ],
  });
  const legacyTime = makeEl({ tagName: 'TIME', attrs: { datetime: '2026-12-28T10:00:00.000Z' } });
  const legacyLink = makeEl({
    tagName: 'A',
    attrs: { href: '/Alice/status/1001' },
    selectors: { time: legacyTime },
  });
  const legacyArticle = makeEl({
    tagName: 'ARTICLE',
    attrs: { 'data-testid': 'tweet' },
    selectors: {
      '[data-testid="User-Name"]': makeEl({ selectors: { span: makeEl({ textContent: 'Alice' }) } }),
      '[data-testid="tweetText"]': legacyText,
      '[data-testid="like"]': makeEl({ textContent: '1.2K' }),
    },
    selectorAll: {
      'a[href*="/status/"]': [legacyLink],
      '[data-testid="tweetPhoto"] img': [
        makeEl({ tagName: 'IMG', attrs: { src: 'https://pbs.twimg.com/media/LegacyPic.png?name=medium' } }),
      ],
    },
  });

  // Legacy promoted ad without timestamp link — must be skipped
  const legacyAd = makeEl({
    tagName: 'ARTICLE',
    attrs: { 'data-testid': 'tweet' },
    selectorAll: {
      'a[href*="/status/"]': [makeEl({ tagName: 'A', attrs: { href: '/Sponsor/status/9999' } })],
    },
  });

  // Dec 2026 promoted ad — must be skipped
  const decAd = makeEl({
    tagName: 'DIV',
    attrs: { role: 'article', 'data-href': '/Sponsor/status/8888' },
    selectors: {
      '[id$="-promoted"]': makeEl({ attrs: { id: 'p-promoted' }, textContent: 'Ad' }),
      '[id$="-time"]': makeEl({ attrs: { id: 'p-time', datetime: '2026-12-28T10:01:00.000Z' } }),
    },
  });

  // Dec 2026 legitimate tweet containing a nested quote whose own promoted marker must NOT hide outer tweet
  const decQuoteFrame = makeEl({
    tagName: 'DIV',
    attrs: { role: 'link' },
    selectors: {
      '[dir="auto"]': makeEl({ textContent: 'Nested quote text' }),
    },
  });
  const nestedPromoted = makeEl({
    attrs: { id: 'q-promoted' },
    closestMap: { 'div[role="link"]': decQuoteFrame },
  });
  const decContains = new Set([decQuoteFrame]);
  const decPost = makeEl({
    tagName: 'DIV',
    attrs: { role: 'article', 'data-href': '/Alice/status/1002' },
    containsSet: decContains,
    selectors: {
      '[id$="-author"]': makeEl({ selectors: { '[dir="auto"]': makeEl({ textContent: 'Alice' }) } }),
      '[id$="-time"]': makeEl({ attrs: { id: 't2-time', datetime: '2026-12-28T10:05:00.000Z' } }),
      '[id$="-text"]': makeEl({
        childNodes: [
          makeText('Second '),
          makeEl({ tagName: 'IMG', attrs: { alt: '✨' } }),
          makeEl({ tagName: 'SPAN', attrs: { class: 'immersive-translate-target-inner' }, textContent: '第二条' }),
        ],
      }),
      'div[role="link"]': decQuoteFrame,
      '[data-testid="like"]': makeEl({ textContent: '50' }),
    },
    selectorAll: {
      '[id$="-promoted"]': [nestedPromoted],
      '[id$="-attachments"] img:not(.x-avatar img), [id$="-attachments"] video[poster]': [
        makeEl({ tagName: 'IMG', attrs: { src: 'https://pbs.twimg.com/media/DecPic.jpg?name=large' } }),
      ],
    },
  });

  // Bob's reply in the DOM thread — excluded when focalTweetId is Alice's '1001'
  const bobTime = makeEl({ tagName: 'TIME', attrs: { datetime: '2026-12-28T10:03:00.000Z' } });
  const bobArticle = makeEl({
    tagName: 'ARTICLE',
    attrs: { 'data-testid': 'tweet' },
    selectors: {
      '[data-testid="User-Name"]': makeEl({ selectors: { span: makeEl({ textContent: 'Bob' }) } }),
      '[data-testid="tweetText"]': makeEl({ textContent: 'Reply from Bob' }),
    },
    selectorAll: {
      'a[href*="/status/"]': [
        makeEl({ tagName: 'A', attrs: { href: '/Bob/status/1003' }, selectors: { time: bobTime } }),
      ],
    },
  });

  const mockDoc = {
    querySelectorAll() {
      return [legacyArticle, decPost, legacyAd, decAd, bobArticle];
    },
  };

  const aliceThread = MD.extractThreadFromDom(mockDoc, '1001');
  assert.deepEqual(aliceThread.map((p) => p.id), ['1001', '1002']);
  assert.equal(aliceThread[0].text, 'Hello 🔥 world');
  assert.equal(aliceThread[0].likes, 1200);
  assert.equal(aliceThread[0].media[0].url, 'https://pbs.twimg.com/media/LegacyPic?format=png&name=orig');
  assert.equal(aliceThread[1].text, 'Second ✨');
  assert.equal(aliceThread[1].quote.text, 'Nested quote text');
  assert.equal(aliceThread[1].media[0].url, 'https://pbs.twimg.com/media/DecPic?format=jpg&name=orig');

  const allNonAds = MD.extractThreadFromDom(mockDoc);
  assert.deepEqual(allNonAds.map((p) => p.id), ['1001', '1003', '1002']);
});

test('tweetToMarkdown, threadToMarkdown, and collectionToMarkdown produce clean safe Markdown', () => {
  const post1 = {
    id: '100',
    url: 'https://x.com/alice/status/100',
    authorHandle: 'alice',
    authorName: 'Alice [Builder] <script>x</script>',
    text: 'Check this out! [bad](javascript:alert(1)) <b>clean</b>',
    createdAtIso: '2026-12-28T08:00:00.000Z',
    quote: {
      authorHandle: 'carol',
      authorName: 'Carol',
      url: 'javascript:alert(2)',
      text: 'Line 1\nLine 2',
    },
    media: [
      { type: 'photo', url: 'https://pbs.twimg.com/media/Pic1.jpg?name=small' },
      { type: 'photo', url: 'http://insecure.example/x.jpg' },
      { type: 'video', url: 'https://video.twimg.com/ext_tw_video/1/pu/vid/720/hi.mp4' },
    ],
    likes: 1200,
    retweets: 340,
    replies: 56,
    bookmarks: 789,
    quotes: 12,
    views: 45600,
  };
  const post2 = {
    id: '101',
    url: 'https://x.com/alice/status/101',
    authorHandle: 'alice',
    authorName: 'Alice',
    text: 'Second thread post.',
    createdAtIso: '2026-12-28T08:05:00.000Z',
    likes: 200,
  };

  const singleMd = MD.tweetToMarkdown(post1);
  assert.ok(singleMd.includes('## Alice \\[Builder\\] (@alice)'));
  assert.ok(singleMd.includes('2026-12-28 08:00 UTC'));
  assert.ok(singleMd.includes('[https://x.com/alice/status/100](https://x.com/alice/status/100)'));
  assert.ok(!singleMd.toLowerCase().includes('javascript:'));
  assert.ok(!singleMd.includes('<script'));
  assert.ok(!singleMd.includes('<b>'));
  assert.ok(!singleMd.includes('http://insecure.example'));
  assert.ok(singleMd.includes('> **Quote** · Carol (@carol)\n>\n> Line 1\n> Line 2'));
  assert.ok(singleMd.includes('![Photo 1](https://pbs.twimg.com/media/Pic1?format=jpg&name=orig)'));
  assert.ok(singleMd.includes('- [Video 1 (MP4)](https://video.twimg.com/ext_tw_video/1/pu/vid/720/hi.mp4)'));
  assert.ok(singleMd.includes('Likes: 1.2K · Reposts: 340 · Replies: 56 · Bookmarks: 789 · Quotes: 12 · Views: 46K'));

  assert.equal(MD.threadToMarkdown([]), '');
  const threadMd = MD.threadToMarkdown([post1, post2]);
  assert.ok(threadMd.startsWith('---\nauthor: '));
  assert.ok(threadMd.includes('count: 2'));
  assert.ok(threadMd.includes('url: "https://x.com/alice/status/100"'));
  assert.ok(threadMd.includes('date: "2026-12-28T08:00:00.000Z"'));
  assert.ok(threadMd.includes('\n\n---\n\n'));
  assert.ok(threadMd.includes('1/2 ·'));
  assert.ok(threadMd.includes('2/2 ·'));

  const colMd = MD.collectionToMarkdown([post1, post2], {
    title: 'Saved Bookmarks',
    lang: 'en',
    exportedAt: '2026-12-28T09:00:00.000Z',
  });
  assert.ok(colMd.includes('# Saved Bookmarks'));
  assert.ok(colMd.includes('Count:** 2'));
  assert.ok(colMd.includes('2026-12-28 09:00 UTC'));
  assert.ok(colMd.includes('## 1. '));
  assert.ok(colMd.includes('## 2. '));

  const emptyCol = MD.collectionToMarkdown([], { title: 'Empty', lang: 'zh', exportedAt: '2026-12-28T09:00:00.000Z' });
  assert.ok(emptyCol.includes('# Empty'));
  assert.ok(emptyCol.includes('数量:** 0'));
  assert.ok(emptyCol.includes('暂无内容'));
});

test('strict https-only allowlist neutralizes blocked schemes, entity/backslash bypasses, protocol-relative URLs, ref definitions, and non-video.twimg.com MP4s', () => {
  const post = {
    id: '200',
    url: 'https://x.com/alice/status/200',
    authorHandle: 'alice',
    authorName: 'Alice',
    createdAtIso: '2026-12-28T11:00:00.000Z',
    text: [
      'Safe [Docs](https://example.com/a?x=1&y=2) and [Paren](https://en.wikipedia.org/wiki/Foo_(bar)) and [Wrapped](<https://example.com/w>).',
      'Blocked: [ftp](ftp://example.com/f) [mail](mailto:a@b.com) [tel](tel:+123) [blob](blob:https://x.com/1) [about](about:blank) [proto](//evil.com/p) [rel](/path).',
      'Obfuscated: [ent](&#106;avascript:alert(1)) [hex](&#x6a;avascript:alert(1)) [bs](java\\script:alert(1)) [angle](<javascript:alert(1)>) [cred](https://u:p@example.com) [img](javascript:alert(2)).',
      'BadImg: ![alt](http://evil.example/x.png) GoodImg: ![ok](https://pbs.twimg.com/media/Ok.jpg)',
      '[ref-safe]: https://example.com/ref "Ref Title"',
      '[ref-bad]: javascript:alert(1)',
      '[ref-angle]: <//evil.com/x>',
      '[ref-ent]: &#106;avascript:alert(1)',
      '[ref-multi]:',
      '  ftp://evil.example/file',
      '[Update]: We shipped v2!',
      '```md',
      '[keep-in-code](ftp://example.com/code)',
      '[ref-in-code]: javascript:example()',
      '```',
    ].join('\n'),
    media: [
      { type: 'video', url: 'https://evil.example/steal.mp4' },
      { type: 'video', url: 'https://video.twimg.com/ext_tw_video/2/pu/vid/720/ok.mp4?tag=12' },
    ],
  };

  const md = MD.tweetToMarkdown(post);
  // Valid https links (including angle-wrapped <https://...>) preserved
  assert.ok(md.includes('[Docs](https://example.com/a?x=1&y=2)'));
  assert.ok(md.includes('[Paren](https://en.wikipedia.org/wiki/Foo_(bar))'));
  assert.ok(md.includes('and [Wrapped](<https://example.com/w>).'));
  assert.ok(md.includes('![ok](https://pbs.twimg.com/media/Ok.jpg)'));
  assert.ok(md.includes('[ref-safe]: https://example.com/ref "Ref Title"'));
  assert.ok(md.includes('[Update]: We shipped v2!'));
  // Fenced code blocks untouched
  assert.ok(md.includes('[keep-in-code](ftp://example.com/code)'));
  assert.ok(md.includes('[ref-in-code]: javascript:example()'));
  // Plain labels kept, unsafe links stripped
  assert.ok(md.includes('Blocked: ftp mail tel blob about proto rel.'));
  assert.ok(md.includes('Obfuscated: ent hex bs angle cred img.'));
  assert.ok(md.includes('BadImg: alt GoodImg:'));
  assert.ok(!md.includes('ftp://example.com/f'));
  assert.ok(!md.includes('mailto:'));
  assert.ok(!md.includes('tel:+123'));
  assert.ok(!md.includes('blob:https://'));
  assert.ok(!md.includes('about:blank'));
  assert.ok(!md.includes('//evil.com'));
  assert.ok(!md.includes('(/path)'));
  assert.ok(!md.includes('&#106;'));
  assert.ok(!md.includes('&#x6a;'));
  assert.ok(!md.includes('java\\script:'));
  assert.ok(!md.includes('u:p@example.com'));
  assert.ok(!md.includes('http://evil.example'));
  assert.ok(!md.includes('[ref-bad]:'));
  assert.ok(!md.includes('[ref-angle]:'));
  assert.ok(!md.includes('[ref-ent]:'));
  assert.ok(!md.includes('[ref-multi]:'));
  assert.ok(!md.includes('ftp://evil.example/file'));
  // Video URL restricted strictly to video.twimg.com .mp4
  assert.ok(!md.includes('evil.example/steal.mp4'));
  assert.ok(md.includes('- [Video 1 (MP4)](https://video.twimg.com/ext_tw_video/2/pu/vid/720/ok.mp4?tag=12)'));

  // Also test neutralizeUnsafeMdLinks directly via articleMarkdown (without stripHtmlTags preprocessing)
  const artMd = MD.tweetToMarkdown({
    id: '201',
    url: 'https://x.com/alice/status/201',
    authorHandle: 'alice',
    authorName: 'Alice',
    articleMarkdown: [
      '[Wrapped](<https://example.com/w>)',
      '[AngleBad](<javascript:alert(1)>)',
      '[RefAngle]: <//evil.com/x>',
      '[RefOk]: <https://example.com/r>',
    ].join('\n'),
  });
  assert.ok(artMd.includes('[Wrapped](<https://example.com/w>)'));
  assert.ok(artMd.includes('AngleBad'));
  assert.ok(!artMd.includes('javascript:'));
  assert.ok(!artMd.includes('[RefAngle]:'));
  assert.ok(!artMd.includes('//evil.com'));
  assert.ok(artMd.includes('[RefOk]: <https://example.com/r>'));
});

test('adversarial review regressions B4/B5/B7: wildcard rich extraction, contiguous DOM self-thread, and fence/HTML safety', () => {
  // B4: wildcard '*' extracts only rich article/quote posts from timeline payloads
  const timeline = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            entries: [
              { content: { itemContent: { tweet_results: { result: { __typename: 'Tweet', rest_id: '501', core: { user_results: { result: { core: { screen_name: 'a', name: 'A' } } } }, legacy: { id_str: '501', full_text: 'plain post' } } } } } },
              { content: { itemContent: { tweet_results: { result: { __typename: 'Tweet', rest_id: '502', core: { user_results: { result: { core: { screen_name: 'b', name: 'B' } } } }, article: { article_results: { result: { title: 'Deep Note', preview_text: 'Full body here' } } }, legacy: { id_str: '502', full_text: 'https://t.co/abc' } } } } } },
              { content: { itemContent: { tweet_results: { result: { __typename: 'Tweet', rest_id: '503', core: { user_results: { result: { core: { screen_name: 'c', name: 'C' } } } }, quoted_status_result: { result: { __typename: 'Tweet', rest_id: '900', core: { user_results: { result: { core: { screen_name: 'q', name: 'Q' } } } }, legacy: { id_str: '900', full_text: 'Quoted text' } } }, legacy: { id_str: '503', full_text: 'Look at this' } } } } } },
            ],
          }],
        },
      },
    },
  };
  const rich = MD.extractThreadFromGraphQL(timeline, '*');
  assert.deepEqual(rich.map((p) => p.id).sort(), ['502', '503']);

  // B5: contiguous DOM self-thread stops at another author
  const mkLegacy = (handle, id, text) => makeEl({
    tagName: 'ARTICLE',
    attrs: { 'data-testid': 'tweet' },
    selectors: {
      '[data-testid="User-Name"]': makeEl({ selectors: { span: makeEl({ textContent: handle }) } }),
      '[data-testid="tweetText"]': makeEl({ childNodes: [makeText(text)] }),
    },
    selectorAll: {
      'a[href*="/status/"]': [makeEl({ tagName: 'A', attrs: { href: `/${handle}/status/${id}` }, selectors: { time: makeEl({ tagName: 'TIME', attrs: { datetime: '2026-12-28T10:00:00.000Z' } }) } })],
    },
  });
  const doc = {
    querySelectorAll: () => [
      mkLegacy('alice', '1001', 'Focal post'),
      mkLegacy('bob', '1002', 'Other reply'),
      mkLegacy('alice', '1003', 'Unrelated alice post'),
    ],
  };
  const domChain = MD.extractThreadFromDom(doc, '1001');
  assert.deepEqual(domChain.map((p) => p.id), ['1001']);

  // B7: fenced generics preserved, unclosed fence still neutralized, articleMarkdown strips HTML
  const fencedMd = MD.tweetToMarkdown({
    id: '601',
    url: 'https://x.com/a/status/601',
    authorHandle: 'a',
    authorName: 'A',
    text: '```ts\nconst x: Array<string> = [];\n```',
  });
  assert.ok(fencedMd.includes('Array<string>'));

  const unclosedMd = MD.tweetToMarkdown({
    id: '602',
    url: 'https://x.com/a/status/602',
    authorHandle: 'a',
    authorName: 'A',
    text: '```txt\nunclosed\n[evil](javascript:alert(1))',
  });
  assert.ok(!unclosedMd.includes('javascript:'));

  const artSanitized = MD.tweetToMarkdown({
    id: '603',
    url: 'https://x.com/a/status/603',
    authorHandle: 'a',
    authorName: 'A',
    articleMarkdown: 'Hello <script>alert(1)</script> <b>bold</b> [Wrapped](<https://example.com/w>)',
  });
  assert.ok(!artSanitized.includes('<script>'));
  assert.ok(!artSanitized.includes('<b>'));
  assert.ok(artSanitized.includes('[Wrapped](<https://example.com/w>)'));
});
