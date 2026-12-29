import {
  ALIEXPRESS_SKU, CJ_SKU, SUPPLIER_DESCRIPTION, SUPPLIER_IMAGE, SUPPLIER_VENDOR,
} from './suppliers.js';

const DEPARTMENTS = {
  kitchen: /kitchen|knife|cooking|blender|cup\b|mug\b/i,
  pets: /\b(pet|dog|cat|puppy)s?\b/i,
  beauty: /makeup|skin|hair|nail|facial|massage/i,
  electronics: /usb|wireless|bluetooth|charger|\bled\b|projector|camera/i,
  baby: /\b(baby|kids?|toddler|toy)s?\b/i,
  car: /\b(car|vehicle|motorcycle)\b/i,
  jewellery: /necklace|earring|bracelet|\bring\b/i,
  garden: /garden|outdoor|solar|camping/i,
  fitness: /fitness|yoga|gym|posture/i,
  clothing: /shirt|dress|hoodie|jacket|shoes|leggings/i,
};

export function checkCatalogue(site) {
  const { products } = site;
  const evidence = [];
  const add = (points, title, detail, examples, strong = false) => evidence.push({ category: 'products', points, title, detail, examples, strong });

  if (!products.length) {
    add(0, 'No products could be read', site.catalogueLimited
      ? 'The site limited our requests, so its catalogue was not read. Try again in a few minutes.'
      : 'The site has no public product list, or it only appears after scripts run in a browser.');
    return evidence;
  }
  const total = products.length;
  add(0, 'Products examined', site.productSource === 'catalogue'
    ? `Read ${total} product${total === 1 ? '' : 's'} from the store’s public catalogue.`
    : `Read ${total} product${total === 1 ? '' : 's'} from individual pages, because ${site.catalogueLimited ? 'the site limited our requests' : 'the full catalogue is not public'}.`);

  // One stray match may be a leftover, unless there is little else to go by.
  const supplierMatch = (full, title, describe, test, example) => {
    const found = products.filter(test);
    if (!found.length) return;
    const pattern = found.length >= 3 || (found.length / total >= 0.1 && (found.length >= 2 || total <= 3));
    add(pattern ? full : Math.round(full / 2), title, `${describe} (${found.length} of ${total}).`, found.slice(0, 3).map(example), pattern);
  };
  const isSupplierSku = (sku) => ALIEXPRESS_SKU.test(sku) || CJ_SKU.test(sku);
  const shipsFrom = (product) => product.options.find((o) => /^ships? from$/i.test(o.name.trim()));

  supplierMatch(45, 'Supplier product codes', 'Products carry item codes in AliExpress or CJdropshipping format',
    (p) => p.skus.some(isSupplierSku), (p) => `${p.title}: ${p.skus.find(isSupplierSku)}`);
  supplierMatch(30, 'Supplier photos', 'Product photos come from a supplier’s server or keep its file names',
    (p) => p.images.some((i) => SUPPLIER_IMAGE.test(i)), (p) => p.title);
  supplierMatch(40, 'Copied supplier descriptions', 'Descriptions contain text or code from AliExpress listings',
    (p) => SUPPLIER_DESCRIPTION.test(p.description), (p) => p.title);
  supplierMatch(35, 'Asks which country to ship from', 'Products have a “Ships From” choice, which AliExpress listings add',
    (p) => shipsFrom(p), (p) => `${p.title}: ${shipsFrom(p).values.slice(0, 4).join(', ')}`);
  supplierMatch(35, 'Supplier listed as the brand', 'The brand field names a drop shipping supplier',
    (p) => SUPPLIER_VENDOR.test(p.vendor), (p) => `${p.title}: ${p.vendor}`);

  if (total >= 5) {
    const discounts = products.map((p) => (p.price > 0 && p.compareAt > p.price ? 1 - p.price / p.compareAt : 0));
    const share = (minimum) => discounts.filter((d) => d >= minimum).length / total;
    if (share(0.4) >= 0.6) add(12, 'Almost everything is heavily discounted', `${Math.round(share(0.4) * 100)}% of products claim at least 40% off.`);
    else if (share(0.05) >= 0.7) add(5, 'Almost everything is on sale', `${Math.round(share(0.05) * 100)}% of products show a crossed-out price.`);
  }

  if (total >= 20) {
    const departments = Object.entries(DEPARTMENTS)
      .filter(([, pattern]) => products.filter((p) => pattern.test(p.title)).length / total >= 0.04).map(([name]) => name);
    if (departments.length >= 6) add(6, 'Unrelated mix of products', 'The range spans many unconnected departments.', departments);

    const days = products.map((p) => Date.parse(p.createdAt)).filter(Number.isFinite).sort((a, b) => a - b);
    const window = Math.ceil(days.length * 0.8);
    const bulk = days.length >= 20 && days.some((day, i) => days[i + window - 1] - day <= 2 * 86_400_000);
    if (bulk) add(6, 'Products added in bulk', 'At least 80% of the products were added within two days.');
  }

  if (products.some((p) => p.gtin) || site.productPageHasGtin) {
    add(-8, 'Products have barcodes', 'Official barcode numbers suggest established, traceable brands.');
  }
  return evidence;
}
