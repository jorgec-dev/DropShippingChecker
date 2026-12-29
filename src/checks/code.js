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

const PERCENT = /\b\d{1,2} ?% ?(off|discount|de desconto|desconto|de descuento|descuento|dto|de réduction|de remise|rabatt|di sconto)\b/i;
const PERCENT_LIMIT = /\b(up to|save up|até|hasta|jusqu|bis zu|fino a)\b/i;
const SIGN_UP = /\be-?mails?\b|newsletter|\bsubscri\w*|\bsign(ing)?[- ]?up\b|\bjoin (us|our|the)\b|inscrev\w*|subscrev\w*|\bjunte-se\b|suscr[ií]b\w*|inscri[vb]\w*|abonnier\w*|anmeld\w*|iscriv\w*/i;

/** "Get 10% off when you sign up", in the page or in the wording of a pop-up script. */
export function emailOffer(page) {
  const lines = page.text.split('\n').filter((line) => line.length <= 400);
  const offers = [...lines.keys()].filter((i) => PERCENT.test(lines[i]) && !PERCENT_LIMIT.test(lines[i]));
  // The offer is often a heading, with the form just below it. Another offer in between is a separate one.
  const below = (i) => {
    const next = lines.slice(i + 1, i + 4);
    const end = next.findIndex((line) => PERCENT.test(line));
    return next.slice(0, end < 0 ? undefined : end).join('\n');
  };
  const at = offers.find((i) => SIGN_UP.test(lines[i])) ?? offers.find((i) => SIGN_UP.test(below(i)));
  if (at !== undefined) return lines[at].slice(0, 160);
  for (const script of page.scripts) {
    let tries = 0;
    for (const { index } of script.matchAll(/\d ?%/g)) {
      if (++tries > 200) break;
      // Only within one piece of text, or unrelated settings would match.
      const before = script.slice(Math.max(0, index - 150), index).split(/["'`{}<>\n\\]/).at(-1);
      const text = before + script.slice(index, index + 150).split(/["'`{}<>\n\\]/)[0];
      if (PERCENT.test(text) && SIGN_UP.test(text) && !PERCENT_LIMIT.test(text)) return text.trim().slice(0, 160);
    }
  }
  return null;
}

const TIMER_UNITS = [/^(hrs?|hours|horas?)$/i, /^(mins?|minutes|minutos)$/i, /^(secs?|seconds|segs?|segundos)$/i];

/** Hours, minutes and seconds as separate labels, close together and in that order. */
function hasTimer(page) {
  const lines = page.text.split('\n');
  return lines.some((line, start) => {
    if (!TIMER_UNITS[0].test(line)) return false;
    const near = lines.slice(start, start + 9);
    const minutes = near.findIndex((l) => TIMER_UNITS[1].test(l));
    return minutes > 0 && near.slice(minutes).some((l) => TIMER_UNITS[2].test(l));
  });
}

export function checkCode(site) {
  const evidence = [];
  const add = (points, title, detail, examples, strong = false) => evidence.push({ category: 'code', points, title, detail, examples, strong });

  const pages = [site.home, ...site.productPages];
  // Photos inside reviews say something about the reviews, and are judged there.
  const code = pages.flatMap((page) => {
    const inReviews = new Set(page.reviews.assets);
    return [...page.assets.filter((asset) => !inReviews.has(asset)), ...page.scripts];
  }).join('\n');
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
  // Home-made timers show as separate units: 23 / HRS / : / 22 / MIN / : / 52 / SEC
  if (!pressure.some((name) => name.startsWith('Countdown')) && pages.some(hasTimer)) {
    pressure.push('Countdown timer');
  }
  if (pressure.length) add(6, 'Pressure selling widgets', 'Uses urgency tactics common on drop shipping stores.', pressure);

  const offer = [site.home, ...site.productPages].map(emailOffer).find(Boolean);
  if (offer) add(5, 'Discount in exchange for an email', 'Offers a percentage off for signing up. Drop shipping stores do this a lot, but so do many genuine shops, so it counts for little.', [offer]);

  const theme = THEMES.exec(site.home.scripts.join('\n'));
  if (theme) add(10, 'Theme aimed at drop shippers', 'The store theme is marketed mainly to drop shippers.', [theme[1]]);

  if (!suppliers.length) add(0, 'No supplier code found', 'No known drop shipping tool showed up in the page code. Many of them leave no trace.');
  return evidence;
}
