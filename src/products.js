import { findJsonLd, htmlToText as plain } from './page.js';

// Every source is converted to one shape:
// { title, url, vendor, price, compareAt, skus[], images[], options[{name, values[]}], description, createdAt, gtin }

const list = (value) => (Array.isArray(value) ? value : value == null ? [] : [value]);
const number = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export function fromShopify(data, origin) {
  return list(data?.products).filter((p) => p?.title).map((product) => {
    const variants = list(product.variants);
    const main = variants[0] ?? {};
    return {
      title: String(product.title),
      url: new URL(`/products/${encodeURIComponent(product.handle ?? '')}`, origin).href,
      vendor: product.vendor ?? '',
      price: number(main.price),
      compareAt: number(main.compare_at_price),
      skus: variants.map((v) => v.sku).filter(Boolean).map(String),
      images: list(product.images).map((i) => i?.src).filter(Boolean).map(String),
      options: list(product.options).map((o) => ({ name: String(o?.name ?? ''), values: list(o?.values).map(String) })),
      description: String(product.body_html ?? ''),
      createdAt: product.created_at ?? null,
      gtin: null,
    };
  });
}

export function fromWooCommerce(data) {
  return list(data).filter((p) => p?.name).map((product) => {
    const prices = product.prices ?? {};
    const scale = 10 ** (prices.currency_minor_unit ?? 2);
    const money = (value) => (number(value) === null ? null : number(value) / scale);
    return {
      title: plain(product.name),
      url: String(product.permalink ?? ''),
      vendor: product.brands?.[0]?.name ?? '',
      price: money(prices.price),
      compareAt: money(prices.regular_price),
      skus: [product.sku].filter(Boolean).map(String),
      images: list(product.images).map((i) => i?.src).filter(Boolean).map(String),
      options: list(product.attributes).map((a) => ({
        name: String(a?.name ?? ''), values: list(a?.terms).map((t) => String(t?.name ?? '')),
      })),
      description: String(product.description ?? ''),
      createdAt: null,
      gtin: null,
    };
  });
}

function fromJsonLd(page) {
  return findJsonLd(page.jsonLd, ['Product', 'ProductGroup']).filter((p) => p.name).map((product) => {
    const variants = list(product.hasVariant);
    const offer = list(product.offers)[0] ?? list(variants[0]?.offers)[0] ?? {};
    const gtinOf = (p) => p.gtin13 ?? p.gtin12 ?? p.gtin14 ?? p.gtin8 ?? p.gtin ?? null;
    return {
      title: plain(product.name),
      url: page.url,
      vendor: String(product.brand?.name ?? (typeof product.brand === 'string' ? product.brand : '')),
      price: number(offer.price ?? offer.lowPrice),
      compareAt: null,
      skus: [product, ...variants, ...list(product.offers)].map((p) => p?.sku).filter(Boolean).map(String),
      images: list(product.image).map((i) => (typeof i === 'string' ? i : i?.url ?? i?.contentUrl)).filter(Boolean).map(String),
      options: [],
      description: String(product.description ?? ''),
      createdAt: null,
      gtin: gtinOf(product) ?? variants.map(gtinOf).find(Boolean) ?? null,
    };
  });
}

const sameText = (a, b) => plain(a).toLowerCase() === plain(b).toLowerCase();
const handleOf = (url) => {
  try { return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? ''); } catch { return ''; }
};

/** The JSON object starting at `start`, found by matching braces outside strings. Nothing is executed. */
function objectAt(code, start) {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < code.length; i++) {
    const char = code[i];
    if (quoted) {
      if (char === '\\') i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return code.slice(start, i + 1);
  }
  return null;
}

/** Shopify themes embed the product, with every variant, as JSON for their own scripts. */
function embeddedProduct(page, title) {
  const handle = handleOf(page.url);
  let found = null;
  const visit = (node, depth) => {
    if (found || !node || typeof node !== 'object' || depth > 6) return;
    if (Array.isArray(node.variants) && node.variants[0]?.id
      && ((node.handle && node.handle === handle) || (title && node.title && sameText(node.title, title)))) {
      found = node;
      return;
    }
    for (const child of Object.values(node)) visit(child, depth + 1);
  };
  for (const script of page.scripts) {
    if (found) break;
    if (!script.includes('"variants"')) continue;
    // Either a block of pure data, or a product written into a line of code.
    const parts = /^\s*[[{]/.test(script) ? [script]
      : [...script.matchAll(/\{"id":\d{1,20},"title":"/g)].slice(0, 5).map((match) => objectAt(script, match.index));
    for (const part of parts) {
      try { visit(JSON.parse(part), 0); } catch { /* not plain JSON */ }
    }
  }
  return found;
}

/** "Ships From" with China among the choices, as shown on the page itself. */
function shipsFromOption(page) {
  const lines = page.text.split('\n');
  const at = lines.findIndex((line) => /^ships? from\s*:?$/i.test(line));
  const values = at < 0 ? [] : lines.slice(at + 1, at + 7);
  return values.some((value) => /^(mainland )?china\b|^CN$/i.test(value)) ? [{ name: 'Ships From', values }] : [];
}

/** The products a page describes, combining its structured data with what the theme embeds. */
export function fromPage(page) {
  const products = fromJsonLd(page);
  // With several products it is unclear which one the rest of the page is about.
  if (products.length > 1) return products;
  const embedded = embeddedProduct(page, products[0]?.title);
  if (!products.length && !embedded) return [];

  const product = products[0] ?? {
    title: plain(embedded.title), url: page.url, vendor: String(embedded.vendor ?? ''), price: null, compareAt: null,
    skus: [], images: [], options: [], description: String(embedded.description ?? ''), createdAt: null, gtin: null,
  };
  product.images = [...product.images, ...page.images];
  if (embedded) {
    const variants = list(embedded.variants);
    const cents = (value) => (Number.isInteger(value) ? value / 100 : number(value));
    product.price ??= cents(variants[0].price);
    // Only comparable if both prices are in the same currency and unit.
    if (cents(variants[0].price) === product.price) product.compareAt = cents(variants[0].compare_at_price);
    product.skus = [...new Set([...product.skus, ...variants.map((v) => v?.sku).filter(Boolean).map(String)])];
    product.images.push(...list(embedded.images).map((i) => (typeof i === 'string' ? i : i?.src)).filter(Boolean).map(String));
    product.options = list(embedded.options).map((option, index) => ({
      name: String(option?.name ?? option),
      values: [...new Set(variants.map((v) => v?.[`option${index + 1}`]).filter(Boolean).map(String))],
    }));
  }
  if (!product.options.some((option) => /^ships? from$/i.test(option.name.trim()))) product.options.push(...shipsFromOption(page));
  return [product];
}

/** Where Judge.me, a common review app, publishes the reviews its widget shows on this page. */
export function judgeMeUrl(page) {
  const code = page.scripts.join('\n');
  if (!/judge\.me|\bjdgm\b/i.test(code + page.assets.join('\n'))) return null;
  const shop = /Shopify\.shop\s*=\s*"([\w-]+\.myshopify\.com)"/.exec(code)?.[1];
  const id = /"product":\s*\{"id":\s*(\d{6,20})\b/.exec(code)?.[1];
  if (!shop || !id) return null;
  return `https://judge.me/reviews/reviews_for_widget?url=${shop}&shop_domain=${shop}&platform=shopify&page=1&per_page=20&product_id=${id}`;
}
