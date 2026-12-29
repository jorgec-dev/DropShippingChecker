/** A fetcher that serves pages from an object instead of the network. */
export function fakeFetcher(routes) {
  return async (input) => {
    const { href } = new URL(input);
    const route = routes[href];
    const { body = '', status = 200, type = 'text/html', headers = {} } = typeof route === 'object' ? route : { body: route };
    if (route === undefined) return { url: href, status: 404, headers: {}, body: '' };
    return { url: href, status, headers: { 'content-type': type, ...headers }, body };
  };
}

export const json = (value) => ({ body: JSON.stringify(value), type: 'application/json' });
export const registered = (date) => json({ events: [{ eventAction: 'registration', eventDate: date }] });

const shopifyHead = '<script src="https://cdn.shopify.com/s/app.js"></script>';
export const shopifyHome = (extra = '') => `<html><head><title>Shop</title>${shopifyHead}</head><body>
  <a href="/pages/shipping">Shipping</a><a href="/pages/contact">Contact</a><a href="/cart">Cart</a>${extra}</body></html>`;

export const product = (index, overrides = {}) => ({
  title: `Thing ${index}`, handle: `thing-${index}`, vendor: 'Shop', body_html: '<p>Nice.</p>',
  images: [{ src: `https://cdn.shopify.com/thing-${index}.jpg` }], options: [{ name: 'Size', values: ['S', 'M'] }],
  variants: [{ sku: `TH-${index}`, price: '20.00', compare_at_price: null }], ...overrides,
});
