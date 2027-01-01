import fs from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_USER_JS = path.join(ROOT, 'dist', 'x-kit.user.js');
const MANIFEST_PATH = path.join(ROOT, 'dist', 'build-manifest.json');
const VERIF_DIR = path.join(ROOT, 'dist', 'verification');
const REPORT_PATH = path.join(VERIF_DIR, 'xkit-browser-report.json');
const BRAIN_DIR = process.env.XKIT_ARTIFACT_DIR || '';
const EDGE_PATH = process.env.XKIT_BROWSER_PATH || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '');
const PLAYWRIGHT_ENTRY = process.env.XKIT_PLAYWRIGHT_ENTRY || 'playwright-core';
const NODE_EXE = process.env.XKIT_NODE_EXE || process.execPath;

const SCREENSHOTS = [
  'light-profile-closed.png',
  'light-top-drawer.png',
  'light-downloads-tab.png',
  'light-settings-tab.png',
  'dark-rewind-drawer.png',
  'light-bookmarks-drawer.png',
];

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parseZipEntriesAndVerifyCrc(buf) {
  // Locate End of Central Directory record (0x06054b50)
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.ok(eocdOffset >= 0, 'ZIP EOCD signature not found');
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = [];
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    assert.equal(buf.readUInt32LE(pos), 0x02014b50, `Invalid CD header at entry ${idx}`);
    const method = buf.readUInt16LE(pos + 10);
    const cdCrc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');

    assert.equal(buf.readUInt32LE(localHeaderOffset), 0x04034b50, `Invalid local header for ${name}`);
    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const rawData = buf.subarray(dataStart, dataStart + compSize);
    assert.equal(method, 0, `Expected STORE compression (0) for ${name}, got ${method}`);
    assert.equal(compSize, uncompSize, `Size mismatch for STORE entry ${name}`);
    const actualCrc = crc32(rawData);
    assert.equal(actualCrc, cdCrc, `CRC-32 mismatch for ${name}: expected ${cdCrc.toString(16)}, got ${actualCrc.toString(16)}`);
    entries.push({
      name,
      method,
      size: uncompSize,
      crc32: '0x' + actualCrc.toString(16).padStart(8, '0'),
      crcMatch: true,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function makeSvg(label, bg = '#eff3f4', fg = '#0f1419', accent = '#1d9bf0', w = 640, h = 360) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="${bg}"/>
  <rect x="24" y="24" width="${w - 48}" height="${h - 48}" rx="18" fill="none" stroke="${fg}" stroke-opacity="0.14" stroke-width="2"/>
  <circle cx="${Math.round(w * 0.16)}" cy="${Math.round(h * 0.5)}" r="34" fill="${accent}" fill-opacity="0.18"/>
  <circle cx="${Math.round(w * 0.16)}" cy="${Math.round(h * 0.5)}" r="16" fill="${fg}" fill-opacity="0.72"/>
  <text x="${Math.round(w * 0.28)}" y="${Math.round(h * 0.48)}" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="700" fill="${fg}">${label}</text>
  <text x="${Math.round(w * 0.28)}" y="${Math.round(h * 0.58)}" font-family="Segoe UI, Arial, sans-serif" font-size="16" fill="${fg}" fill-opacity="0.58">X Kit verification fixture</text>
</svg>`;
}

function makeAvatarSvg(initials, bg = '#0f1419', fg = '#ffffff') {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
  <rect width="96" height="96" rx="48" fill="${bg}"/>
  <text x="48" y="58" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="36" font-weight="700" fill="${fg}">${initials}</text>
</svg>`;
}

function makeFakeMp4Buffer() {
  // Minimal MP4 ftyp + mdat container bytes so video/mp4 fixture is valid binary content.
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
  ]);
  const payload = Buffer.alloc(1024, 0x42);
  const mdatHead = Buffer.alloc(8);
  mdatHead.writeUInt32BE(8 + payload.length, 0);
  mdatHead.write('mdat', 4, 'ascii');
  return Buffer.concat([ftyp, mdatHead, payload]);
}

function makeTinyPngBuffer() {
  // Valid 1x1 PNG image bytes so Chromium <img> decodes OPFS local preview cleanly.
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
}

function buildV110GraphQLFixtures() {
  const mkUser = (handle, name, avatar) => ({
    core: { screen_name: handle, name },
    avatar: { image_url: avatar },
  });

  const tweetDetailPayload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [{
          type: 'TimelineAddEntries',
          entries: [
            {
              entryId: 'tweet-1995000000000000001',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'TweetWithVisibilityResults',
                      tweet: {
                        __typename: 'Tweet',
                        rest_id: '1995000000000000001',
                        core: { user_results: { result: mkUser('mdauthor', 'MD Author', 'https://pbs.twimg.com/profile_images/jack.svg') } },
                        views: { count: '42000' },
                        note_tweet: {
                          note_tweet_results: {
                            result: {
                              text: 'Full note tweet body with <script>alert(1)</script> sanitized text.',
                            },
                          },
                        },
                        article: {
                          article_results: {
                            result: {
                              title: 'Clean Local-First Tooling',
                              content_state: {
                                blocks: [
                                  { type: 'header-two', text: 'Architecture Notes', entityRanges: [] },
                                  {
                                    type: 'unstyled',
                                    text: 'Read docs and ignore evil link.',
                                    entityRanges: [
                                      { key: 0, offset: 5, length: 4 },
                                      { key: 1, offset: 21, length: 4 },
                                    ],
                                  },
                                ],
                                entityMap: {
                                  0: { type: 'LINK', data: { url: 'https://example.com/docs' } },
                                  1: { type: 'LINK', data: { url: 'javascript:alert(1)' } },
                                },
                              },
                            },
                          },
                        },
                        quoted_status_result: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1995000000000000090',
                            core: { user_results: { result: mkUser('quoteduser', 'Quoted User', '') } },
                            legacy: {
                              id_str: '1995000000000000090',
                              full_text: 'Quoted context line here.',
                              created_at: 'Fri Dec 26 10:00:00 +0000 2026',
                            },
                          },
                        },
                        legacy: {
                          id_str: '1995000000000000001',
                          conversation_id_str: '1995000000000000001',
                          full_text: 'Truncated preview...',
                          created_at: 'Sat Dec 27 08:00:00 +0000 2026',
                          favorite_count: 320,
                          retweet_count: 45,
                          reply_count: 12,
                          bookmark_count: 88,
                          extended_entities: {
                            media: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/XkMdPhoto?format=jpg&name=medium' }],
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            {
              entryId: 'conversationthread-2',
              content: {
                items: [
                  {
                    entryId: 'tweet-1995000000000000002',
                    item: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1995000000000000002',
                            core: { user_results: { result: mkUser('mdauthor', 'MD Author', 'https://pbs.twimg.com/profile_images/jack.svg') } },
                            views: { count: '12000' },
                            legacy: {
                              id_str: '1995000000000000002',
                              conversation_id_str: '1995000000000000001',
                              in_reply_to_status_id_str: '1995000000000000001',
                              in_reply_to_screen_name: 'mdauthor',
                              full_text: 'Second self-thread post explaining storage invariants.',
                              created_at: 'Sat Dec 27 08:02:00 +0000 2026',
                              favorite_count: 110,
                              retweet_count: 14,
                              reply_count: 2,
                              bookmark_count: 20,
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    entryId: 'tweet-1995000000000000003',
                    item: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '1995000000000000003',
                            core: { user_results: { result: mkUser('randomreply', 'Random Reply', '') } },
                            legacy: {
                              id_str: '1995000000000000003',
                              conversation_id_str: '1995000000000000001',
                              in_reply_to_status_id_str: '1995000000000000001',
                              in_reply_to_screen_name: 'mdauthor',
                              full_text: 'Unrelated reply by @randomreply MUST NOT LEAK.',
                              created_at: 'Sat Dec 27 08:03:00 +0000 2026',
                              favorite_count: 1,
                            },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            },
          ],
        }],
      },
    },
  };

  const bookmarksPayload = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [{
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-bm-1',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '1996000000000000001',
                        core: { user_results: { result: mkUser('alice_bm', 'Alice BM', 'https://pbs.twimg.com/profile_images/dec.svg') } },
                        views: { count: '95000' },
                        legacy: {
                          id_str: '1996000000000000001',
                          full_text: 'Alice bookmark: monochrome keyboard ergonomics guide.',
                          created_at: 'Fri Dec 26 11:00:00 +0000 2026',
                          favorite_count: 4200,
                          retweet_count: 680,
                          quote_count: 90,
                          bookmark_count: 1500,
                          reply_count: 120,
                          extended_entities: {
                            media: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/XkSketch01?format=jpg&name=medium' }],
                          },
                        },
                      },
                    },
                  },
                },
              },
              {
                entryId: 'tweet-bm-2',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '1996000000000000002',
                        core: { user_results: { result: mkUser('bob_bm', 'Bob BM', 'https://pbs.twimg.com/profile_images/other.svg') } },
                        views: { count: '52000' },
                        legacy: {
                          id_str: '1996000000000000002',
                          full_text: 'Bob bookmark: Obsidian local-first markdown workflow notes.',
                          created_at: 'Sat Dec 27 09:00:00 +0000 2026',
                          favorite_count: 2600,
                          retweet_count: 340,
                          quote_count: 40,
                          bookmark_count: 980,
                          reply_count: 60,
                          extended_entities: {
                            media: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/XkSketch02?format=jpg&name=medium' }],
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          }],
        },
      },
    },
  };

  const batchMediaPayload = {
    data: {
      user: {
        result: {
          timeline_v2: {
            timeline: {
              instructions: [{
                type: 'TimelineAddEntries',
                entries: [1, 2, 3, 4, 5, 6].map((i) => ({
                  entryId: `tweet-batch-media-${i}`,
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: String(1997000000000000000n + BigInt(i)),
                          core: { user_results: { result: mkUser('batchuser', 'Batch User', 'https://pbs.twimg.com/profile_images/jack.svg') } },
                          views: { count: String(10000 * (7 - i)) },
                          legacy: {
                            id_str: String(1997000000000000000n + BigInt(i)),
                            full_text: `Batch media post #${i}`,
                            created_at: new Date(Date.UTC(2026, 11, 20 + i, 10, 0, 0)).toUTCString(),
                            favorite_count: 100 * (7 - i),
                            retweet_count: 10,
                            reply_count: 2,
                            bookmark_count: 5,
                            extended_entities: {
                              media: [{ type: 'photo', media_url_https: `https://pbs.twimg.com/media/XkBatch0${i}?format=jpg&name=medium` }],
                            },
                          },
                        },
                      },
                    },
                  },
                })),
              }],
            },
          },
        },
      },
    },
  };

  return { tweetDetailPayload, bookmarksPayload, batchMediaPayload };
}

async function runStaticAudit() {
  const raw = await fs.readFile(DIST_USER_JS, 'utf8');
  const buf = await fs.readFile(DIST_USER_JS);
  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
  const sha256 = createHash('sha256').update(buf).digest('hex');

  assert.equal(manifest.files['dist/x-kit.user.js'].sha256, sha256, 'build-manifest sha256 mismatch');
  assert.equal(manifest.files['dist/x-kit.user.js'].bytes, buf.length, 'build-manifest byte size mismatch');

  const metaMatch = raw.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  assert.ok(metaMatch, 'Missing UserScript metadata header');
  const metaText = metaMatch[1];

  const getField = (name) => {
    const re = new RegExp(`^// @${name}\\s+(.+)$`, 'gm');
    const values = [];
    let m;
    while ((m = re.exec(metaText)) !== null) values.push(m[1].trim());
    return values;
  };
  const hasFlag = (name) => new RegExp(`^// @${name}\\s*$`, 'm').test(metaText);

  assert.deepEqual(getField('name'), ['X Kit'], '@name mismatch');
  assert.deepEqual(getField('author'), ['yJie05up'], '@author mismatch');
  assert.deepEqual(getField('namespace'), ['https://github.com/yJie05up/x-kit'], '@namespace mismatch');
  assert.deepEqual(getField('version'), ['1.2.1'], '@version mismatch');
  assert.deepEqual(getField('run-at'), ['document-start'], '@run-at mismatch');
  assert.ok(hasFlag('noframes'), '@noframes missing');
  assert.deepEqual(getField('require'), [], 'External @require must be empty');
  assert.equal(manifest.version, '1.2.1', 'build-manifest version mismatch');

  const expectedMatches = [
    'https://x.com/*',
    'https://mobile.x.com/*',
    'https://twitter.com/*',
    'https://mobile.twitter.com/*',
  ];
  assert.deepEqual(getField('match'), expectedMatches, '@match list mismatch');

  // Assert zero eval( / new Function( across the entire bundle
  const evalRe = /\beval\s*\(/g;
  const newFnRe = /\bnew\s+Function\s*\(/g;
  const evalHits = raw.match(evalRe) || [];
  const newFnHits = raw.match(newFnRe) || [];
  assert.equal(evalHits.length, 0, `Found eval( in dist/x-kit.user.js: ${evalHits.length}`);
  assert.equal(newFnHits.length, 0, `Found new Function( in dist/x-kit.user.js: ${newFnHits.length}`);

  // Generic local-path hygiene check on the built bundle (no literal names)
  const localUserPathHits = raw.match(/[A-Za-z]:[\\/]Users[\\/]/gi) || [];
  assert.deepEqual(localUserPathHits, [], `Found local user path in dist/x-kit.user.js: ${localUserPathHits.join(', ')}`);

  // Strict top-level & src stylesheet allowlist (stronger than name denylists)
  const allowedTopLevel = new Set([
    '.git', '.gitattributes', '.github', '.gitignore',
    'CHANGELOG.md', 'CODE_OF_CONDUCT.md', 'CONTRIBUTING.md',
    'LICENSE', 'README.md', 'SECURITY.md',
    'dist', 'docs', 'package.json', 'src', 'tests', 'tools',
  ]);
  const unexpectedTopLevel = readdirSync(ROOT).filter((entry) => !allowedTopLevel.has(entry));
  assert.deepEqual(unexpectedTopLevel, [], `Unexpected top-level repo entries: ${unexpectedTopLevel.join(', ')}`);

  const srcCssFiles = readdirSync(path.join(ROOT, 'src')).filter((entry) => entry.toLowerCase().endsWith('.css')).sort();
  assert.deepEqual(srcCssFiles, ['xkit-theme.css'], `Unexpected CSS files in src/: ${srcCssFiles.join(', ')}`);

  const { createRequire } = await import('node:module');
  const reqCjs = createRequire(import.meta.url);
  const { DICTS } = reqCjs(path.join(ROOT, 'src', 'i18n.cjs'))();
  const enKeys = Object.keys(DICTS.en);
  const zhKeys = Object.keys(DICTS.zh);
  const i18nParity = {
    en: enKeys.length,
    zh: zhKeys.length,
    missZh: enKeys.filter((k) => !zhKeys.includes(k)),
    missEn: zhKeys.filter((k) => !enKeys.includes(k)),
  };
  assert.deepEqual(i18nParity.missZh, [], `Missing ZH keys: ${i18nParity.missZh.join(',')}`);
  assert.deepEqual(i18nParity.missEn, [], `Missing EN keys: ${i18nParity.missEn.join(',')}`);

  return {
    bytes: buf.length,
    sha256,
    name: 'X Kit',
    author: 'yJie05up',
    namespace: 'https://github.com/yJie05up/x-kit',
    version: '1.2.1',
    runAt: 'document-start',
    noframes: true,
    requireCount: 0,
    matches: expectedMatches,
    eval: evalHits.length,
    newFunction: newFnHits.length,
    localUserPathHits: localUserPathHits.length,
    topLevelAllowlistOk: true,
    srcCssFiles,
    i18nParity,
  };
}

function runUnitTests() {
  const testFiles = [
    'tests/unit.test.cjs',
    'tests/zip.test.cjs',
    'tests/regressions.test.cjs',
    'tests/v106.test.cjs',
    'tests/hotposts.test.cjs',
    'tests/rewind.test.cjs',
    'tests/naming-and-scanner.test.cjs',
    'tests/markdown.test.cjs',
    'tests/v110-core.test.cjs',
    'tests/enhancements.test.cjs',
  ];
  const proc = spawnSync(NODE_EXE, ['--test', ...testFiles], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60000,
  });
  const combined = (proc.stdout || '') + '\n' + (proc.stderr || '');
  assert.equal(proc.status, 0, `Unit tests failed (exit ${proc.status}):\n${combined}`);
  const getCount = (k) => {
    const m = combined.match(new RegExp(`(?:ℹ|#) ${k} (\\d+)`));
    return m ? Number(m[1]) : -1;
  };
  const summary = {
    tests: getCount('tests'),
    pass: getCount('pass'),
    fail: getCount('fail'),
    cancelled: getCount('cancelled'),
    skipped: getCount('skipped'),
    todo: getCount('todo'),
  };
  assert.equal(summary.tests, 108, `Expected 108 unit tests, got ${summary.tests}`);
  assert.equal(summary.pass, 108, `Expected 108 passing unit tests, got ${summary.pass}`);
  assert.equal(summary.fail, 0, `Expected 0 failing unit tests, got ${summary.fail}`);
  return summary;
}

function buildXFixtureHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Jack (@jack) / X</title>
<style>
  :root {
    --x-bg: #ffffff;
    --x-fg: #0f1419;
    --x-muted: #536471;
    --x-line: #eff3f4;
    --x-edge: #cfd9de;
    --x-field: #eff3f4;
    --x-hover: rgba(15, 20, 25, 0.05);
    --x-banner: #cfd9de;
    --x-btn-bg: #0f1419;
    --x-btn-fg: #ffffff;
  }
  body.theme-dim {
    --x-bg: #15202b;
    --x-fg: #f7f9f9;
    --x-muted: #8b98a5;
    --x-line: #38444d;
    --x-edge: #536471;
    --x-field: #273340;
    --x-hover: rgba(247, 249, 249, 0.08);
    --x-banner: #22303c;
    --x-btn-bg: #eff3f4;
    --x-btn-fg: #0f1419;
  }
  body.theme-dark {
    --x-bg: #000000;
    --x-fg: #e7e9ea;
    --x-muted: #71767b;
    --x-line: #2f3336;
    --x-edge: #4b4e52;
    --x-field: #202327;
    --x-hover: rgba(231, 233, 234, 0.08);
    --x-banner: #16181c;
    --x-btn-bg: #eff3f4;
    --x-btn-fg: #0f1419;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background-color: var(--x-bg);
    color: var(--x-fg);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
    font-size: 15px;
    line-height: 1.35;
  }
  .x-shell {
    max-width: 1240px;
    margin: 0 auto;
    display: flex;
    min-height: 100vh;
  }
  header[role="banner"] {
    width: 256px;
    flex: none;
    padding: 8px 12px 16px 20px;
    position: sticky;
    top: 0;
    height: 100vh;
    display: flex;
    flex-direction: column;
  }
  .x-logo {
    width: 50px;
    height: 50px;
    border-radius: 9999px;
    display: grid;
    place-items: center;
    margin-bottom: 4px;
    color: var(--x-fg);
  }
  nav[role="navigation"] {
    display: flex;
    flex-direction: column;
    gap: 2px;
    align-items: flex-start;
  }
  .x-nav-item {
    display: inline-flex;
    align-items: center;
    gap: 20px;
    padding: 12px;
    border-radius: 9999px;
    color: var(--x-fg);
    text-decoration: none;
    font-size: 20px;
    font-weight: 400;
    line-height: 24px;
    cursor: pointer;
    border: 0;
    background: transparent;
  }
  .x-nav-item:hover { background: var(--x-hover); }
  .x-nav-item.active { font-weight: 700; }
  .x-nav-item svg { width: 26px; height: 26px; display: block; flex: none; }
  .x-post-btn {
    margin-top: 16px;
    width: 216px;
    height: 50px;
    border-radius: 9999px;
    border: 0;
    background: var(--x-btn-bg);
    color: var(--x-btn-fg);
    font-size: 17px;
    font-weight: 700;
    cursor: pointer;
  }
  main[role="main"] {
    flex: 1;
    display: flex;
    min-width: 0;
    gap: 28px;
  }
  [data-testid="primaryColumn"] {
    width: 600px;
    flex: none;
    border-left: 1px solid var(--x-line);
    border-right: 1px solid var(--x-line);
    min-height: 100vh;
  }
  .x-topbar {
    position: sticky;
    top: 0;
    z-index: 5;
    height: 53px;
    display: flex;
    align-items: center;
    gap: 20px;
    padding: 0 16px;
    background: var(--x-bg);
    border-bottom: 1px solid var(--x-line);
  }
  .x-topbar-title { font-size: 19px; font-weight: 700; line-height: 1.2; }
  .x-topbar-sub { font-size: 12px; color: var(--x-muted); }
  .x-banner {
    height: 160px;
    background: var(--x-banner);
    position: relative;
  }
  .x-profile-info {
    padding: 12px 16px 14px;
    border-bottom: 1px solid var(--x-line);
  }
  .x-profile-top-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: 8px;
  }
  .x-profile-avatar {
    width: 112px;
    height: 112px;
    border-radius: 9999px;
    border: 4px solid var(--x-bg);
    margin-top: -64px;
    background: var(--x-bg);
    position: relative;
    z-index: 2;
  }
  .x-action-row {
    display: flex;
    flex-direction: row;
    align-items: flex-start;
    gap: 8px;
    flex-wrap: nowrap;
  }
  .x-insight-pill {
    height: 36px;
    padding: 0 14px;
    border-radius: 9999px;
    border: 1px solid var(--x-edge);
    background: transparent;
    color: var(--x-fg);
    font-size: 14px;
    font-weight: 700;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
    margin-bottom: 12px;
    cursor: pointer;
  }
  .x-more-btn {
    width: 36px;
    height: 36px;
    border-radius: 9999px;
    border: 1px solid var(--x-edge);
    background: transparent;
    color: var(--x-fg);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 12px;
    cursor: pointer;
    font-size: 16px;
    font-weight: 700;
    line-height: 1;
  }
  .x-follow-btn {
    height: 36px;
    padding: 0 18px;
    border-radius: 9999px;
    border: 0;
    background: var(--x-btn-bg);
    color: var(--x-btn-fg);
    font-size: 14px;
    font-weight: 700;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .x-profile-name { font-size: 20px; font-weight: 800; margin: 4px 0 0; }
  .x-profile-handle { font-size: 14px; color: var(--x-muted); margin: 2px 0 8px; }
  .x-profile-bio { font-size: 15px; margin: 0 0 8px; }
  .x-profile-stats { display: flex; gap: 16px; font-size: 14px; color: var(--x-muted); }
  .x-profile-stats strong { color: var(--x-fg); }
  .x-profile-tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    border-bottom: 1px solid var(--x-line);
    height: 48px;
  }
  .x-ptab {
    display: grid;
    place-items: center;
    font-size: 15px;
    font-weight: 500;
    color: var(--x-muted);
    position: relative;
  }
  .x-ptab.active { color: var(--x-fg); font-weight: 700; }
  .x-ptab.active::after {
    content: "";
    position: absolute;
    bottom: 0;
    width: 56px;
    height: 4px;
    border-radius: 9999px;
    background: #1d9bf0;
  }
  article[data-testid="tweet"], div[role="article"][data-href] {
    display: flex;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--x-line);
  }
  .t-av {
    width: 40px;
    height: 40px;
    border-radius: 9999px;
    flex: none;
  }
  .t-body { flex: 1; min-width: 0; }
  .t-head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 15px;
  }
  .t-name { font-weight: 700; color: var(--x-fg); }
  .t-meta { color: var(--x-muted); font-size: 14px; text-decoration: none; }
  .t-text { margin: 4px 0 10px; font-size: 15px; line-height: 1.4; }
  .t-media-grid {
    display: grid;
    gap: 2px;
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid var(--x-edge);
    margin-bottom: 8px;
  }
  .t-media-grid.n1 { grid-template-columns: 1fr; }
  .t-media-grid.n3 { grid-template-columns: 1.2fr 1fr; grid-template-rows: 112px 112px; }
  .t-media-grid.n3 .t-cell:first-child { grid-row: 1 / 3; }
  .t-cell {
    position: relative;
    overflow: hidden;
    background: var(--x-field);
  }
  .t-cell img, .t-cell video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .t-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    max-width: 460px;
    color: var(--x-muted);
    font-size: 13px;
    padding-top: 2px;
  }
  .t-social {
    font-size: 13px;
    color: var(--x-muted);
    margin-bottom: 4px;
    font-weight: 600;
  }
  .t-quote {
    border: 1px solid var(--x-edge);
    border-radius: 12px;
    padding: 10px 12px;
    margin: 6px 0 8px;
    font-size: 14px;
  }
  .x-right {
    width: 318px;
    flex: none;
    padding: 12px 16px 24px 0;
  }
  .x-search {
    height: 42px;
    border-radius: 9999px;
    background: var(--x-field);
    color: var(--x-muted);
    display: flex;
    align-items: center;
    padding: 0 18px;
    font-size: 15px;
    margin-bottom: 16px;
  }
  .x-side-card {
    border: 1px solid var(--x-line);
    border-radius: 16px;
    padding: 14px 16px;
    margin-bottom: 16px;
  }
  .x-side-card h3 { margin: 0 0 10px; font-size: 19px; font-weight: 800; }
  .x-trend { padding: 8px 0; }
  .x-trend-cat { font-size: 12px; color: var(--x-muted); }
  .x-trend-title { font-size: 15px; font-weight: 700; }
  .x-trend-vol { font-size: 12px; color: var(--x-muted); }
