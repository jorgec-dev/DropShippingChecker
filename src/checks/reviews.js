import { SUPPLIER_IMAGE } from './suppliers.js';
import { findJsonLd, htmlToText } from '../page.js';

const SERVICES = [
  ['Judge.me', /judge\.me|\bjdgm\b/i], ['Loox', /\bloox\b/i], ['Yotpo', /\byotpo\b/i], ['Stamped', /stamped\.io/i],
  ['Okendo', /\bokendo\b|okeReviews/i], ['Reviews.io', /reviews\.(io|co\.uk)/i], ['Trustpilot', /trustpilot/i],
  ['Bazaarvoice', /bazaarvoice/i], ['PowerReviews', /powerreviews/i], ['Feefo', /\bfeefo\b/i],
  ['Trusted Shops', /trustedshops/i], ['Junip', /juniphq|\bjunip\b/i], ['Fera', /\bfera\.ai/i], ['Trustoo', /\btrustoo\b/i],
  ['Opinew', /\bopinew\b/i], ['Klaviyo Reviews', /klaviyo[-_]?reviews/i], ['Shopify Product Reviews', /productreviews\.shopifycdn/i],
  ['Ali Reviews', /alireviews|ali-reviews/i], ['Ryviu', /\bryviu\b/i], ['Areviews', /\bareviews\b/i],
];
const VERIFIED = /\bverified (buyer|purchase|purchaser|customer|owner|reviewer|review)\b|\b(compra(dor)?|cliente) verificad[ao]\b|\bachat vérifié\b|\bverifizierter (kauf|käufer)\b|\bacquisto verificato\b/gi;
// Klaviyo's standard script names every review app it can read, installed or not.
const KLAVIYO_SNIPPET = /MetafieldYotpoRating|okendoProductReviewCount/;
const MINIMUM = 3; // fewer reviews than this say nothing about the store

/** Reviews can only be judged if they are in the page itself; most apps add them with scripts. */
export function checkReviews(site) {
  const evidence = [];
  const add = (points, title, detail, examples, strong = false) => evidence.push({ category: 'reviews', points, title, detail, examples, strong });

  const pages = [...new Map([site.home, ...site.productPages].map((page) => [page.url, page])).values()];
  const code = pages.flatMap((page) => [...page.assets, ...page.scripts.filter((script) => !KLAVIYO_SNIPPET.test(script))]).join('\n');
  const services = SERVICES.filter(([, pattern]) => pattern.test(code)).map(([name]) => name);

  let shown = 0;
  let verified = 0;
  let badges = 0;
  let claimed = 0;
  const authorsByText = new Map();
  for (const page of pages) {
    const structured = findJsonLd(page.jsonLd, ['Review']);
    const pageBadges = page.text.match(VERIFIED)?.length ?? 0;
    // The same review often appears as both markup and data, so take the larger count.
    const count = Math.max(page.reviews.shown, structured.length);
    shown += count;
    badges += pageBadges;
    verified += Math.min(count, Math.max(page.reviews.verified, pageBadges));
    for (const rating of findJsonLd(page.jsonLd, ['AggregateRating'])) {
      claimed = Math.max(claimed, Number.parseInt(rating.reviewCount ?? rating.ratingCount, 10) || 0);
    }
    for (const review of structured) {
      const text = htmlToText(review.reviewBody ?? review.description).toLowerCase();
      const author = htmlToText(typeof review.author === 'string' ? review.author : review.author?.name).toLowerCase();
      // Short praise such as "Great product" repeats naturally.
      if (text.length < 40 || !author) continue;
      if (!authorsByText.has(text)) authorsByText.set(text, new Set());
      authorsByText.get(text).add(author);
    }
  }

  // Customers do not post photos through a supplier's server; import tools copy them from its listings.
  const imported = [...new Set(pages.flatMap((page) => page.reviews.assets).filter((asset) => SUPPLIER_IMAGE.test(asset)))];
  // A stray photo or two is only a hint. Several, on reviews nobody verified, are enough for "likely":
  // 50 + 12 passes the threshold of 60, and being strong, neither is offset by an old domain.
  const copied = imported.length >= MINIMUM;
  if (imported.length) {
    add(copied ? 50 : 20, 'Reviews copied from a supplier', `${imported.length} review photo${imported.length === 1 ? '' : 's'} come${imported.length === 1 ? 's' : ''} from a drop shipping supplier such as AliExpress, so the reviews were not written by this store’s customers.`,
      imported.slice(0, 2).map((asset) => asset.slice(0, 160)), copied);
  }

  if (shown >= MINIMUM && verified === 0) {
    add(12, 'Reviews are not verified', `None of the ${shown} reviews found is marked as coming from a real purchase.`, undefined, copied);
  } else if (shown >= MINIMUM && verified < shown / 2) {
    add(6, 'Most reviews are not verified', `Only ${verified} of the ${shown} reviews found are marked as real purchases.`);
  } else if (shown >= MINIMUM) {
    add(0, 'Reviews are marked as verified', `${verified} of the ${shown} reviews found carry a verified mark. The store controls that mark, so it earns no credit.`);
  }

  // Shopify has no reviews of its own, so a badge without a review app was typed in by hand.
  if (site.platform === 'Shopify' && badges > 0 && !services.length) {
    add(8, '“Verified” label with no review service', 'Reviews are labelled as verified, but no known review service was found that could have verified them.');
  }

  const repeated = [...authorsByText].filter(([, authors]) => authors.size > 1);
  if (repeated.length) {
    add(10, 'Same review under different names', 'Identical review text is credited to more than one person.',
      repeated.slice(0, 2).map(([text]) => (text.length > 120 ? `${text.slice(0, 120)}…` : text)));
  }

  if (shown < MINIMUM) {
    if (services.length && !site.reviewsRead) {
      add(0, 'Reviews could not be checked', 'A review app is present, but it loads the reviews after the page opens.', services);
    } else if (claimed >= MINIMUM) {
      add(6, 'Rating with no reviews behind it', `The page code claims ${claimed} reviews, but neither the reviews nor a known review service was found.`);
    } else if (!evidence.length) {
      add(0, 'No reviews found', 'Too few customer reviews were found on the pages that were read to judge them.');
    }
  }
  return evidence;
}
