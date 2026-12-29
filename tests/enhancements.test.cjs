const test = require('node:test');
const assert = require('node:assert/strict');
const createEnhancements = require('../src/enhancements.cjs');

const E = createEnhancements();

const DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const p2 = n => String(n).padStart(2, '0');
const p4 = n => String(n).padStart(4, '0');

function createMockVideo({ loop = false, loopAttr = false, muted = true, volume = 1, onSetMuted, onSetVolume } = {}) {
  const attrs = new Set(loopAttr ? ['loop'] : []);
  let _muted = muted;
  let _volume = volume;
  const video = {
    loop,
    pauseCalls: 0,
    hasAttribute(name) {
      return attrs.has(name);
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    pause() {
      this.pauseCalls++;
    },
    get muted() {
      return _muted;
    },
    set muted(val) {
      _muted = Boolean(val);
      if (onSetMuted) onSetMuted(video, _muted);
    },
    get volume() {
      return _volume;
    },
    set volume(val) {
      _volume = val;
      if (onSetVolume) onSetVolume(video, _volume);
    },
  };
  return video;
}

test('date constants and normalizeDateFormat', () => {
  assert.deepEqual([...E.DATE_FORMATS], ['compact_dow', 'iso_min', 'iso_sec', 'ymd_dow']);
  assert.equal(E.DEFAULT_DATE_FORMAT, 'compact_dow');

  for (const id of E.DATE_FORMATS) {
    assert.equal(E.normalizeDateFormat(id), id);
  }
  for (const bad of ['', null, undefined, 123, 'unknown', 'ISO_MIN', {}]) {
    assert.equal(E.normalizeDateFormat(bad), 'compact_dow');
  }
});

test('formatExactDate formats all 4 modes in local time and formatFullTooltip uses iso_sec', () => {
  // Construct a local Date explicitly so expectations never drift across timezones.
  const local = new Date(2026, 11, 28, 21, 16, 5); // 2026-12-28 21:16:05 local (Monday)
  const expectedDow = DOW[local.getDay()];
  const yy = p2(local.getFullYear() % 100);
  const yyyy = p4(local.getFullYear());
  const MM = p2(local.getMonth() + 1);
  const dd = p2(local.getDate());
  const HH = p2(local.getHours());
  const mm = p2(local.getMinutes());
  const ss = p2(local.getSeconds());

  assert.equal(E.formatExactDate(local), `${yy}/${MM}/${dd}(${expectedDow}) ${HH}:${mm}`);
  assert.equal(E.formatExactDate(local, 'compact_dow'), `${yy}/${MM}/${dd}(${expectedDow}) ${HH}:${mm}`);
  assert.equal(E.formatExactDate(local, 'iso_min'), `${yyyy}-${MM}-${dd} ${HH}:${mm}`);
  assert.equal(E.formatExactDate(local, 'iso_sec'), `${yyyy}-${MM}-${dd} ${HH}:${mm}:${ss}`);
  assert.equal(E.formatExactDate(local, 'ymd_dow'), `${yyyy}/${MM}/${dd}(${expectedDow}) ${HH}:${mm}`);
  assert.equal(E.formatExactDate(local, 'invalid-format'), `${yy}/${MM}/${dd}(${expectedDow}) ${HH}:${mm}`);
  assert.equal(E.formatFullTooltip(local), `${yyyy}-${MM}-${dd} ${HH}:${mm}:${ss}`);

  // Also accept ISO UTC string converted to local fields and zero-pad single digits.
  const earlyLocal = new Date(2026, 0, 5, 3, 4, 9);
  assert.equal(E.formatExactDate(earlyLocal.toISOString(), 'iso_sec'), '2026-01-05 03:04:09');
  assert.equal(E.formatExactDate(earlyLocal.toISOString(), 'compact_dow'), `26/01/05(${DOW[earlyLocal.getDay()]}) 03:04`);
  assert.equal(E.formatExactDate(earlyLocal.getTime(), 'ymd_dow'), `2026/01/05(${DOW[earlyLocal.getDay()]}) 03:04`);
});

test('formatExactDate and formatFullTooltip return empty string on invalid inputs', () => {
  const invalids = [null, undefined, '', '   ', 'not-a-date', new Date(NaN), NaN, Infinity, true, false, {}];
  for (const input of invalids) {
    assert.equal(E.formatExactDate(input), '', `formatExactDate failed for ${String(input)}`);
    assert.equal(E.formatExactDate(input, 'iso_sec'), '', `formatExactDate(iso_sec) failed for ${String(input)}`);
    assert.equal(E.formatFullTooltip(input), '', `formatFullTooltip failed for ${String(input)}`);
  }
});

test('isHlsPlaylistUrl enforces https, twimg host allowlist, and .m3u8 pathname', () => {
  assert.equal(E.isHlsPlaylistUrl('https://video.twimg.com/ext_tw_video/123/pu/pl/abc.m3u8'), true);
  assert.equal(E.isHlsPlaylistUrl('https://video.twimg.com/ext_tw_video/123/pu/pl/abc.M3U8?tag=12#top'), true);
  assert.equal(E.isHlsPlaylistUrl('https://VIDEO.TWIMG.COM/amplify_video/1/pl/master.m3u8'), true);
  assert.equal(E.isHlsPlaylistUrl('https://sub.video.twimg.com/a/b.m3u8'), true);
  assert.equal(E.isHlsPlaylistUrl('/ext_tw_video/1/pl/master.m3u8', 'https://video.twimg.com'), true);

  assert.equal(E.isHlsPlaylistUrl('/ext_tw_video/1/pl/master.m3u8'), false);
  assert.equal(E.isHlsPlaylistUrl('http://video.twimg.com/ext_tw_video/1/pl/master.m3u8'), false);
  assert.equal(E.isHlsPlaylistUrl('https://evil-twimg.com/a.m3u8'), false);
  assert.equal(E.isHlsPlaylistUrl('https://twimg.com/a.m3u8'), false);
  assert.equal(E.isHlsPlaylistUrl('https://.twimg.com/a.m3u8'), false);
  assert.equal(E.isHlsPlaylistUrl('https://x.com/video.m3u8'), false);
  assert.equal(E.isHlsPlaylistUrl('https://video.twimg.com/a/b.mp4'), false);
  assert.equal(E.isHlsPlaylistUrl('https://video.twimg.com/a/b.m3u8.txt'), false);
  assert.equal(E.isHlsPlaylistUrl('not a url ://'), false);
  assert.equal(E.isHlsPlaylistUrl(''), false);
  assert.equal(E.isHlsPlaylistUrl(null), false);
  assert.equal(E.isHlsPlaylistUrl(undefined), false);
});

test('isHlsMasterPlaylist detects master playlists accurately', () => {
  assert.equal(E.isHlsMasterPlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\na.m3u8\n'), true);
  assert.equal(E.isHlsMasterPlaylist('#EXTM3U\n#EXTINF:2.0,\nseg0.ts\n'), false);
  assert.equal(E.isHlsMasterPlaylist('#EXT-X-STREAM-INF:BANDWIDTH=100\na.m3u8\n'), false);
  assert.equal(E.isHlsMasterPlaylist(null), false);
  assert.equal(E.isHlsMasterPlaylist(''), false);
});

test('selectMaxBitrateHlsMaster picks BANDWIDTH (not AVERAGE-BANDWIDTH) and preserves headers/media/LF', () => {
  const input = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",URI="/audio/128k.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",URI="https://video.twimg.com/subs/en.m3u8"',
    '#EXT-X-SESSION-DATA:DATA-ID="com.twitter.test",VALUE="1"',
    '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=9000000,BANDWIDTH=832000,RESOLUTION=640x360,CODECS="avc1.4d401e"',
    '/ext_tw_video/1/pu/pl/640x360.m3u8',
    '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=100000,BANDWIDTH=2176000,RESOLUTION=1280x720,CODECS="avc1.640020"',
    'https://video.twimg.com/ext_tw_video/1/pu/pl/1280x720.m3u8',
    '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=5000000,BANDWIDTH=256000,RESOLUTION=320x180',
    '',
    '/ext_tw_video/1/pu/pl/320x180.m3u8',
    '',
  ].join('\n');

  const expected = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",URI="/audio/128k.m3u8"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",URI="https://video.twimg.com/subs/en.m3u8"',
    '#EXT-X-SESSION-DATA:DATA-ID="com.twitter.test",VALUE="1"',
    '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=100000,BANDWIDTH=2176000,RESOLUTION=1280x720,CODECS="avc1.640020"',
    'https://video.twimg.com/ext_tw_video/1/pu/pl/1280x720.m3u8',
    '',
  ].join('\n');

  assert.equal(E.selectMaxBitrateHlsMaster(input), expected);
});

