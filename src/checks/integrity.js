import { getDomain, parse } from 'tldts';
import { findJsonLd } from '../page.js';

const YEAR = 365.25 * 24 * 60 * 60 * 1000;
const FREE_MAIL = /(?<![\w.+-])[\w.+-]{1,64}@(gmail|outlook|hotmail|yahoo|icloud|aol|proton(mail)?|163|qq|126)\.[a-z.]{2,6}\b/i;
const REGISTRATION = /\b(VAT|NIPC|NIF|CIF|KvK|HRB|SIRET|SIREN|P\.? ?IVA|Partita IVA|USt-IdNr|Company (No|Number|Registration)|Registered in England)\b[^\n]{0,25}\d{5,}/i;
const STORES = /store[- ]?(locator|finder)|find[- ]a[- ]store|our[- ]stores|nossas-lojas|nuestras-tiendas|filialfinder|^(as |las )?(nossas |nuestras )?(lojas|tiendas)( f[ií]sicas)?$|\/(pages\/)?(lojas|tiendas)\/?$/i;
// Collecting from, or exchanging in, a shop. A bare "physical store" could be "we have no physical store".
const IN_STORE = /\b(levant\w{1,8}|recolh\w{1,8}|troca\w{0,8}|recog\w{1,8}|cambi\w{1,8}|collect\w{0,5}|pick(ed)?[- ]?up|exchange\w{0,2}|return\w{0,3})\b[^.\n]{0,80}\b(lojas? f[ií]sicas?|nas nossas lojas|numa das (nossas )?lojas|tiendas? f[ií]sicas?|(in|at|to) (one of )?our (physical )?(stores|shops)|physical (store|shop)s?)/i;
const NEGATED = /\b(no|not|n[ãa]o|without|sem|sin|don['’]t|cannot|can['’]t)\b/i;

// Names that copycat stores and phishing pages borrow most, limited to ones with no everyday meaning.
const BRANDS = new Set(['paypal', 'amazon', 'aliexpress', 'ebay', 'nike', 'adidas', 'gucci', 'prada', 'rolex', 'pandora', 'rayban',
  'louisvuitton', 'balenciaga', 'lululemon', 'birkenstock', 'skechers', 'zara', 'ikea', 'dyson', 'lego', 'microsoft', 'samsung',
  'netflix', 'facebook', 'instagram', 'whatsapp', 'worten', 'decathlon', 'primark', 'zalando', 'shein', 'temu']);

/** A brand named in an address that is not the brand's own: nike-outlet.com, paypa1.com, paypal.com.example.net */
export function borrowedBrand(url) {
  const { domainWithoutSuffix: name, subdomain } = parse(url);
  if (!name || BRANDS.has(name)) return null;
  const letters = (text) => text.replace(/[01357]/g, (digit) => ({ 0: 'o', 1: 'l', 3: 'e', 5: 's', 7: 't' })[digit]);
  const posing = /(?:^|\.)([^.]+)\.(?:com|net|org|co)(?:\.|$)/.exec(subdomain ?? '')?.[1];
  return [...name.split('-'), posing ?? ''].map(letters).find((part) => BRANDS.has(part)) ?? null;
}

export function checkIntegrity(site, now = Date.now()) {
  const evidence = [];
  const add = (points, title, detail, examples) => evidence.push({ category: 'integrity', points, title, detail, examples });

  if (site.certificateError) {
    add(8, 'Invalid security certificate', site.certificateError);
  } else if (site.url.startsWith('http:')) {
    add(8, 'No secure connection', 'The site loads over plain http, which is unusual for a store that takes payments.');
  } else {
    add(0, 'Secure connection', 'The site uses https with a valid certificate.');
  }

  if (site.screened) {
    add(0, 'Not a known dangerous site', 'The domain is not on Cloudflare’s list of malware and phishing sites. New threats may not be listed yet.');
  } else if (site.screened === false) {
    add(0, 'Not checked for known threats', 'The list of malware and phishing sites could not be reached.');
  }
  const brand = borrowedBrand(site.url);
  if (brand) {
    add(8, 'Uses a well-known brand name', `The address contains “${brand}” but is not that brand’s main domain. It may be a reseller or a copycat, so be careful with payment details.`);
  }

  const original = getDomain(site.startUrl);
  if (original && original !== site.domain) {
    add(0, 'Redirects to another domain', `${original} leads to ${site.domain}, which is the site that was checked.`);
  }
  if (/\.myshopify\.com$/.test(new URL(site.url).hostname)) {
    add(8, 'No domain of its own', 'The store runs on a free myshopify.com address.');
  }

  if (site.registeredAt) {
    const years = (now - site.registeredAt) / YEAR;
    const since = site.registeredAt.toLocaleDateString('en-GB', { year: 'numeric', month: 'long', timeZone: 'UTC' });
    if (years < 0.5) add(12, 'Very new domain', `Registered in ${since}, less than six months ago.`);
    else if (years < 1) add(8, 'New domain', `Registered in ${since}, less than a year ago.`);
    else if (years >= 12) add(-10, 'Long-standing domain', `Registered in ${since}.`);
    else if (years >= 6) add(-5, 'Established domain', `Registered in ${since}.`);
    else add(0, 'Domain age', `Registered in ${since}.`);
  } else {
    add(0, 'Domain age unknown', 'The registry does not publish a registration date for this domain.');
  }

  const pages = [site.home, ...Object.values(site.pages)];
  const text = pages.map((page) => page.text).join('\n');
  const company = REGISTRATION.exec(text);
  if (company) add(-5, 'Names a registered company', 'A company or tax number is published.', [company[0]]);

  const inStore = IN_STORE.exec(text);
  if (site.home.links.some((link) => STORES.test(link.url) || STORES.test(link.text))) {
    add(-12, 'Has physical shops', 'The site links to a list of its shops.');
  } else if (inStore && !NEGATED.test(inStore[0])) {
    add(-12, 'Has physical shops', 'Orders can be collected, exchanged or returned in a shop.', [inStore[0]]);
  }

  // Missing contact details only mean something if a contact page was read.
  if (site.pages.contact) {
    const address = findJsonLd(pages.map((p) => p.jsonLd), ['PostalAddress']).some((a) => a.streetAddress);
    const phone = pages.some((p) => p.links.some((l) => l.url.startsWith('tel:'))) || /(\+|\b00)\d[\d\s().-]{7,}\d/.test(text);
    const freeMail = FREE_MAIL.exec(text);
    if (freeMail) add(8, 'Uses a free email account', 'The contact address is not on the store’s own domain.', [freeMail[0]]);
    if (!address && !phone && !company) {
      add(5, 'Thin contact details', 'No phone number, structured address or company number was found.');
    }
  }
  return evidence;
}
