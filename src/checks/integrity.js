import { getDomain } from 'tldts';
import { findJsonLd } from '../page.js';

const YEAR = 365.25 * 24 * 60 * 60 * 1000;
const FREE_MAIL = /(?<![\w.+-])[\w.+-]{1,64}@(gmail|outlook|hotmail|yahoo|icloud|aol|proton(mail)?|163|qq|126)\.[a-z.]{2,6}\b/i;
const REGISTRATION = /\b(VAT|NIPC|NIF|CIF|KvK|HRB|SIRET|SIREN|P\.? ?IVA|Partita IVA|USt-IdNr|Company (No|Number|Registration)|Registered in England)\b[^\n]{0,25}\d{5,}/i;
const STORES = /store[- ]?(locator|finder)|find[- ]a[- ]store|our[- ]stores|nossas-lojas|nuestras-tiendas|filialfinder/i;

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

  if (site.home.links.some((link) => STORES.test(link.url) || STORES.test(link.text))) {
    add(-12, 'Has physical shops', 'The site links to a store finder.');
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