test('selectMaxBitrateHlsMaster tiebreaks equal BANDWIDTH by RESOLUTION area and first-seen order', () => {
  const resTie = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=640x360',
    '/low.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
    '/high.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
    '/high-second.m3u8',
  ].join('\n');

  assert.equal(
    E.selectMaxBitrateHlsMaster(resTie),
    [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
      '/high.m3u8',
    ].join('\n')
  );
});

test('selectMaxBitrateHlsMaster preserves CRLF line endings and absence of trailing newline', () => {
  const crlfTrailing = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=480x270',
    '/480.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1080x608',
    '/1080.m3u8',
    '',
  ].join('\r\n');

  assert.equal(
    E.selectMaxBitrateHlsMaster(crlfTrailing),
    [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1080x608',
      '/1080.m3u8',
      '',
    ].join('\r\n')
  );

  const crlfNoTrailing = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=500',
    '/a.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1000',
    '/b.m3u8',
  ].join('\r\n');

  assert.equal(
    E.selectMaxBitrateHlsMaster(crlfNoTrailing),
    '#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=1000\r\n/b.m3u8'
  );
});

test('selectMaxBitrateHlsMaster fails open on media playlists, single variants, and malformed entries', () => {
  const mediaPlaylist = '#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:2.0,\nseg0.ts\n#EXT-X-ENDLIST\n';
  const singleVariant = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\n/only.m3u8\n';
  const missingUriEof = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500\n/a.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n';
  const missingUriTag = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n/b.m3u8\n';
  const missingBandwidth = '#EXTM3U\n#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=900000\n/a.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500\n/b.m3u8\n';
  const zeroBandwidth = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=0\n/a.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500\n/b.m3u8\n';
  const noColon = '#EXTM3U\n#EXT-X-STREAM-INF\n/a.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500\n/b.m3u8\n';

  for (const sample of [mediaPlaylist, singleVariant, missingUriEof, missingUriTag, missingBandwidth, zeroBandwidth, noColon]) {
    assert.equal(E.selectMaxBitrateHlsMaster(sample), sample);
  }
  assert.equal(E.selectMaxBitrateHlsMaster(''), '');
  assert.equal(E.selectMaxBitrateHlsMaster(null), null);
});

