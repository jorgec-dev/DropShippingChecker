import { findJsonLd, htmlToText } from '../page.js';

const SUPPLIER = /drop[- ]?ship(p(ing|er|ers|ed))?\b|\bali ?express\b|\balibaba\b|\btemu\b|\b(shipped|sent|came|comes|ships) (straight |directly |direct )?from china\b|\b(enviad[oa]|veio|vem|viene|enviado) (directamente |diretamente )?d[ae] china\b/i;
const MISLED = /\bscam(s|med|mers?)?\b|\bfraud(ulent)?\b|\brip[- ]?off\b|\bmisleading\b|\bfalse(ly)? advertis\w*|\bnever (arrived|came|received|showed up|got my)\b|\bnot as (described|pictured|advertised|shown)\b|\bnothing like the (picture|photo|image|description)s?\b|\b(refus\w+|won['’]t|would not|wouldn['’]t) (to )?(give |issue |me )*(a )?refund\b|\bfake (reviews?|products?|store|shop|website|site|item)\b|\bburla\b|\benganos[ao]s?\b|\bengaño(s[ao]s?)?\b|\bestafa\b|\bnunca (chegou|recebi|lleg[oó]|recib[ií])\b|\barnaque\b|\bbetrug\b/i;
// "I worried it was a scam", "this is not dropshipping"
const DENIED = /\b(not|isn['’]t|wasn['’]t|no|never been|n[ãa]o|better than|unlike|thought|worried|afraid|wondered|sceptical|skeptical)\b[^.!?]{0,40}$/i;

/** The sentence in a review that matches, unless it says the opposite. */
export function complaint(text, pattern) {
  for (const sentence of text.slice(0, 5000).split(/(?<=[.!?])\s+|\n/)) {
    const match = pattern.exec(sentence);
    if (match && !DENIED.test(sentence.slice(0, match.index))) return sentence.trim().slice(0, 200);
  }
  return null;
}

/** What the store's own customers say about it, in the reviews that can be read. */
export function checkComplaints(site) {
  const evidence = [];
  const add = (points, title, detail, examples, strong = false) => evidence.push({ category: 'reviews', points, title, detail, examples, strong });

  const reviews = new Map();
  for (const page of new Set([site.home, ...site.productPages])) {
    const structured = findJsonLd(page.jsonLd, ['Review']).map((review) => ({
      text: htmlToText(review.reviewBody ?? review.description), rating: Number.parseFloat(review.reviewRating?.ratingValue),
    }));
    for (const review of [...page.reviews.entries, ...(page.lowReviews ?? []), ...structured]) {
      if (review.text) reviews.set(review.text.toLowerCase().replace(/\s+/g, ' '), review);
    }
  }
  // A happy customer who writes "AliExpress" is usually comparing, not complaining.
  const unhappy = [...reviews.values()].filter((review) => !(review.rating >= 4));
  const quotes = (pattern) => [...new Set(unhappy.map((review) => complaint(review.text, pattern)).filter(Boolean))];

  const supplier = quotes(SUPPLIER);
  if (supplier.length >= 2) {
    add(30, 'Customers call it a drop shipper', `${supplier.length} reviews mention drop shipping, or goods coming from AliExpress, Temu or China.`, supplier.slice(0, 3), true);
  } else if (supplier.length) {
    add(12, 'A customer calls it a drop shipper', 'One review mentions drop shipping, or goods coming from AliExpress, Temu or China.', supplier);
  }
  const misled = quotes(MISLED);
  if (misled.length >= 3) {
    add(10, 'Customers say they were misled', `${misled.length} reviews describe a scam, missing orders, refused refunds or goods unlike the photos.`, misled.slice(0, 3));
  } else if (misled.length) {
    add(4, 'Some customers say they were misled', `${misled.length} review${misled.length === 1 ? ' describes' : 's describe'} a scam, a missing order, a refused refund or goods unlike the photos. Genuine stores get a few of these too.`, misled);
  }
  if (reviews.size && !evidence.length) {
    add(0, 'No such complaints in its reviews', `None of the ${reviews.size} reviews with text calls the store a drop shipper or misleading. The store decides which reviews it shows.`);
  }
  return evidence;
}
