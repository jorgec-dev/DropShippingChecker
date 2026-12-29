import assert from 'node:assert/strict';
import test from 'node:test';
import { analyse, normaliseUrl, score, scoreDetails } from '../src/analyse.js';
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

test('without a catalogue, item codes and options come from the product pages', async () => {
  const theme = (id) => ({ note: 1, product: { id, title: `Lamp ${id}`, handle: `lamp-${id}`, vendor: 'Shop', options: ['Color', 'Ships From'], images: ['//cdn.shopify.com/a.jpg'],
    variants: [{ id: 1, option1: 'Red', option2: 'China', sku: '14:193#Red;5:100014064', price: 1999, compare_at_price: 5999 }] } });
  const page = (id) => `<script type="application/json">${JSON.stringify(theme(id))}</script>`;
  const result = await check({
    // The same product through a collection and with a variant counts once.
    'https://shop.com/': shopifyHome('<a href="/collections/new/products/lamp-1?variant=5">1</a><a href="/products/lamp-1">1</a>'),
    'https://shop.com/products.json?limit=100': { status: 429 },
    'https://shop.com/collections/all': '<a href="/products/lamp-2">2</a><a href="/products/lamp-3">3</a>',
    'https://shop.com/products/lamp-1': page(1), 'https://shop.com/products/lamp-2': page(2), 
    // Some themes write it into code instead of a data block.
    'https://shop.com/products/lamp-3': `<script>var p = ${JSON.stringify({ ...theme(3).product, description: 'a "}" b' })}; start(p);</script>`,
  });
  assert.equal(result.products.length, 3);
  assert.deepEqual([result.products[0].price, result.products[0].compareAt], [19.99, 59.99]);
  assert.equal(result.verdict, 'likely');
  assert.equal(result.partial, true);
  for (const title of ['Supplier product codes', 'Asks which country to ship from']) assert.ok(titles(result).includes(title), title);
});

test('extra pages are not requested once the site says slow down', async () => {
  const asked = [];
  const links = Array.from({ length: 12 }, (_, i) => `<a href="/products/p${i}">p</a>`).join('');
  const inner = fakeFetcher({ 'https://shop.com/': links });
  await analyse('shop.com', { fetcher: async (url) => {
    if (url.includes('/products/')) { asked.push(url); return { url, status: 429, headers: {}, body: '' }; }
    return inner(url);
  } });
  assert.equal(asked.length, 3);
});

test('Judge.me reviews are read from where its widget gets them', async () => {
  const scripts = '<script src="https://cdn.judge.me/loader.js"></script><script>Shopify.shop = "my-shop.myshopify.com"; var meta = {"product":{"id":1234567}};</script>';
  const reviews = (verified) => json({ html: `<div class='jdgm-rev' data-verified-buyer='${verified}'>Nice</div>`.repeat(4), total_count: 4 });
  const run = (verified) => check({
    'https://shop.com/': shopifyHome('<a href="/products/mug">Mug</a>'),
    'https://shop.com/products/mug': scripts,
    'https://judge.me/reviews/reviews_for_widget?url=my-shop.myshopify.com&shop_domain=my-shop.myshopify.com&platform=shopify&page=1&per_page=20&product_id=1234567': reviews(verified),
    'https://judge.me/reviews/reviews_for_widget?url=my-shop.myshopify.com&shop_domain=my-shop.myshopify.com&platform=shopify&page=1&per_page=20&product_id=1234567&sort_by=rating&sort_dir=asc':
      json({ html: "<div class='jdgm-rev'><i data-score='1'></i><p>What a scam</p></div>" }),
  });
  assert.ok(titles(await run(false)).includes('Reviews are not verified'));
  assert.ok(titles(await run(true)).includes('Reviews are marked as verified'));
  assert.ok(titles(await run(true)).includes('Some customers say they were misled'));
});

test('weak evidence alone never reaches the likely verdict', () => {
  assert.equal(score(Array(20).fill({ points: 12 })), 55);
  assert.equal(score([...Array(20).fill({ points: 12 }), { points: 35, strong: true }]), 100);
  assert.equal(score([{ points: -10 }]), 0);
});

test('signs of a regular store offset weak hints, not strong evidence', () => {
  const strong = { points: 45, strong: true };
  assert.equal(score([{ points: 12 }, { points: -5 }]), 7);
  assert.equal(score([strong, { points: 12 }, { points: -5 }]), 52);
  assert.equal(score([strong, { points: -10 }, { points: -12 }]), 45);
  assert.deepEqual(scoreDetails([{ points: 5 }, { points: -17 }]), { score: 0, for: 5, against: 17, note: 'The score does not go below 0.' });
});

test('addresses are normalised or refused', () => {
  assert.equal(normaliseUrl(' Shop.com/a#b '), 'https://shop.com/a');
  assert.equal(normaliseUrl('http://shop.com'), 'http://shop.com/');
  for (const bad of ['', undefined, {}, 'hello', 'localhost', 'ftp://shop.com', 'file:///etc/passwd', 'javascript:alert(1)']) {
    assert.throws(() => normaliseUrl(bad), { code: 'BAD_URL' }, String(bad));
  }
});

test('clutter around a pasted address is removed', () => {
  assert.equal(normaliseUrl('<https://shop.com/p?id=3&utm_source=x&fbclid=y>.'), 'https://shop.com/p?id=3');
  assert.equal(normaliseUrl('\u201cshop\u200b.com\u201d,'), 'https://shop.com/');
  assert.equal(normaliseUrl('(shop.com/a)'), 'https://shop.com/a');
  assert.equal(normaliseUrl('shop.com/a_(b)'), 'https://shop.com/a_(b)');
  assert.equal(normaliseUrl('shop.com.'), 'https://shop.com/');
});

test('dangerous addresses are refused before anything is requested', async () => {
  const fetcher = () => assert.fail('nothing may be requested');
  for (const url of ['http://127.0.0.1/', 'http://8.8.8.8/', 'http://[::1]/', 'server.internal', 'p\u0430ypal.com', '\u0430\u0440\u0440.com']) {
    await assert.rejects(analyse(url, { fetcher }), { code: 'BLOCKED_ADDRESS' }, url);
  }
  for (const url of ['https://paypal.com@shop.com/', 'shop.com:22']) await assert.rejects(analyse(url, { fetcher }), { code: 'BAD_URL' }, url);
  for (const url of ['m\u00fcller.de', '\u043f\u0440\u0438\u043c\u0435\u0440.\u0440\u0444']) assert.match(normaliseUrl(url), /^https:\/\/xn--/);
});