test('createVideoController strips loop, suppresses immediate auto-replay, and allows user replay after gesture', () => {
  let now = 10000;
  const opts = { disableVideoLoop: true, autoUnmuteVideo: false };
  const ctrl = E.createVideoController(() => opts, () => now);
  const video = createMockVideo({ loop: true, loopAttr: true, muted: true });

  // First play strips loop property and attribute.
  const first = ctrl.onPlay(video);
  assert.deepEqual(first, { loopRemoved: true, pausedReplay: false, unmuted: false });
  assert.equal(video.loop, false);
  assert.equal(video.hasAttribute('loop'), false);

  // Ended sets endedAt, clears loop, and pauses.
  video.loop = true;
  ctrl.onEnded(video);
  assert.equal(video.loop, false);
  assert.equal(video.pauseCalls, 1);

  // Replay 200ms later without user gesture is suppressed.
  now += 200;
  const replay = ctrl.onPlay(video);
  assert.deepEqual(replay, { loopRemoved: false, pausedReplay: true, unmuted: false });
  assert.equal(video.pauseCalls, 2);

  // User gesture + replay within 350ms of gesture is allowed.
  now += 100; // 300ms since ended
  ctrl.markUserGesture();
  now += 100; // 400ms since ended, 100ms since gesture
  const userReplay = ctrl.onPlay(video);
  assert.deepEqual(userReplay, { loopRemoved: false, pausedReplay: false, unmuted: false });
  assert.equal(video.pauseCalls, 2);

  // Replay >= 600ms after ended without gesture is also allowed.
  ctrl.onEnded(video);
  assert.equal(video.pauseCalls, 3);
  now += 650;
  const laterReplay = ctrl.onPlay(video);
  assert.deepEqual(laterReplay, { loopRemoved: false, pausedReplay: false, unmuted: false });
  assert.equal(video.pauseCalls, 3);

  // Null video and disabled option are safe no-ops.
  assert.deepEqual(ctrl.onPlay(null), { loopRemoved: false, pausedReplay: false, unmuted: false });
  opts.disableVideoLoop = false;
  const loopVideo = createMockVideo({ loop: true, loopAttr: true });
  ctrl.onEnded(loopVideo);
  assert.equal(loopVideo.loop, true);
  assert.equal(loopVideo.pauseCalls, 0);
  assert.deepEqual(ctrl.onPlay(loopVideo), { loopRemoved: false, pausedReplay: false, unmuted: false });
});

