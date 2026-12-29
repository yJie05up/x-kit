import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFile(path.join(root, p), 'utf8');

const license = await read('LICENSE');

const modules = ['core', 'zip', 'queue', 'resolver', 'fsaccess', 'hotposts', 'rewind', 'markdown', 'enhancements', 'i18n', 'icons'];
const factories = await Promise.all(
  modules.map(async name => {
    const src = await read(`src/${name}.cjs`);
    const stripped = src.replace(/^module\.exports\s*=.*;\s*$/m, '');
    if (stripped === src) {
      throw new Error(`Expected module.exports line in src/${name}.cjs`);
    }
    return stripped;
  })
);

const themeCss = await read('src/xkit-theme.css');
const cssParts = themeCss.split('/* SHADOW */');
if (cssParts.length !== 2) {
  throw new Error('Expected exactly one /* SHADOW */ marker in src/xkit-theme.css');
}
const pageCss = cssParts[0].replace(/^\s*\/\* PAGE \*\/\s*/, '').trim();
const shadowCss = cssParts[1].trim();
if (!pageCss || !shadowCss) {
  throw new Error('Split PAGE_STYLE and SHADOW_STYLE must both be non-empty');
}

const rawApp = await read('src/app.js');
const app = rawApp
  .replace("const PAGE_STYLE = '__XKIT_PAGE_STYLE__';", () => `const PAGE_STYLE = ${JSON.stringify(pageCss)};`)
  .replace("const SHADOW_STYLE = '__XKIT_SHADOW_STYLE__';", () => `const SHADOW_STYLE = ${JSON.stringify(shadowCss)};`);

if (app.includes('__XKIT_PAGE_STYLE__') || app.includes('__XKIT_SHADOW_STYLE__')) {
  throw new Error('CSS placeholder was not replaced in src/app.js');
}

const metadata = `// ==UserScript==
// @name         X Kit
// @namespace    https://github.com/yJie05up/x-kit
// @version      1.2.0
// @description  X-native unified toolkit for Tampermonkey & ScriptCat: Top Posts & Bookmarks, Home Rewind, Original Media Downloader, Markdown export, Reading & Playback enhancements, and Clean Focus.
// @author       yJie05up
// @homepageURL  https://github.com/yJie05up/x-kit
// @supportURL   https://github.com/yJie05up/x-kit/issues
// @downloadURL  https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js
// @updateURL    https://raw.githubusercontent.com/yJie05up/x-kit/main/dist/x-kit.user.js
// @license      MIT
// @match        https://x.com/*
// @match        https://mobile.x.com/*
// @match        https://twitter.com/*
// @match        https://mobile.twitter.com/*
// @run-at       document-start
// @noframes
// @grant        unsafeWindow
// @grant        GM_info
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @connect      api.x.com
// @connect      api.twitter.com
// @connect      cdn.syndication.twimg.com
// @connect      pbs.twimg.com
// @connect      video.twimg.com
// ==/UserScript==
`;

const licenseComment =
  '/*\n' +
  'X Kit v1.2.0\n' +
  'https://github.com/yJie05up/x-kit\n\n' +
  license.replace(/\*\//g, '* /').trim() +
  '\n*/\n';

const output =
  metadata +
  licenseComment +
  '(function () {\n' +
  "'use strict';\n" +
  factories.join('\n') +
  '\n' +
  app +
  '\n})();\n';

new vm.Script(output, { filename: 'x-kit.user.js' });

const distDir = path.join(root, 'dist');
await fs.mkdir(distDir, { recursive: true });
const outFile = path.join(distDir, 'x-kit.user.js');
await fs.writeFile(outFile, output);

const files = {};
for (const file of [
  'LICENSE',
  'dist/x-kit.user.js',
]) {
  const bytes = await fs.readFile(path.join(root, file));
  files[file] = {
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

await fs.writeFile(
  path.join(distDir, 'build-manifest.json'),
  JSON.stringify(
    {
      name: 'X Kit',
      version: '1.2.0',
      pageCssBytes: Buffer.byteLength(pageCss),
      shadowCssBytes: Buffer.byteLength(shadowCss),
      files,
    },
    null,
    2
  ) + '\n'
);

console.log(`Built dist/x-kit.user.js (${Buffer.byteLength(output)} bytes); pageCSS=${Buffer.byteLength(pageCss)}B shadowCSS=${Buffer.byteLength(shadowCss)}B; syntax OK; zero external @require; zero third-party bundles.`);
