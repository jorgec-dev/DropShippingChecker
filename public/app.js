const form = document.querySelector('#form');
const input = document.querySelector('#url');
const button = form.querySelector('button');
const error = document.querySelector('#error');
const status = document.querySelector('#status');
const result = document.querySelector('#result');

const VERDICTS = {
  likely: ['Likely drop shipping', 'Strong signs link this store to a drop shipping supplier.'],
  possible: ['Possibly drop shipping', 'There are some signs, but they are not conclusive.'],
  unlikely: ['Probably not drop shipping', 'Few or no signs of drop shipping turned up.'],
  unclear: ['Not enough to tell', 'Few signs turned up, but the products could not be read, so this is not a clean bill of health.'],
  'not-a-store': ['Not an online store', 'No products, cart or store software was found.'],
  marketplace: ['This is a marketplace', 'Many independent sellers trade here, so the site as a whole cannot be judged. Check a seller’s own website instead.'],
  limited: ['The site asked us to slow down', 'It is limiting requests right now. Try again in a few minutes.'],
  blocked: ['The site blocked the check', 'It turns away automated visitors, so nothing could be read. This says nothing about whether it is drop shipping.'],
};
const GROUPS = {
  products: 'Products', reviews: 'Reviews', code: 'Front-end code', policies: 'Shipping and policies', integrity: 'Site integrity',
};

// Text from checked sites is untrusted, so it is only ever added as text nodes.
function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((child) => child != null));
  return node;
}

function finding(item) {
  const sign = item.points > 0 ? 'for' : item.points < 0 ? 'against' : '';
  const points = item.points > 0 ? `+${item.points}` : item.points < 0 ? `−${-item.points}` : '–';
  return element('li', sign,
    element('span', 'points', points),
    element('div', 'finding',
      element('b', '', item.title),
      element('p', '', item.detail),
      ...(item.examples ?? []).map((example) => element('p', 'example', example))));
}

function productTable(products) {
  const rows = products.map((product) => {
    const name = product.url ? element('a', '', product.title) : product.title;
    if (product.url) Object.assign(name, { href: product.url, target: '_blank', rel: 'noopener noreferrer nofollow' });
    const price = element('td', '');
    if (product.compareAt > product.price) price.append(element('s', '', product.compareAt.toFixed(2)));
    price.append(product.price == null ? 'Not shown' : product.price.toFixed(2));
    return element('tr', '', element('td', '', name), price);
  });
  return element('section', 'cell group', element('h3', '', 'Some of the products'),
    element('table', '',
      element('thead', '', element('tr', '', element('th', '', 'Product'), element('th', '', 'Price'))),
      element('tbody', '', ...rows)));
}

// Links only: these sites do not allow automated reading.
function elsewhere(domain) {
  const name = encodeURIComponent(domain);
  const sites = [
    ['Trustpilot', `https://www.trustpilot.com/review/${name}`],
    ['SmartCustomer', `https://www.smartcustomer.com/reviews/${name}`],
    ['Reddit', `https://www.reddit.com/search/?q=${encodeURIComponent(`"${domain}"`)}`],
    ['Google', `https://www.google.com/search?q=${encodeURIComponent(`"${domain}" reviews dropshipping OR scam`)}`],
  ];
  return element('section', 'cell group', element('h3', '', 'What customers say elsewhere'),
    element('p', '', 'These sites do not let the checker read them, so they are not part of the score. Look there for reports of drop shipping or misleading sales.'),
    element('p', 'links', ...sites.map(([label, href]) => Object.assign(element('a', '', label), { href, target: '_blank', rel: 'noopener noreferrer nofollow' }))));
}

function show(data) {
  const [title, summary] = VERDICTS[data.verdict];
  const heading = element('h2', '', title);
  heading.id = 'verdict';
  const top = element('header', `verdict ${data.verdict}`,
    element('div', 'cell', element('p', 'domain', data.domain), heading, element('p', '', summary)));
  if (data.score !== null) {
    top.append(element('div', 'score', element('strong', '', String(data.score)), element('span', '', 'out of 100')));
  }

  const groups = Object.entries(GROUPS).flatMap(([key, name]) => {
    const items = data.evidence.filter((item) => item.category === key)
      .sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
    return items.length ? [element('section', 'cell group', element('h3', '', name), element('ul', '', ...items.map(finding)))] : [];
  });

  result.replaceChildren(top);
  if (data.sum) {
    const { for: plus, against, note } = data.sum;
    result.append(element('section', 'cell group', element('h3', '', 'How the score adds up'),
      element('p', '', `${plus} points towards drop shipping, ${against} points against: ${data.score} out of 100.${note ? ` ${note}` : ''}`)));
  }
  result.append(...groups);
  if (data.products.length) result.append(productTable(data.products));
  if (data.score !== null || data.verdict === 'blocked' || data.verdict === 'limited') result.append(elsewhere(data.domain));
  if (data.score !== null) {
    result.append(element('footer', 'cell', element('p', 'note',
      'This is an estimate from public information, not proof. Drop shipping is legal, and a careful drop shipper can leave no trace. '
      + 'Plus points suggest drop shipping, minus points suggest a regular retailer.')));
  }
  result.hidden = false;
  result.focus({ preventScroll: true });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  error.textContent = '';
  result.hidden = true;
  button.disabled = true;
  status.textContent = 'Reading the site. This usually takes a few seconds.';
  try {
    const response = await fetch('/api/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: input.value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    show(data);
  } catch (problem) {
    error.textContent = problem instanceof TypeError || problem instanceof SyntaxError
      ? 'The checker could not be reached. Check your connection and try again.'
      : problem.message;
    input.focus();
  } finally {
    status.textContent = '';
    button.disabled = false;
  }
});
