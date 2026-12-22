import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { createServer } from '../server/index.js';

let server, http, base, dir;
const start = async () => {
  server = createServer({ dataDir: dir });
  http = server.app.listen(0);
  await new Promise((r) => http.once('listening', r));
  base = `http://127.0.0.1:${http.address().port}`;
};
const stop = async () => {
  server.close();
  http.closeAllConnections();
  await new Promise((r) => http.close(r));
};
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openmic-'));
  await start();
});
after(async () => {
  await stop();
  fs.rmSync(dir, { recursive: true });
});

const call = async (method, url, body, key) => {
  const res = await fetch(`${base}/api${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key && { Authorization: `Bearer ${key}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

test('every host endpoint refuses callers without the key', async () => {
  const { body: room } = await call('POST', '/rooms', { name: 'T' });
  const { body: p } = await call('POST', `/rooms/${room.code}/performers`, { name: 'A' });
  const h = `/rooms/${room.code}/host`;
  for (const [method, url] of [
    ['GET', h], ['POST', `${h}/pair`], ['PATCH', `${h}/settings`], ['POST', `${h}/next`], ['POST', `${h}/finish`],
    ['POST', `${h}/end`], ['POST', `${h}/performers`], ['PATCH', `${h}/performers/${p.id}`],
    ['POST', `${h}/performers/${p.id}/move`], ['POST', `${h}/performers/${p.id}/remove`],
  ]) {
    for (const key of [undefined, p.key, 'wrong']) {
      const res = await call(method, url, method === 'GET' ? undefined : {}, key);
      assert.equal(res.status, 403, `${method} ${url}`);
    }
  }
  assert.equal((await call('GET', h, undefined, room.key)).status, 200);
});

test('live connection sends state now and after a change', async () => {
  const { body: room } = await call('POST', '/rooms', { name: 'Live' });
  const abort = new AbortController();
  const res = await fetch(`${base}/api/rooms/${room.code}/events`, { signal: abort.signal });
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value, /"queue":\[\]/);
  await call('POST', `/rooms/${room.code}/performers`, { name: 'Newcomer' });
  assert.match((await reader.read()).value, /Newcomer/);
  abort.abort();
});

test('data survives a restart', async () => {
  const { body: room } = await call('POST', '/rooms', { name: 'Keep' });
  await call('POST', `/rooms/${room.code}/performers`, { name: 'Still here' });
  await stop();
  await start();
  const res = await call('GET', `/rooms/${room.code.toLowerCase()}`);
  assert.equal(res.body.queue[0].name, 'Still here');
  assert.equal((await call('GET', `/rooms/${room.code}/host`, undefined, room.key)).status, 200);
});

test('bad input gives clear errors, not crashes', async () => {
  assert.equal((await call('GET', '/rooms/ZZZZ1')).status, 404);
  const { body: room } = await call('POST', '/rooms');
  const res = await call('POST', `/rooms/${room.code}/performers`, { name: 'A', links: { website: 'javascript:alert(1)' } });
  assert.equal(res.status, 400);
  assert.equal(res.body.field, 'website');
  const broken = await fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(broken.status, 400);
});
