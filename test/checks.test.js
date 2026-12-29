import assert from 'node:assert/strict';
import test from 'node:test';
import { score } from '../src/analyse.js';
import { checkCode, emailOffer } from '../src/checks/code.js';
import { borrowedBrand, checkIntegrity } from '../src/checks/integrity.js';
import { checkComplaints } from '../src/checks/complaints.js';
import { checkPolicies, quickestDelivery } from '../src/checks/policies.js';
import { checkReviews } from '../src/checks/reviews.js';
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
  assert.equal(quickestDelivery('Returns within 14-30 days. Ships in 3 to 5 business days').to, 5);
  assert.equal(quickestDelivery('Entrega em 10 a 20 dias').to, 20);
  assert.equal(quickestDelivery('We ship fast'), null);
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
    checkReviews(site);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 2000, `${JSON.stringify(piece)} took ${Math.round(elapsed)}ms`);
  }
});

const reviews = (body, platform = 'Shopify') => {
  const page = parsePage({ url: 'https://a.com/', body });
  return Object.fromEntries(checkReviews({ platform, home: page, productPages: [page] }).map((e) => [e.title, e.points]));
};
const app = '<script src="https://cdn.judge.me/a.js"></script>';
const ld = (value) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;

test('unverified reviews count towards drop shipping', () => {
  assert.deepEqual(reviews(app + '<div class="jdgm-rev" data-verified-buyer="false">Nice</div>'.repeat(4)), { 'Reviews are not verified': 12 });
  assert.deepEqual(reviews(app + '<div class="jdgm-rev" data-verified-buyer="true">Nice</div>' + '<div class="jdgm-rev">Nice</div>'.repeat(3)), { 'Most reviews are not verified': 6 });
  assert.deepEqual(reviews('<li class="review even">Nice <em>verified owner</em></li>'.repeat(3), 'WooCommerce'), { 'Reviews are marked as verified': 0 });
});

test('reviews that cannot be seen are not held against the store', () => {
  assert.deepEqual(reviews(app + ld({ '@type': 'AggregateRating', reviewCount: 900 })), { 'Reviews could not be checked': 0 });
  assert.deepEqual(reviews('<p>Hello</p><div class="review">One</div>'), { 'No reviews found': 0 });
});

test('fabricated looking reviews are flagged', () => {
  assert.deepEqual(reviews(ld({ '@type': 'AggregateRating', reviewCount: '900' })), { 'Rating with no reviews behind it': 6 });
  assert.equal(reviews('<div class="review-card">Wow. Verified Buyer</div>'.repeat(3))['“Verified” label with no review service'], 8);
  const reviewBody = 'This lamp changed my whole bedroom and my life, buy it now!';
  const copied = ['Ann', 'Bob'].map((name) => ({ '@type': 'Review', reviewBody, author: { name } }));
  assert.equal(reviews(app + ld(copied))['Same review under different names'], 10);
  assert.ok(!('Same review under different names' in reviews(app + ld([copied[0], copied[0]]))));
});

test('slow delivery abroad is not held against a store that is quick at home', () => {
  const text = 'O tempo estimado de entrega na Península Ibérica varia entre 3-6 dias úteis. Resto do mundo: 15-25 dias úteis.';
  assert.equal(quickestDelivery(text).to, 6);
  assert.equal(quickestDelivery('Processing takes 1-3 days. Delivery takes 12-25 days.').to, 25);
});

test('physical shops are recognised from the text, unless denied', () => {
  const hasShops = (text) => {
    const home = parsePage({ url: 'https://a.com/', body: `<p>${text}</p>` });
    return checkIntegrity({ url: 'https://a.com/', startUrl: 'https://a.com/', domain: 'a.com', home, pages: {} }).some((e) => e.title === 'Has physical shops');
  };
  assert.ok(hasShops('A troca poderá ser efetuada numa das lojas VIELA'));
  assert.ok(hasShops('Collect your order at one of our stores'));
  assert.ok(hasShops('<a href="/pages/x">Lojas</a>'));
  assert.ok(!hasShops('Returns are not possible in a physical store'));
  assert.ok(!hasShops('We have no physical store'));
});

test('the Klaviyo snippet is not mistaken for review apps', () => {
  assert.deepEqual(reviews('<script>var MetafieldYotpoRating = null; var MetafieldLooxRating = null; var okendoProduct = null</script>'), { 'No reviews found': 0 });
});

test('borrowed brand names are noticed, the brands themselves are not', () => {
  for (const url of ['https://nike-outlet.com/', 'https://www.paypa1.com/', 'https://paypal.com.example.net/']) assert.ok(borrowedBrand(url), url);
  for (const url of ['https://www.nike.com/', 'https://www.amazon.co.uk/', 'https://vielastore.com/', 'https://pineapple-farm.com/']) assert.equal(borrowedBrand(url), null, url);
});