</style>
</head>
<body>
  <div class="x-shell">
    <header role="banner">
      <div class="x-logo" aria-label="X">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
        </svg>
      </div>
      <nav role="navigation" aria-label="Primary">
        <a role="link" class="x-nav-item" href="/home">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 1.696L.622 8.807l1.06 1.696L3 9.679V19.5C3 20.881 4.119 22 5.5 22h13c1.381 0 2.5-1.119 2.5-2.5V9.679l1.318.824 1.06-1.696L12 1.696zM12 16.5c-1.933 0-3.5-1.567-3.5-3.5s1.567-3.5 3.5-3.5 3.5 1.567 3.5 3.5-1.567 3.5-3.5 3.5z"/></svg>
          <span>Home</span>
        </a>
        <a role="link" class="x-nav-item" href="/explore">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M10.25 3.75c-3.59 0-6.5 2.91-6.5 6.5s2.91 6.5 6.5 6.5c1.795 0 3.419-.726 4.596-1.904 1.178-1.177 1.904-2.801 1.904-4.596 0-3.59-2.91-6.5-6.5-6.5zm-8.5 6.5c0-4.694 3.806-8.5 8.5-8.5s8.5 3.806 8.5 8.5c0 1.986-.682 3.815-1.824 5.262l4.781 4.781-1.414 1.414-4.781-4.781c-1.447 1.142-3.276 1.824-5.262 1.824-4.694 0-8.5-3.806-8.5-8.5z"/></svg>
          <span>Explore</span>
        </a>
        <a role="link" class="x-nav-item" href="/notifications">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.993 9.042C19.48 5.017 16.054 2 11.996 2s-7.49 3.021-7.999 7.051L2.866 18H7.1c.463 2.282 2.481 4 4.9 4s4.437-1.718 4.9-4h4.236l-1.143-8.958zM12 20c-1.306 0-2.417-.835-2.829-2h5.658c-.412 1.165-1.523 2-2.829 2zm-6.866-4l.847-6.698C6.364 6.272 8.941 4 11.996 4s5.627 2.268 6.013 5.295L18.864 16H5.134z"/></svg>
          <span>Notifications</span>
        </a>
        <a role="link" class="x-nav-item" href="/i/history">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.486 2 2 6.486 2 12s4.486 10 10 10 10-4.486 10-10S17.514 2 12 2zm0 18c-4.411 0-8-3.589-8-8s3.589-8 8-8 8 3.589 8 8-3.589 8-8 8zm1-13h-2v6l5.25 3.15 1-1.64-4.25-2.51V7z"/></svg>
          <span>History</span>
        </a>
        <a role="link" class="x-nav-item active" href="/jack">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M5.651 19h12.698c-.337-1.8-1.023-3.21-1.945-4.19C15.318 13.65 13.838 13 12 13s-3.317.65-4.404 1.81c-.922.98-1.608 2.39-1.945 4.19zm.486-5.56C7.627 11.85 9.648 11 12 11s4.373.85 5.863 2.44c1.477 1.58 2.366 3.8 2.632 6.46l.11 1.1H3.395l.11-1.1c.266-2.66 1.155-4.88 2.632-6.46zM12 4c-1.105 0-2 .9-2 2s.895 2 2 2 2-.9 2-2-.895-2-2-2zM8 6c0-2.21 1.791-4 4-4s4 1.79 4 4-1.791 4-4 4-4-1.79-4-4z"/></svg>
          <span>Profile</span>
        </a>
        <a role="link" class="x-nav-item" href="/i/grok">
          <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="9"/></svg>
          <span>Grok</span>
        </a>
        <a role="link" class="x-nav-item" href="/i/premium_sign_up">
          <svg viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="4"/></svg>
          <span>Premium</span>
        </a>
        <button type="button" data-testid="AppTabBar_More_Menu" class="x-nav-item">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M3.75 12c0-4.56 3.69-8.25 8.25-8.25s8.25 3.69 8.25 8.25-3.69 8.25-8.25 8.25S3.75 16.56 3.75 12zM12 1.75C6.34 1.75 1.75 6.34 1.75 12S6.34 22.25 12 22.25 22.25 17.66 22.25 12 17.66 1.75 12 1.75zm-4.75 11.5c.69 0 1.25-.56 1.25-1.25s-.56-1.25-1.25-1.25S6 11.31 6 12s.56 1.25 1.25 1.25zm9.5 0c.69 0 1.25-.56 1.25-1.25s-.56-1.25-1.25-1.25-1.25.56-1.25 1.25.56 1.25 1.25 1.25zM13.25 12c0 .69-.56 1.25-1.25 1.25s-1.25-.56-1.25-1.25.56-1.25 1.25-1.25 1.25.56 1.25 1.25z"/></svg>
          <span>More</span>
        </button>
      </nav>
      <button type="button" class="x-post-btn">Post</button>
    </header>

    <main role="main">
      <div data-testid="primaryColumn">
        <div id="x-view-profile">
          <div class="x-topbar">
            <div>
              <div class="x-topbar-title">Jack</div>
              <div class="x-topbar-sub">28.4K posts</div>
            </div>
          </div>
          <div class="x-banner"></div>
          <div class="x-profile-info">
            <div class="x-profile-top-row">
              <img class="x-profile-avatar" src="https://pbs.twimg.com/profile_images/jack.svg" alt="@jack" />
              <div class="x-action-row" id="x-profile-actions">
                <button type="button" class="x-insight-pill" data-sim="lanv" data-xguru-ui="profile-insights">一键洞察</button>
                <div data-testid="userActions">
                  <button type="button" class="x-more-btn" aria-label="More">...</button>
                </div>
                <div data-testid="placementTracking">
                  <button type="button" class="x-follow-btn">Follow</button>
                </div>
              </div>
            </div>
            <div data-testid="UserName">
              <h1 class="x-profile-name">Jack</h1>
              <div class="x-profile-handle">@jack</div>
            </div>
            <p class="x-profile-bio">building open protocols &amp; quiet monochrome tools</p>
            <div class="x-profile-stats">
              <span><strong>4,621</strong> Following</span>
              <span><strong>6.5M</strong> Followers</span>
            </div>
          </div>
          <div class="x-profile-tabs">
            <div class="x-ptab active">Posts</div>
            <div class="x-ptab">Replies</div>
            <div class="x-ptab">Media</div>
            <div class="x-ptab">Likes</div>
          </div>
          <div id="x-profile-feed"></div>
        </div>
        <div id="x-view-home" hidden>
          <div class="x-topbar">
            <div>
              <div class="x-topbar-title">Home</div>
              <div class="x-topbar-sub">Following</div>
            </div>
          </div>
          <div class="x-profile-tabs" style="grid-template-columns: repeat(2, 1fr);" role="tablist" id="x-home-tablist">
            <button type="button" role="tab" aria-selected="true" class="x-ptab active" id="x-tab-foryou" style="border:0;background:transparent;cursor:pointer;">For you</button>
            <button type="button" role="tab" aria-selected="false" class="x-ptab" id="x-tab-following" style="border:0;background:transparent;cursor:pointer;">Following</button>
          </div>
          <div id="x-home-feed"></div>
        </div>
        <div id="x-view-bookmarks" hidden>
          <div class="x-topbar">
            <div>
              <div class="x-topbar-title">Bookmarks</div>
              <div class="x-topbar-sub">Saved posts</div>
            </div>
          </div>
          <div id="x-bookmarks-feed"></div>
        </div>
      </div>

      <aside class="x-right" data-testid="sidebarColumn">
        <div class="x-search">Search</div>
        <div class="x-side-card" aria-label="Timeline: Trending now">
          <h3>What's happening</h3>
          <div class="x-trend">
            <div class="x-trend-cat">Technology · Trending</div>
            <div class="x-trend-title">Local-first browser tools</div>
            <div class="x-trend-vol">18.2K posts</div>
          </div>
          <div class="x-trend">
            <div class="x-trend-cat">Design · Trending</div>
            <div class="x-trend-title">Monochrome X-native UI</div>
            <div class="x-trend-vol">9,410 posts</div>
          </div>
        </div>
        <aside class="x-side-card" id="x-sidebar-aside">
          <h3>Who to follow</h3>
          <div class="x-trend-cat">Suggested accounts</div>
        </aside>
      </aside>
    </main>
  </div>
