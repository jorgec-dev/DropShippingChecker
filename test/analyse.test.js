import assert from 'node:assert/strict';
import test from 'node:test';
import { analyse, normaliseUrl, score } from '../src/analyse.js';
import { FetchError } from '../src/safeFetch.js';
import { fakeFetcher, json, product, registered, shopifyHome } from './fixtures.js';

const check = (routes, url = 'shop.com') => analyse(url, { fetcher: fakeFetcher(routes) });
const titles = (result) => result.evidence.map((item) => item.title);

test('a store with copied AliExpress listings is likely drop shipping', async () => {
  const products = [1, 2, 3, 4].map((i) => product(i, {
    body_html: '<p>Origin: Mainland China</p>',
    variants: [{ sku: '14:193#Red;5:100014064', price: '19.99', compare_at_price: '59.99' }],
  }));
  const result = await check({
    'https://shop.com/': shopifyHome(),
    'https://shop.com/products.json?limit=100': json({ products }),
    'https://shop.com/pages/shipping': '<p>Delivery takes 12-25 business days.</p>',
    'https://shop.com/pages/contact': '<p>shop@gmail.com</p>',
  });
  assert.equal(result.verdict, 'likely');
  for (const title of ['Supplier product codes', 'Copied supplier descriptions', 'Slow delivery times', 'Uses a free email account']) {
    assert.ok(titles(result).includes(title), title);
  }
  assert.equal(result.products[0].url, 'https://shop.com/products/thing-1');
});

test('an ordinary Shopify store is not accused', async () => {
  const result = await check({
    'https://shop.com/': shopifyHome('<a href="/pages/store-locator">Find a store</a>'),
    'https://shop.com/products.json?limit=100': json({ products: [1, 2, 3].map((i) => product(i)) }),
    'https://shop.com/pages/shipping': '<p>Delivery takes 2-4 business days. Returns accepted within 14-30 days.</p>',
    'https://rdap.org/domain/shop.com': registered('2005-01-01T00:00:00Z'),
  });
  assert.equal(result.verdict, 'unlikely');
  assert.equal(result.score, 0);
  assert.ok(titles(result).includes('Long-standing domain'));
  assert.ok(titles(result).includes('Normal delivery times'));
});

test('writing about or linking to AliExpress is not supplier code', async () => {
  const result = await check({
    'https://shop.com/': shopifyHome('<p>Better than aliexpress and dsers!</p><a href="https://ae01.alicdn.com/x.jpg">x</a>'),
  });
  assert.ok(!titles(result).includes('Loads drop shipping supplier code'));
});

test('a low score without readable products is unclear, not a clean result', async () => {
  const result = await check({ 'https://shop.com/': shopifyHome() });
  assert.equal(result.verdict, 'unclear');
});

test('a rate-limited catalogue is reported as such', async () => {
  const result = await check({
    'https://shop.com/': shopifyHome(),
    'https://shop.com/products.json?limit=100': { status: 429 },
  });
  assert.match(result.evidence.find((e) => e.title === 'No products could be read').detail, /limited our requests/);
});

test('WooCommerce products are read, with prices in minor units', async () => {
  const result = await check({
    'https://shop.com/': '<img src="/wp-content/plugins/woocommerce/a.png">',
    'https://shop.com/wp-json/wc/store/v1/products?per_page=100': json([{
      name: 'Lamp &amp; shade', permalink: 'https://shop.com/product/lamp', sku: 'CJYD2137843',
      prices: { price: '1999', regular_price: '3999', currency_minor_unit: 2 }, images: [],
    }]),
  });
  assert.equal(result.platform, 'WooCommerce');
  assert.deepEqual(result.products[0], { title: 'Lamp & shade', url: 'https://shop.com/product/lamp', price: 19.99, compareAt: 39.99 });
  assert.ok(titles(result).includes('Supplier product codes'));
});

test('product pages are used when there is no catalogue', async () => {
  const data = { '@type': 'Product', name: 'Mug', gtin13: '4006381333931', offers: { price: '9.50' } };
  const result = await check({
    'https://shop.com/': '<a href="/products/mug">Mug</a>',
    'https://shop.com/products/mug': `<script type="application/ld+json">${JSON.stringify({ '@graph': [data] })}</script>`,
  });
  assert.equal(result.products[0].price, 9.5);
  assert.ok(titles(result).includes('Products have barcodes'));
});

test('sites that cannot be judged get their own verdicts', async () => {
  assert.equal((await check({ 'https://shop.com/': '<p>My blog</p>' })).verdict, 'not-a-store');
  assert.equal((await check({ 'https://shop.com/': { status: 403 } })).verdict, 'blocked');
  assert.equal((await check({ 'https://shop.com/': { status: 429, headers: { 'cf-mitigated': 'challenge' } } })).verdict, 'limited');
  assert.equal((await check({ 'https://shop.com/': '<title>Just a moment...</title>' })).verdict, 'blocked');
  assert.equal((await check({ 'https://www.amazon.co.uk/': '<a href="/cart">c</a>' }, 'www.amazon.co.uk')).verdict, 'marketplace');
  await assert.rejects(check({}), { code: 'BAD_STATUS' });
});

test('a bad certificate is reported and the page is still read', async () => {
  const inner = fakeFetcher({ 'https://shop.com/': shopifyHome() });
  const fetcher = async (url, options) => {
    if (url.startsWith('https://shop.com') && !options.insecure) throw new FetchError('CERTIFICATE', 'expired');
    return inner(url);
  };
  assert.ok(titles(await analyse('shop.com', { fetcher })).includes('Invalid security certificate'));
});

test('weak evidence alone never reaches the likely verdict', () => {
  assert.equal(score(Array(20).fill({ points: 12 })), 55);
  assert.equal(score([...Array(20).fill({ points: 12 }), { points: 35, strong: true }]), 100);
  assert.equal(score([{ points: -10 }]), 0);
});

test('addresses are normalised or refused', () => {
  assert.equal(normaliseUrl(' Shop.com/a#b '), 'https://shop.com/a');
  assert.equal(normaliseUrl('http://shop.com'), 'http://shop.com/');
  for (const bad of ['', undefined, {}, 'hello', 'localhost', 'ftp://shop.com', 'file:///etc/passwd', 'javascript:alert(1)']) {
    assert.throws(() => normaliseUrl(bad), { code: 'BAD_URL' }, String(bad));
  }
});
