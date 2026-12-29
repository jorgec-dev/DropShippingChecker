import { getDomain } from 'tldts';
import { safeFetch } from './safeFetch.js';
import { parsePage } from './page.js';
import { fromPage, fromShopify, fromWooCommerce, judgeMeUrl } from './products.js';

const PAGE_KINDS = {
  shipping: /shipping|delivery|env[ií]os?\b|entregas?\b|livraison|versand|spedizion/i,
  returns: /refund|return|devolu|reembols|retour|r[uü]ckgabe|widerruf|rimbors/i,
  contact: /contact|kontakt|contatt|impressum|imprint|legal-notice/i,
  about: /about|sobre|quienes-somos|quem-somos|a-propos|ueber-uns|chi-siamo/i,
  terms: /terms|t[eé]rminos|termos|conditions-generales|\bagb\b|termini/i,
};
const PRODUCT_PATH = /\/(products?|produtos?|productos?|produits?|produkte?|prodotti|item|dp|p)\/[^/?]+/i;
const LISTING_PATH = /\/(collections?|shop|store|category|categoria|product-category|loja|tienda|catalog\w*)(\/[^/]+)*\/?$/i;
const MAX_PRODUCT_PAGES = 10; // read one by one when there is no catalogue
const CHALLENGE = /<title>\s*(just a moment|attention required|access denied|are you a robot|robot or human|pardon our interruption)/i;

export function detectPlatform(page) {
  const code = [...page.assets, ...page.scripts].join('\n');
  if (/cdn\.shopify\.com|\/cdn\/shop\/|Shopify\.(theme|shop)\b/.test(code)) return 'Shopify';
  if (/plugins\/woocommerce|woocommerce_params/i.test(code) || /woocommerce/i.test(page.generator)) return 'WooCommerce';
  if (/static\/version\d+\/frontend|Magento_/i.test(code)) return 'Magento';
  if (/cdn\d*\.bigcommerce\.com/i.test(code)) return 'BigCommerce';
  if (/\bvar prestashop\s*=/.test(code) || /prestashop/i.test(page.generator)) return 'PrestaShop';
  if (/cdn\.shoplazza|shoplazza/i.test(code)) return 'Shoplazza';
  if (/shopline(app|img)?\.com|myshopline/i.test(code)) return 'SHOPLINE';
  if (/ecwid\.com/i.test(code)) return 'Ecwid';
  if (/vtex(assets|commercestable|img)/i.test(code)) return 'VTEX';
  if (/nuvemshop|tiendanube/i.test(code)) return 'Nuvemshop';
  return null;
}

/** Best important page of each kind, taken from the links on the home page. */
export function pickPages(page, platform) {
  const domain = getDomain(page.url) ?? new URL(page.url).hostname;
  const links = page.links.filter((l) => /^https?:/.test(l.url) && (getDomain(l.url) ?? new URL(l.url).hostname) === domain);
  const picked = {};
  for (const [kind, pattern] of Object.entries(PAGE_KINDS)) {
    const found = links.find((l) => pattern.test(new URL(l.url).pathname) && !PRODUCT_PATH.test(l.url))
      ?? links.find((l) => l.text.length < 40 && pattern.test(l.text) && !PRODUCT_PATH.test(l.url));
    if (found) picked[kind] = found.url;
  }
  if (platform === 'Shopify') {
    picked.shipping ??= new URL('/policies/shipping-policy', page.url).href;
    picked.returns ??= new URL('/policies/refund-policy', page.url).href;
    picked.contact ??= new URL('/policies/contact-information', page.url).href;
  }
  const listing = platform === 'Shopify' ? new URL('/collections/all', page.url).href
    : links.find((l) => LISTING_PATH.test(new URL(l.url).pathname) && !PRODUCT_PATH.test(new URL(l.url).pathname))?.url;
  return { picked, listing, productLinks: productLinksOf(page) };
}

/** Links to different products; the same product is often linked per colour or per collection. */
export function productLinksOf(page) {
  const { origin } = new URL(page.url);
  const found = new Set();
  for (const link of page.links) {
    const url = new URL(link.url);
    if (url.origin !== origin || !PRODUCT_PATH.test(url.pathname)) continue;
    url.pathname = url.pathname.replace(/\/collections\/[^/]+(?=\/products\/)/, '');
    for (const key of [...url.searchParams.keys()]) if (/^(variant|utm_\w+|pr_\w+|_\w+)$/.test(key)) url.searchParams.delete(key);
    found.add(url.href);
  }
  return [...found];
}

