'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root, 'assets/video-player.js'), 'utf8'), context);
const { logic } = context.SLABVideo;
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('the app plays every catalog video itself, in the right frame', () => {
  const urls = [...html.matchAll(/^\s*\{ nombre: '[^\n]*?videoUrl: '([^']+)'/gm)].map(match => match[1]);
  assert.ok(urls.length >= 137);
  for (const url of urls) assert.ok(logic.canPlay(url), url);
  assert.equal(logic.isWide('https://www.youtube.com/watch?v=abcdefghijk'), true);
  assert.equal(logic.isWide('https://www.youtube.com/shorts/abcdefghijk'), false);
  assert.equal(logic.isWide('assets/videos/x.mp4'), false);
  assert.equal(logic.youtubeId('https://www.youtube.com/watch?t=3&v=abcdefghijk'), 'abcdefghijk');
  assert.equal(logic.canPlay('https://example.test/video'), false, 'an unknown link is not embedded');
  assert.equal(logic.canPlay('https://example.test/?u=youtube.com/user'), false);
});

test('the embedded player uses the app controls and loops the demonstration', () => {
  const url = new URL(logic.embedUrl('abcdefghijk', 'https://app.test'));
  assert.equal(url.host, 'www.youtube-nocookie.com');
  for (const [key, value] of Object.entries({ controls: '0', playsinline: '1', loop: '1', playlist: 'abcdefghijk', enablejsapi: '1', origin: 'https://app.test' })) {
    assert.equal(url.searchParams.get(key), value, key);
  }
});

test('time, slow motion and the swipe to close', () => {
  assert.equal(logic.clock(0), '0:00');
  assert.equal(logic.clock(65.9), '1:05');
  assert.equal(logic.clock(undefined), '0:00');
  assert.deepEqual([1, 0.5, 0.25].map(logic.nextSpeed), [0.5, 0.25, 1]);
  assert.equal(logic.speedLabel(0.5), '0,5×');
  assert.equal(logic.shouldDismiss(140, 2000), true);
  assert.equal(logic.shouldDismiss(60, 60), true, 'a quick flick closes');
  assert.equal(logic.shouldDismiss(60, 900), false);
  assert.equal(logic.shouldDismiss(20, 10), false);
});

test('technique screens use buttons, not links that leave the app', () => {
  const start = html.indexOf('<div id="tecnicaDetailModal"');
  const screens = html.slice(start, html.indexOf('</dialog>', start));
  assert.doesNotMatch(screens, /<a\s/);
  assert.match(html, /<button type="button" id="rirVideo"/);
});