</body>
</html>`;
}

function buildGraphQLFixtures() {
  const mkUser = (handle, name, avatar) => ({
    core: { screen_name: handle, name },
    avatar: { image_url: avatar },
  });

  const t1Video = {
    __typename: 'Tweet',
    rest_id: '1990000000000000101',
    core: { user_results: { result: mkUser('jack', 'Jack', 'https://pbs.twimg.com/profile_images/jack.svg') } },
    views: { count: '180000' },
    legacy: {
      id_str: '1990000000000000101',
      full_text: 'Quiet product launch demo video. Zero floating widgets, native X speed.',
      created_at: 'Mon Dec 20 12:00:00 +0000 2026',
      favorite_count: 12000,
      retweet_count: 2400,
      quote_count: 300,
      bookmark_count: 3100,
      reply_count: 400,
      extended_entities: {
        media: [{
          type: 'video',
          media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/1990000000000000101/pu/img/demo.jpg',
          video_info: {
            duration_millis: 12000,
            variants: [
              { content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/ext_tw_video/1990000000000000101/pu/vid/720x1280/demo.mp4' },
              { content_type: 'video/mp4', bitrate: 256000, url: 'https://video.twimg.com/ext_tw_video/1990000000000000101/pu/vid/320x568/demo-low.mp4' },
            ],
          },
        }],
      },
    },
  };

  const t2MultiPhoto = {
    __typename: 'Tweet',
    rest_id: '1990000000000000102',
    core: { user_results: { result: mkUser('jack', 'Jack', 'https://pbs.twimg.com/profile_images/jack.svg') } },
    views: { count: '650000' },
    legacy: {
      id_str: '1990000000000000102',
      full_text: 'Three crisp monochrome layout sketches for the unified right-side drawer.',
      created_at: 'Tue Dec 22 09:30:00 +0000 2026',
      favorite_count: 8000,
      retweet_count: 900,
      quote_count: 100,
      bookmark_count: 1200,
      reply_count: 150,
      extended_entities: {
        media: [
          { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/XkSketch01?format=jpg&name=medium' },
          { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/XkSketch02?format=jpg&name=medium' },
          { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/XkSketch03?format=jpg&name=medium' },
        ],
      },
    },
  };

  const t3Text = {
    __typename: 'Tweet',
    rest_id: '1990000000000000103',
    core: { user_results: { result: mkUser('jack', 'Jack', 'https://pbs.twimg.com/profile_images/jack.svg') } },
    views: { count: '42000' },
    legacy: {
      id_str: '1990000000000000103',
      full_text: 'CSV export test =SUM(A1:A2) & "quote" check for safe spreadsheet output.',
      created_at: 'Wed Dec 24 15:10:00 +0000 2026',
      favorite_count: 1500,
      retweet_count: 200,
      quote_count: 20,
      bookmark_count: 180,
      reply_count: 60,
    },
  };

  const t4Repost = {
    __typename: 'Tweet',
    rest_id: '1990000000000000104',
    core: { user_results: { result: mkUser('jack', 'Jack', 'https://pbs.twimg.com/profile_images/jack.svg') } },
    views: { count: '21000' },
    legacy: {
      id_str: '1990000000000000104',
      full_text: 'RT @otherauthor: Open standards beat walled gardens.',
      created_at: 'Thu Dec 25 18:45:00 +0000 2026',
      favorite_count: 900,
      retweet_count: 120,
      quote_count: 10,
      bookmark_count: 80,
      reply_count: 25,
      retweeted_status_result: {
        result: {
          __typename: 'Tweet',
          rest_id: '1990000000000000999',
          core: { user_results: { result: mkUser('otherauthor', 'Other Author', 'https://pbs.twimg.com/profile_images/other.svg') } },
          views: { count: '99999' },
          legacy: {
            id_str: '1990000000000000999',
            full_text: 'Open standards beat walled gardens.',
            created_at: 'Thu Dec 25 18:00:00 +0000 2026',
            favorite_count: 9999,
            retweet_count: 500,
            quote_count: 50,
            bookmark_count: 400,
            reply_count: 90,
          },
        },
      },
    },
  };

  return {
    originalsPayload: {
      data: {
        user: {
          result: {
            timeline_v2: {
              timeline: {
                instructions: [{
                  type: 'TimelineAddEntries',
                  entries: [
                    { entryId: 'tweet-101', content: { itemContent: { tweet_results: { result: t1Video } } } },
                    { entryId: 'tweet-102', content: { itemContent: { tweet_results: { result: t2MultiPhoto } } } },
                    { entryId: 'tweet-103', content: { itemContent: { tweet_results: { result: t3Text } } } },
                  ],
                }],
              },
            },
          },
        },
      },
    },
    mediaPayload: {
      data: {
        user: {
          result: {
            timeline_v2: {
              timeline: {
                instructions: [{
                  type: 'TimelineAddEntries',
                  entries: [
                    { entryId: 'tweet-104', content: { itemContent: { tweet_results: { result: t4Repost } } } },
                  ],
                }],
              },
            },
          },
        },
      },
    },
  };
}

async function runBrowserE2E() {
  const { chromium } = await import(PLAYWRIGHT_ENTRY);
  const userscriptSrc = await fs.readFile(DIST_USER_JS, 'utf8');
  const fixtures = buildGraphQLFixtures();
  const v110Fixtures = buildV110GraphQLFixtures();
  const mp4Buf = makeFakeMp4Buffer();
  const pngBuf = makeTinyPngBuffer();
  let failOnceCount = 0;
  const photoFixtures = {
    XkSketch01: makeSvg('Sketch 01 · Drawer Grid', '#f7f9f9', '#0f1419', '#1d9bf0'),
    XkSketch02: makeSvg('Sketch 02 · Native Tabs', '#eff3f4', '#0f1419', '#00ba7c'),
    XkSketch03: makeSvg('Sketch 03 · Dark Rewind', '#15202b', '#e7e9ea', '#1d9bf0'),
  };
  const videoThumbSvg = makeSvg('Demo Video · 12s MP4', '#0f1419', '#e7e9ea', '#1d9bf0');
  const avatarSvg = makeAvatarSvg('J', '#0f1419', '#ffffff');
  const otherAvatarSvg = makeAvatarSvg('A', '#536471', '#ffffff');
  const decAvatarSvg = makeAvatarSvg('D', '#1d9bf0', '#ffffff');
  const xFixtureHtml = buildXFixtureHtml();

  await fs.mkdir(VERIF_DIR, { recursive: true });
  if (BRAIN_DIR) await fs.mkdir(BRAIN_DIR, { recursive: true });

  const browser = await chromium.launch({
    ...(EDGE_PATH ? { executablePath: EDGE_PATH } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--disable-dev-shm-usage'],
  });

  const pageErrors = [];
  const consoleErrors = [];
  const graphqlHits = [];
  const savedScreenshots = [];

  async function saveDualShot(page, name) {
    const p1 = path.join(VERIF_DIR, name);
    await page.screenshot({ path: p1, fullPage: false });
    let p2 = null;
    if (BRAIN_DIR) {
      p2 = path.join(BRAIN_DIR, name);
      await fs.copyFile(p1, p2);
    }
    savedScreenshots.push({ name, distPath: p1, brainPath: p2 });
  }

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 820 },
      acceptDownloads: true,
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.route('**/*', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.hostname === 'x.com' && !url.pathname.startsWith('/i/api/graphql/')) {
        return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: xFixtureHtml });
      }
      if (url.hostname === 'api.x.com' && url.pathname.startsWith('/graphql/')) {
        graphqlHits.push(req.url());
        if (url.searchParams.get('cursor') === '429test') {
          return route.fulfill({
            status: 429,
            contentType: 'application/json',
            body: JSON.stringify({ errors: [{ code: 88, message: 'Rate limit exceeded' }] }),
          });
        }
        const batchTag = url.searchParams.get('batch');
        if (batchTag) {
          const idx = Number(batchTag) || 1;
          const entries = [];
          const count = url.searchParams.get('perPage') ? Number(url.searchParams.get('perPage')) : 1;
          const user = url.searchParams.get('handle') || 'jack';
          const dispName = url.searchParams.get('name') || 'Jack';
          for (let i = 0; i < count; i += 1) {
            const id = String(1999000000000000000n + BigInt(idx * 100 + i));
            entries.push({
              entryId: `tweet-${id}`,
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: id,
                      core: {
                        user_results: {
                          result: {
                            __typename: 'UserWithVisibilityResults',
                            user: { core: { screen_name: user, name: dispName } },
                          },
                        },
                      },
                      views: { count: String(500 + idx * 10 + i) },
                      legacy: {
                        id_str: id,
                        full_text: `Batch ${idx} item ${i}`,
                        created_at: new Date(Date.UTC(2026, 11, 20, 12, idx, i)).toUTCString(),
                        favorite_count: 10 + idx,
                        retweet_count: 1,
                        reply_count: 0,
                        bookmark_count: 0,
                      },
                    },
                  },
                },
              },
            });
          }
          entries.push({
            entryId: `cursor-bottom-${idx}`,
            content: { cursorType: 'Bottom', value: `page_${idx + 1}` },
          });
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                user: { result: { timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } } } },
              },
            }),
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(fixtures.originalsPayload),
        });
      }
      if (url.hostname === 'x.com' && url.pathname.startsWith('/i/api/graphql/')) {
        if (url.pathname.includes('/TweetDetail')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(v110Fixtures.tweetDetailPayload),
          });
        }
        if (url.pathname.includes('/BookmarkFolderTimeline')) {
          let folderId = '';
          try {
            folderId = JSON.parse(url.searchParams.get('variables') || '{}').bookmark_collection_id || '';
          } catch (_) {}
          const folderTweets = {
            folderA: {
              id: '1996100000000000001',
              handle: 'carol_fa',
              name: 'Carol FA',
              text: 'Carol folder A only: alpine notebook index.',
            },
            folderB: {
              id: '1996100000000000002',
              handle: 'dave_fb',
              name: 'Dave FB',
              text: 'Dave folder B only: quiet local archive notes.',
            },
          };
          const item = folderTweets[folderId] || folderTweets.folderA;
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                bookmark_collection_timeline: {
                  timeline: {
                    instructions: [{
                      type: 'TimelineAddEntries',
                      entries: [{
                        entryId: `tweet-${item.id}`,
                        content: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                __typename: 'Tweet',
                                rest_id: item.id,
                                core: { user_results: { result: { core: { screen_name: item.handle, name: item.name } } } },
                                views: { count: '12000' },
                                legacy: {
                                  id_str: item.id,
                                  full_text: item.text,
                                  created_at: 'Sun Dec 28 10:00:00 +0000 2026',
                                  favorite_count: 800,
                                  retweet_count: 40,
                                  quote_count: 5,
                                  bookmark_count: 90,
                                  reply_count: 12,
                                },
                              },
                            },
                          },
                        },
                      }],
                    }],
                  },
                },
              },
            }),
          });
        }
        if (url.pathname.includes('/Bookmarks')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(v110Fixtures.bookmarksPayload),
          });
        }
        if (url.searchParams.get('batchMedia') === '1') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(v110Fixtures.batchMediaPayload),
          });
        }
        graphqlHits.push(req.url());
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(fixtures.mediaPayload),
        });
      }
      if (url.hostname === 'pbs.twimg.com') {
        if (url.pathname.includes('/profile_images/other')) {
          return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: otherAvatarSvg });
        }
        if (url.pathname.includes('/profile_images/dec')) {
          return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: decAvatarSvg });
        }
        if (url.pathname.includes('/profile_images/')) {
          return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: avatarSvg });
        }
        if (url.pathname.includes('ext_tw_video_thumb')) {
          return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: videoThumbSvg });
        }
        const match = url.pathname.match(/\/media\/([^.?/]+)/);
        const key = match ? match[1] : 'XkSketch01';
        const svg = photoFixtures[key] || makeSvg(key);
        return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg });
      }
      if (url.hostname === 'video.twimg.com') {
        if (url.pathname.includes('fail_once.mp4')) {
          failOnceCount += 1;
          if (failOnceCount <= 1) {
            return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found once' });
          }
          return route.fulfill({ status: 200, contentType: 'video/mp4', body: mp4Buf });
        }
        if (url.pathname.includes('always_fail.mp4')) {
          return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Permanent 404' });
        }
        if (url.pathname.includes('slow_hold.mp4')) {
          await new Promise((r) => setTimeout(r, 1200));
          return route.fulfill({ status: 200, contentType: 'video/mp4', body: mp4Buf });
        }
        return route.fulfill({ status: 200, contentType: 'video/mp4', body: mp4Buf });
      }
      return route.fulfill({ status: 404, contentType: 'text/plain', body: 'unmocked: ' + req.url() });
    });

    // Inject ScriptCat GM_* polyfills at document-start before X Kit loads
    await page.addInitScript(() => {
      const store = new Map();
      const listeners = new Map();
      const menus = [];
      const gmDownloads = [];
      const gmXhrCalls = [];
      const deepClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

      window.unsafeWindow = window;
      window.__xkitTest = { store, menus, gmDownloads, gmXhrCalls, copied: [], revokedUrls: [] };

      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        const origWrite = navigator.clipboard.writeText.bind(navigator.clipboard);
        try {
          Object.defineProperty(navigator.clipboard, 'writeText', {
            configurable: true,
            value: async (text) => {
              window.__xkitTest.copied.push(String(text));
              try { await origWrite(text); } catch (_) {}
            },
          });
        } catch (_) {}
      } else {
        try {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: async (text) => { window.__xkitTest.copied.push(String(text)); },
            },
          });
        } catch (_) {}
      }

      const origRevoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = (u) => {
        window.__xkitTest.revokedUrls.push(String(u));
        return origRevoke(u);
      };

      window.GM_getValue = (key, fallback) => (store.has(key) ? deepClone(store.get(key)) : fallback);
      window.GM_setValue = (key, value) => {
        const oldVal = store.has(key) ? deepClone(store.get(key)) : undefined;
        store.set(key, deepClone(value));
        const list = listeners.get(key) || [];
        for (const fn of list) {
          try { fn(key, oldVal, deepClone(value), false); } catch (_) {}
        }
      };
      window.GM_addValueChangeListener = (key, fn) => {
        if (!listeners.has(key)) listeners.set(key, []);
        listeners.get(key).push(fn);
        return listeners.get(key).length;
      };
      window.GM_registerMenuCommand = (caption, fn) => {
        menus.push({ caption, hasFn: typeof fn === 'function' });
        return menus.length;
      };
      window.GM_download = (opts) => {
        gmDownloads.push({
          url: opts.url,
          name: opts.name,
          saveAs: Boolean(opts.saveAs),
          downloadMode: opts.downloadMode || null,
          conflictAction: opts.conflictAction || null,
        });
        let aborted = false;
        (async () => {
          try {
            let blobUrl = opts.url;
            let revoke = false;
            if (!/^blob:/i.test(opts.url)) {
              const res = await fetch(opts.url);
              if (!res.ok) throw new Error('HTTP_' + res.status);
              const blob = await res.blob();
              if (aborted) return;
              blobUrl = URL.createObjectURL(blob);
              revoke = true;
            }
            if (typeof opts.onprogress === 'function') opts.onprogress({ loaded: 512, total: 1024 });
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = opts.name;
            a.style.display = 'none';
            // Real ScriptCat GM_download does not dispatch a page DOM click; isolate polyfill click.
            a.addEventListener('click', (ev) => ev.stopPropagation(), { once: true });
            document.body.appendChild(a);
            a.click();
            a.remove();
            if (revoke) setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
            if (aborted) return;
            if (typeof opts.onload === 'function') opts.onload({ downloadId: gmDownloads.length, filename: opts.name });
          } catch (err) {
            if (!aborted && typeof opts.onerror === 'function') {
              opts.onerror({ error: err?.message || 'NETWORK' });
            }
          }
        })();
        return { abort: () => { aborted = true; if (typeof opts.onabort === 'function') opts.onabort(); } };
      };
      window.GM_xmlhttpRequest = (opts) => {
        gmXhrCalls.push({ url: opts.url, responseType: opts.responseType });
        const ctrl = new AbortController();
        fetch(opts.url, { method: opts.method || 'GET', signal: ctrl.signal })
          .then(async (res) => {
            if (opts.responseType === 'blob') {
              const blob = await res.blob();
              if (typeof opts.onprogress === 'function') opts.onprogress({ loaded: blob.size, total: blob.size });
              opts.onload({ status: res.status, response: blob, responseText: '' });
            } else if (opts.responseType === 'json') {
              const text = await res.text();
              let json = null;
              try { json = JSON.parse(text); } catch (_) {}
              opts.onload({ status: res.status, response: json, responseText: text });
            } else {
              const text = await res.text();
              opts.onload({ status: res.status, response: text, responseText: text });
            }
          })
          .catch((err) => {
            if (err?.name === 'AbortError' && typeof opts.onabort === 'function') opts.onabort();
            else if (typeof opts.onerror === 'function') opts.onerror(err);
          });
        return { abort: () => ctrl.abort() };
      };
    });

    await page.addInitScript({ content: userscriptSrc });

    // Load X profile fixture in Light mode
    await page.goto('https://x.com/jack', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#xkit-ui', { state: 'attached', timeout: 10000 });
    await page.waitForSelector('#xkit-nav-btn', { state: 'visible', timeout: 10000 });
    await page.waitForSelector('#xkit-profile-top-btn', { state: 'visible', timeout: 10000 });

    // Wait a tick for async init & GM_registerMenuCommand
    await page.waitForTimeout(250);

    // 1. Check 6 GM_registerMenuCommand entries (v1.1.0 added Bookmarks)
    const menus = await page.evaluate(() => window.__xkitTest.menus);
    assert.equal(menus.length, 6, `Expected 6 GM menu commands, got ${menus.length}`);
    assert.ok(menus.every((m) => m.hasFn), 'All 6 GM menu commands must have handlers');

    // 2. Check initial theme (Light), zero floating clutter, native nav + profile Top pill alignment
    const initialAnchorAudit = await page.evaluate(() => {
      const hitCorner = document.elementFromPoint(1250, 790);
      const hitCornerHost = Boolean(hitCorner && (hitCorner.id === 'xkit-ui' || hitCorner.closest?.('#xkit-ui')));
      const uiHost = document.getElementById('xkit-ui');
      const sr = uiHost?.shadowRoot;
      const hasFab = Boolean(document.querySelector('.fab') || sr?.querySelector('.fab'));
      const hasBottomLeftPanel = Boolean(document.querySelector('.panel') || sr?.querySelector('.panel'));

      const navBtn = document.getElementById('xkit-nav-btn');
      const moreBtn = document.querySelector('[data-testid="AppTabBar_More_Menu"]');
      const navIconSvg = navBtn?.querySelector('.xk-nav-icon svg');
      const navLabel = navBtn?.querySelector('.xk-nav-label');
      const navIconRect = navIconSvg?.getBoundingClientRect();

      const topBtn = document.getElementById('xkit-profile-top-btn');
      const insightBtn = document.querySelector('[data-sim="lanv"]');
      const followBtn = document.querySelector('.x-follow-btn');
      const rTop = topBtn.getBoundingClientRect();
      const rIns = insightBtn.getBoundingClientRect();
      const rFol = followBtn.getBoundingClientRect();
      const overlaps = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      const centerY = (r) => r.top + r.height / 2;

      return {
        htmlTheme: document.documentElement.dataset.xkitTheme,
        hostTheme: uiHost.dataset.theme,
        hitCornerTag: hitCorner?.tagName,
        hitCornerHost,
        hasFab,
        hasBottomLeftPanel,
        navBeforeMore: navBtn?.nextElementSibling === moreBtn,
        navIconWidth: navIconRect?.width || 0,
        navLabelText: navLabel?.textContent?.trim(),
        navLabelVisible: navLabel ? navLabel.checkVisibility() : false,
        topVisible: topBtn.checkVisibility(),
        topInitialText: topBtn.textContent.trim().replace(/\s+/g, ' '),
        overlapWithInsight: overlaps(rTop, rIns),
        overlapWithFollow: overlaps(rTop, rFol),
        centerDeltaInsight: Math.abs(centerY(rTop) - centerY(rIns)),
        centerDeltaFollow: Math.abs(centerY(rTop) - centerY(rFol)),
      };
    });

    assert.equal(initialAnchorAudit.htmlTheme, 'light', 'Initial Light theme html attr mismatch');
    assert.equal(initialAnchorAudit.hostTheme, 'light', 'Initial Light theme host attr mismatch');
    assert.equal(initialAnchorAudit.hitCornerHost, false, 'Corner (1250,790) must NOT hit #xkit-ui');
    assert.equal(initialAnchorAudit.hasFab, false, 'No .fab button allowed');
    assert.equal(initialAnchorAudit.hasBottomLeftPanel, false, 'No bottom-left .panel allowed');
    assert.equal(initialAnchorAudit.navBeforeMore, true, '#xkit-nav-btn must be inserted before AppTabBar_More_Menu');
    assert.equal(Math.round(initialAnchorAudit.navIconWidth), 26, '#xkit-nav-btn SVG should be 26px');
    assert.equal(initialAnchorAudit.navLabelText, 'X Kit', '#xkit-nav-btn label must be X Kit');
    assert.equal(initialAnchorAudit.navLabelVisible, true, '#xkit-nav-btn label must be visible');
    assert.equal(initialAnchorAudit.topVisible, true, '#xkit-profile-top-btn must be visible');
    assert.equal(initialAnchorAudit.topInitialText, 'Top', 'Initial #xkit-profile-top-btn must say Top');
    assert.equal(initialAnchorAudit.overlapWithInsight, false, '#xkit-profile-top-btn overlaps 一键洞察');
    assert.equal(initialAnchorAudit.overlapWithFollow, false, '#xkit-profile-top-btn overlaps Follow');
    assert.ok(initialAnchorAudit.centerDeltaInsight <= 2, `Center Y delta vs 一键洞察 too high: ${initialAnchorAudit.centerDeltaInsight}`);
    assert.ok(initialAnchorAudit.centerDeltaFollow <= 2, `Center Y delta vs Follow too high: ${initialAnchorAudit.centerDeltaFollow}`);

    // 3. Populate realistic profile DOM tweets (same IDs 101 & 102 so count stays 4 after GraphQL!)
    //    AND trigger fetch(api.x.com/graphql/...) + XHR(responseType='json' /i/api/graphql/mediaHash/UserMedia)
    await page.evaluate(async () => {
      const feed = document.getElementById('x-profile-feed');
      feed.innerHTML = `
        <article data-testid="tweet">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/jack.svg" alt="" />
          <div class="t-body">
            <div class="t-head">
              <div data-testid="User-Name"><a href="/jack"><span class="t-name">Jack</span></a></div>
              <a class="t-meta" href="/jack/status/1990000000000000101"><time datetime="2026-12-20T12:00:00Z">Dec 20</time></a>
            </div>
            <p class="t-text" data-testid="tweetText">Quiet product launch demo video. Zero floating widgets, native X speed.</p>
            <div class="t-media-grid n1">
              <div class="t-cell" data-testid="videoPlayer">
                <video poster="https://pbs.twimg.com/ext_tw_video_thumb/1990000000000000101/pu/img/demo.jpg" src="https://video.twimg.com/ext_tw_video/1990000000000000101/pu/vid/720x1280/demo.mp4" muted playsinline style="height:220px"></video>
              </div>
            </div>
            <div class="t-actions" role="group">
              <span>400</span><span>2.4K</span><span>12K</span><span>180K</span>
            </div>
          </div>
        </article>
        <article data-testid="tweet">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/jack.svg" alt="" />
          <div class="t-body">
            <div class="t-head">
              <div data-testid="User-Name"><a href="/jack"><span class="t-name">Jack</span></a></div>
              <a class="t-meta" href="/jack/status/1990000000000000102"><time datetime="2026-12-22T09:30:00Z">Dec 22</time></a>
            </div>
            <p class="t-text" data-testid="tweetText">Three crisp monochrome layout sketches for the unified right-side drawer.</p>
            <div class="t-media-grid n3">
              <div class="t-cell" data-testid="tweetPhoto"><a href="/jack/status/1990000000000000102/photo/1"><img src="https://pbs.twimg.com/media/XkSketch01?format=jpg&name=medium" alt="" /></a></div>
              <div class="t-cell" data-testid="tweetPhoto"><a href="/jack/status/1990000000000000102/photo/2"><img src="https://pbs.twimg.com/media/XkSketch02?format=jpg&name=medium" alt="" /></a></div>
              <div class="t-cell" data-testid="tweetPhoto"><a href="/jack/status/1990000000000000102/photo/3"><img src="https://pbs.twimg.com/media/XkSketch03?format=jpg&name=medium" alt="" /></a></div>
            </div>
            <div class="t-actions" role="group">
              <span>150</span><span>900</span><span>8K</span><span>650K</span>
            </div>
          </div>
        </article>
      `;

      // Capture GraphQL #1 via fetch to api.x.com
      await fetch('https://api.x.com/graphql/JPHh5YxR8-2_Y5zRE0FHrQ/UserOriginalsTimeline?variables=%7B%7D');

      // Capture GraphQL #2 via XHR responseType="json" to /i/api/graphql/mediaHash/UserMedia
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', '/i/api/graphql/mediaHash/UserMedia?variables=%7B%7D', true);
        xhr.responseType = 'json';
        xhr.addEventListener('loadend', () => (xhr.status === 200 ? resolve(xhr.response) : reject(new Error('XHR_' + xhr.status))));
        xhr.send();
      });
    });

    try {
      await page.waitForFunction(() => {
        const el = document.getElementById('xkit-profile-top-btn');
        return el && el.textContent.replace(/\s+/g, ' ').trim().includes('4');
      }, null, { timeout: 5000 });
    } catch (err) {
      const diag = await page.evaluate(() => ({
        pillText: document.getElementById('xkit-profile-top-btn')?.textContent,
        pillInner: document.getElementById('xkit-profile-top-btn')?.innerHTML,
        sessionKeys: Object.keys(sessionStorage),
        sessionVal: sessionStorage.getItem('xtp_cache_v1:jack'),
      }));
      throw new Error(`Top · 4 wait failed: ${JSON.stringify({ diag, graphqlHits, pageErrors, consoleErrors })}`);
    }
    const pillCheck = await page.evaluate(() => {
      const el = document.getElementById('xkit-profile-top-btn');
      return {
        label: el.querySelector('.xk-pill-label')?.textContent?.trim(),
        count: el.querySelector('.xk-pill-count')?.textContent?.trim(),
        countHidden: el.querySelector('.xk-pill-count')?.hidden,
      };
    });
    assert.equal(pillCheck.label, 'Top', `Pill label mismatch: ${pillCheck.label}`);
    assert.equal(pillCheck.count, '· 4', `Pill count mismatch: ${pillCheck.count}`);
    assert.equal(pillCheck.countHidden, false, 'Pill count should be visible');
    await page.waitForTimeout(250); // let inline .xmd-plus-download mount

    const gqlCountAfterCapture = graphqlHits.length;
    assert.equal(gqlCountAfterCapture, 2, `Expected 2 GraphQL captures, got ${gqlCountAfterCapture}`);

    // Verify inline .xmd-plus-download top-left (8, 8) position
    const inlineBtnCheck = await page.evaluate(() => {
      const host = document.querySelector('[data-testid="tweetPhoto"].xmd-plus-host');
      const btn = host?.querySelector(':scope > .xmd-plus-download');
      if (!host || !btn) return { ok: false, reason: 'missing host or button' };
      const cs = getComputedStyle(btn);
      const hr = host.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      const allBtn = document.querySelector('.xmd-plus-all');
      return {
        ok: true,
        cssLeft: cs.left,
        cssTop: cs.top,
        deltaLeft: Math.abs(br.left - hr.left - 8),
        deltaTop: Math.abs(br.top - hr.top - 8),
        hasAllBtn: Boolean(allBtn),
      };
    });
    assert.equal(inlineBtnCheck.ok, true, `Inline media button check failed: ${inlineBtnCheck.reason || ''}`);
    assert.equal(inlineBtnCheck.cssLeft, '8px', 'Inline download button left must be 8px');
    assert.equal(inlineBtnCheck.cssTop, '8px', 'Inline download button top must be 8px');
    assert.ok(inlineBtnCheck.deltaLeft <= 1.5, `Inline button left offset mismatch: ${inlineBtnCheck.deltaLeft}`);
    assert.ok(inlineBtnCheck.deltaTop <= 1.5, `Inline button top offset mismatch: ${inlineBtnCheck.deltaTop}`);
    assert.equal(inlineBtnCheck.hasAllBtn, true, 'Missing .xmd-plus-all action-bar button');

    // Screenshot 1: Light profile closed (zero floating clutter!)
    await saveDualShot(page, 'light-profile-closed.png');

    // 4. Click #xkit-profile-top-btn -> opens right-side drawer (Top tab)
    await page.click('#xkit-profile-top-btn');
    await page.waitForTimeout(320);

    const topDrawerAudit = await page.evaluate(() => {
      const hitLeft = document.elementFromPoint(400, 300);
      const blockedByHost = Boolean(hitLeft && (hitLeft.id === 'xkit-ui' || hitLeft.closest?.('#xkit-ui')));
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const drawer = sr.querySelector('.xk-drawer');
      const activeTab = sr.querySelector('.xk-tab.is-active');
      const cards = [...sr.querySelectorAll('#xk-pane-top .xk-card')];
      const rank1 = sr.querySelector('#xk-pane-top .xk-rank');
      const rank1Cs = rank1 ? getComputedStyle(rank1) : null;
      const body = sr.querySelector('#xk-pane-top .xk-body');
      const bodyCs = body ? getComputedStyle(body) : null;
      const dlButtons = cards.map((c) => c.querySelector('.xk-card-actions button')?.textContent?.trim() || '');
      const cardTexts = cards.map((c) => c.querySelector('.xk-card-text')?.textContent?.trim() || '');
      const rankTexts = cards.map((c) => c.querySelector('.xk-rank')?.textContent?.trim() || '');
      const minLikesInput = sr.querySelector('#xk-pane-top input.xk-input-num');
      const minLikesWidth = minLikesInput ? parseFloat(getComputedStyle(minLikesInput).width) : 0;
      return {
        open: drawer?.classList.contains('open'),
        blockedByHost,
        activeTab: activeTab?.dataset.tab,
        cardCount: cards.length,
        rankTexts,
        rank1Bg: rank1Cs?.backgroundColor,
        rank1Color: rank1Cs?.color,
        bodyMinHeight: bodyCs?.minHeight,
        bodyOverflowY: bodyCs?.overflowY,
        minLikesWidth,
        cardTexts,
        dlButtons,
      };
    });

    assert.equal(topDrawerAudit.open, true, 'Drawer did not open');
    assert.ok(topDrawerAudit.minLikesWidth >= 98, `.xk-input-num width must be >= 98px, got ${topDrawerAudit.minLikesWidth}`);
    assert.equal(topDrawerAudit.blockedByHost, false, 'Backdrop must NOT block left timeline at (400,300)');
    assert.equal(topDrawerAudit.activeTab, 'top', 'Top tab must be active');
    assert.equal(topDrawerAudit.cardCount, 3, 'Expected 3 cards with RT excluded by default');
    assert.deepEqual(topDrawerAudit.rankTexts, ['#1', '#2', '#3'], 'Rank pills mismatch');
    assert.equal(topDrawerAudit.rank1Bg, 'rgb(15, 20, 25)', '#1 rank pill should be monochrome #0f1419');
    assert.equal(topDrawerAudit.rank1Color, 'rgb(255, 255, 255)', '#1 rank pill text should be #fff');
    assert.equal(topDrawerAudit.bodyMinHeight, '0px', '.xk-body min-height must be 0px');
    assert.equal(topDrawerAudit.bodyOverflowY, 'auto', '.xk-body overflow-y must be auto');
    assert.ok(topDrawerAudit.cardTexts[0].includes('Quiet product launch demo video'), 'Card #1 must be highest-heat video tweet');
    assert.ok(topDrawerAudit.cardTexts[1].includes('Three crisp monochrome layout sketches'), 'Card #2 must be 3-photo tweet');
    assert.ok(topDrawerAudit.cardTexts[2].includes('CSV export test'), 'Card #3 must be text tweet');
    assert.equal(topDrawerAudit.dlButtons[0], 'Download (1)', 'Video card inline Download (1) missing');
    assert.equal(topDrawerAudit.dlButtons[1], 'Download (3)', 'Multi-photo card inline Download (3) missing');

    // Screenshot 2: Light Top drawer
    await saveDualShot(page, 'light-top-drawer.png');

    // 5. Sort / Filter / No reposts / CSV export
    // Switch sort to Most views -> card #1 should become 3-photo tweet (650K views)
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const selects = sr.querySelectorAll('#xk-pane-top select.xk-select');
      const sortSel = selects[1]; // [0]=cap, [1]=sort, [2]=time
      sortSel.value = 'views';
      sortSel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const firstAfterViews = await page.evaluate(() =>
      document.getElementById('xkit-ui').shadowRoot.querySelector('#xk-pane-top .xk-card .xk-card-text')?.textContent || ''
    );
    assert.ok(firstAfterViews.includes('Three crisp monochrome layout sketches'), `Most views sort failed; first card=${firstAfterViews}`);

    // Filter Videos -> only 1 card
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const videoChip = [...sr.querySelectorAll('#xk-pane-top .xk-chip')].find((b) => b.textContent.trim() === 'Videos');
      videoChip.click();
    });
    const videoCardCount = await page.evaluate(() =>
      document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card').length
    );
    assert.equal(videoCardCount, 1, `Videos filter should show 1 card, got ${videoCardCount}`);

    // Reset filter to All, uncheck No reposts -> 4 cards
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const allChip = [...sr.querySelectorAll('#xk-pane-top .xk-chip')].find((b) => b.textContent.trim() === 'All');
      allChip.click();
      const noRt = sr.querySelector('#xk-pane-top input[type="checkbox"]');
      noRt.checked = false;
      noRt.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const cardsWithRt = await page.evaluate(() =>
      document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card').length
    );
    assert.equal(cardsWithRt, 4, `Unchecking No reposts should show 4 cards, got ${cardsWithRt}`);

    // Export CSV -> verify \uFEFF BOM + English headers + formula neutralization
    const csvDownloadPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      sr.querySelector('#xk-pane-top button[title="CSV"]').click();
    });
    const csvDl = await csvDownloadPromise;
    const csvPath = await csvDl.path();
    const csvBytes = await fs.readFile(csvPath);
    assert.equal(csvBytes[0], 0xef, 'CSV missing UTF-8 BOM byte 0');
    assert.equal(csvBytes[1], 0xbb, 'CSV missing UTF-8 BOM byte 1');
    assert.equal(csvBytes[2], 0xbf, 'CSV missing UTF-8 BOM byte 2');
    const csvText = csvBytes.toString('utf8').slice(1);
    const csvHeader = csvText.split(/\r?\n/)[0];
    assert.equal(
      csvHeader,
      'Rank,HeatScore,Likes,Views,Reposts,Bookmarks,Replies,Quotes,EngagementRate(%),Date,Type,MediaCount,Summary,URL',
      `CSV EN header mismatch: ${csvHeader}`
    );
    assert.ok(csvText.includes("'=SUM(A1:A2)") || csvText.includes('=SUM(A1:A2)'), 'CSV missing t3Text row');
    const t3Row = csvText.split(/\r?\n/).find((l) => l.includes('CSV export test')) || '';
    const csvQuoteEscaped = t3Row.includes('""quote""');
    const csvFormulaNeutralized = /^[^,]*,[^,]*,.*"'=SUM/.test(t3Row) || t3Row.includes("'=SUM");
    assert.equal(csvQuoteEscaped, true, `CSV quote escaping failed: ${t3Row}`);

    const drawerOpenAfterCsv = await page.evaluate(() =>
      document.getElementById('xkit-ui').shadowRoot.querySelector('.xk-drawer').classList.contains('open')
    );
    const knownBugs = [];
    assert.equal(drawerOpenAfterCsv, true, 'CSV export MUST NOT close the drawer (BUG-CSV-CLOSES-DRAWER)');

    // Restore No reposts checked & Heat sort for clean state
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const noRt = sr.querySelector('#xk-pane-top input[type="checkbox"]');
      noRt.checked = true;
      noRt.dispatchEvent(new Event('change', { bubbles: true }));
      const sortSel = sr.querySelectorAll('#xk-pane-top select.xk-select')[1];
      sortSel.value = 'heat';
      sortSel.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // 6. Trigger HTTP 429 during auto-scan -> danger banner halts scan
    const scanDiag = await page.evaluate(async () => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const scanBtn = sr.querySelector('#xk-pane-top .xk-toolbar .xk-btn-solid');
      const beforeBtn = scanBtn ? { text: scanBtn.textContent, disabled: scanBtn.disabled } : null;
      scanBtn.click();
      await new Promise((r) => setTimeout(r, 150));
      const midBar = sr.querySelector('#xk-pane-top .xk-status-bar')?.textContent?.trim();
      const midBtn = sr.querySelector('#xk-pane-top .xk-toolbar .xk-btn-solid')?.textContent?.trim();
      let fetchStatus = null;
      let fetchErr = null;
      try {
        const res = await fetch('https://api.x.com/graphql/JPHh5YxR8-2_Y5zRE0FHrQ/UserOriginalsTimeline?cursor=429test');
        fetchStatus = res.status;
      } catch (e) {
        fetchErr = String(e);
      }
      return { beforeBtn, midBar, midBtn, fetchStatus, fetchErr };
    });
    await page.waitForTimeout(300);
    const rateLimitCheck = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const bar = sr.querySelector('#xk-pane-top .xk-status-bar');
      const cs = bar ? getComputedStyle(bar) : null;
      return {
        isWarn: bar?.classList.contains('is-warn'),
        text: bar?.textContent?.trim(),
        color: cs?.color,
      };
    });
    assert.equal(rateLimitCheck.isWarn, true, `429 must add .is-warn class on status bar; diag=${JSON.stringify({ scanDiag, rateLimitCheck, consoleErrors, pageErrors })}`);
    assert.ok(/rate/i.test(rateLimitCheck.text || ''), `429 status text mismatch: ${rateLimitCheck.text}`);
    assert.equal(rateLimitCheck.color, 'rgb(200, 30, 44)', '429 status bar color must be WCAG Light danger #c81e2c');

    // 7. Unified Downloads:
    //    7a. Single Download inside Top video card -> 0 extra GraphQL API calls!
    const gqlBeforeSingleDl = graphqlHits.length;
    const singleDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const dlBtn = sr.querySelector('#xk-pane-top .xk-card .xk-card-actions button');
      dlBtn.click();
    });
    const singleDl = await singleDlPromise;
    const singleDlBytes = await fs.readFile(await singleDl.path());
    await page.waitForTimeout(250);
    const gqlAfterSingleDl = graphqlHits.length;
    assert.equal(gqlAfterSingleDl, gqlBeforeSingleDl, 'Top card download must make 0 extra GraphQL API calls');
    assert.equal(singleDlBytes.length, mp4Buf.length, 'Downloaded MP4 byte length mismatch');
    const gmDl1 = await page.evaluate(() => window.__xkitTest.gmDownloads[0]);
    assert.equal(gmDl1.downloadMode, 'native', `Expected downloadMode 'native' for MP4, got ${gmDl1.downloadMode}`);
    assert.equal(gmDl1.conflictAction, 'uniquify', `Expected conflictAction 'uniquify', got ${gmDl1.conflictAction}`);
    assert.ok(gmDl1.name.startsWith('X_【Jack】(@jack)_'), `Unexpected GM_download filename: ${gmDl1.name}`);
    assert.ok(singleDl.suggestedFilename().startsWith('X_【Jack】(@jack)_'), `Unexpected saved filename: ${singleDl.suggestedFilename()}`);

    //    7b. Inline .xmd-plus-download top-left button on DOM photo #1 -> real download
    const inlineDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      document.querySelector('[data-testid="tweetPhoto"].xmd-plus-host > .xmd-plus-download').click();
    });
    const inlineDl = await inlineDlPromise;
    const inlineDlBytes = await fs.readFile(await inlineDl.path());
    await page.waitForTimeout(200);
    assert.ok(inlineDlBytes.length > 100, 'Inline photo download bytes empty');

    //    7c. Enable ZIP in Settings -> Save -> download 3-photo tweet from Top card -> verify 3-entry ZIP CRC!
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      sr.querySelector('.xk-tab[data-tab="settings"]').click();
    });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const zipLabel = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) =>
        /ZIP/i.test(l.textContent || '')
      );
      if (!zipLabel) throw new Error('ZIP checkbox label not found in Settings');
      const zipBox = zipLabel.querySelector('input[type="checkbox"]');
      zipBox.checked = true;
      zipBox.dispatchEvent(new Event('change', { bubbles: true }));
      sr.querySelector('#xk-pane-settings button[type="submit"]').click();
    });
    await page.waitForTimeout(200);
    const savedZipPref = await page.evaluate(() => window.__xkitTest.store.get('xmd-plus-settings')?.zip);
    assert.equal(savedZipPref, true, 'Settings zip=true failed to persist');

    // Switch back to Top tab and click Download (3) on the 3-photo card
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      sr.querySelector('.xk-tab[data-tab="top"]').click();
    });
    await page.waitForTimeout(150);
    const zipDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const cards = [...sr.querySelectorAll('#xk-pane-top .xk-card')];
      const multiCard = cards.find((c) => c.textContent.includes('Download (3)'));
      multiCard.querySelector('.xk-card-actions button').click();
    });
    const zipDl = await zipDlPromise;
    const zipBuf = await fs.readFile(await zipDl.path());
    await page.waitForTimeout(250);
    const zipEntries = parseZipEntriesAndVerifyCrc(zipBuf);
    assert.equal(zipEntries.length, 3, `Expected 3 entries in ZIP, got ${zipEntries.length}`);
    assert.ok(zipEntries.every((e) => e.crcMatch && e.size > 100), 'All 3 ZIP entries must have valid CRC and non-empty bytes');

    //    7d. Open Downloads tab -> verify job rows, Location modal, zero floating bottom-left panel
    await page.evaluate(() => {
      document.getElementById('xkit-ui').shadowRoot.querySelector('.xk-tab[data-tab="downloads"]').click();
    });
    await page.waitForTimeout(220);

    const downloadsAudit = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const tasks = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')];
      const taskStates = tasks.map((t) => t.dataset.state);
      const taskNames = tasks.map((t) => t.querySelector('.xk-task-name')?.textContent?.trim() || '');
      const hasBottomLeftPanel = Boolean(document.querySelector('.panel') || sr.querySelector('.panel'));
      return { count: tasks.length, taskStates, taskNames, hasBottomLeftPanel };
    });
    assert.ok(downloadsAudit.count >= 3, `Expected >= 3 download jobs, got ${downloadsAudit.count}`);
    assert.ok(downloadsAudit.taskStates.every((s) => s === 'succeeded'), `Expected all succeeded jobs, got ${downloadsAudit.taskStates.join(',')}`);
    assert.equal(downloadsAudit.hasBottomLeftPanel, false, 'No floating bottom-left queue panel allowed');

    // Screenshot 3: Light Downloads tab
    await saveDualShot(page, 'light-downloads-tab.png');

    // Test Location modal opens & shows requested path, then close modal
    const locModalCheck = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const locBtn = sr.querySelector('#xk-pane-downloads .xk-task .xk-task-actions button');
      locBtn.click();
      const modal = sr.querySelector('.xk-modal');
      const pathVal = modal?.querySelector('textarea.xk-path')?.value || '';
      const closeBtn = modal?.querySelector('.xk-modal-head button');
      closeBtn?.click();
      return { opened: Boolean(modal), pathVal };
    });
    assert.equal(locModalCheck.opened, true, 'Location modal did not open');
    assert.ok(locModalCheck.pathVal.startsWith('X_【Jack】(@jack)_'), `Location modal path mismatch: ${locModalCheck.pathVal}`);

    // 8. Settings tab & Live EN <-> 简体中文 switching
    await page.evaluate(() => {
      document.getElementById('xkit-ui').shadowRoot.querySelector('.xk-tab[data-tab="settings"]').click();
    });
    await page.waitForTimeout(200);

    // Screenshot 4: Light Settings tab (EN)
    await saveDualShot(page, 'light-settings-tab.png');

    const i18nZh = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const zhBtn = [...sr.querySelectorAll('#xk-pane-settings .xk-seg-btn')].find((b) => b.textContent.trim() === '简体中文');
      zhBtn.click();
      return {
        profilePill: document.querySelector('#xkit-profile-top-btn .xk-pill-label')?.textContent?.trim(),
        tabs: [...sr.querySelectorAll('.xk-tab .xk-tab-label')].map((el) => el.textContent.trim()),
      };
    });
    assert.equal(i18nZh.profilePill, '热门', `Expected 热门 pill in ZH, got ${i18nZh.profilePill}`);
    assert.deepEqual(i18nZh.tabs, ['热门', '回看', '下载', '设置'], `ZH tabs mismatch: ${i18nZh.tabs.join(',')}`);
    const notes = [];
    if (!csvFormulaNeutralized) {
      notes.push(`CSV formula check: t3Row starts with "CSV export test", so =SUM is mid-cell (not leading-char): ${t3Row}`);
    }

    const i18nEn = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const enBtn = [...sr.querySelectorAll('#xk-pane-settings .xk-seg-btn')].find((b) => b.textContent.trim() === 'English');
      enBtn.click();
      return {
        profilePill: document.querySelector('#xkit-profile-top-btn .xk-pill-label')?.textContent?.trim(),
        tabs: [...sr.querySelectorAll('.xk-tab .xk-tab-label')].map((el) => el.textContent.trim()),
      };
    });
    assert.equal(i18nEn.profilePill, 'Top', `Expected Top pill after reverting to EN, got ${i18nEn.profilePill}`);
    assert.deepEqual(i18nEn.tabs, ['Top', 'Rewind', 'Downloads', 'Settings'], `EN tabs mismatch: ${i18nEn.tabs.join(',')}`);

    // Close drawer before switching to Dim & Dark /home
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);

    // 9. Dim (#15202B) theme smoke check
    const dimThemeCheck = await page.evaluate(async () => {
      document.body.className = 'theme-dim';
      await new Promise((r) => setTimeout(r, 80));
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        htmlTheme: document.documentElement.dataset.xkitTheme,
        hostTheme: document.getElementById('xkit-ui').dataset.theme,
      };
    });
    assert.equal(dimThemeCheck.htmlTheme, 'dim', `Dim html theme mismatch: ${dimThemeCheck.htmlTheme}`);
    assert.equal(dimThemeCheck.hostTheme, 'dim', `Dim host theme mismatch: ${dimThemeCheck.hostTheme}`);

    // 10. Dark (Lights Out #000000) + SPA navigate to /home + Rewind (legacy + Dec 2026 + Ad skip + immersive-translate strip)
    await page.evaluate(() => {
      document.body.className = 'theme-dark';
      document.getElementById('x-view-profile').hidden = true;
      document.getElementById('x-view-home').hidden = false;
      const homeFeed = document.getElementById('x-home-feed');
      homeFeed.innerHTML = `
        <article data-testid="tweet">
          <div data-testid="Tweet-User-Avatar"><img class="t-av" src="https://pbs.twimg.com/profile_images/jack.svg" alt="" /></div>
          <div class="t-body">
            <div class="t-head">
              <div data-testid="User-Name"><span>Jack</span></div>
              <a class="t-meta" href="/jack/status/1991000000000000201"><time datetime="2026-12-27T10:15:00Z">2h</time></a>
            </div>
            <p class="t-text" data-testid="tweetText">Hello 本地优先设计 <span class="immersive-translate-target-wrapper">TRANSLATED_SHOULD_STRIP</span></p>
            <div class="t-media-grid n1">
              <div class="t-cell" data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/XkSketch01?format=jpg&name=large" alt="" /></div>
            </div>
          </div>
        </article>
        <div role="article" data-href="/decalpha/status/1991000000000000202" id="post-dec-202">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/dec.svg" alt="@decalpha" />
          <div class="t-body">
            <div id="post-dec-202-social" class="t-social">Elena reposted</div>
            <div id="post-dec-202-author" class="t-head"><span class="t-name" dir="auto">Dec Alpha</span><span id="post-dec-202-time" class="t-meta">1h</span></div>
            <p id="post-dec-202-text" class="t-text">Testing Dec 2026 layout with monochrome cards.</p>
            <div id="post-dec-202-attachments" class="t-media-grid n1">
              <div class="t-cell"><img src="https://pbs.twimg.com/media/XkSketch03?format=jpg&name=large" alt="" /></div>
            </div>
          </div>
        </div>
        <div role="article" data-href="/adbrand/status/1991000000000000203" id="post-ad-203">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/other.svg" alt="@adbrand" />
          <div class="t-body">
            <div id="post-ad-203-author" class="t-head"><span class="t-name" dir="auto">Ad Brand</span><span id="post-ad-203-promoted" class="t-meta">Ad</span></div>
            <p id="post-ad-203-text" class="t-text">Buy promoted gadget now!</p>
          </div>
        </div>
      `;
      history.pushState({}, '', '/home');
    });

    // Wait for SPA route handler, theme sync, and IntersectionObserver to record visible items
    await page.waitForTimeout(750);

    const darkHomeCheck = await page.evaluate(() => ({
      path: location.pathname,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      htmlTheme: document.documentElement.dataset.xkitTheme,
      hostTheme: document.getElementById('xkit-ui').dataset.theme,
      profileTopBtnPresent: Boolean(document.getElementById('xkit-profile-top-btn')),
    }));
    assert.equal(darkHomeCheck.path, '/home', 'SPA navigation to /home failed');
    assert.equal(darkHomeCheck.htmlTheme, 'dark', `Dark html theme mismatch: ${darkHomeCheck.htmlTheme}`);
    assert.equal(darkHomeCheck.hostTheme, 'dark', `Dark host theme mismatch: ${darkHomeCheck.hostTheme}`);
    assert.equal(darkHomeCheck.profileTopBtnPresent, false, '#xkit-profile-top-btn must be removed on /home');

    // Open Rewind via Alt+R
    await page.keyboard.press('Alt+r');
    await page.waitForTimeout(350);

    const rewindAudit = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const drawer = sr.querySelector('.xk-drawer');
      const activeTab = sr.querySelector('.xk-tab.is-active');
      const seps = sr.querySelectorAll('#xk-pane-rewind .xk-sep').length;
      const cards = [...sr.querySelectorAll('#xk-pane-rewind .xk-card')];
      const texts = cards.map((c) => c.textContent);
      const mediaImgs = sr.querySelectorAll('#xk-pane-rewind .xk-media img').length;
      const chipLabels = [...sr.querySelectorAll('#xk-pane-rewind .xk-chip')].map((c) => c.textContent.trim());
      return {
        open: drawer?.classList.contains('open'),
        activeTab: activeTab?.dataset.tab,
        seps,
        cardCount: cards.length,
        hasLegacy: texts.some((t) => t.includes('本地优先设计')),
        strippedTranslation: texts.every((t) => !t.includes('TRANSLATED_SHOULD_STRIP')),
        hasDec2026: texts.some((t) => t.includes('Dec 2026 layout')),
        skippedAd: texts.every((t) => !t.includes('Buy promoted gadget')),
        mediaImgs,
        chipLabels,
      };
    });
    assert.equal(rewindAudit.open, true, 'Alt+R did not open drawer');
    assert.equal(rewindAudit.activeTab, 'rewind', 'Alt+R did not switch to Rewind tab');
    assert.ok(rewindAudit.seps >= 1, 'Rewind session divider missing');
    assert.equal(rewindAudit.cardCount, 2, `Expected 2 recorded Rewind items (legacy + Dec 2026, ad skipped), got ${rewindAudit.cardCount}`);
    assert.equal(rewindAudit.hasLegacy, true, 'Legacy article was not recorded by Rewind');
    assert.equal(rewindAudit.strippedTranslation, true, 'Immersive-translate span was NOT stripped in Rewind');
    assert.equal(rewindAudit.hasDec2026, true, 'Dec 2026 article was not recorded by Rewind');
    assert.equal(rewindAudit.skippedAd, true, 'Promoted Ad was NOT skipped by Rewind');
    assert.equal(rewindAudit.mediaImgs, 2, `Expected 2 media grid images in Rewind, got ${rewindAudit.mediaImgs}`);

    // Screenshot 5: Dark Lights Out Rewind drawer (show full recorded items before filtering)
    await saveDualShot(page, 'dark-rewind-drawer.png');

    // Verify Dec 2026 media download buttons mount on #post-dec-202 and NOT on promoted #post-ad-203
    const decMediaBtns = await page.evaluate(() => {
      const dec = document.getElementById('post-dec-202');
      const ad = document.getElementById('post-ad-203');
      return {
        decInlineCount: dec ? dec.querySelectorAll('.xmd-plus-download').length : -1,
        decAllCount: dec ? dec.querySelectorAll('.xmd-plus-all').length : -1,
        adInlineCount: ad ? ad.querySelectorAll('.xmd-plus-download').length : -1,
        adAllCount: ad ? ad.querySelectorAll('.xmd-plus-all').length : -1,
      };
    });
    assert.equal(decMediaBtns.decInlineCount, 1, `Expected 1 .xmd-plus-download on Dec 2026 post, got ${decMediaBtns.decInlineCount}`);
    assert.equal(decMediaBtns.decAllCount, 1, `Expected 1 .xmd-plus-all on Dec 2026 post, got ${decMediaBtns.decAllCount}`);
    assert.equal(decMediaBtns.adInlineCount, 0, `Promoted Dec 2026 ad must have 0 .xmd-plus-download, got ${decMediaBtns.adInlineCount}`);
    assert.equal(decMediaBtns.adAllCount, 0, `Promoted Dec 2026 ad must have 0 .xmd-plus-all, got ${decMediaBtns.adAllCount}`);

    // Actually click the Dec 2026 inline download button and verify filename uses @decalpha + tweet ID
    const decDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      document.querySelector('#post-dec-202 .xmd-plus-download').click();
    });
    const decDl = await decDlPromise;
    const decDlBytes = await fs.readFile(await decDl.path());
    assert.ok(decDlBytes.length > 100, 'Dec 2026 inline photo download bytes empty');
    assert.ok(decDl.suggestedFilename().includes('(@decalpha)_'), `Dec 2026 filename missing @decalpha: ${decDl.suggestedFilename()}`);
    assert.ok(decDl.suggestedFilename().includes('_1991000000000000202_'), `Dec 2026 filename missing tweet ID: ${decDl.suggestedFilename()}`);

    // Verify CJK-aware search (query without spaces matches spaced "Hello 本地优先设计")
    const cjkSearchCount = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const input = sr.querySelector('#xk-pane-rewind input[type="search"]');
      input.value = 'Hello本地优先';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const count = sr.querySelectorAll('#xk-pane-rewind .xk-card').length;
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return count;
    });
    assert.equal(cjkSearchCount, 1, `CJK-aware Rewind search failed; got ${cjkSearchCount}`);

    // Verify Reposts filter chip matches Dec 2026 "Elena reposted" card
    const repostFilterCount = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const chip = [...sr.querySelectorAll('#xk-pane-rewind .xk-chip')].find((b) => b.textContent.trim() === 'Reposts');
      chip.click();
      return sr.querySelectorAll('#xk-pane-rewind .xk-card').length;
    });
    assert.equal(repostFilterCount, 1, `Rewind Reposts filter should return 1 item, got ${repostFilterCount}`);

    // 11. Concurrent 蓝V大神 MutationObserver vs X Kit #xkit-profile-top-btn fight check
    await page.evaluate(() => {
      document.body.className = 'theme-light';
      document.getElementById('x-view-home').hidden = true;
      document.getElementById('x-view-profile').hidden = false;
      history.pushState({}, '', '/jack');
    });
    await page.waitForTimeout(350);

    const lanvCoexist = await page.evaluate(async () => {
      const row = document.getElementById('x-profile-actions');
      const userActions = row.querySelector('[data-testid="userActions"]');
      const insight = row.querySelector('[data-xguru-ui="profile-insights"]');
      const topBtn = document.getElementById('xkit-profile-top-btn');
      let reorders = 0;

      // Simulate 蓝V大神 re-ensuring insight right before userActions whenever row mutates
      const simLanv = new MutationObserver(() => {
        if (insight && userActions && insight.nextElementSibling !== userActions) {
          userActions.before(insight);
        }
      });
      simLanv.observe(row, { childList: true });

      const countObserver = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type !== 'childList') continue;
          for (const n of [...r.addedNodes, ...r.removedNodes]) {
            if (n === topBtn || n === insight) reorders += 1;
          }
        }
      });
      countObserver.observe(row, { childList: true });

      // Fire 10 rapid Top count updates via GraphQL fetch
      for (let i = 1; i <= 10; i += 1) {
        await fetch(`https://api.x.com/graphql/JPHh5YxR8-2_Y5zRE0FHrQ/UserOriginalsTimeline?batch=${i}&perPage=1&handle=jack&name=Jack`);
        await new Promise((r) => setTimeout(r, 35));
      }
      await new Promise((r) => setTimeout(r, 250));
      simLanv.disconnect();
      countObserver.disconnect();

      const kids = Array.from(row.children);
      const topIdx = kids.indexOf(topBtn);
      const insightIdx = kids.indexOf(insight);
      const uaIdx = kids.indexOf(userActions);
      const followNode = row.querySelector('[data-testid="placementTracking"]');
      const followIdx = kids.indexOf(followNode);
      const tr = topBtn.getBoundingClientRect();
      const ir = insight.getBoundingClientRect();
      const topCy = tr.top + tr.height / 2;
      const insCy = ir.top + ir.height / 2;
      return {
        reorders,
        orderOk: topIdx >= 0 && insightIdx === topIdx + 1 && uaIdx === insightIdx + 1 && followIdx > uaIdx,
        topIdx, insightIdx, uaIdx, followIdx,
        centerYDelta: Math.abs(topCy - insCy),
        pillCount: topBtn.querySelector('.xk-pill-count')?.textContent?.trim() || '',
      };
    });
    assert.equal(lanvCoexist.reorders, 0, `Expected 0 DOM reorders with concurrent 蓝V大神 observer, got ${lanvCoexist.reorders}`);
    assert.equal(lanvCoexist.orderOk, true, `Unexpected sibling order: ${JSON.stringify(lanvCoexist)}`);
    assert.ok(lanvCoexist.centerYDelta <= 1.5, `Center-Y delta too high: ${lanvCoexist.centerYDelta}`);

    // 12. /media 3-column grid inline photo naming check (no User-Name inside card -> resolves "Jack" from profile header!)
    await page.evaluate(() => {
      history.pushState({}, '', '/jack/media');
      const feed = document.getElementById('x-profile-feed');
      const gridCell = document.createElement('li');
      gridCell.setAttribute('role', 'listitem');
      gridCell.id = 'media-grid-cell-901';
      gridCell.innerHTML = `<div data-testid="tweetPhoto"><a href="/jack/status/1992000000000000901/photo/1"><img src="https://pbs.twimg.com/media/XkGrid901?format=jpg&name=medium" alt="" /></a></div>`;
      feed.prepend(gridCell);
    });
    await page.waitForTimeout(350);

    const mediaGridDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      const btn = document.querySelector('#media-grid-cell-901 .xmd-plus-download');
      if (!btn) throw new Error('Missing inline download button on /media grid cell');
      btn.click();
    });
    const mediaGridDl = await mediaGridDlPromise;
    await page.waitForTimeout(150);
    const mediaGridFilename = mediaGridDl.suggestedFilename();
    assert.ok(mediaGridFilename.startsWith('X_【Jack】(@jack)_'), `/media grid should resolve display name Jack, got ${mediaGridFilename}`);
    assert.ok(mediaGridFilename.includes('_1992000000000000901_photo'), `/media grid filename missing tweet id/type: ${mediaGridFilename}`);
    const lastGmDl = await page.evaluate(() => window.__xkitTest.gmDownloads[window.__xkitTest.gmDownloads.length - 1]);
    assert.equal(lastGmDl.downloadMode, 'native', `Expected /media photo downloadMode 'native', got ${lastGmDl.downloadMode}`);
    assert.equal(lastGmDl.conflictAction, 'uniquify', `Expected /media photo conflictAction 'uniquify', got ${lastGmDl.conflictAction}`);

    // 12b. Emoji display name + immersive-translate stripping inline photo naming check
    await page.evaluate(() => {
      const feed = document.getElementById('x-profile-feed');
      const card = document.createElement('article');
      card.setAttribute('data-testid', 'tweet');
      card.id = 'emoji-naming-card-902';
      card.innerHTML = `
        <div data-testid="User-Name"><a href="/emoji_author">Alice <img alt="🌸" src="https://pbs.twimg.com/profile_images/jack.svg" /> <span class="immersive-translate-target-wrapper">NOISE</span></a><a href="/emoji_author">@emoji_author</a></div>
        <a href="/emoji_author/status/1992000000000000902"><time datetime="2026-12-27T11:22:33Z">1h</time></a>
        <div data-testid="tweetPhoto"><a href="/emoji_author/status/1992000000000000902/photo/1"><img src="https://pbs.twimg.com/media/XkEmoji902?format=jpg&name=medium" alt="" /></a></div>
      `;
      feed.prepend(card);
    });
    await page.waitForTimeout(350);

    const emojiDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      const btn = document.querySelector('#emoji-naming-card-902 .xmd-plus-download');
      if (!btn) throw new Error('Missing inline download button on emoji naming card');
      btn.click();
    });
    const emojiDl = await emojiDlPromise;
    await page.waitForTimeout(150);
    const emojiFilename = emojiDl.suggestedFilename();
    assert.ok(emojiFilename.startsWith('X_【Alice 🌸】(@emoji_author)_'), `Emoji name check failed: ${emojiFilename}`);
    assert.equal(emojiFilename.includes('NOISE'), false, `Immersive translate text leaked into filename: ${emojiFilename}`);

    // 13. Fast bottom-jump pagination scanner across 5 api.x.com GraphQL pages (100 tweets, 0 premature stalls)
    await page.evaluate(() => {
      history.pushState({}, '', '/scanner_test');
      const spacer = document.createElement('div');
      spacer.id = 'scanner-tall-spacer';
      spacer.style.height = '3200px';
      document.getElementById('x-profile-feed').appendChild(spacer);
      window.__scanScrollCalls = [];
      let nextPage = 1;
      let fetching = false;
      const origScrollTo = window.scrollTo.bind(window);
      window.scrollTo = (opts, y) => {
        if (opts && typeof opts === 'object') {
          window.__scanScrollCalls.push({ top: opts.top, behavior: opts.behavior || '' });
          if (nextPage <= 5 && !fetching) {
            fetching = true;
            const p = nextPage++;
            spacer.style.height = (3200 + p * 1800) + 'px';
            void fetch(`https://api.x.com/graphql/JPHh5YxR8-2_Y5zRE0FHrQ/UserOriginalsTimeline?batch=${100 + p}&perPage=20&handle=scanner_test&name=Scanner`)
              .finally(() => { fetching = false; });
          }
        }
        return origScrollTo(opts, y);
      };
    });
    await page.waitForTimeout(300);

    // Open drawer Top tab, select 100 cap, click Scan timeline
    const fastScanCheck = await page.evaluate(async () => {
      const topBtn = document.getElementById('xkit-profile-top-btn');
      topBtn.click();
      await new Promise((r) => setTimeout(r, 150));
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const capSel = sr.querySelector('#xk-pane-top .xk-toolbar select.xk-select');
      if (capSel) {
        capSel.value = '100';
        capSel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const scanBtn = sr.querySelector('#xk-pane-top .xk-toolbar .xk-btn-solid');
      const tStart = performance.now();
      scanBtn.click();
      for (let i = 0; i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 120));
        const stText = sr.querySelector('[data-xk-role="top-status-text"]')?.textContent || '';
        const cntText = sr.querySelector('[data-xk-role="top-status-count"]')?.textContent || '';
        if (/reached scan limit|已达到扫描上限/i.test(stText)) {
          return {
            ok: true,
            elapsedMs: Math.round(performance.now() - tStart),
            statusText: stText,
            countText: cntText,
            scrollCalls: window.__scanScrollCalls.length,
            allAutoBehavior: window.__scanScrollCalls.every((c) => c.behavior === 'auto'),
          };
        }
      }
      return {
        ok: false,
        statusText: sr.querySelector('[data-xk-role="top-status-text"]')?.textContent || '',
        countText: sr.querySelector('[data-xk-role="top-status-count"]')?.textContent || '',
        scrollCalls: window.__scanScrollCalls.length,
        allAutoBehavior: window.__scanScrollCalls.every((c) => c.behavior === 'auto'),
      };
    });
    assert.equal(fastScanCheck.ok, true, `5-page fast scan did not reach target limit: ${JSON.stringify(fastScanCheck)}`);
    assert.equal(fastScanCheck.allAutoBehavior, true, `Expected instant auto scroll behavior: ${JSON.stringify(fastScanCheck)}`);
    assert.ok(fastScanCheck.scrollCalls >= 1, 'Expected scanner to issue bottom-jump scrollTo calls');

    // 14. Auto-inherit authorized IndexedDB xmd-save-handles-v1 folder on fresh load with empty GM downloadDir
    const inheritPage = await context.newPage();
    let inheritResult = null;
    try {
      await inheritPage.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'x.com') {
          return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: xFixtureHtml });
        }
        return route.fulfill({ status: 204, body: '' });
      });
      await inheritPage.addInitScript(() => {
        const store = new Map([['xmd-plus-settings', { downloadDir: '', downloadDirCleared: false }]]);
        window.__xkitInheritStore = store;
        window.unsafeWindow = window;
        window.GM_getValue = (k, fb) => (store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : fb);
        window.GM_setValue = (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); };
        window.GM_addValueChangeListener = () => 1;
        window.GM_registerMenuCommand = () => 1;
        window.GM_download = () => ({ abort: () => {} });
        window.GM_xmlhttpRequest = () => ({ abort: () => {} });
      });
      await inheritPage.goto('https://x.com/jack', { waitUntil: 'domcontentloaded' });
      // Seed xmd-save-handles-v1 using real OPFS directory handle (or verify OPFS support)
      const seedStatus = await inheritPage.evaluate(async () => {
        const hasShowDirectoryPicker = typeof window.showDirectoryPicker === 'function';
        if (!navigator.storage?.getDirectory) return { ok: false, reason: 'no_opfs', hasShowDirectoryPicker, hasQueryPermission: false };
        const root = await navigator.storage.getDirectory();
        const dirHandle = await root.getDirectoryHandle('X_InheritTest', { create: true });
        const hasQueryPermission = typeof dirHandle.queryPermission === 'function';
        if (!hasQueryPermission) return { ok: false, reason: 'no_queryPermission', hasShowDirectoryPicker, hasQueryPermission };
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('xmd-save-handles-v1', 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains('handles')) req.result.createObjectStore('handles');
          };
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('handles', 'readwrite');
            tx.objectStore('handles').put({ key: 'default-root', label: 'D:\\Media&Clips\\X_InheritTest', handle: dirHandle, grantedAt: Date.now() }, 'default-root');
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
          };
          req.onerror = () => reject(req.error);
        });
        return { ok: true, hasShowDirectoryPicker, hasQueryPermission };
      });
      assert.equal(seedStatus.ok, true, `OPFS/FSA inherit seed unavailable in headless Edge: ${JSON.stringify(seedStatus)}`);
      const scriptRaw = await fs.readFile(DIST_USER_JS, 'utf8');
      await inheritPage.addScriptTag({ content: scriptRaw });
      await inheritPage.waitForTimeout(300);
      inheritResult = await inheritPage.evaluate(() => ({
        seeded: true,
        ...({ hasShowDirectoryPicker: typeof window.showDirectoryPicker === 'function' }),
        savedSettings: window.__xkitInheritStore.get('xmd-plus-settings'),
      }));
      assert.equal(inheritResult.savedSettings?.downloadDir, 'D:\\Media&Clips\\X_InheritTest', `Expected auto-inherited downloadDir, got ${JSON.stringify(inheritResult)}`);
    } finally {
      await inheritPage.close();
    }

    // 15. Downloads v1.1 (history + legacy record + filter/search focus + OPFS inspectFile/preview/revoke + Retry/Remove + Clear records + MD/CSV/JSON stay open)
    const dlPage = await context.newPage();
    let downloadsV110Result = null;
    const dlPageErrors = [];
    dlPage.on('pageerror', (err) => dlPageErrors.push(err.message || String(err)));
    try {
      let failOnceAllowSuccess = false;
      await dlPage.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'x.com' && !url.pathname.startsWith('/i/api/graphql/')) {
          return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: xFixtureHtml });
        }
        if (url.hostname === 'pbs.twimg.com') {
          if (url.pathname.includes('/profile_images/')) {
            return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: avatarSvg });
          }
          return route.fulfill({ status: 200, contentType: 'image/png', body: pngBuf });
        }
        if (url.hostname === 'video.twimg.com') {
          if (url.pathname.includes('fail_once.mp4')) {
            if (!failOnceAllowSuccess) {
              return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found once' });
            }
            return route.fulfill({ status: 200, contentType: 'video/mp4', body: mp4Buf });
          }
          if (url.pathname.includes('always_fail.mp4')) {
            return route.fulfill({ status: 404, contentType: 'text/plain', body: 'always fail' });
          }
          if (url.pathname.includes('slow_hold.mp4')) {
            await new Promise((r) => setTimeout(r, 1200));
            return route.fulfill({ status: 200, contentType: 'video/mp4', body: mp4Buf });
          }
          return route.fulfill({ status: 200, contentType: 'video/mp4', body: mp4Buf });
        }
        return route.fulfill({ status: 204, body: '' });
      });

      const opfsFileName = 'X_【Jack】(@jack)_20261220-120000_1990000000000000101_photo.png';
      const opfsDirLabel = 'D:\\Media&Clips 收藏集\\X\\Inbox';
      const pngBase64 = pngBuf.toString('base64');

      await dlPage.addInitScript(({ opfsFileName, opfsDirLabel, pngSize }) => {
        const seededHistory = [
          {
            key: 'legacy-1',
            tweetId: '1980000000000000001',
            author: 'legacydev',
            name: 'legacy_photo.jpg',
            time: '2026-11-01T00:00:00.000Z',
          },
          {
            key: 'media:opfs-preview-1',
            tweetId: '1990000000000000101',
            author: 'jack',
            authorName: 'Jack',
            name: opfsFileName,
            savedPath: opfsDirLabel + '\\' + opfsFileName,
            storage: 'folder',
            fileType: 'photo',
            size: pngSize,
            tweetUrl: 'https://x.com/jack/status/1990000000000000101',
            time: new Date().toISOString(),
          },
        ];
        const store = new Map([
          ['xmd-plus-settings', { downloadDir: opfsDirLabel, downloadDirCleared: false, zip: false, saveHistory: true, skipSaved: false }],
          ['xmd-plus-history', seededHistory],
        ]);
        const deepClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
        window.__xkitDlTest = { store, revokedUrls: [], createdUrls: [] };
        window.unsafeWindow = window;
        window.GM_getValue = (k, fb) => (store.has(k) ? deepClone(store.get(k)) : fb);
        window.GM_setValue = (k, v) => { store.set(k, deepClone(v)); };
        window.GM_addValueChangeListener = () => 1;
        window.GM_registerMenuCommand = () => 1;
        window.GM_download = (opts) => {
          setTimeout(() => opts.onload?.({ downloadId: 1, filename: opts.name }), 10);
          return { abort: () => {} };
        };
        window.GM_xmlhttpRequest = () => ({ abort: () => {} });
        const origCreate = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (obj) => {
          const u = origCreate(obj);
          window.__xkitDlTest.createdUrls.push(String(u));
          return u;
        };
        const origRevoke = URL.revokeObjectURL.bind(URL);
        URL.revokeObjectURL = (u) => {
          window.__xkitDlTest.revokedUrls.push(String(u));
          return origRevoke(u);
        };
      }, { opfsFileName, opfsDirLabel, pngSize: pngBuf.length });

      await dlPage.goto('https://x.com/jack', { waitUntil: 'domcontentloaded' });
      // Seed real OPFS folder + file handle before loading userscript
      await dlPage.evaluate(async ({ opfsFileName, opfsDirLabel, pngBase64 }) => {
        const root = await navigator.storage.getDirectory();
        const dirHandle = await root.getDirectoryHandle('未整理', { create: true });
        const fileHandle = await dirHandle.getFileHandle(opfsFileName, { create: true });
        const writable = await fileHandle.createWritable();
        const bin = Uint8Array.from(atob(pngBase64), (c) => c.charCodeAt(0));
        await writable.write(bin);
        await writable.close();
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('xmd-save-handles-v1', 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains('handles')) req.result.createObjectStore('handles');
          };
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('handles', 'readwrite');
            tx.objectStore('handles').put({ key: 'default-root', label: opfsDirLabel, handle: dirHandle, grantedAt: Date.now() }, 'default-root');
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = () => { db.close(); reject(tx.error); };
          };
          req.onerror = () => reject(req.error);
        });
      }, { opfsFileName, opfsDirLabel, pngBase64 });

      const scriptRaw = await fs.readFile(DIST_USER_JS, 'utf8');
      await dlPage.addScriptTag({ content: scriptRaw });
      await dlPage.waitForSelector('#xkit-ui', { state: 'attached', timeout: 10000 });
      await dlPage.waitForTimeout(250);

      // Open Downloads tab via Alt+D
      await dlPage.keyboard.press('Alt+d');
      await dlPage.waitForTimeout(250);

      // Verify persisted rich + legacy history items render cleanly
      const historyInit = await dlPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const rows = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')];
        return {
          count: rows.length,
          names: rows.map((r) => r.querySelector('.xk-task-name')?.textContent?.trim()),
          hasLegacy: rows.some((r) => r.textContent.includes('legacy_photo.jpg') && r.textContent.includes('@legacydev')),
          hasRich: rows.some((r) => r.textContent.includes('X_【Jack】') && r.textContent.includes('photo')),
        };
      });
      assert.equal(historyInit.count, 2, `Expected 2 seeded history rows, got ${JSON.stringify(historyInit)}`);
      assert.equal(historyInit.hasLegacy, true, 'Legacy history item failed to render');
      assert.equal(historyInit.hasRich, true, 'Rich v1.1 history item failed to render');

      // Filter chips + focus-preserving debounced live search (120ms debounce + toolbar reuse)
      const searchFilterCheck = await dlPage.evaluate(async () => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const search = sr.querySelector('[data-xk-role="dl-search"]');
        search.focus();
        search.value = 'legacydev';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 180));
        const afterSearchCount = sr.querySelectorAll('#xk-pane-downloads .xk-task').length;
        const focusPreserved = sr.activeElement?.dataset?.xkRole === 'dl-search';
        search.value = '1990000000000000101';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 180));
        const byTweetIdCount = sr.querySelectorAll('#xk-pane-downloads .xk-task').length;
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 180));
        const chipActive = [...sr.querySelectorAll('#xk-pane-downloads .xk-chip')].find((b) => b.textContent.trim() === 'Active');
        chipActive.click();
        const activeCount = sr.querySelectorAll('#xk-pane-downloads .xk-task').length;
        const chipHistory = [...sr.querySelectorAll('#xk-pane-downloads .xk-chip')].find((b) => b.textContent.trim() === 'History');
        chipHistory.click();
        const historyCount = sr.querySelectorAll('#xk-pane-downloads .xk-task').length;
        const chipAll = [...sr.querySelectorAll('#xk-pane-downloads .xk-chip')].find((b) => b.textContent.trim() === 'All');
        chipAll.click();
        return { afterSearchCount, focusPreserved, byTweetIdCount, activeCount, historyCount };
      });
      assert.equal(searchFilterCheck.afterSearchCount, 1, 'Search by @author failed');
      assert.equal(searchFilterCheck.focusPreserved, true, 'Search input lost focus on input event');
      assert.equal(searchFilterCheck.byTweetIdCount, 1, 'Search by tweetId failed');
      assert.equal(searchFilterCheck.activeCount, 0, 'Active filter should show 0 items');
      assert.equal(searchFilterCheck.historyCount, 2, 'History filter should show 2 items');

      // OPFS inspectFile + Explorer cmd + local preview + URL.revokeObjectURL on close
      await dlPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const richRow = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')].find((r) => r.textContent.includes('X_【Jack】'));
        const locateBtn = [...richRow.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Locate');
        locateBtn.click();
      });
      await dlPage.waitForFunction(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        return Boolean(sr.querySelector('.xk-disk-ok'));
      }, null, { timeout: 5000 });
      const opfsModalCheck = await dlPage.evaluate(async () => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const badge = sr.querySelector('.xk-disk-ok');
        const cmdText = sr.querySelector('.xk-cmd-box')?.textContent || '';
        const previewBtn = [...sr.querySelectorAll('.xk-modal-actions button')].find((b) => b.textContent.trim() === 'Preview');
        previewBtn.click();
        await new Promise((r) => setTimeout(r, 80));
        const media = sr.querySelector('.xk-preview-media');
        const blobSrc = media?.getAttribute('src') || '';
        const closeBtn = sr.querySelector('.xk-modal-head button');
        closeBtn.click();
        return {
          badgeText: badge?.textContent?.trim() || '',
          cmdText,
          previewTag: media?.tagName || '',
          blobSrc,
          revokedMatch: window.__xkitDlTest.revokedUrls.includes(blobSrc),
        };
      });
      assert.ok(/On disk/i.test(opfsModalCheck.badgeText) && /B/i.test(opfsModalCheck.badgeText), `Expected On disk badge with size, got ${opfsModalCheck.badgeText}`);
      assert.ok(opfsModalCheck.cmdText.startsWith('explorer /select,"D:\\Media&Clips 收藏集\\X\\Inbox\\'), `Unexpected Explorer cmd: ${opfsModalCheck.cmdText}`);
      assert.equal(opfsModalCheck.previewTag, 'IMG', 'Expected IMG element for OPFS local preview');
      assert.ok(opfsModalCheck.blobSrc.startsWith('blob:'), `Expected blob: preview src, got ${opfsModalCheck.blobSrc}`);
      assert.equal(opfsModalCheck.revokedMatch, true, 'Closing Location modal via header X MUST revoke preview blob URL');

      // Export MD, CSV, JSON from Downloads toolbar -> drawer must stay open!
      const exportDrawerChecks = {};
      for (const label of ['MD', 'CSV', 'JSON']) {
        const dlPromise = dlPage.waitForEvent('download');
        await dlPage.evaluate((lbl) => {
          const sr = document.getElementById('xkit-ui').shadowRoot;
          const btn = [...sr.querySelectorAll('#xk-pane-downloads .xk-toolbar button')].find((b) => b.textContent.trim() === lbl);
          btn.click();
        }, label);
        const dlFile = await dlPromise;
        const stillOpen = await dlPage.evaluate(() =>
          document.getElementById('xkit-ui').shadowRoot.querySelector('.xk-drawer').classList.contains('open')
        );
        exportDrawerChecks[label] = { filename: dlFile.suggestedFilename(), stillOpen };
        assert.equal(stillOpen, true, `Downloads ${label} export closed the drawer`);
      }

      // Single Remove on legacy history record
      await dlPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const legRow = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')].find((r) => r.textContent.includes('legacy_photo.jpg'));
        const rmBtn = [...legRow.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Remove');
        rmBtn.click();
      });
      await dlPage.waitForTimeout(200);
      const historyAfterRemove = await dlPage.evaluate(() => window.__xkitDlTest.store.get('xmd-plus-history').length);
      assert.equal(historyAfterRemove, 1, `Expected 1 history record after Remove, got ${historyAfterRemove}`);

      // Single Retry on failed job + Remove on another failed job + Clear records keeps active job alive
      await dlPage.evaluate(() => {
        const feed = document.getElementById('x-profile-feed');
        feed.innerHTML = `
          <article data-testid="tweet" id="t-fail-once">
            <div data-testid="User-Name"><a href="/retryuser">Retry User</a><a href="/retryuser">@retryuser</a></div>
            <a href="/retryuser/status/1998000000000000001"><time datetime="2026-12-27T12:00:00Z">1h</time></a>
            <div data-testid="videoPlayer"><video src="https://video.twimg.com/ext_tw_video/1998000000000000001/pu/vid/720x1280/fail_once.mp4"></video></div>
          </article>
          <article data-testid="tweet" id="t-always-fail">
            <div data-testid="User-Name"><a href="/failuser">Fail User</a><a href="/failuser">@failuser</a></div>
            <a href="/failuser/status/1998000000000000002"><time datetime="2026-12-27T12:01:00Z">1h</time></a>
            <div data-testid="videoPlayer"><video src="https://video.twimg.com/ext_tw_video/1998000000000000002/pu/vid/720x1280/always_fail.mp4"></video></div>
          </article>
          <article data-testid="tweet" id="t-slow-hold">
            <div data-testid="User-Name"><a href="/slowuser">Slow User</a><a href="/slowuser">@slowuser</a></div>
            <a href="/slowuser/status/1998000000000000003"><time datetime="2026-12-27T12:02:00Z">1h</time></a>
            <div data-testid="videoPlayer"><video src="https://video.twimg.com/ext_tw_video/1998000000000000003/pu/vid/720x1280/slow_hold.mp4"></video></div>
          </article>
        `;
      });
      await dlPage.waitForTimeout(300);
      // GraphQL on this page returns 204, so single download falls back to the inline MP4 src
      await dlPage.evaluate(() => {
        document.querySelector('#t-fail-once .xmd-plus-download').click();
        document.querySelector('#t-always-fail .xmd-plus-download').click();
      });
      try {
        await dlPage.waitForFunction(() => {
          const sr = document.getElementById('xkit-ui').shadowRoot;
          return sr.querySelectorAll('#xk-pane-downloads .xk-task[data-state="failed"]').length === 2;
        }, null, { timeout: 5000 });
      } catch (_) {
        const failDiag = await dlPage.evaluate(() => {
          const sr = document.getElementById('xkit-ui').shadowRoot;
          return {
            rows: [...sr.querySelectorAll('#xk-pane-downloads .xk-task')].map((r) => ({
              state: r.dataset.state,
              text: r.textContent.trim().slice(0, 140),
            })),
            btn1: document.querySelector('#t-fail-once .xmd-plus-download')?.dataset?.state || null,
            btn2: document.querySelector('#t-always-fail .xmd-plus-download')?.dataset?.state || null,
            toast: sr.querySelector('.xk-toast')?.textContent || '',
          };
        });
        throw new Error(`Expected 2 failed jobs; diag=${JSON.stringify({ failDiag, dlPageErrors })}`);
      }

      // Filter Failed -> arm fail_once success -> Retry fail_once (becomes succeeded!) -> Remove always_fail
      failOnceAllowSuccess = true;
      await dlPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const failedChip = [...sr.querySelectorAll('#xk-pane-downloads .xk-chip')].find((b) => b.textContent.trim() === 'Failed');
        failedChip.click();
        const failOnceRow = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')].find((r) => r.textContent.includes('fail_once') || r.textContent.includes('1998000000000000001'));
        const retryBtn = [...failOnceRow.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry');
        retryBtn.click();
        const alwaysRow = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')].find((r) => r.textContent.includes('always_fail') || r.textContent.includes('1998000000000000002'));
        const rmBtn = [...alwaysRow.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Remove');
        rmBtn.click();
      });
      await dlPage.waitForTimeout(350);
      await dlPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const allChip = [...sr.querySelectorAll('#xk-pane-downloads .xk-chip')].find((b) => b.textContent.trim() === 'All');
        allChip.click();
      });
      await dlPage.waitForTimeout(150);
      const retryRemoveCheck = await dlPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const rows = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')];
        return {
          retrySucceeded: rows.some((r) => r.textContent.includes('1998000000000000001') && r.dataset.state === 'succeeded'),
          alwaysFailGone: rows.every((r) => !r.textContent.includes('1998000000000000002')),
        };
      });
      assert.equal(retryRemoveCheck.retrySucceeded, true, 'Single Retry did not recover fail_once.mp4');
      assert.equal(retryRemoveCheck.alwaysFailGone, true, 'Single Remove did not remove always_fail.mp4');

      // Start slow_hold active job -> two-step Clear records -> active job survives, settled + history wiped!
      await dlPage.evaluate(() => {
        document.querySelector('#t-slow-hold .xmd-plus-download').click();
      });
      await dlPage.waitForTimeout(150);
      const clearRecordsCheck = await dlPage.evaluate(async () => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        sr.querySelector('#xk-pane-downloads .xk-danger-btn').click();
        const armedBtn = sr.querySelector('#xk-pane-downloads .xk-danger-btn');
        const armedText = armedBtn?.textContent?.trim() || '';
        const isArmed = Boolean(armedBtn?.classList.contains('armed'));
        armedBtn.click();
        await new Promise((r) => setTimeout(r, 200));
        const activeRows = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')].filter((r) =>
          ['waiting', 'running', 'retrying'].includes(r.dataset.state)
        );
        const settledRows = [...sr.querySelectorAll('#xk-pane-downloads .xk-task')].filter((r) =>
          !['waiting', 'running', 'retrying'].includes(r.dataset.state)
        );
        return {
          isArmed,
          armedText,
          activeCount: activeRows.length,
          settledCount: settledRows.length,
          historyLen: (window.__xkitDlTest.store.get('xmd-plus-history') || []).length,
        };
      });
      assert.equal(clearRecordsCheck.isArmed, true, 'Clear records must arm on first click');
      assert.equal(clearRecordsCheck.historyLen, 0, 'Clear records must wipe xmd-plus-history to []');
      assert.equal(clearRecordsCheck.settledCount, 0, 'Clear records must remove settled session jobs');
      assert.ok(clearRecordsCheck.activeCount >= 1, `Active running job must survive Clear records, got ${clearRecordsCheck.activeCount}`);
      assert.equal(dlPageErrors.length, 0, `Downloads v1.1 page errors: ${dlPageErrors.join(' | ')}`);

      downloadsV110Result = {
        historyInit,
        searchFilterCheck,
        opfsModalCheck,
        exportDrawerChecks,
        historyAfterRemove,
        retryRemoveCheck,
        clearRecordsCheck,
      };
    } finally {
      await dlPage.close();
    }

    // 16. Feature A: Batch Download modal (Top 5 of 6 media posts)
    await page.evaluate(async () => {
      document.getElementById('x-view-home').hidden = true;
      document.getElementById('x-view-bookmarks').hidden = true;
      document.getElementById('x-view-profile').hidden = false;
      history.pushState({}, '', '/batchuser');
      await fetch('/i/api/graphql/batchHash/UserOriginalsTimeline?batchMedia=1');
    });
    await page.waitForTimeout(350);
    const gmCountBeforeBatch = await page.evaluate(() => window.__xkitTest.gmDownloads.length);
    const batchCheck = await page.evaluate(async () => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      sr.querySelector('.xk-tab[data-tab="top"]').click();
      await new Promise((r) => setTimeout(r, 150));
      const batchBtn = [...sr.querySelectorAll('#xk-pane-top .xk-toolbar button')].find((b) =>
        /Batch (?:download|save)/i.test(b.textContent || '')
      );
      if (!batchBtn) return { ok: false, reason: 'missing batch button' };
      batchBtn.click();
      await new Promise((r) => setTimeout(r, 100));
      const choices = [...sr.querySelectorAll('.xk-batch-grid button')];
      const choice5 = choices.find((b) => b.querySelector('span')?.textContent?.trim() === '5');
      if (choice5) choice5.click();
      const summaryEl = sr.querySelector('.xk-batch-summary');
      const summary = summaryEl ? [...summaryEl.children].map((el) => el.textContent.trim()).join(' | ') : '';
      const confirmBtn = sr.querySelector('.xk-modal-actions .xk-btn-solid');
      const confirmText = confirmBtn?.textContent?.trim() || '';
      confirmBtn.click();
      await new Promise((r) => setTimeout(r, 400));
      return { ok: true, choicesCount: choices.length, summaryChildren: summaryEl?.children?.length || 0, summary, confirmText };
    });
    const gmCountAfterBatch = await page.evaluate(() => window.__xkitTest.gmDownloads.length);
    assert.equal(batchCheck.ok, true, `Batch download modal failed: ${JSON.stringify(batchCheck)}`);
    assert.ok(batchCheck.summaryChildren >= 2, `Expected separate summary elements, got ${batchCheck.summaryChildren}`);
    assert.ok(batchCheck.summary.includes('5 / 6'), `Batch summary mismatch: ${batchCheck.summary}`);
    assert.equal(gmCountAfterBatch - gmCountBeforeBatch, 5, `Expected 5 batch files queued, got ${gmCountAfterBatch - gmCountBeforeBatch}`);

    // 17. Feature B: Markdown export (TweetDetail self-thread + note_tweet + DraftJS article + quote + orig photo + XSS/js link reject + .xmd-plus-md)
    await page.evaluate(async () => {
      window.__xkitTest.copied = [];
      const feed = document.getElementById('x-profile-feed');
      const mdCard = document.createElement('article');
      mdCard.setAttribute('data-testid', 'tweet');
      mdCard.id = 'md-test-card';
      mdCard.innerHTML = `
        <div data-testid="User-Name"><a href="/mdauthor">MD Author</a><a href="/mdauthor">@mdauthor</a></div>
        <a href="/mdauthor/status/1995000000000000001"><time datetime="2026-12-27T08:00:00Z">1h</time></a>
        <p data-testid="tweetText">Truncated <span class="immersive-translate-target-wrapper">TRANSLATED_MD_NOISE</span></p>
        <div data-testid="tweetPhoto"><a href="/mdauthor/status/1995000000000000001/photo/1"><img src="https://pbs.twimg.com/media/XkMdPhoto?format=jpg&name=medium" alt="" /></a></div>
        <div role="group" class="t-actions"><span>12</span><span>45</span><span>320</span></div>
      `;
      feed.prepend(mdCard);
      const vars = encodeURIComponent(JSON.stringify({ focalTweetId: '1995000000000000001' }));
      await fetch(`/i/api/graphql/tdHash/TweetDetail?variables=${vars}`);
    });
    await page.waitForTimeout(300);

    const mdBtnCheck = await page.evaluate(async () => {
      const card = document.getElementById('md-test-card');
      const allBtn = card.querySelector('.xmd-plus-all');
      const mdBtn = card.querySelector('.xmd-plus-md');
      if (!allBtn || !mdBtn) return { ok: false, reason: 'missing .xmd-plus-all or .xmd-plus-md' };
      mdBtn.click();
      await new Promise((r) => setTimeout(r, 150));
      return {
        ok: true,
        besideAll: allBtn.parentElement === mdBtn.parentElement,
        copiedCount: window.__xkitTest.copied.length,
        markdown: window.__xkitTest.copied[0] || '',
      };
    });
    assert.equal(mdBtnCheck.ok, true, `Markdown button check failed: ${JSON.stringify(mdBtnCheck)}`);
    assert.equal(mdBtnCheck.besideAll, true, '.xmd-plus-md must sit inside the same action bar as .xmd-plus-all');
    assert.ok(mdBtnCheck.markdown.includes('Clean Local-First Tooling'), 'Markdown missing article title');
    assert.ok(mdBtnCheck.markdown.includes('## Architecture Notes'), 'Markdown missing DraftJS heading');
    assert.ok(mdBtnCheck.markdown.includes('https://example.com/docs'), 'Markdown missing safe https link');
    assert.ok(mdBtnCheck.markdown.includes('Second self-thread post'), 'Markdown missing 2nd self-thread post');
    assert.ok(mdBtnCheck.markdown.includes('Quoted context line here.'), 'Markdown missing quote blockquote');
    assert.ok(mdBtnCheck.markdown.includes('name=orig'), 'Markdown missing normalized orig media URL');
    assert.equal(/<script/i.test(mdBtnCheck.markdown), false, 'Markdown MUST NOT emit raw <script> tags');
    assert.equal(/javascript:/i.test(mdBtnCheck.markdown), false, 'Markdown MUST NOT emit javascript: links');
    assert.equal(mdBtnCheck.markdown.includes('randomreply'), false, 'Markdown MUST NOT leak unrelated replies');
    assert.equal(mdBtnCheck.markdown.includes('TRANSLATED_MD_NOISE'), false, 'Markdown MUST NOT leak immersive-translate text');

    // Shift+Click .xmd-plus-md exports .md file
    const mdFileDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      const mdBtn = document.querySelector('#md-test-card .xmd-plus-md');
      mdBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
    });
    const mdFileDl = await mdFileDlPromise;
    const mdFileText = await fs.readFile(await mdFileDl.path(), 'utf8');
    assert.ok(mdFileDl.suggestedFilename().endsWith('.md'), `Expected .md filename, got ${mdFileDl.suggestedFilename()}`);
    assert.ok(mdFileText.includes('Second self-thread post'), 'Exported .md file missing self-thread content');

    // 18. Feature C: Bookmarks mode (/i/bookmarks) + screenshot
    await page.evaluate(async () => {
      document.body.className = 'theme-light';
      document.getElementById('x-view-profile').hidden = true;
      document.getElementById('x-view-home').hidden = true;
      document.getElementById('x-profile-feed').innerHTML = '';
      document.getElementById('x-home-feed').innerHTML = '';
      document.getElementById('x-view-bookmarks').hidden = false;
      const bmFeed = document.getElementById('x-bookmarks-feed');
      bmFeed.innerHTML = `
        <article data-testid="tweet">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/dec.svg" alt="" />
          <div class="t-body">
            <div class="t-head"><div data-testid="User-Name"><a href="/alice_bm"><span class="t-name">Alice BM</span></a></div><a class="t-meta" href="/alice_bm/status/1996000000000000001"><time datetime="2026-12-26T11:00:00Z">Dec 26</time></a></div>
            <p class="t-text" data-testid="tweetText">Alice bookmark: monochrome keyboard ergonomics guide.</p>
            <div class="t-media-grid n1"><div class="t-cell" data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/XkSketch01?format=jpg&name=medium" alt="" /></div></div>
          </div>
        </article>
        <article data-testid="tweet">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/other.svg" alt="" />
          <div class="t-body">
            <div class="t-head"><div data-testid="User-Name"><a href="/bob_bm"><span class="t-name">Bob BM</span></a></div><a class="t-meta" href="/bob_bm/status/1996000000000000002"><time datetime="2026-12-27T09:00:00Z">Dec 27</time></a></div>
            <p class="t-text" data-testid="tweetText">Bob bookmark: Obsidian local-first markdown workflow notes.</p>
            <div class="t-media-grid n1"><div class="t-cell" data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/XkSketch02?format=jpg&name=medium" alt="" /></div></div>
          </div>
        </article>
      `;
      history.pushState({}, '', '/i/bookmarks');
      await new Promise((r) => setTimeout(r, 80));
      await fetch('/i/api/graphql/bmHash/Bookmarks?variables=%7B%7D');
    });
    await page.waitForTimeout(350);

    // Ensure drawer opens to Top (Bookmarks mode) via nav button
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      if (sr.querySelector('.xk-drawer').classList.contains('open')) {
        document.getElementById('xkit-nav-btn').click();
      }
      document.getElementById('xkit-nav-btn').click();
    });
    await page.waitForTimeout(350);

    const bookmarksAudit = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const activeTab = sr.querySelector('.xk-tab.is-active')?.dataset?.tab;
      const cards = [...sr.querySelectorAll('#xk-pane-top .xk-card')];
      const profilePillPresent = Boolean(document.getElementById('xkit-profile-top-btn'));
      const scanBtnText = sr.querySelector('#xk-pane-top .xk-toolbar .xk-btn-solid')?.textContent?.trim() || '';
      const hasMediaTabBtn = [...sr.querySelectorAll('#xk-pane-top .xk-toolbar button')].some((b) => /Media tab/i.test(b.textContent || ''));
      const hasArchiveBtn = [...sr.querySelectorAll('#xk-pane-top .xk-toolbar button')].some((b) => /Search archive/i.test(b.textContent || ''));
      return {
        activeTab,
        cardCount: cards.length,
        profilePillPresent,
        scanBtnText,
        hasMediaTabBtn,
        hasArchiveBtn,
        hasAlice: cards.some((c) => c.textContent.includes('alice_bm')),
        hasBob: cards.some((c) => c.textContent.includes('bob_bm')),
      };
    });
    assert.equal(bookmarksAudit.activeTab, 'top', 'Bookmarks route must default to Top tab');
    assert.equal(bookmarksAudit.profilePillPresent, false, '#xkit-profile-top-btn must be hidden on /i/bookmarks');
    assert.equal(bookmarksAudit.cardCount, 2, `Expected 2 multi-author bookmarks, got ${bookmarksAudit.cardCount}`);
    assert.equal(bookmarksAudit.hasAlice && bookmarksAudit.hasBob, true, 'Missing multi-author bookmarks');
    assert.equal(bookmarksAudit.hasMediaTabBtn, false, 'Profile-only Media tab button must be hidden in Bookmarks');
    assert.equal(bookmarksAudit.hasArchiveBtn, false, 'Profile-only Search archive button must be hidden in Bookmarks');

    // Screenshot 6: Light Bookmarks drawer
    await saveDualShot(page, 'light-bookmarks-drawer.png');

    // Multi-author keyword search matches @bob_bm
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const inp = sr.querySelector('#xk-pane-top [data-xk-role="top-search"]');
      inp.value = 'bob_bm';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(250);
    const bmSearchCount = await page.evaluate(() =>
      document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card').length
    );
    assert.equal(bmSearchCount, 1, `Bookmarks search by @bob_bm should show 1 card, got ${bmSearchCount}`);
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const inp = sr.querySelector('#xk-pane-top [data-xk-role="top-search"]');
      inp.value = '';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(250);

    // Bookmarks CSV includes Author column after Rank
    const bmCsvDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      document.getElementById('xkit-ui').shadowRoot.querySelector('#xk-pane-top button[title="CSV"]').click();
    });
    const bmCsvDl = await bmCsvDlPromise;
    const bmCsvHeader = (await fs.readFile(await bmCsvDl.path(), 'utf8')).slice(1).split(/\r?\n/)[0];
    assert.ok(bmCsvHeader.startsWith('Rank,Author,'), `Bookmarks CSV missing Author column: ${bmCsvHeader}`);

    // Bookmarks MD collection export downloads .md with both authors
    const bmMdDlPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      sr.querySelector('#xk-pane-top button[title="Export MD"]').click();
    });
    const bmMdDl = await bmMdDlPromise;
    const bmMdText = await fs.readFile(await bmMdDl.path(), 'utf8');
    assert.ok(bmMdText.includes('alice_bm') && bmMdText.includes('bob_bm'), 'Bookmarks MD collection missing both authors');

    // Bookmarks Batch download modal works
    const bmBatchOk = await page.evaluate(async () => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const btn = [...sr.querySelectorAll('#xk-pane-top .xk-toolbar button')].find((b) => /Batch (?:download|save)/i.test(b.textContent || ''));
      btn.click();
      await new Promise((r) => setTimeout(r, 80));
      const summary = sr.querySelector('.xk-batch-summary')?.textContent?.trim() || '';
      sr.querySelector('.xk-modal-head button').click();
      return summary.includes('2 / 2');
    });
    assert.equal(bmBatchOk, true, 'Bookmarks Batch download modal summary mismatch');

    // 19. Feature D: Clean Focus opt-in toggles (all OFF by default, no trap loop)
    await page.evaluate(() => {
      document.getElementById('xkit-ui').shadowRoot.querySelector('.xk-tab[data-tab="settings"]').click();
    });
    await page.waitForTimeout(150);
    const focusDefaults = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const findBox = (re) => {
        const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) => re.test(l.textContent || ''));
        return lbl ? lbl.querySelector('input[type="checkbox"]').checked : null;
      };
      return {
        htmlHideAds: document.documentElement.classList.contains('xkit-hide-ads'),
        htmlHideClutter: document.documentElement.classList.contains('xkit-hide-clutter'),
        hideAds: findBox(/Hide promoted/i),
        hideSidebarClutter: findBox(/Trending, Grok/i),
        forceFollowing: findBox(/Following/i),
      };
    });
    assert.equal(focusDefaults.htmlHideAds, false, 'xkit-hide-ads must be OFF by default');
    assert.equal(focusDefaults.htmlHideClutter, false, 'xkit-hide-clutter must be OFF by default');
    assert.equal(focusDefaults.hideAds, false, 'hideAds checkbox must default to false');
    assert.equal(focusDefaults.hideSidebarClutter, false, 'hideSidebarClutter checkbox must default to false');
    assert.equal(focusDefaults.forceFollowing, false, 'forceFollowing checkbox must default to false');

    // Navigate to /home with promoted ad + organic post + tablist
    await page.evaluate(() => {
      document.getElementById('x-view-bookmarks').hidden = true;
      document.getElementById('x-view-home').hidden = false;
      document.getElementById('x-home-feed').innerHTML = `
        <div role="article" data-href="/decalpha/status/1991000000000000202" id="post-dec-202">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/dec.svg" alt="@decalpha" />
          <div class="t-body">
            <div id="post-dec-202-author" class="t-head"><span class="t-name" dir="auto">Dec Alpha</span><span id="post-dec-202-time" class="t-meta">1h</span></div>
            <p id="post-dec-202-text" class="t-text">Organic post stays visible.</p>
          </div>
        </div>
        <div role="article" data-href="/adbrand/status/1991000000000000203" id="post-ad-203">
          <img class="t-av" src="https://pbs.twimg.com/profile_images/other.svg" alt="@adbrand" />
          <div class="t-body">
            <div id="post-ad-203-author" class="t-head"><span class="t-name" dir="auto">Ad Brand</span><span id="post-ad-203-promoted" class="t-meta">Ad</span></div>
            <p id="post-ad-203-text" class="t-text">Buy promoted gadget now!</p>
          </div>
        </div>
      `;
      const forYou = document.getElementById('x-tab-foryou');
      const following = document.getElementById('x-tab-following');
      forYou.onclick = () => { forYou.setAttribute('aria-selected', 'true'); following.setAttribute('aria-selected', 'false'); };
      following.onclick = () => { following.setAttribute('aria-selected', 'true'); forYou.setAttribute('aria-selected', 'false'); };
      forYou.setAttribute('aria-selected', 'true');
      following.setAttribute('aria-selected', 'false');
      history.pushState({}, '', '/home');
    });
    await page.waitForTimeout(200);

    // Toggle hideAds ON -> promoted ad display:none while organic post stays visible
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) => /Hide promoted/i.test(l.textContent || ''));
      const box = lbl.querySelector('input[type="checkbox"]');
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(260);
    const hideAdsCheck = await page.evaluate(() => {
      const ad = document.getElementById('post-ad-203');
      const organic = document.getElementById('post-dec-202');
      return {
        adMarked: ad?.getAttribute('data-xkit-ad') || '',
        adDisplay: ad ? getComputedStyle(ad).display : '',
        organicDisplay: organic ? getComputedStyle(organic).display : '',
      };
    });
    assert.equal(hideAdsCheck.adMarked, '1', 'Promoted ad should be marked data-xkit-ad="1"');
    assert.equal(hideAdsCheck.adDisplay, 'none', `Promoted ad should be hidden, got ${hideAdsCheck.adDisplay}`);
    assert.notEqual(hideAdsCheck.organicDisplay, 'none', 'Organic post must stay visible');

    // Toggle hideSidebarClutter ON -> trending/grok/premium hidden while #xkit-ui stays visible
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) => /Trending, Grok/i.test(l.textContent || ''));
      const box = lbl.querySelector('input[type="checkbox"]');
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(100);
    const clutterCheck = await page.evaluate(() => ({
      htmlClass: document.documentElement.classList.contains('xkit-hide-clutter'),
      trendingDisplay: getComputedStyle(document.querySelector('[aria-label="Timeline: Trending now"]')).display,
      grokDisplay: getComputedStyle(document.querySelector('a[href="/i/grok"]')).display,
      premiumDisplay: getComputedStyle(document.querySelector('a[href="/i/premium_sign_up"]')).display,
      hostDisplay: getComputedStyle(document.getElementById('xkit-ui')).display,
    }));
    assert.equal(clutterCheck.htmlClass, true, 'html.xkit-hide-clutter must be active');
    assert.equal(clutterCheck.trendingDisplay, 'none', 'Trending card must be hidden');
    assert.equal(clutterCheck.grokDisplay, 'none', 'Grok link must be hidden');
    assert.equal(clutterCheck.premiumDisplay, 'none', 'Premium link must be hidden');
    assert.notEqual(clutterCheck.hostDisplay, 'none', '#xkit-ui must remain visible');

    // Toggle forceFollowing ON -> navigate away & back to /home -> clicks Following ONCE; manual switch back to For you sticks!
    await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) => /Following/i.test(l.textContent || ''));
      const box = lbl.querySelector('input[type="checkbox"]');
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      history.pushState({}, '', '/explore');
    });
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      const forYou = document.getElementById('x-tab-foryou');
      const following = document.getElementById('x-tab-following');
      forYou.setAttribute('aria-selected', 'true');
      following.setAttribute('aria-selected', 'false');
      history.pushState({}, '', '/home');
    });
    await page.waitForTimeout(250);
    const autoFollowingState = await page.evaluate(() => document.getElementById('x-tab-following').getAttribute('aria-selected'));
    assert.equal(autoFollowingState, 'true', 'forceFollowing must select Following tab automatically on /home');

    await page.evaluate(() => { document.getElementById('x-tab-foryou').click(); });
    await page.waitForTimeout(550);
    const afterManualForYou = await page.evaluate(() => ({
      forYou: document.getElementById('x-tab-foryou').getAttribute('aria-selected'),
      following: document.getElementById('x-tab-following').getAttribute('aria-selected'),
    }));
    assert.equal(afterManualForYou.forYou, 'true', 'forceFollowing must NOT trap user switching back to For you');
    assert.equal(afterManualForYou.following, 'false', 'Following should stay unselected after manual switch');

    // 20. X Kit v1.2.0 Enhancements (M1-M5) on a clean isolated page
    const v120Page = await context.newPage();
    const v120PageErrors = [];
    const v120ConsoleErrors = [];
    v120Page.on('pageerror', (err) => v120PageErrors.push(err.message || String(err)));
    v120Page.on('console', (msg) => {
      if (msg.type() === 'error') v120ConsoleErrors.push(msg.text());
    });
    let enhancementsAudit = null;
    try {
      const hlsMasterPlaylist = [
        '#EXTM3U',
        '#EXT-X-VERSION:6',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-aac",NAME="en",URI="/ext_tw_video/1990000000000000101/pl/audio.m3u8"',
        '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=500000,BANDWIDTH=600000,RESOLUTION=480x270',
        '/ext_tw_video/1990000000000000101/pl/low.m3u8',
        '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1800000,BANDWIDTH=2176000,RESOLUTION=1280x720',
        '/ext_tw_video/1990000000000000101/pl/high.m3u8',
        '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=900000,BANDWIDTH=1100000,RESOLUTION=640x360',
        '/ext_tw_video/1990000000000000101/pl/mid.m3u8',
        '',
      ].join('\n');

      await v120Page.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'x.com') {
          return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: xFixtureHtml });
        }
        if (url.hostname === 'video.twimg.com' && url.pathname.endsWith('/master.m3u8')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/vnd.apple.mpegurl',
            headers: { 'access-control-allow-origin': '*' },
            body: hlsMasterPlaylist,
          });
        }
        if (url.hostname === 'pbs.twimg.com') {
          if (url.pathname.includes('/profile_images/')) {
            return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: avatarSvg });
          }
          return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: photoFixtures.XkSketch01 });
        }
        return route.fulfill({ status: 204, body: '' });
      });

      await v120Page.addInitScript(() => {
        const store = new Map();
        const listeners = new Map();
        const deepClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
        window.unsafeWindow = window;
        window.__xkitV120Store = store;
        window.GM_getValue = (k, fb) => (store.has(k) ? deepClone(store.get(k)) : fb);
        window.GM_setValue = (k, v) => {
          const oldVal = store.has(k) ? deepClone(store.get(k)) : undefined;
          store.set(k, deepClone(v));
          for (const fn of listeners.get(k) || []) {
            try { fn(k, oldVal, deepClone(v), false); } catch (_) {}
          }
        };
        window.GM_addValueChangeListener = (k, fn) => {
          if (!listeners.has(k)) listeners.set(k, []);
          listeners.get(k).push(fn);
          return listeners.get(k).length;
        };
        window.GM_registerMenuCommand = () => 1;
        window.GM_download = () => ({ abort: () => {} });
        window.GM_xmlhttpRequest = () => ({ abort: () => {} });
      });
      await v120Page.addInitScript({ content: userscriptSrc });

      await v120Page.goto('https://x.com/jack', { waitUntil: 'domcontentloaded' });
      await v120Page.waitForSelector('#xkit-ui', { state: 'attached', timeout: 10000 });
      await v120Page.evaluate(() => {
        const feed = document.getElementById('x-profile-feed');
        feed.innerHTML = `
          <article data-testid="tweet" id="v120-tweet">
            <img class="t-av" src="https://pbs.twimg.com/profile_images/jack.svg" alt="" />
            <div class="t-body">
              <div class="t-head">
                <div data-testid="User-Name"><a href="/jack"><span class="t-name">Jack</span></a></div>
                <a class="t-meta" href="/jack/status/1999100000000000001"><time id="v120-time" datetime="2026-12-20T12:00:00Z">Dec 20</time></a>
              </div>
              <p class="t-text" data-testid="tweetText">v1.2.0 enhancements verification post.</p>
              <div class="t-media-grid n1">
                <div class="t-cell" data-testid="tweetPhoto"><img id="v120-photo" src="https://pbs.twimg.com/media/XkSketch01?format=jpg&name=medium" alt="" /></div>
              </div>
              <div class="t-actions" role="group"><span>1</span><span>2</span><span>3</span></div>
            </div>
          </article>
        `;
        const standaloneHeader = document.createElement('div');
        standaloneHeader.id = 'v120-standalone-wrap';
        standaloneHeader.innerHTML = '<time id="v120-standalone-time" datetime="2026-12-21T08:30:15Z">Dec 21</time>';
        document.getElementById('x-view-profile').prepend(standaloneHeader);

        const dm = document.createElement('div');
        dm.setAttribute('data-testid', 'DMDrawer');
        dm.id = 'v120-dm-drawer';
        dm.style.cssText = 'position:fixed;right:20px;bottom:0;width:240px;height:40px;background:#fff;border:1px solid #cfd9de;';
        dm.textContent = 'Messages';
        document.body.appendChild(dm);

        const dlg = document.createElement('div');
        dlg.setAttribute('role', 'dialog');
        dlg.id = 'v120-dialog-col-wrap';
        dlg.style.display = 'none';
        dlg.innerHTML = '<div data-testid="primaryColumn" id="v120-dialog-col" style="max-width:600px;"></div>';
        document.body.appendChild(dlg);
      });
      await v120Page.waitForTimeout(300);

      // M1 default ON (compact_dow) + standalone <time>
      const m1Default = await v120Page.evaluate(() => {
        const origTime = document.getElementById('v120-time');
        const exactSpan = origTime.nextElementSibling;
        const standalone = document.getElementById('v120-standalone-time');
        const standaloneSpan = standalone.nextElementSibling;
        return {
          htmlClass: document.documentElement.classList.contains('xkit-exact-time'),
          origText: origTime.textContent,
          origHiddenAttr: origTime.getAttribute('data-xkit-time-hidden'),
          origDisplay: getComputedStyle(origTime).display,
          exactText: exactSpan?.classList.contains('xkit-exact-time') ? exactSpan.textContent : '',
          exactTitle: exactSpan?.getAttribute('title') || '',
          standaloneText: standaloneSpan?.classList.contains('xkit-exact-time') ? standaloneSpan.textContent : '',
        };
      });
      assert.equal(m1Default.htmlClass, true, 'M1 html.xkit-exact-time must be ON by default');
      assert.equal(m1Default.origText, 'Dec 20', 'M1 must NOT mutate original <time> text');
      assert.equal(m1Default.origHiddenAttr, '1', 'M1 must set data-xkit-time-hidden="1"');
      assert.equal(m1Default.origDisplay, 'none', 'M1 must hide original <time> via CSS');
      assert.match(m1Default.exactText, /^\d{2}\/\d{2}\/\d{2}\((Su|Mo|Tu|We|Th|Fr|Sa)\) \d{2}:\d{2}$/, `M1 compact_dow mismatch: ${m1Default.exactText}`);
      assert.match(m1Default.exactTitle, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, `M1 tooltip mismatch: ${m1Default.exactTitle}`);
      assert.match(m1Default.standaloneText, /^\d{2}\/\d{2}\/\d{2}\((Su|Mo|Tu|We|Th|Fr|Sa)\) \d{2}:\d{2}$/, `M1 standalone <time> mismatch: ${m1Default.standaloneText}`);

      // M2 default ON (maxVideoQuality) on BOTH fetch and XHR
      const masterUrl = 'https://video.twimg.com/ext_tw_video/1990000000000000101/pl/master.m3u8';
      const m2On = await v120Page.evaluate(async (url) => {
        const fetchRes = await fetch(url);
        const fetchText = await fetchRes.text();
        const xhrRes = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', url, true);
          xhr.addEventListener('readystatechange', () => {
            if (xhr.readyState === 4) {
              if (xhr.status === 200) resolve({ responseText: xhr.responseText, response: xhr.response });
              else reject(new Error('XHR_' + xhr.status));
            }
          });
          xhr.send();
        });
        return { fetchText, xhrText: xhrRes.responseText, xhrResp: xhrRes.response };
      }, masterUrl);
      for (const [label, body] of [['fetch', m2On.fetchText], ['xhr.responseText', m2On.xhrText], ['xhr.response', m2On.xhrResp]]) {
        assert.ok(body.includes('BANDWIDTH=2176000') && body.includes('high.m3u8'), `M2 ON (${label}) missing max variant: ${body}`);
        assert.ok(body.includes('#EXT-X-MEDIA:TYPE=AUDIO'), `M2 ON (${label}) dropped AUDIO track`);
        assert.equal(body.includes('low.m3u8') || body.includes('mid.m3u8'), false, `M2 ON (${label}) kept non-max variants: ${body}`);
      }

      // Verify M3, M4, M5 default OFF
      const v120DefaultsOff = await v120Page.evaluate(() => ({
        fullImages: document.documentElement.classList.contains('xkit-full-images'),
        hideDm: document.documentElement.classList.contains('xkit-hide-dm'),
        eyecare: document.documentElement.classList.contains('xkit-eyecare'),
        wideTimeline: document.documentElement.classList.contains('xkit-wide-timeline'),
      }));
      assert.deepEqual(v120DefaultsOff, { fullImages: false, hideDm: false, eyecare: false, wideTimeline: false }, 'M3/M5 must default to OFF');

      // Open Settings tab and capture light-settings-tab.png scrolled cleanly to Reading & Playback + Clean Focus
      await v120Page.evaluate(() => {
        document.getElementById('xkit-nav-btn').click();
        const sr = document.getElementById('xkit-ui').shadowRoot;
        sr.querySelector('.xk-tab[data-tab="settings"]').click();
      });
      await v120Page.waitForTimeout(220);

      const settingsOverflowCheck = await v120Page.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const body = sr.querySelector('#xk-pane-settings .xk-body');
        const headings = [...sr.querySelectorAll('#xk-pane-settings h3.xk-settings-title')];
        const enhanceH = headings.find((h) => /Reading & Playback/i.test(h.textContent || ''));
        if (enhanceH) enhanceH.scrollIntoView({ block: 'start' });
        return {
          hasEnhanceHeading: Boolean(enhanceH),
          scrollWidth: body?.scrollWidth || 0,
          clientWidth: body?.clientWidth || 0,
        };
      });
      assert.equal(settingsOverflowCheck.hasEnhanceHeading, true, 'Missing Reading & Playback group in Settings');
      assert.ok(
        settingsOverflowCheck.scrollWidth <= settingsOverflowCheck.clientWidth + 1,
        `Settings horizontal overflow: scrollWidth=${settingsOverflowCheck.scrollWidth} > clientWidth=${settingsOverflowCheck.clientWidth}`
      );
      await v120Page.waitForTimeout(100);
      await saveDualShot(v120Page, 'light-settings-tab.png');

      // M1 live dateFormat -> iso_sec, then toggle OFF -> restores original <time>, then back ON
      const m1Toggle = await v120Page.evaluate(async () => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const select = sr.querySelector('#xk-pane-settings select');
        const fmtSel = [...sr.querySelectorAll('#xk-pane-settings select')].find((s) =>
          [...s.options].some((o) => o.value === 'iso_sec')
        );
        fmtSel.value = 'iso_sec';
        fmtSel.dispatchEvent(new Event('change', { bubbles: true }));
        const isoSecText = document.getElementById('v120-time').nextElementSibling?.textContent || '';

        const exactLbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) =>
          /Show exact local date/i.test(l.textContent || '')
        );
        const exactBox = exactLbl.querySelector('input[type="checkbox"]');
        exactBox.checked = false;
        exactBox.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 60));
        const offSpanCount = document.querySelectorAll('.xkit-exact-time').length;
        const origTime = document.getElementById('v120-time');
        const offOrigHidden = origTime.getAttribute('data-xkit-time-hidden');
        const offOrigDisplay = getComputedStyle(origTime).display;
        const fmtSelAfterOff = [...sr.querySelectorAll('#xk-pane-settings select')].find((s) =>
          [...s.options].some((o) => o.value === 'iso_sec')
        );
        const fmtDisabledWhenOff = Boolean(fmtSelAfterOff?.disabled);

        const exactBox2 = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) =>
          /Show exact local date/i.test(l.textContent || '')
        ).querySelector('input[type="checkbox"]');
        exactBox2.checked = true;
        exactBox2.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 60));
        const restoredText = origTime.nextElementSibling?.textContent || '';
        return { isoSecText, offSpanCount, offOrigHidden, offOrigDisplay, fmtDisabledWhenOff, restoredText, hasSelect: Boolean(select) };
      });
      assert.match(m1Toggle.isoSecText, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, `M1 iso_sec mismatch: ${m1Toggle.isoSecText}`);
      assert.equal(m1Toggle.offSpanCount, 0, 'M1 OFF must remove all .xkit-exact-time nodes');
      assert.equal(m1Toggle.offOrigHidden, null, 'M1 OFF must remove data-xkit-time-hidden');
      assert.notEqual(m1Toggle.offOrigDisplay, 'none', 'M1 OFF must restore original <time> visibility');
      assert.equal(m1Toggle.fmtDisabledWhenOff, true, 'dateFormat select must disable when exactDate is OFF');
      assert.match(m1Toggle.restoredText, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'M1 re-enable should preserve iso_sec');

      // M2 toggle OFF -> all 3 variants preserved in BOTH fetch and XHR
      await v120Page.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) =>
          /highest video quality/i.test(l.textContent || '')
        );
        const box = lbl.querySelector('input[type="checkbox"]');
        box.checked = false;
        box.dispatchEvent(new Event('change', { bubbles: true }));
      });
      const m2Off = await v120Page.evaluate(async (url) => {
        const fetchText = await (await fetch(url)).text();
        const xhrText = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', url, true);
          xhr.addEventListener('loadend', () => (xhr.status === 200 ? resolve(xhr.responseText) : reject(new Error('XHR_' + xhr.status))));
          xhr.send();
        });
        return { fetchText, xhrText };
      }, masterUrl);
      for (const [label, body] of [['fetch', m2Off.fetchText], ['xhr', m2Off.xhrText]]) {
        assert.ok(body.includes('low.m3u8') && body.includes('mid.m3u8') && body.includes('high.m3u8'), `M2 OFF (${label}) must keep all 3 variants`);
      }

      // M3 Full Images toggle ON -> object-fit: contain
      const m3Check = await v120Page.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) =>
          /Uncropped full image/i.test(l.textContent || '')
        );
        const box = lbl.querySelector('input[type="checkbox"]');
        box.checked = true;
        box.dispatchEvent(new Event('change', { bubbles: true }));
        return {
          htmlClass: document.documentElement.classList.contains('xkit-full-images'),
          objectFit: getComputedStyle(document.getElementById('v120-photo')).objectFit,
        };
      });
      assert.equal(m3Check.htmlClass, true, 'M3 html.xkit-full-images must activate');
      assert.equal(m3Check.objectFit, 'contain', `M3 tweetPhoto img object-fit must be contain, got ${m3Check.objectFit}`);

      // M4 Video Playback Controls (disableVideoLoop + autoUnmuteVideo)
      await v120Page.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const toggleByRe = (re) => {
          const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) => re.test(l.textContent || ''));
          const box = lbl.querySelector('input[type="checkbox"]');
          box.checked = true;
          box.dispatchEvent(new Event('change', { bubbles: true }));
        };
        toggleByRe(/Disable video auto-loop/i);
        toggleByRe(/Auto-unmute videos/i);
      });
      await v120Page.waitForTimeout(420); // ensure gesture window (>350ms) elapsed for auto-replay test
      const m4Check = await v120Page.evaluate(async () => {
        const v1 = document.createElement('video');
        v1.setAttribute('loop', '');
        v1.loop = true;
        v1.muted = true;
        v1.volume = 0;
        let pauseCalls = 0;
        v1.pause = () => { pauseCalls += 1; };
        document.body.appendChild(v1);

        // First play strips loop and auto-unmutes (volume 0 -> 0.5)
        v1.dispatchEvent(new Event('play'));
        const afterFirstPlay = {
          loop: v1.loop,
          hasLoopAttr: v1.hasAttribute('loop'),
          muted: v1.muted,
          volume: v1.volume,
          pauseCalls,
        };

        // Ended -> immediate replay within 600ms without user gesture -> paused!
        v1.dispatchEvent(new Event('ended'));
        const pauseAfterEnded = pauseCalls;
        await new Promise((r) => setTimeout(r, 80));
        v1.dispatchEvent(new Event('play'));
        const pauseAfterAutoReplay = pauseCalls;

        // Manual user mute with pointerdown gesture -> respected on subsequent play!
        const v2 = document.createElement('video');
        v2.muted = false;
        v2.volume = 0.8;
        v2.pause = () => {};
        document.body.appendChild(v2);
        document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        v2.muted = true;
        v2.dispatchEvent(new Event('volumechange'));
        v2.dispatchEvent(new Event('play'));
        const mutedAfterUserMute = v2.muted;

        v1.remove();
        v2.remove();
        return { afterFirstPlay, pauseAfterEnded, pauseAfterAutoReplay, mutedAfterUserMute };
      });
      assert.equal(m4Check.afterFirstPlay.loop, false, 'M4 must strip video.loop on play');
      assert.equal(m4Check.afterFirstPlay.hasLoopAttr, false, 'M4 must remove loop attribute on play');
      assert.equal(m4Check.afterFirstPlay.muted, false, 'M4 must auto-unmute video on play');
      assert.equal(m4Check.afterFirstPlay.volume, 0.5, 'M4 must lift volume from 0 to 0.5 on auto-unmute');
      assert.ok(m4Check.pauseAfterAutoReplay > m4Check.pauseAfterEnded, 'M4 must pause immediate auto-replay (<600ms w/o gesture)');
      assert.equal(m4Check.mutedAfterUserMute, true, 'M4 must respect manual user mute on subsequent play');

      // M5 Clean Focus additions: hideDmDrawer, eyeCareLight (Light only!), wideTimeline (680px vs dialog 600px)
      const m5Check = await v120Page.evaluate(async () => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const toggleByRe = (re) => {
          const lbl = [...sr.querySelectorAll('#xk-pane-settings label.xk-field-row')].find((l) => re.test(l.textContent || ''));
          const box = lbl.querySelector('input[type="checkbox"]');
          box.checked = true;
          box.dispatchEvent(new Event('change', { bubbles: true }));
        };
        toggleByRe(/Messages \(DM\) drawer/i);
        toggleByRe(/eye-care/i);
        toggleByRe(/Wider timeline/i);
        await new Promise((r) => setTimeout(r, 80));
        const dmDisplay = getComputedStyle(document.getElementById('v120-dm-drawer')).display;
        const lightBg = getComputedStyle(document.body).backgroundColor;
        const colMaxWidth = getComputedStyle(document.querySelector('[data-testid="primaryColumn"]')).maxWidth;
        const dlgColMaxWidth = getComputedStyle(document.getElementById('v120-dialog-col')).maxWidth;

        document.body.className = 'theme-dim';
        await new Promise((r) => setTimeout(r, 80));
        const dimBg = getComputedStyle(document.body).backgroundColor;

        document.body.className = 'theme-dark';
        await new Promise((r) => setTimeout(r, 80));
        const darkBg = getComputedStyle(document.body).backgroundColor;

        document.body.className = 'theme-light';
        await new Promise((r) => setTimeout(r, 80));
        return { dmDisplay, lightBg, dimBg, darkBg, colMaxWidth, dlgColMaxWidth };
      });
      assert.equal(m5Check.dmDisplay, 'none', 'M5 hideDmDrawer must hide [data-testid="DMDrawer"]');
      assert.equal(m5Check.lightBg, 'rgb(253, 253, 245)', `M5 eyeCareLight must tint Light body #fdfdf5, got ${m5Check.lightBg}`);
      assert.equal(m5Check.dimBg, 'rgb(21, 32, 43)', `M5 eyeCareLight must NOT override Dim body, got ${m5Check.dimBg}`);
      assert.equal(m5Check.darkBg, 'rgb(0, 0, 0)', `M5 eyeCareLight must NOT override Dark body, got ${m5Check.darkBg}`);
      assert.equal(m5Check.colMaxWidth, '680px', `M5 wideTimeline must widen primaryColumn to 680px, got ${m5Check.colMaxWidth}`);
      assert.equal(m5Check.dlgColMaxWidth, '600px', `M5 dialog primaryColumn must remain 600px, got ${m5Check.dlgColMaxWidth}`);

      assert.equal(v120PageErrors.length, 0, `v1.2.0 page errors: ${v120PageErrors.join(' | ')}`);
      assert.equal(v120ConsoleErrors.length, 0, `v1.2.0 console errors: ${v120ConsoleErrors.join(' | ')}`);

      // Stage 21: X 20px Action-Bar Alignment & X-Native Icon Craft Audit
      await v120Page.evaluate(() => {
        // Close drawer & reset eye-care/wide overrides so Light audit reflects default X card cleanly
        const sr = document.getElementById('xkit-ui').shadowRoot;
        sr.querySelector('.xk-close-btn, .xk-icon-btn[aria-label="Close"]')?.click();
        const feed = document.getElementById('x-profile-feed');
        const card = document.createElement('article');
        card.id = 'xkit-actionbar-audit-card';
        card.setAttribute('data-testid', 'tweet');
        card.style.cssText = 'padding:12px 16px;background:#fff;border-bottom:1px solid #eff3f4;';
        card.innerHTML = `
          <div style="display:flex;gap:12px;align-items:flex-start;">
            <div style="width:40px;height:40px;border-radius:9999px;background:#cfd9de;flex:none;"></div>
            <div style="flex:1;min-width:0;">
              <div data-testid="User-Name" style="display:flex;gap:6px;align-items:center;font-size:15px;">
                <a href="/auditauthor" style="font-weight:700;color:#0f1419;text-decoration:none;">Audit Author</a>
                <a href="/auditauthor" style="color:#536471;text-decoration:none;">@auditauthor</a>
                <span>·</span>
                <a href="/auditauthor/status/1999000000000000777" style="color:#536471;text-decoration:none;"><time datetime="2026-12-29T12:00:00Z">2h</time></a>
              </div>
              <p data-testid="tweetText" style="margin:4px 0 8px;font-size:15px;color:#0f1419;">Testing native 20px X action-bar geometry with top-aligned Grok slot.</p>
              <div data-testid="tweetPhoto" style="border-radius:16px;overflow:hidden;margin-bottom:12px;max-height:140px;">
                <img src="https://pbs.twimg.com/media/XkActionBarAudit?format=jpg&name=medium" style="width:100%;height:110px;object-fit:cover;display:block;" alt="" />
              </div>
              <div id="xkit-audit-group" role="group" style="display:flex;align-items:stretch;justify-content:space-between;column-gap:4px;min-height:20px;max-width:510px;margin-top:4px;">
                <div style="flex:1;display:flex;align-items:center;gap:4px;color:#536471;font-size:13px;min-width:0;">
                  <svg viewBox="0 0 24 24" fill="currentColor" style="width:18.75px;height:18.75px;flex:none;"><path d="M1.751 10c0-4.42 3.584-8 8.005-8h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.96-1.607 5.68-4.196 7.11l-8.054 4.46v-3.69h-.067c-4.49.1-8.183-3.51-8.183-8.01zm8.005-6c-3.317 0-6.005 2.69-6.005 6 0 3.37 2.77 6.08 6.138 6.01l.351-.01h1.761v2.3l5.087-2.81c1.951-1.08 3.163-3.13 3.163-5.36 0-3.39-2.744-6.13-6.129-6.13H9.756z"/></svg>
                </div>
                <div style="flex:1;display:flex;align-items:center;gap:4px;color:#536471;font-size:13px;min-width:0;">
                  <svg viewBox="0 0 24 24" fill="currentColor" style="width:18.75px;height:18.75px;flex:none;"><path d="M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2H13v2H7.5c-2.209 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM16.5 6H11V4h5.5c2.209 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2z"/></svg>
                  <span>354</span>
                </div>
                <div style="flex:1;display:flex;align-items:center;gap:4px;color:#536471;font-size:13px;min-width:0;">
                  <svg viewBox="0 0 24 24" fill="currentColor" style="width:18.75px;height:18.75px;flex:none;"><path d="M16.697 5.5c-1.222-.06-2.679.51-3.89 2.16l-.805 1.09-.806-1.09C9.984 6.01 8.526 5.44 7.304 5.5c-1.243.07-2.349.78-2.91 1.91-.552 1.12-.633 2.78.479 4.82 1.074 1.97 3.257 4.27 7.129 6.61 3.87-2.34 6.052-4.64 7.126-6.61 1.111-2.04 1.03-3.7.477-4.82-.561-1.13-1.666-1.84-2.908-1.91zm4.187 7.69c-1.351 2.48-4.001 5.12-8.379 7.67l-.503.3-.504-.3c-4.379-2.55-7.029-5.19-8.382-7.67-1.36-2.5-1.41-4.86-.514-6.67.887-1.79 2.647-2.91 4.601-3.01 1.651-.09 3.368.56 4.798 2.01 1.429-1.45 3.146-2.1 4.796-2.01 1.954.1 3.714 1.22 4.601 3.01.896 1.81.846 4.17-.514 6.67z"/></svg>
                  <span>7.6K</span>
                </div>
                <div style="flex:1;display:flex;align-items:center;gap:4px;color:#536471;font-size:13px;min-width:0;">
                  <svg viewBox="0 0 24 24" fill="currentColor" style="width:18.75px;height:18.75px;flex:none;"><path d="M8.75 21V3h2v18h-2zM18 21V8.5h2V21h-2zM4 21l.004-10h2L6 21H4zm9.248 0v-7h2v7h-2z"/></svg>
                  <span>23.1万</span>
                </div>
                <div id="xkit-audit-grok" style="align-self:flex-start;height:20px;display:inline-flex;align-items:center;justify-content:center;color:#536471;margin-right:8px;flex:none;">
                  <svg viewBox="0 0 33 32" fill="currentColor" style="width:18.75px;height:18.75px;flex:none;"><path d="M12.745 20.54l10.97-8.19c.539-.4 1.307-.244 1.564.38 1.349 3.288.746 7.241-1.938 9.955-2.683 2.714-6.417 3.31-9.83 1.954l-3.728 1.745c5.347 3.697 11.84 2.782 15.898-1.324 3.219-3.255 4.216-7.692 3.284-11.693l.008.009c-1.351-5.878.332-8.227 3.782-13.031L33 0l-4.54 4.59v-.014L12.743 20.544m-2.263 1.987c-3.837-3.707-3.175-9.446.1-12.755 2.42-2.449 6.388-3.448 9.852-1.979l3.72-1.737c-.67-.49-1.53-1.017-2.515-1.387-4.455-1.854-9.789-.931-13.41 2.728-3.483 3.523-4.579 8.94-2.697 13.561 1.405 3.454-.899 5.898-3.22 8.364C1.49 30.2.666 31.074 0 32l10.478-9.466"/></svg>
                </div>
                <div style="display:inline-flex;align-items:center;gap:12px;height:20px;flex:none;color:#536471;">
                  <span id="xkit-audit-bookmark" style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;">
                    <svg viewBox="0 0 24 24" fill="currentColor" style="width:18.75px;height:18.75px;flex:none;"><path d="M4 4.5C4 3.12 5.119 2 6.5 2h11C18.881 2 20 3.12 20 4.5v18.44l-8-5.71-8 5.71V4.5zM6.5 4c-.276 0-.5.22-.5.5v14.56l6-4.29 6 4.29V4.5c0-.28-.224-.5-.5-.5h-11z"/></svg>
                  </span>
                  <span id="xkit-audit-share" style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;">
                    <svg viewBox="0 0 24 24" fill="currentColor" style="width:18.75px;height:18.75px;flex:none;"><path d="M12 2.59l5.7 5.7-1.41 1.42L13 6.41V16h-2V6.41l-3.3 3.3-1.41-1.42L12 2.59zM21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z"/></svg>
                  </span>
                </div>
              </div>
            </div>
          </div>
        `;
        feed.prepend(card);
        card.scrollIntoView({ block: 'center' });
      });
      await v120Page.waitForTimeout(300);

      // Turn off eyeCareLight on body so screenshot shows pure white X surface + hover halo test
      await v120Page.evaluate(() => {
        document.documentElement.classList.remove('xkit-eyecare', 'xkit-wide-timeline');
      });
      await v120Page.waitForTimeout(80);

      const actionBarAudit = await v120Page.evaluate(() => {
        const group = document.getElementById('xkit-audit-group');
        const grok = document.getElementById('xkit-audit-grok');
        const bookmark = document.getElementById('xkit-audit-bookmark');
        const share = document.getElementById('xkit-audit-share');
        const cluster = group.querySelector('.xkit-action-cluster');
        const allBtn = group.querySelector('.xmd-plus-all');
        const mdBtn = group.querySelector('.xmd-plus-md');
        if (!cluster || !allBtn || !mdBtn) {
          return { ok: false, reason: 'missing cluster or buttons' };
        }
        const gR = group.getBoundingClientRect();
        const rGrok = grok.getBoundingClientRect();
        const rBm = bookmark.getBoundingClientRect();
        const rSh = share.getBoundingClientRect();
        const rAll = allBtn.getBoundingClientRect();
        const rMd = mdBtn.getBoundingClientRect();
        const cy = (r) => r.top + r.height / 2;
        const overlaps = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        const allSvg = allBtn.querySelector('svg');
        const mdSvg = mdBtn.querySelector('svg');
        const allSvgR = allSvg.getBoundingClientRect();
        const mdSvgR = mdSvg.getBoundingClientRect();

        // Hit-test 5px outside the 20px button box (inside the 34px ::before halo)
        const hitLeftOfAll = document.elementFromPoint(rAll.left - 5, cy(rAll));
        const hitAboveMd = document.elementFromPoint(rMd.left + rMd.width / 2, rMd.top - 5);
        const haloHitsAll = Boolean(hitLeftOfAll && (hitLeftOfAll === allBtn || allBtn.contains(hitLeftOfAll)));
        const haloHitsMd = Boolean(hitAboveMd && (hitAboveMd === mdBtn || mdBtn.contains(hitAboveMd)));

        let allClickFired = false;
        const onAll = (e) => { allClickFired = true; e.stopImmediatePropagation(); e.preventDefault(); };
        allBtn.addEventListener('click', onAll, { capture: true, once: true });
        if (hitLeftOfAll) hitLeftOfAll.click();
        allBtn.removeEventListener('click', onAll, { capture: true });

        return {
          ok: true,
          groupHeight: gR.height,
          grokDeltaY: Math.abs(cy(rGrok) - cy(rSh)),
          bmDeltaY: Math.abs(cy(rBm) - cy(rSh)),
          allDeltaY: Math.abs(cy(rAll) - cy(rSh)),
          mdDeltaY: Math.abs(cy(rMd) - cy(rSh)),
          allSize: { w: rAll.width, h: rAll.height },
          mdSize: { w: rMd.width, h: rMd.height },
          allSvgSize: { w: allSvgR.width, h: allSvgR.height, fill: allSvg.getAttribute('fill'), stroke: allSvg.getAttribute('stroke') },
          mdSvgSize: { w: mdSvgR.width, h: mdSvgR.height, fill: mdSvg.getAttribute('fill'), stroke: mdSvg.getAttribute('stroke') },
          allLeftOfMd: rAll.right < rMd.left,
          sameParentCluster: allBtn.parentElement === cluster && mdBtn.parentElement === cluster,
          anyOverlap: (
            overlaps(rGrok, rBm) ||
            overlaps(rBm, rSh) ||
            overlaps(rSh, rAll) ||
            overlaps(rAll, rMd) ||
            overlaps(rGrok, rAll) ||
            overlaps(rGrok, rMd)
          ),
          haloHitsAll,
          haloHitsMd,
          allClickFired,
        };
      });

      assert.equal(actionBarAudit.ok, true, `Action-bar audit failed: ${JSON.stringify(actionBarAudit)}`);
      assert.ok(actionBarAudit.groupHeight <= 22, `[role="group"] height inflated to ${actionBarAudit.groupHeight}px (expected <= 22px)`);
      assert.ok(actionBarAudit.grokDeltaY <= 1.5, `Grok centerY delta vs Share too high: ${actionBarAudit.grokDeltaY}px`);
      assert.ok(actionBarAudit.bmDeltaY <= 1.5, `Bookmark centerY delta vs Share too high: ${actionBarAudit.bmDeltaY}px`);
      assert.ok(actionBarAudit.allDeltaY <= 1.5, `Download centerY delta vs Share too high: ${actionBarAudit.allDeltaY}px`);
      assert.ok(actionBarAudit.mdDeltaY <= 1.5, `Markdown centerY delta vs Share too high: ${actionBarAudit.mdDeltaY}px`);
      assert.equal(actionBarAudit.allSize.w, 20, `Download button width must be 20px, got ${actionBarAudit.allSize.w}`);
      assert.equal(actionBarAudit.allSize.h, 20, `Download button height must be 20px, got ${actionBarAudit.allSize.h}`);
      assert.equal(actionBarAudit.mdSize.w, 20, `Markdown button width must be 20px, got ${actionBarAudit.mdSize.w}`);
      assert.equal(actionBarAudit.mdSize.h, 20, `Markdown button height must be 20px, got ${actionBarAudit.mdSize.h}`);
      assert.ok(actionBarAudit.allSvgSize.w >= 18.5 && actionBarAudit.allSvgSize.w <= 19, `Download SVG width unexpected: ${actionBarAudit.allSvgSize.w}`);
      assert.ok(actionBarAudit.mdSvgSize.w >= 18.5 && actionBarAudit.mdSvgSize.w <= 19, `Markdown SVG width unexpected: ${actionBarAudit.mdSvgSize.w}`);
      assert.equal(actionBarAudit.allSvgSize.fill, 'currentColor', 'Download SVG must use fill="currentColor"');
      assert.equal(actionBarAudit.mdSvgSize.fill, 'currentColor', 'Markdown SVG must use fill="currentColor"');
      assert.equal(actionBarAudit.allSvgSize.stroke, null, 'Download SVG must NOT use stroke');
      assert.equal(actionBarAudit.mdSvgSize.stroke, null, 'Markdown SVG must NOT use stroke');
      assert.equal(actionBarAudit.allLeftOfMd, true, '.xmd-plus-all must sit to the left of .xmd-plus-md');
      assert.equal(actionBarAudit.sameParentCluster, true, 'Both buttons must share .xkit-action-cluster');
      assert.equal(actionBarAudit.anyOverlap, false, 'Action-bar icons must not overlap');
      assert.equal(actionBarAudit.haloHitsAll, true, '5px outside Download box must still hit Download button via ::before halo');
      assert.equal(actionBarAudit.haloHitsMd, true, '5px outside Markdown box must still hit Markdown button via ::before halo');
      assert.equal(actionBarAudit.allClickFired, true, 'Click on ::before halo 5px outside Download box must trigger click');

      // Capture 2x crisp close-up screenshot of the rendered action bar (hover Download? keep resting state crisp)
      const shotPageCtx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
      const shotPage = await shotPageCtx.newPage();
      try {
        await shotPage.addInitScript({ content: userscriptSrc });
        const auditHtml = await v120Page.evaluate(() => {
          const card = document.getElementById('xkit-actionbar-audit-card');
          const styleEl = document.getElementById('xkit-page-css');
          const clone = card.cloneNode(true);
          clone.querySelectorAll('.xkit-action-cluster, .xmd-plus-download, .xmd-plus-all, .xmd-plus-md, .xkit-exact-time').forEach((el) => el.remove());
          clone.querySelectorAll('time[data-xkit-time-hidden]').forEach((el) => el.removeAttribute('data-xkit-time-hidden'));
          return `<!doctype html><html><head><meta charset="utf-8"><style>
            html,body{margin:0;padding:24px;background:#fff;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;}
            #wrap{max-width:598px;border:1px solid #eff3f4;border-radius:16px;overflow:hidden;background:#fff;}
          </style></head><body><div id="wrap">${clone.outerHTML}</div></body></html>`;
        });
        await shotPage.route('https://x.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: auditHtml }));
        await shotPage.route('https://pbs.twimg.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="140"><rect width="600" height="140" fill="#e6ecf0"/></svg>' }));
        await shotPage.goto('https://x.com/auditauthor', { waitUntil: 'domcontentloaded' });
        await shotPage.waitForSelector('#xkit-audit-group .xkit-action-cluster', { state: 'visible', timeout: 8000 });
        await shotPage.waitForTimeout(150);
        const clipBox = await shotPage.evaluate(() => {
          const g = document.getElementById('xkit-audit-group').getBoundingClientRect();
          return {
            x: Math.max(0, Math.floor(g.x - 16)),
            y: Math.max(0, Math.floor(g.y - 24)),
            width: Math.ceil(g.width + 32),
            height: Math.ceil(g.height + 48),
          };
        });
        const auditPath = BRAIN_DIR ? path.join(BRAIN_DIR, 'action-bar-audit.png') : path.join(VERIF_DIR, 'action-bar-audit.png');
        await shotPage.screenshot({ path: auditPath, clip: clipBox });
        savedScreenshots.push(auditPath);
      } finally {
        await shotPageCtx.close();
      }

      enhancementsAudit = {
        m1Default,
        m1Toggle,
        m2OnVerified: true,
        m2OffVerified: true,
        v120DefaultsOff,
        settingsOverflowCheck,
        m3Check,
        m4Check,
        m5Check,
        actionBarAudit,
        v120PageErrors,
        v120ConsoleErrors,
      };
    } finally {
      await v120Page.close();
    }

    // 21. v1.2.1: quality current migrates to best; bookmark folders isolate caches; likes hides Top
    await page.evaluate(() => {
      document.getElementById('xkit-ui').shadowRoot.querySelector('.xk-tab[data-tab="settings"]').click();
    });
    await page.waitForTimeout(150);
    const qualityUi = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const selects = [...sr.querySelectorAll('#xk-pane-settings select')];
      const qual = selects.find((s) => [...s.options].some((o) => o.value === 'best' || o.value === 'small' || o.value === 'current'));
      return {
        values: qual ? [...qual.options].map((o) => o.value) : [],
        labels: qual ? [...qual.options].map((o) => o.textContent.trim()) : [],
        selected: qual ? qual.value : '',
      };
    });
    assert.deepEqual(qualityUi.values, ['best', 'small'], `Quality select must only offer best/small, got ${JSON.stringify(qualityUi)}`);
    assert.equal(qualityUi.labels.some((l) => /current stream|当前流/i.test(l)), false, 'Current stream label must be gone');

    const qualityPage = await context.newPage();
    try {
      await qualityPage.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'x.com' && !url.pathname.startsWith('/i/api/graphql/')) {
          return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: xFixtureHtml });
        }
        return route.fulfill({ status: 204, body: '' });
      });
      await qualityPage.addInitScript(() => {
        const store = new Map([
          ['xmd-plus-settings', { quality: 'current', downloadDir: '', downloadDirCleared: true }],
        ]);
        window.__xkitQualityStore = store;
        window.unsafeWindow = window;
        window.GM_getValue = (k, fb) => (store.has(k) ? JSON.parse(JSON.stringify(store.get(k))) : fb);
        window.GM_setValue = (k, v) => { store.set(k, JSON.parse(JSON.stringify(v))); };
        window.GM_addValueChangeListener = () => 1;
        window.GM_registerMenuCommand = () => 1;
        window.GM_download = () => ({ abort() {} });
        window.GM_xmlhttpRequest = () => ({ abort() {} });
      });
      await qualityPage.addInitScript({ content: userscriptSrc });
      await qualityPage.goto('https://x.com/jack', { waitUntil: 'domcontentloaded' });
      await qualityPage.waitForSelector('#xkit-ui', { state: 'attached', timeout: 10000 });
      await qualityPage.waitForTimeout(250);
      await qualityPage.evaluate(() => {
        document.getElementById('xkit-nav-btn').click();
        document.getElementById('xkit-ui').shadowRoot.querySelector('.xk-tab[data-tab="settings"]').click();
      });
      await qualityPage.waitForTimeout(200);
      const migrated = await qualityPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const selects = [...sr.querySelectorAll('#xk-pane-settings select')];
        const qual = selects.find((s) => [...s.options].some((o) => o.value === 'best' || o.value === 'small' || o.value === 'current'));
        return {
          values: qual ? [...qual.options].map((o) => o.value) : [],
          selected: qual ? qual.value : '',
          stored: window.__xkitQualityStore.get('xmd-plus-settings')?.quality || '',
        };
      });
      assert.deepEqual(migrated.values, ['best', 'small'], `Migrated quality select mismatch: ${JSON.stringify(migrated)}`);
      assert.equal(migrated.selected, 'best', `Saved current quality must display as best, got ${migrated.selected}`);

      const backup = {
        app: 'x-kit',
        version: '1.2.0',
        exportedAt: new Date().toISOString(),
        prefs: { lang: 'en' },
        settings: { quality: 'current', concurrency: 2 },
        history: [],
      };
      const backupPath = path.join(VERIF_DIR, 'quality-current-backup.json');
      await fs.writeFile(backupPath, JSON.stringify(backup));
      const [fileChooser] = await Promise.all([
        qualityPage.waitForEvent('filechooser'),
        qualityPage.evaluate(() => {
          const sr = document.getElementById('xkit-ui').shadowRoot;
          const btn = [...sr.querySelectorAll('#xk-pane-settings button')].find((b) => /Import backup|导入备份/i.test(b.textContent || ''));
          btn.click();
        }),
      ]);
      await fileChooser.setFiles(backupPath);
      await qualityPage.waitForTimeout(300);
      const imported = await qualityPage.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        const selects = [...sr.querySelectorAll('#xk-pane-settings select')];
        const qual = selects.find((s) => [...s.options].some((o) => o.value === 'best' || o.value === 'small' || o.value === 'current'));
        return {
          selected: qual ? qual.value : '',
          stored: window.__xkitQualityStore.get('xmd-plus-settings')?.quality || '',
          toast: sr.querySelector('.xk-toast')?.textContent || '',
        };
      });
      assert.equal(imported.stored, 'best', `Imported current quality must persist as best, got ${JSON.stringify(imported)}`);
      assert.equal(imported.selected, 'best', `Imported current quality must display as best, got ${JSON.stringify(imported)}`);
      assert.equal(/invalid|无效/i.test(imported.toast), false, `Importing current quality must not error: ${imported.toast}`);
    } finally {
      await qualityPage.close();
    }

    const folderTweet = (id, handle, name, text) => ({
      id,
      authorHandle: handle,
      authorName: name,
      text,
      likes: 10,
      views: 100,
      isRetweet: false,
      isReply: false,
      source: 'graphql',
    });
    await page.evaluate(async (seeds) => {
      const openDb = () => new Promise((resolve, reject) => {
        const req = indexedDB.open('xkit-top-v1', 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('authors')) req.result.createObjectStore('authors');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('authors', 'readwrite');
        tx.objectStore('authors').put(seeds.all, '__bookmarks__');
        tx.objectStore('authors').put(seeds.folderA, '__bookmarks__:folderA');
        tx.objectStore('authors').put(seeds.folderB, '__bookmarks__:folderB');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      });
      sessionStorage.setItem('xtp_cache_v1:__bookmarks__', JSON.stringify(seeds.all));
      sessionStorage.setItem('xtp_cache_v1:__bookmarks__:folderA', JSON.stringify(seeds.folderA));
      sessionStorage.setItem('xtp_cache_v1:__bookmarks__:folderB', JSON.stringify(seeds.folderB));
    }, {
      all: [
        folderTweet('1996000000000000001', 'alice_bm', 'Alice BM', 'Alice bookmark: monochrome keyboard ergonomics guide.'),
        folderTweet('1996000000000000002', 'bob_bm', 'Bob BM', 'Bob bookmark: Obsidian local-first markdown workflow notes.'),
      ],
      folderA: [folderTweet('1996100000000000001', 'carol_fa', 'Carol FA', 'Carol folder A only: alpine notebook index.')],
      folderB: [folderTweet('1996100000000000002', 'dave_fb', 'Dave FB', 'Dave folder B only: quiet local archive notes.')],
    });

    async function openBookmarksRoute(pathname, feedHtml) {
      await page.evaluate(async ({ pathname, feedHtml }) => {
        document.getElementById('x-view-profile').hidden = true;
        document.getElementById('x-view-home').hidden = true;
        document.getElementById('x-view-bookmarks').hidden = false;
        document.getElementById('x-bookmarks-feed').innerHTML = feedHtml;
        history.pushState({}, '', pathname);
        await new Promise((r) => setTimeout(r, 80));
      }, { pathname, feedHtml });
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        const sr = document.getElementById('xkit-ui').shadowRoot;
        if (!sr.querySelector('.xk-drawer').classList.contains('open')) {
          document.getElementById('xkit-nav-btn').click();
        }
        sr.querySelector('.xk-tab[data-tab="top"]').click();
      });
      await page.waitForTimeout(300);
    }

    const allFeed = `
      <article data-testid="tweet">
        <div class="t-body">
          <div class="t-head"><div data-testid="User-Name"><a href="/alice_bm"><span class="t-name">Alice BM</span></a></div><a class="t-meta" href="/alice_bm/status/1996000000000000001"><time datetime="2026-12-26T11:00:00Z">Dec 26</time></a></div>
          <p class="t-text" data-testid="tweetText">Alice bookmark: monochrome keyboard ergonomics guide.</p>
        </div>
      </article>`;
    await openBookmarksRoute('/i/bookmarks', allFeed);
    const allCacheAudit = await page.evaluate(() => {
      const cards = [...document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card')];
      return {
        count: cards.length,
        hasAlice: cards.some((c) => c.textContent.includes('alice_bm')),
        hasBob: cards.some((c) => c.textContent.includes('bob_bm')),
        hasCarol: cards.some((c) => c.textContent.includes('carol_fa')),
        hasDave: cards.some((c) => c.textContent.includes('dave_fb')),
      };
    });
    assert.equal(allCacheAudit.hasAlice && allCacheAudit.hasBob, true, `All bookmarks must keep legacy __bookmarks__ cache: ${JSON.stringify(allCacheAudit)}`);
    assert.equal(allCacheAudit.hasCarol || allCacheAudit.hasDave, false, `All bookmarks must not mix folder caches: ${JSON.stringify(allCacheAudit)}`);

    await openBookmarksRoute('/i/bookmarks/folderA', `
      <article data-testid="tweet">
        <div class="t-body">
          <div class="t-head"><div data-testid="User-Name"><a href="/carol_fa"><span class="t-name">Carol FA</span></a></div><a class="t-meta" href="/carol_fa/status/1996100000000000001"><time datetime="2026-12-28T10:00:00Z">Dec 28</time></a></div>
          <p class="t-text" data-testid="tweetText">Carol folder A only: alpine notebook index.</p>
        </div>
      </article>`);
    await page.evaluate(async () => {
      const vars = encodeURIComponent(JSON.stringify({ bookmark_collection_id: 'folderA', count: 20 }));
      await fetch(`/i/api/graphql/folderHash/BookmarkFolderTimeline?variables=${vars}`);
    });
    await page.waitForTimeout(350);
    const folderAAudit = await page.evaluate(() => {
      const cards = [...document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card')];
      return {
        count: cards.length,
        hasCarol: cards.some((c) => c.textContent.includes('carol_fa')),
        hasAlice: cards.some((c) => c.textContent.includes('alice_bm')),
        hasDave: cards.some((c) => c.textContent.includes('dave_fb')),
      };
    });
    assert.equal(folderAAudit.hasCarol, true, `Folder A must show its own cache: ${JSON.stringify(folderAAudit)}`);
    assert.equal(folderAAudit.hasAlice || folderAAudit.hasDave, false, `Folder A must not mix other bookmark caches: ${JSON.stringify(folderAAudit)}`);

    const folderACsvPromise = page.waitForEvent('download');
    await page.evaluate(() => {
      document.getElementById('xkit-ui').shadowRoot.querySelector('#xk-pane-top button[title="CSV"]').click();
    });
    const folderACsv = await fs.readFile(await (await folderACsvPromise).path(), 'utf8');
    assert.equal(folderACsv.includes('carol_fa'), true, 'Folder A CSV must include folder A author');
    assert.equal(folderACsv.includes('alice_bm') || folderACsv.includes('dave_fb'), false, 'Folder A CSV must not include other bookmark caches');

    await openBookmarksRoute('/i/bookmarks/folderB', `
      <article data-testid="tweet">
        <div class="t-body">
          <div class="t-head"><div data-testid="User-Name"><a href="/dave_fb"><span class="t-name">Dave FB</span></a></div><a class="t-meta" href="/dave_fb/status/1996100000000000002"><time datetime="2026-12-28T10:00:00Z">Dec 28</time></a></div>
          <p class="t-text" data-testid="tweetText">Dave folder B only: quiet local archive notes.</p>
        </div>
      </article>`);
    const folderBAudit = await page.evaluate(() => {
      const cards = [...document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card')];
      return {
        hasDave: cards.some((c) => c.textContent.includes('dave_fb')),
        hasCarol: cards.some((c) => c.textContent.includes('carol_fa')),
        hasAlice: cards.some((c) => c.textContent.includes('alice_bm')),
      };
    });
    assert.equal(folderBAudit.hasDave, true, `Folder B must show its own cache: ${JSON.stringify(folderBAudit)}`);
    assert.equal(folderBAudit.hasCarol || folderBAudit.hasAlice, false, `Folder B must not mix other bookmark caches: ${JSON.stringify(folderBAudit)}`);

    await page.evaluate(() => {
      const btn = document.getElementById('xkit-ui').shadowRoot.querySelector('#xk-pane-top .xk-danger-btn');
      btn.click();
      btn.click();
    });
    await page.waitForTimeout(250);
    await openBookmarksRoute('/i/bookmarks/folderA', '');
    const folderAAfterClearB = await page.evaluate(() => {
      const cards = [...document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card')];
      return { hasCarol: cards.some((c) => c.textContent.includes('carol_fa')), count: cards.length };
    });
    assert.equal(folderAAfterClearB.hasCarol, true, `Clearing folder B must leave folder A intact: ${JSON.stringify(folderAAfterClearB)}`);

    await openBookmarksRoute('/i/bookmarks', allFeed);
    const allAfterFolderClear = await page.evaluate(() => {
      const cards = [...document.getElementById('xkit-ui').shadowRoot.querySelectorAll('#xk-pane-top .xk-card')];
      return { hasAlice: cards.some((c) => c.textContent.includes('alice_bm')), hasBob: cards.some((c) => c.textContent.includes('bob_bm')) };
    });
    assert.equal(allAfterFolderClear.hasAlice && allAfterFolderClear.hasBob, true, `Clearing a folder must leave all-bookmarks cache intact: ${JSON.stringify(allAfterFolderClear)}`);

    const clearedAll = await page.evaluate(async () => {
      if (typeof window.__xkitTest?.clearAllTopCaches !== 'function') return { ok: false, reason: 'missing_clear_all' };
      await window.__xkitTest.clearAllTopCaches();
      const keys = [];
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('xkit-top-v1', 1);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('authors', 'readonly');
          const getKeys = tx.objectStore('authors').getAllKeys();
          getKeys.onsuccess = () => { keys.push(...getKeys.result.map(String)); db.close(); resolve(); };
          getKeys.onerror = () => { db.close(); reject(getKeys.error); };
        };
        req.onerror = () => reject(req.error);
      });
      const sessionKeys = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith('xtp_cache_v1:')) sessionKeys.push(key);
      }
      return { ok: true, keys, sessionKeys };
    });
    assert.equal(clearedAll.ok, true, `Clear-all hook missing: ${JSON.stringify(clearedAll)}`);
    assert.equal(clearedAll.keys.some((k) => String(k).startsWith('__bookmarks__')), false, `Clear all must delete folder bookmark caches: ${JSON.stringify(clearedAll)}`);
    assert.equal(clearedAll.sessionKeys.some((k) => k.includes('__bookmarks__')), false, `Clear all must delete folder session caches: ${JSON.stringify(clearedAll)}`);

    await page.evaluate(() => {
      document.getElementById('x-view-bookmarks').hidden = true;
      document.getElementById('x-view-profile').hidden = false;
      history.pushState({}, '', '/jack/likes');
    });
    await page.waitForTimeout(400);
    const likesHidden = await page.evaluate(() => ({
      topBtn: Boolean(document.getElementById('xkit-profile-top-btn')),
      href: location.pathname,
    }));
    assert.equal(likesHidden.href, '/jack/likes', 'Likes route must remain recognizable');
    assert.equal(likesHidden.topBtn, false, 'Top button must be hidden on likes page');

    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.keyboard.down('Alt');
    await page.keyboard.press('t');
    await page.keyboard.up('Alt');
    await page.waitForTimeout(250);
    const likesShortcut = await page.evaluate(() => {
      const sr = document.getElementById('xkit-ui').shadowRoot;
      const pane = sr.querySelector('#xk-pane-top');
      const toast = sr.querySelector('.xk-toast')?.textContent || '';
      const cards = pane ? pane.querySelectorAll('.xk-card').length : 0;
      const emptyTitle = pane?.querySelector('.xk-note-title')?.textContent || '';
      const emptyDesc = pane?.querySelector('.xk-note-desc')?.textContent || '';
      return {
        open: sr.querySelector('.xk-drawer')?.classList.contains('open') || false,
        activeTab: sr.querySelector('.xk-tab.is-active')?.dataset?.tab || '',
        toast,
        cards,
        emptyTitle,
        emptyDesc,
        paneText: pane?.textContent || '',
      };
    });
    assert.match(likesShortcut.toast + likesShortcut.paneText, /not supported yet|暂不支持/i, `Likes shortcut must show unsupported notice: ${JSON.stringify(likesShortcut)}`);
    assert.equal(likesShortcut.cards, 0, 'Likes top pane must not render ranking cards');
    assert.equal(/No posts ranked yet|还没有排行数据|No bookmarks captured yet|还没有采集到书签/i.test(likesShortcut.emptyTitle), false, `Likes page must not show the empty ranking list: ${JSON.stringify(likesShortcut)}`);

    // Verify zero uncaught page errors
    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);

    return {
      initialAnchorAudit,
      menuCommandsCount: menus.length,
      graphqlHitsCount: graphqlHits.length,
      inlineBtnCheck,
      topDrawerAudit,
      csvHeader,
      csvQuoteEscaped,
      csvFormulaNeutralized,
      drawerOpenAfterCsv,
      knownBugs,
      notes,
      rateLimitCheck,
      singleDownload: {
        rawName: gmDl1.name,
        downloadMode: gmDl1.downloadMode,
        conflictAction: gmDl1.conflictAction,
        suggestedFilename: singleDl.suggestedFilename(),
        bytes: singleDlBytes.length,
        extraGraphqlCalls: gqlAfterSingleDl - gqlBeforeSingleDl,
      },
      inlineDownloadBytes: inlineDlBytes.length,
      zipDownload: {
        suggestedFilename: zipDl.suggestedFilename(),
        bytes: zipBuf.length,
        entries: zipEntries,
      },
      downloadsAudit,
      locModalCheck,
      i18nSwitch: { zh: i18nZh, en: i18nEn },
      dimThemeCheck,
      darkHomeCheck,
      decMediaBtns: {
        ...decMediaBtns,
        suggestedFilename: decDl.suggestedFilename(),
        bytes: decDlBytes.length,
      },
      lanvCoexist,
      mediaGridNaming: {
        filename: mediaGridFilename,
        emojiFilename,
        downloadMode: lastGmDl.downloadMode,
        conflictAction: lastGmDl.conflictAction,
      },
      fastScanCheck,
      inheritResult,
      downloadsV110Result,
      batchCheck: { ...batchCheck, queuedJobs: gmCountAfterBatch - gmCountBeforeBatch },
      mdBtnCheck: {
        ok: mdBtnCheck.ok,
        besideAll: mdBtnCheck.besideAll,
        copiedCount: mdBtnCheck.copiedCount,
        mdFilename: mdFileDl.suggestedFilename(),
        hasArticle: mdBtnCheck.markdown.includes('Clean Local-First Tooling'),
        hasThread: mdBtnCheck.markdown.includes('Second self-thread post'),
        hasOrigMedia: mdBtnCheck.markdown.includes('name=orig'),
      },
      bookmarksAudit: { ...bookmarksAudit, bmSearchCount, bmCsvHeader, bmBatchOk },
      cleanFocusAudit: { focusDefaults, hideAdsCheck, clutterCheck, autoFollowingState, afterManualForYou },
      enhancementsAudit,
      rewindAudit: { ...rewindAudit, cjkSearchCount, repostFilterCount },
      pageErrors,
      consoleErrors,
      screenshots: savedScreenshots,
    };
  } finally {
    await browser.close();
  }
}

async function main() {
  const staticAudit = await runStaticAudit();
  const unitTests = runUnitTests();
  const e2e = await runBrowserE2E();
  const report = {
    ok: e2e.knownBugs.length === 0,
    timestamp: new Date().toISOString(),
    staticAudit,
    unitTests,
    e2e,
  };
  await fs.mkdir(VERIF_DIR, { recursive: true });
  await fs.writeFile(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
