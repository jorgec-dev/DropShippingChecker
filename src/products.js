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

export function fromJsonLd(page) {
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
