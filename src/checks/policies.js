const CHINA = '(china|shenzhen|guangzhou|guangdong|yiwu|hangzhou|zhejiang|dongguan)';
const FROM_SUPPLIER = new RegExp(`\\b(ship\\w*|sent|dispatch\\w*|deliver\\w*|fulfill?ed)\\b[^.\\n]{0,40}\\b(from|by) (our |the |an? )?((overseas|international|foreign|third[- ]party|chinese|global) )*(suppliers?\\b|manufacturers?\\b|(warehouses?|facility|facilities|factory) in ${CHINA}|${CHINA}\\b)`, 'i');
const NO_STOCK = /\b(we|store) (do not|don['’]t|does not) (hold|keep|carry|stock) (any )?(physical )?(stock|inventory)\b/i;
const MODEL = /\b(we (use|operate|run|follow|are)|our) [^.\n]{0,30}drop[- ]?ship(ping|per)? (model|business|store|company|basis)\b/i;
const RETURN_CHINA = new RegExp(`\\breturn(s|ed|ing)?\\b[^.\\n]{0,120}\\b${CHINA}\\b`, 'i');
const PLACEHOLDER = /\[(insert|your|store|company|link)[^\]\n]{0,40}\]|\byour-?(store|email)@|@example\.com/i;
const RANGE = /\b(\d{1,2})\s*(?:-|–|—|to|a|à|bis|and|e|y)\s*(\d{1,2})\s*(?:\w{1,12}\s+)?(?:days|dias|días|jours|tage|giorni)\b/gi;

/** Longest delivery estimate stated, ignoring return windows and similar periods. */
export function slowestDelivery(text) {
  let slowest = null;
  for (const sentence of text.split(/[\n.!?]+/)) {
    if (/refund|return|exchange|reembols|devolu|rembours|retour/i.test(sentence)) continue;
    for (const [phrase, from, to] of sentence.matchAll(RANGE)) {
      if (+to > +from && (!slowest || +to > slowest.to)) slowest = { from: +from, to: +to, phrase };
    }
  }
  return slowest;
}

export function checkPolicies(site) {
  const evidence = [];
  const add = (points, title, detail, examples, strong = false) => evidence.push({ category: 'policies', points, title, detail, examples, strong });

  const pages = Object.values(site.pages);
  if (!pages.length) {
    add(0, 'No policy pages could be read', 'No shipping, returns or contact page was found from the home page.');
    return evidence;
  }
  const text = [...pages, ...site.productPages].map((page) => page.text).join('\n');
  const quote = (match) => [match[0].replace(/\s+/g, ' ').slice(0, 160)];

  const direct = MODEL.exec(text) ?? NO_STOCK.exec(text) ?? FROM_SUPPLIER.exec(text);
  if (direct) add(35, 'Says orders come from a supplier', 'The store’s own text describes supplier fulfilment.', quote(direct), true);

  const returns = RETURN_CHINA.exec(text);
  if (returns) add(18, 'Returns go to China', 'The returns text points to an address in China.', quote(returns));

  const delivery = site.pages.shipping && slowestDelivery(site.pages.shipping.text);
  if (delivery && delivery.to >= 15) {
    add(12, 'Slow delivery times', 'Long estimates often mean parcels travel directly from an overseas supplier.', [delivery.phrase]);
  } else if (delivery) {
    add(0, 'Normal delivery times', 'The longest delivery estimate found is under 15 days.', [delivery.phrase]);
  }

  const placeholder = PLACEHOLDER.exec(text);
  if (placeholder) add(8, 'Unfinished policy template', 'A policy page still contains placeholder text.', quote(placeholder));

  if (!site.pages.shipping && !site.pages.returns) {
    add(5, 'No shipping or returns page', 'Neither page could be found or read.');
  }
  if (evidence.length === 0) add(0, 'Nothing unusual in the policies', `Read ${pages.length} page${pages.length === 1 ? '' : 's'}.`);
  return evidence;
}