test('reviews imported from AliExpress are noticed once, as reviews', () => {
  const review = (id) => `<div class="jdgm-rev" data-review-id="${id}"><img data-src="https://ae01.alicdn.com/kf/U${id}.jpg"><br></div>`;
  const widget = review(1) + review(2) + review(3);
  const page = parsePage({ url: 'https://shop.com/', body: `${widget}${widget}<img src="/own.jpg">` });
  assert.equal(page.reviews.shown, 3);
  assert.ok(!page.reviews.assets.includes('/own.jpg'));
  const site = { home: page, productPages: [], platform: 'Shopify' };
  assert.ok(checkReviews(site).find((e) => e.title === 'Reviews copied from a supplier').strong);
  assert.ok(!checkCode(site).some((e) => e.title === 'Loads drop shipping supplier code'));
});

test('copied reviews are enough for "likely" only if several and unverified', () => {
  const total = (photos, verified = 0) => {
    const body = [1, 2, 3, 4].map((id) => `<div class="review" data-review-id="${id}" data-verified-buyer="${id <= verified}">${id <= photos ? `<img src="https://ae01.alicdn.com/kf/${id}.jpg">` : ''}</div>`).join('');
    const home = parsePage({ url: 'https://shop.com/', body });
    // An old domain and physical shops must not hide it.
    return score([...checkReviews({ home, productPages: [], platform: 'Shopify' }), { points: -10 }, { points: -12 }]);
  };
  assert.ok(total(3) >= 60);
  assert.ok(total(3, 4) >= 30 && total(3, 4) < 60);
  assert.ok(total(1) < 30);
  assert.equal(total(0), 0);
});

test('a discount for an email address is noticed, other discounts are not', () => {
  const offer = (body) => emailOffer(parsePage({ url: 'https://shop.com/', body }));
  assert.equal(offer('<p>Students get an extra 12% off</p><p>Get 10% off when you sign up for emails</p>'), 'Get 10% off when you sign up for emails');
  assert.ok(offer('<h3>Get 15% off your first order</h3><form><input type="email" placeholder="you@example.com"></form>'));
  assert.ok(offer('<p>Subscreva a newsletter e receba 10% de desconto</p>'));
  assert.ok(offer('<script>popup({title: "Enter your email for 20% off"})</script>'));
  assert.equal(offer('<p>Holiday sale: up to 60% off</p><input type="email">'), null);
  assert.equal(offer('<p>20% off all lamps</p><p>Free returns</p>'), null);
  assert.equal(offer('<script>var a={"label":"20% off","email":"x"}</script>'), null);
});

test('complaints in the store\u2019s reviews are counted, praise and denials are not', () => {
  const run = (...reviews) => {
    const body = reviews.map(([rating, text], i) => `<div class="jdgm-rev" data-review-id="${i}"><span data-score="${rating}"></span><p>${text}</p></div>`).join('');
    return checkComplaints({ home: parsePage({ url: 'https://shop.com/', body }), productPages: [] });
  };
  const [supplier] = run([1, 'Just a dropshipping site.'], [2, 'Bad. Found the same lamp on AliExpress for 5 euro.']);
  assert.equal(supplier.title, 'Customers call it a drop shipper');
  assert.equal(supplier.strong, true);
  assert.deepEqual(supplier.examples, ['Just a dropshipping site.', 'Found the same lamp on AliExpress for 5 euro.']);
  assert.equal(run([1, 'Total scam!'], [1, 'My order never arrived.'], [1, 'Artigo enganoso'])[0].points, 10);
  for (const review of [[5, 'Much better than AliExpress'], [2, 'I thought this was a scam but it came'], [1, 'Too small']]) {
    assert.equal(run(review)[0].points, 0, review[1]);
  }
  assert.deepEqual(run(), []);
});

test('home-made countdown timers are recognised', () => {
  const pressure = (body) => {
    const home = parsePage({ url: 'https://shop.com/', body });
    return checkCode({ home, productPages: [] }).some((e) => e.title === 'Pressure selling widgets');
  };
  assert.ok(pressure('<p>23</p><p>HRS</p><p>:</p><p>22</p><p>MIN</p><p>:</p><p>52</p><p>SEC</p>'));
  assert.ok(!pressure('<p>Open 24 hours</p><p>Ready in 5 min</p>'));
});

test('delivery times are read from product pages if the shipping page has none', () => {
  const run = (text) => checkPolicies({ pages: { shipping: { text: 'See each product.' } }, productPages: [{ text }] }).map((e) => e.title);
  assert.ok(run('Portugal: 1-2 dias \u00fateis.').includes('Normal delivery times'));
  assert.ok(run('Delivery: 15-30 days').includes('Slow delivery times'));
});

test('hostile text does not slow the wording checks down', () => {
  const page = (text, script = '') => ({ url: 'https://a.com/', text, scripts: [script], assets: [], jsonLd: [], reviews: { shown: 0, verified: 0, assets: [], entries: [{ text, rating: 1 }] } });
  const start = performance.now();
  for (const home of [page('hrs\n'.repeat(3e5)), page(`hrs\n${':\n'.repeat(3e5)}`), page('5% off\n'.repeat(2e5)), page('not '.repeat(3e5)),
    page('', '5%'.repeat(5e5)), page('', 'a'.repeat(1e6))]) {
    checkCode({ home, productPages: [] });
    checkComplaints({ home, productPages: [] });
  }
  assert.ok(performance.now() - start < 3000);
});
