# DropShippingChecker
A functional website responsible for evaluating a specified website URL and validating if it's a drop shipping website or a real vendor.

## Run it

Needs Node.js 20 or newer.

```
npm install
npm start
```

Then open http://localhost:3000. Set `PORT` to use another port. Run the tests with `npm test`.

## How it decides

Each finding adds or removes points, for a score from 0 to 100. Points against offset weak hints only, never strong evidence, and the page shows how the total was reached.

| Area | What is checked |
| --- | --- |
| Site integrity | Certificate, known malware and phishing domains, borrowed brand names, domain age, contact details, company number, physical shops |
| Front-end code | Store platform, supplier and import tool code, imported reviews, pressure selling widgets, discounts in exchange for an email, themes |
| Products | Supplier item codes, photos and descriptions, "Ships From" options, discounts, product mix, barcodes |
| Reviews | Reviews copied from AliExpress, reviews not marked as verified, hand-typed "verified" labels, repeated text, ratings with no reviews, customers who mention drop shipping or being misled |
| Shipping and policies | Supplier fulfilment wording, returns to China, delivery times, leftover template text |

- **60 or more:** likely drop shipping. This needs at least one strong finding, such as AliExpress item codes. Reviews copied from a supplier are enough together with none being verified. Weak hints alone stop at 55.
- **30 to 59:** possibly drop shipping.
- **Below 30:** probably not, or "not enough to tell" if no products could be read.

The points are hand-picked, not fitted to a labelled set of stores. The rules are in `src/checks/`.

## Protection

- Pasted addresses are cleaned first: quotes, invisible characters, trailing punctuation and tracking parameters are removed.
- Numeric and internal addresses, unusual ports, embedded logins and look-alike letters are refused before any request. Redirects are checked the same way.
- Domains on Cloudflare's malware and phishing list are never opened. If the list cannot be reached, the check continues and says so.
- Only text pages are read, with limits on size, time and redirects. Scripts are never run.
- Up to 10 product pages are read when there is no catalogue. Extra requests stop as soon as a site says to slow down.
- Results are reused for 5 minutes, and at most 5 checks run at once.

## Limits

- The result is an estimate. A drop shipper who rewrites item codes, photos and text can leave no trace.
- Pages are read without running their scripts, so stores that render entirely in the browser show little.
- Most review apps load reviews with scripts. Judge.me reviews on Shopify stores are read from its public widget address. Others are reported as not checked, and add no points.
- Some sites block automated visitors. They are reported as blocked, not judged.
- Trustpilot, SmartCustomer and Reddit do not allow automated reading, so their reviews are linked from the result but not scored.
- Domain age comes from [rdap.org](https://rdap.org) and the threat list from Cloudflare's filtering DNS. Both receive the domain being checked.
- Before putting this online behind a proxy, set Express's `trust proxy`. Otherwise all visitors share one rate limit.