test('createVideoController auto-unmutes, restores zero volume to 0.5, respects user mute, and clears on unmute', () => {
  let now = 50000;
  const opts = { disableVideoLoop: true, autoUnmuteVideo: true };
  let ctrl;
  const video = createMockVideo({
    muted: true,
    volume: 0,
    onSetMuted: v => {
      if (ctrl) ctrl.onVolumeChange(v);
    },
    onSetVolume: v => {
      if (ctrl) ctrl.onVolumeChange(v);
    },
  });
  ctrl = E.createVideoController(() => opts, () => now);

  // Auto-unmute sets muted=false and lifts volume from 0 to 0.5.
  assert.deepEqual(ctrl.onPlay(video), { loopRemoved: false, pausedReplay: false, unmuted: true });
  assert.equal(video.muted, false);
  assert.equal(video.volume, 0.5);

  // Mute without recent gesture does NOT mark userMuted.
  video.muted = true;
  now += 2000;
  assert.deepEqual(ctrl.onPlay(video), { loopRemoved: false, pausedReplay: false, unmuted: true });
  assert.equal(video.muted, false);

  // Mute within 1200ms of user gesture marks userMuted and blocks subsequent auto-unmute.
  ctrl.markUserGesture();
  now += 400;
  video.muted = true; // triggers synchronous onVolumeChange via setter
  now += 2000;
  assert.deepEqual(ctrl.onPlay(video), { loopRemoved: false, pausedReplay: false, unmuted: false });
  assert.equal(video.muted, true);

  // Unmuting clears userMuted so future auto-unmute works again.
  video.muted = false; // triggers synchronous onVolumeChange
  video.muted = true; // without gesture -> not userMuted
  assert.deepEqual(ctrl.onPlay(video), { loopRemoved: false, pausedReplay: false, unmuted: true });
  assert.equal(video.muted, false);

  // Auto-unmute skipped when replay is suppressed.
  ctrl.onEnded(video);
  video.muted = true;
  now += 100;
  assert.deepEqual(ctrl.onPlay(video), { loopRemoved: false, pausedReplay: true, unmuted: false });
  assert.equal(video.muted, true);
});
