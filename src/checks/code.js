import { SUPPLIER_CODE } from './suppliers.js';

const REVIEW_IMPORTERS = [
  ['Ali Reviews', /alireviews|ali-reviews/i],
  ['Ryviu', /\bryviu\b/i],
  ['Areviews', /\bareviews\b/i],
];
const PRESSURE = [
  ['Sales pop-ups', /sales-?pop|fomo\.com|provesrc|beeketing/i],
  ['Countdown timers', /hurrify|countdown-?timer|urgency-?timer/i],
];
const THEMES = /["']?(?:schema_name|name)["']?\s*:\s*["'][^"']*\b(debutify|shrine|ecom ?turbo|booster)\b/i;

export function checkCode(site) {
  const evidence = [];
  const add = (points, title, detail, examples, strong = false) => evidence.push({ category: 'code', points, title, detail, examples, strong });

  const pages = [site.home, ...site.productPages];
  const code = pages.flatMap((page) => [...page.assets, ...page.scripts]).join('\n');
  const matches = (list) => list.flatMap(([name, pattern]) => {
    const match = pattern.exec(code);
    return match ? [`${name} (${match[0]})`] : [];
  });

  add(0, 'Store software', site.platform
    ? `Built with ${site.platform}. Genuine shops use it too, so this does not affect the result.`
    : 'No common store platform was recognised.');

  const suppliers = matches(SUPPLIER_CODE);
  if (suppliers.length) {
    add(35, 'Loads drop shipping supplier code', 'The pages load files or scripts tied to a drop shipping supplier or import tool.', suppliers, true);
  }
  const importers = matches(REVIEW_IMPORTERS);
  if (importers.length) {
    add(10, 'Imported reviews tool', 'Uses an app best known for copying reviews from AliExpress.', importers);
  }
  const pressure = matches(PRESSURE);
  if (/\b\d+ (people|customers|others) (are )?(viewing|looking at|watching)|sold in (the )?last \d+ (hours|minutes)/i.test(pages.map((p) => p.text).join('\n'))) {
    pressure.push('Live viewer or sales counts');
  }
  if (pressure.length) add(6, 'Pressure selling widgets', 'Uses urgency tactics common on drop shipping stores.', pressure);

  const theme = THEMES.exec(site.home.scripts.join('\n'));
  if (theme) add(10, 'Theme aimed at drop shippers', 'The store theme is marketed mainly to drop shippers.', [theme[1]]);

  if (!suppliers.length) add(0, 'No supplier code found', 'No known drop shipping tool showed up in the page code. Many of them leave no trace.');
  return evidence;
}