/** Runs at most `limit` calls at once, so one check does not hit a site with a burst. */
function polite(task, limit = 3) {
  const waiting = [];
  let active = 0;
  return async (...args) => {
    if (active >= limit) await new Promise((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await task(...args);
    } finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  };
}

async function domainRegistration(domain, fetcher, signal) {
  if (!domain) return null;
  try {
    const response = await fetcher(`https://rdap.org/domain/${domain}`, {
      accept: 'application/rdap+json, application/json', timeout: 8000, maxBytes: 500_000, signal,
    });
    if (response.status !== 200) return null;
    const date = JSON.parse(response.body).events?.find((e) => e.eventAction === 'registration')?.eventDate;
    const time = Date.parse(date);
    return Number.isNaN(time) ? null : new Date(time);
  } catch {
    return null; // Many country registries publish no registration date.
  }
}

/** Downloads everything the checks look at. Only a home page failure is fatal. */
export async function collect(startUrl, { fetcher = safeFetch, signal } = {}) {
  const domain = getDomain(startUrl);
  const registration = domainRegistration(domain, fetcher, signal);

  let certificateError = null;
  let home;
  try {
    home = await fetcher(startUrl, { signal });
  } catch (error) {
    if (error.code !== 'CERTIFICATE') throw error;
    // Nothing secret is sent, so the page can still be read and the fault reported.
    certificateError = error.message;
    home = await fetcher(startUrl, { signal, insecure: true });
  }

  const site = {
    startUrl, url: home.url, screened: home.screened, domain: getDomain(home.url) ?? new URL(home.url).hostname, certificateError,
    status: home.status, blocked: false, limited: false, platform: null, home: null, pages: {}, productPages: [],
    products: [], productSource: null, catalogueLimited: false, productPageHasGtin: false, registeredAt: await registration,
  };
  if (site.domain !== domain) site.registeredAt = await domainRegistration(getDomain(home.url), fetcher, signal);

  // Checked first: rate limiting often arrives with a challenge page, but passes with time.
  if (home.status === 429) {
    site.limited = true;
    return site;
  }
  if (home.headers['cf-mitigated'] || [401, 403, 503].includes(home.status) || CHALLENGE.test(home.body)) {
    site.blocked = true;
    return site;
  }
  if (home.status >= 400) return site;

  site.home = parsePage(home);
  site.platform = detectPlatform(site.home);

  let slowDown = false; // the site refused an ordinary page, so stop asking for extra ones
  const get = polite(async (url, { catalogue, extra, ...options } = {}) => {
    if (extra && slowDown) return null;
    try {
      const response = await fetcher(url, { signal, insecure: Boolean(certificateError), ...options });
      if (response.status === 429) {
        if (catalogue) site.catalogueLimited = true;
        else slowDown = true;
      }
      return response.status === 200 && !response.truncated ? response : null;
    } catch {
      return null;
    }
  });
  const getPage = async (url, options) => {
    const response = await get(url, options);
    return response && /html/i.test(response.headers['content-type'] ?? 'html') ? parsePage(response) : null;
  };
  const getJson = async (path) => {
    const response = await get(new URL(path, home.url).href, { accept: 'application/json', maxBytes: 12_000_000, catalogue: true });
    try { return response && JSON.parse(response.body); } catch { return null; }
  };

  const { picked, listing, productLinks } = pickPages(site.home, site.platform);
  // The catalogue goes first: it is the best evidence, and sites may limit later requests.
  if (site.platform === 'Shopify') {
    site.products = fromShopify(await getJson('/products.json?limit=100'), home.url);
  } else if (site.platform === 'WooCommerce') {
    site.products = fromWooCommerce(await getJson('/wp-json/wc/store/v1/products?per_page=100'));
  }
  if (site.products.length) site.productSource = 'catalogue';

  // One page often covers several topics, such as shipping and returns.
  const requests = new Map([...new Set(Object.values(picked))].map((url) => [url, getPage(url)]));
  const readPages = Promise.all(Object.entries(picked).map(async ([kind, url]) => [kind, await requests.get(url)]));

  let candidates = site.products.slice(0, 3).map((p) => p.url);
  if (!site.products.length) {
    candidates = productLinks;
    if (candidates.length < MAX_PRODUCT_PAGES && listing) {
      const listed = await getPage(listing, { extra: true });
      if (listed) candidates = [...new Set([...candidates, ...productLinksOf(listed)])];
    }
    candidates = candidates.filter((url) => url !== site.home.url).slice(0, MAX_PRODUCT_PAGES);
  }
  site.productPages = (await Promise.all(candidates.filter(Boolean).map((url) => getPage(url, { extra: true })))).filter(Boolean);
  if (site.home.isProduct) site.productPages.unshift(site.home);
  site.productPageHasGtin = site.productPages.some((page) => fromPage(page).some((p) => p.gtin));

  if (!site.products.length) {
    const seen = new Set();
    site.products = [site.home, ...site.productPages].flatMap(fromPage).filter((product) => {
      const key = `${product.url} ${product.title}`;
      return !seen.has(key) && seen.add(key);
    });
    if (site.products.length) site.productSource = 'pages';
  }

  // Review apps add reviews by script, so they are read from where the script would get them.
  await Promise.all(site.productPages.slice(0, 5).map(async (page) => {
    const url = judgeMeUrl(page);
    const read = async (address) => {
      const response = await get(address, { accept: 'application/json', insecure: false });
      try {
        return response && parsePage({ url: address, body: String(JSON.parse(response.body).html ?? '') }).reviews;
      } catch {
        return null; // not the expected answer
      }
    };
    const reviews = url && await read(url);
    if (!reviews) return;
    site.reviewsRead = true;
    if (reviews.shown > page.reviews.shown) page.reviews = reviews;
    // The newest are mostly praise, so the lowest rated are read too, only to look for complaints.
    if (reviews.shown) page.lowReviews = (await read(`${url}&sort_by=rating&sort_dir=asc`))?.entries;
  }));

  site.pages = Object.fromEntries((await readPages).filter(([, page]) => page));
  return site;
}
