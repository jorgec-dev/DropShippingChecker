import { getDomainWithoutSuffix } from 'tldts';
import { collect } from './collect.js';
import { FetchError } from './safeFetch.js';
import { checkIntegrity } from './checks/integrity.js';
import { checkCode } from './checks/code.js';
import { checkCatalogue } from './checks/catalogue.js';
import { checkPolicies } from './checks/policies.js';

const MARKETPLACES = new Set(['aliexpress', 'alibaba', 'temu', 'amazon', 'ebay', 'etsy', 'walmart', 'shein', 'wish', 'dhgate', 'mercadolivre', 'mercadolibre']);
const CART = /\/(cart|basket|checkout|carrinho|cesta|carrito|panier|warenkorb|carrello)\b/i;

const LIKELY = 60;
const POSSIBLE = 30;
// Weak hints also occur on genuine small shops, so on their own they never reach "likely".
const CAP_WITHOUT_STRONG = 55;

export function normaliseUrl(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) throw new FetchError('BAD_URL', 'Enter a website address.');
  if (text.length > 2000) throw new FetchError('BAD_URL', 'That address is too long.');
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (!/^https?:$/.test(url.protocol)) throw new Error();
    if (!url.hostname.includes('.') && !url.hostname.startsWith('[')) throw new Error();
    url.hash = '';
    return url.href;
  } catch {
    throw new FetchError('BAD_URL', 'That is not a valid website address. Try something like example.com.');
  }
}

export function score(evidence) {
  const sum = evidence.reduce((total, item) => total + item.points, 0);
  const strong = evidence.some((item) => item.strong);
  return Math.max(0, Math.min(sum, strong ? 100 : CAP_WITHOUT_STRONG));
}

function decide(site, evidence) {
  const points = score(evidence);
  if (points >= LIKELY) return ['likely', points];
  if (points >= POSSIBLE) return ['possible', points];
  // A low score is only reassuring if there were products to look at.
  return [site.products.length ? 'unlikely' : 'unclear', points];
}

export async function analyse(input, options = {}) {
  const site = await collect(normaliseUrl(input), options);
  const result = {
    url: site.url, domain: site.domain, platform: site.platform, verdict: null, score: null,
    evidence: [], products: [], pagesRead: 0,
  };

  if (site.blocked) return { ...result, verdict: 'blocked' };
  if (site.limited) return { ...result, verdict: 'limited' };
  if (!site.home) throw new FetchError('BAD_STATUS', `The website answered with an error (${site.status}).`);

  result.pagesRead = new Set([site.home, ...Object.values(site.pages), ...site.productPages].map((p) => p.url)).size;
  if (MARKETPLACES.has(getDomainWithoutSuffix(site.url))) return { ...result, verdict: 'marketplace' };

  const integrity = checkIntegrity(site);
  const isStore = site.platform || site.products.length || site.home.isProduct || site.home.links.some((l) => CART.test(l.url));
  if (!isStore) return { ...result, verdict: 'not-a-store', evidence: integrity };

  result.evidence = [...integrity, ...checkCode(site), ...checkCatalogue(site), ...checkPolicies(site)];
  [result.verdict, result.score] = decide(site, result.evidence);
  result.products = site.products.slice(0, 8).map(({ title, url, price, compareAt }) => ({
    title, url: /^https?:/.test(url) ? url : null, price, compareAt,
  }));
  return result;
}
