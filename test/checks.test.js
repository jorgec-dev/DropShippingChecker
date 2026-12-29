import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCode } from '../src/checks/code.js';
import { checkIntegrity } from '../src/checks/integrity.js';
import { checkPolicies, slowestDelivery } from '../src/checks/policies.js';
import { ALIEXPRESS_SKU, CJ_SKU, SUPPLIER_IMAGE } from '../src/checks/suppliers.js';
import { parsePage } from '../src/page.js';

const policies = (text) => checkPolicies({ pages: { shipping: { text }, returns: { text: '' } }, productPages: [] }).map((e) => e.title);

test('supplier codes are told apart from ordinary ones', () => {
  for (const sku of ['14:193#Red;5:100014064', '200000124:200000334', '14:29']) assert.match(sku, ALIEXPRESS_SKU);
  for (const sku of ['TH-14', '4006381333931', 'A:1', 'RED:XL', '12:5']) assert.doesNotMatch(sku, ALIEXPRESS_SKU);
  assert.match('CJJT104321401AZ', CJ_SKU);
  assert.doesNotMatch('CJ-12', CJ_SKU);
});

test('supplier image names are recognised after re-upload', () => {
  assert.match('https://cdn.shopify.com/files/S0123456789abcdef0123456789abcdefX.jpg?v=1', SUPPLIER_IMAGE);
  assert.doesNotMatch('https://cdn.shopify.com/files/0123456789abcdef0123456789abcdef.jpg', SUPPLIER_IMAGE);
});

test('delivery estimates ignore return windows', () => {
  assert.equal(slowestDelivery('Returns within 14-30 days. Ships in 3 to 5 business days').to, 5);
  assert.equal(slowestDelivery('Entrega em 10 a 20 dias').to, 20);
  assert.equal(slowestDelivery('We ship fast'), null);
});

test('supplier fulfilment wording is recognised, ordinary wording is not', () => {
  const title = 'Says orders come from a supplier';
  for (const text of ['Items are shipped directly from our overseas suppliers.', 'We do not hold any inventory.', 'We operate a dropshipping model.', 'Orders ship from China.']) {
    assert.ok(policies(text).includes(title), text);
  }
  for (const text of ['Orders ship from our warehouse in Porto.', 'We do not offer dropshipping.', 'We work with suppliers we trust.', 'We ship to China.']) {
    assert.ok(!policies(text).includes(title), text);
  }
});

test('page text is separated by block and excludes scripts', () => {
  const page = parsePage({ url: 'https://a.com/', body: '<title>T &amp; U</title><p>one</p><p>two <b>three</b></p><script>var x = "<p>no</p>"</script><a href="/b#c"> go <i>now</i></a>' });
  assert.equal(page.title, 'T & U');
  assert.equal(page.text, 'one\ntwo three\ngo now');
  assert.deepEqual(page.scripts, ['var x = "<p>no</p>"']);
  assert.deepEqual(page.links, [{ url: 'https://a.com/b', text: 'go now' }]);
});

test('hostile pages are processed quickly', () => {
  for (const piece of ['<div>', 'a', '00 ', 'Origin:<', '[your ', 'ships from ', '1-2 ', '\n ', "name:'"]) {
    const started = performance.now();
    const page = parsePage({ url: 'https://a.com/', body: piece.repeat(1_000_000 / piece.length) });
    const site = { url: page.url, startUrl: page.url, domain: 'a.com', home: page, pages: { shipping: page, contact: page }, productPages: [page] };
    checkPolicies(site);
    checkIntegrity(site);
    checkCode(site);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 2000, `${JSON.stringify(piece)} took ${Math.round(elapsed)}ms`);
  }
});
