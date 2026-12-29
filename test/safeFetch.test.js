import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import zlib from 'node:zlib';
import { isFlagged, isPublicAddress, safeFetch } from '../src/safeFetch.js';

test('only public addresses are allowed', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('private targets are refused however they are written', async () => {
  for (const url of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:7f00:1]/', 'http://localhost/']) {
    await assert.rejects(safeFetch(url), { code: 'BLOCKED_ADDRESS' }, url);
  }
  for (const url of ['file:///etc/passwd', 'http://user:pass@example.com/', 'http://example.com:22/']) {
    await assert.rejects(safeFetch(url), { code: 'BAD_URL' }, url);
  }
});

test('the answer of the threat filter is understood', () => {
  assert.equal(isFlagged({ Status: 0, Answer: [{ type: 1, data: '0.0.0.0' }] }), true);
  assert.equal(isFlagged({ Status: 0, Answer: [{ type: 5, data: 'x.com.' }, { type: 1, data: '8.8.8.8' }] }), false);
  assert.equal(isFlagged({ Status: 3 }), false);
});

test('responses', async (t) => {
  const server = http.createServer((request, response) => {
    if (request.url === '/loop') return response.writeHead(302, { location: '/loop' }).end();
    if (request.url === '/hop') return response.writeHead(302, { location: '/page' }).end();
    if (request.url === '/file') return response.writeHead(302, { location: 'file:///etc/passwd' }).end();
    if (request.url === '/zip') return response.writeHead(200, { 'content-type': 'application/zip' }).end('PK');
    if (request.url === '/slow') return undefined;
    if (request.url === '/bomb') return response.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync(Buffer.alloc(20_000_000)));
    if (request.url === '/latin') return response.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' }).end(Buffer.from([0xe9]));
    return response.end('hello');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const get = (path, options) => safeFetch(`http://127.0.0.1:${server.address().port}${path}`, { allowPrivate: true, ...options });

  const page = await get('/hop');
  assert.equal(page.body, 'hello');
  assert.match(page.url, /\/page$/);
  assert.equal((await get('/latin')).body, 'é');
  const bomb = await get('/bomb', { maxBytes: 1000 });
  assert.equal(bomb.truncated, true);
  assert.ok(bomb.body.length < 200_000);
  await assert.rejects(get('/loop'), { code: 'REDIRECTS' });
  await assert.rejects(get('/file'), { code: 'BAD_URL' });
  await assert.rejects(get('/zip'), { code: 'NOT_A_PAGE' });
  await assert.rejects(get('/slow', { timeout: 100 }), { code: 'TIMEOUT' });
});
