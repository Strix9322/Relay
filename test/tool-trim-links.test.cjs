const test = require('node:test');
const assert = require('node:assert');
const { trimText } = require('../src/main/tool-trim.cjs');

const signed = 'https://storage.googleapis.com/eleven-assets/users/abc/generations/take-1.mp3?X-Goog-Signature=' + 'a1'.repeat(200);

test('a signed file link stays whole, also inside JSON', () => {
  assert.ok(trimText('Audio: ' + signed + ' done').includes(signed));
  assert.equal(JSON.parse(trimText(JSON.stringify({ audio_url: signed }))).audio_url, signed);
});

test('a link to a media file on another host stays whole', () => {
  const url = 'https://cdn.example.com/' + 'x'.repeat(120) + '/clip.mp4?sig=1';
  assert.ok(trimText(url).includes(url));
});

test('a long tracking link is still shortened', () => {
  const url = 'https://click.mailer.example.com/track/' + 'q'.repeat(380);
  const out = trimText('See ' + url);
  assert.ok(!out.includes(url));
  assert.ok(out.length < 100);
});
