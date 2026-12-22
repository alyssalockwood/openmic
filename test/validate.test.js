import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanLink, cleanProfile } from '../server/validate.js';

test('handles and links are normalised', () => {
  assert.equal(cleanLink('instagram', '@jo.sings'), 'https://www.instagram.com/jo.sings');
  assert.equal(cleanLink('instagram', 'instagram.com/jo'), 'https://instagram.com/jo');
  assert.equal(cleanLink('tiktok', 'jo'), 'https://www.tiktok.com/@jo');
  assert.equal(cleanLink('youtube', 'https://youtu.be/abc'), 'https://youtu.be/abc');
  assert.equal(cleanLink('spotify', 'open.spotify.com/artist/1'), 'https://open.spotify.com/artist/1');
  assert.equal(cleanLink('website', 'jo.com'), 'https://jo.com/');
  assert.equal(cleanLink('website', '  '), '');
});

test('unsafe or mismatched links are refused', () => {
  for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x',
    'https://good.com@evil.com', 'file:///etc/passwd', 'nonsense']) {
    assert.throws(() => cleanLink('website', bad), { status: 400 }, bad);
  }
  assert.throws(() => cleanLink('instagram', 'https://evil.com/instagram.com'), { status: 400 });
  assert.throws(() => cleanLink('spotify', 'https://notspotify.com/x'), { status: 400 });
});

test('profiles need a name and respect length limits', () => {
  assert.throws(() => cleanProfile({ name: ' \u200B ' }), { field: 'name' });
  assert.throws(() => cleanProfile({ name: 'x'.repeat(61) }), { field: 'name' });
  assert.throws(() => cleanProfile({ name: { a: 1 } }), { status: 400 });
  assert.throws(() => cleanProfile(null), { status: 400 });
  assert.equal(cleanProfile({ name: ' Jo\n\nB ' }).name, 'Jo B');
});
