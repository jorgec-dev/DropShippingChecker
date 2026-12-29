import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/server.js';
import { FetchError } from '../src/safeFetch.js';

async function start(t, check) {
  const server = createApp({ check }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    post: (body) => fetch(`${base}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }),
  };
}

test('serves the page with a strict content policy', async (t) => {
  const { base } = await start(t);
  const response = await fetch(base);
  assert.match(await response.text(), /Is this store drop shipping/);
  assert.match(response.headers.get('content-security-policy'), /default-src 'none'/);
});

test('returns results and readable errors', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { post } = await start(t, async (url) => {
    if (url === 'bad') throw new FetchError('BAD_URL', 'Not valid.');
    if (url === 'gone') throw new FetchError('NOT_FOUND', 'No site.');
    if (url === 'bug') throw new Error('secret detail');
    return { url };
  });
  assert.deepEqual(await (await post('{"url":"ok"}')).json(), { url: 'ok' });
  assert.equal((await post('{"url":"bad"}')).status, 400);
  assert.equal((await post('{"url":"gone"}')).status, 422);
  const bug = await post('{"url":"bug"}');
  assert.equal(bug.status, 500);
  assert.doesNotMatch(await bug.text(), /secret/);
  assert.equal((await post('{nope')).status, 400);
});

test('repeated checks share one result, unless trying again could help', async (t) => {
  let runs = 0;
  const { post } = await start(t, async (url) => { runs++; return { verdict: url === 'busy' ? 'limited' : 'unlikely' }; });
  for (let i = 0; i < 2; i++) await post('{"url":"shop.com"}');
  assert.equal(runs, 1);
  for (let i = 0; i < 2; i++) await post('{"url":"busy"}');
  assert.equal(runs, 3);
});

test('only a few checks run at once, and a finished one frees its place', async (t) => {
  const finish = [];
  const { post } = await start(t, () => new Promise((resolve) => { finish.push(resolve); }));
  const waiting = [1, 2, 3, 4, 5].map((i) => post(`{"url":"${i}"}`));
  while (finish.length < 5) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await post('{"url":"6"}')).status, 503);
  finish.forEach((resolve) => resolve({}));
  await Promise.all(waiting);
  const next = post('{"url":"7"}');
  while (finish.length < 6) await new Promise((resolve) => setTimeout(resolve, 5));
  finish[5]({});
  assert.equal((await next).status, 200);
});

test('limits how often one visitor can check', async (t) => {
  const { post } = await start(t, async () => ({}));
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await post('{}')).status);
  assert.deepEqual(statuses, [...Array(10).fill(200), 429]);
});
