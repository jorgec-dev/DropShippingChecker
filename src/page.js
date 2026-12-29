import { Parser } from 'htmlparser2';

const HIDDEN = new Set(['script', 'style', 'noscript', 'template', 'svg']);
const BLOCKS = new Set(['p', 'div', 'li', 'td', 'th', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'address', 'tr', 'ul', 'dt', 'dd']);
// One element per review in common review apps and themes.
const REVIEW_CLASSES = new Set(['jdgm-rev', 'spr-review', 'stamped-review', 'yotpo-review', 'review', 'review-item', 'review-card', 'product-review', 'customer-review']);
const ASSET_TAGS = new Set(['script', 'img', 'source', 'link', 'iframe']);

// The parser's cost grows with the square of the nesting depth. Real pages stay far below this.
const MAX_DEPTH = 2000;
const TOO_DEEP = Symbol('too deep');

const tidy = (text) => text.replace(/\s+/g, ' ').trim();
const lines = (chunks) => chunks.join('').split('\n').map(tidy).filter(Boolean).join('\n');

/**
 * Parses one fetched HTML page into the parts the checks need.
 * Works as a stream. Reading stops at absurd nesting, keeping what was found so far.
 */
export function parsePage({ url, body }) {
  const page = { url, title: '', generator: '', isProduct: false, assets: [], scripts: [], jsonLd: [], links: [], images: [], text: '', reviews: { shown: 0, verified: 0, assets: [], entries: [] } };
  let review = null; // the one being read, unless it is a repeat
  const reviewIds = new Set();
  let reviewDepth = 0; // nesting level of the review being read, 0 outside reviews
  const text = [];
  let depth = 0;
  let hidden = 0;
  let script = null;
  let link = null;
  let inTitle = false;

  const parser = new Parser({
    onopentag(name, attributes) {
      if (++depth > MAX_DEPTH) throw TOO_DEEP;
      if (!hidden && attributes.class?.split(/\s+/).some((token) => REVIEW_CLASSES.has(token))) {
        // Some pages contain the same review widget twice.
        const id = attributes['data-review-id'];
        if (!id || !reviewIds.has(id)) {
          page.reviews.shown++;
          if (attributes['data-verified-buyer'] === 'true') page.reviews.verified++;
          if (!reviewDepth) review = { rating: NaN, text: [] };
        }
        reviewDepth ||= depth;
        if (id) reviewIds.add(id);
      }
      if (review && Number.isNaN(review.rating)) review.rating = Number.parseFloat(attributes['data-score'] ?? attributes['data-rating']);
      // Things the page loads or runs, as opposed to things it merely links to or
      // writes about. A blog post mentioning AliExpress must not count as evidence.
      if (ASSET_TAGS.has(name) && !(name === 'link' && /canonical|alternate/i.test(attributes.rel ?? ''))) {
        for (const [key, value] of Object.entries(attributes)) {
          if (/^(src|srcset|href|data-.*src.*)$/.test(key)) {
            page.assets.push(value);
            if (reviewDepth) page.reviews.assets.push(value);
          }
        }
      }
      if (name === 'script' && !attributes.src) script = { type: attributes.type ?? '', code: [] };
      if (name === 'title' && !hidden && !page.title) inTitle = true;
      if (name === 'a' && attributes.href) link = { href: attributes.href, text: [] };
      if (name === 'meta') {
        if (attributes.name === 'generator') page.generator += ` ${attributes.content ?? ''}`;
        if (attributes.property === 'og:image' && attributes.content) page.images.push(attributes.content);
        if (attributes.property === 'og:type' && /product/i.test(attributes.content ?? '')) page.isProduct = true;
      }
      if (HIDDEN.has(name)) hidden++;
      if (BLOCKS.has(name)) {
        text.push('\n');
        review?.text.push('\n');
      }
      // Marks where an address is asked for; the wording is often only a placeholder.
      if (name === 'input' && !hidden && (attributes.type === 'email' || /\bemail\b/i.test(attributes.name ?? ''))) text.push('\nEmail\n');
    },
    ontext(chunk) {
      if (script) script.code.push(chunk);
      else if (inTitle) page.title += chunk;
      else if (!hidden) {
        text.push(chunk);
        link?.text.push(chunk);
        review?.text.push(chunk);
      }
    },
    onclosetag(name) {
      if (depth === reviewDepth) {
        reviewDepth = 0;
        if (review) page.reviews.entries.push({ rating: review.rating, text: lines(review.text) });
        review = null;
      }
      depth--;
      if (HIDDEN.has(name)) hidden--;
      if (BLOCKS.has(name)) text.push('\n');
      if (name === 'title') inTitle = false;
      if (name === 'a' && link) {
        try {
          const target = new URL(link.href, url);
          target.hash = '';
          page.links.push({ url: target.href, text: tidy(link.text.join('')) });
        } catch { /* not a usable link */ }
        link = null;
      }
      if (name === 'script' && script) {
        const code = script.code.join('');
        if (script.type === 'application/ld+json') {
          try { page.jsonLd.push(JSON.parse(code)); } catch { /* invalid JSON-LD is common */ }
        } else {
          page.scripts.push(code);
        }
        script = null;
      }
    },
  }, { decodeEntities: true });
  try {
    parser.end(body);
  } catch (error) {
    if (error !== TOO_DEEP) throw error;
  }

  page.title = tidy(page.title);
  page.text = lines(text);
  return page;
}

export const htmlToText = (html) => tidy(parsePage({ url: 'about:blank', body: String(html ?? '') }).text);

/** Every JSON-LD node of the given types, at any reasonable depth. */
export function findJsonLd(blocks, types) {
  const found = [];
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 12) return;
    if (!Array.isArray(node) && [node['@type']].flat().some((type) => types.includes(type))) found.push(node);
    for (const child of Object.values(node)) visit(child, depth + 1);
  };
  visit(blocks, 0);
  return found;
}
