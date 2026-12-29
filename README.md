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

Each finding adds or removes points, for a score from 0 to 100.

| Area | What is checked |
| --- | --- |
| Site integrity | Certificate, domain age, contact details, company number, physical shops |
| Front-end code | Store platform, supplier and import tool code, imported reviews, pressure selling widgets, themes |
| Products | Supplier item codes, photos and descriptions, "Ships From" options, discounts, product mix, barcodes |
| Shipping and policies | Supplier fulfilment wording, returns to China, delivery times, leftover template text |

- **60 or more:** likely drop shipping. This needs at least one strong finding, such as AliExpress item codes. Weak hints alone stop at 55.
- **30 to 59:** possibly drop shipping.
- **Below 30:** probably not, or "not enough to tell" if no products could be read.

The points are hand-picked, not fitted to a labelled set of stores. The rules are in `src/checks/`.

## Limits

- The result is an estimate. A drop shipper who rewrites item codes, photos and text can leave no trace.
- Pages are read without running their scripts, so stores that render entirely in the browser show little.
- Some sites block automated visitors. They are reported as blocked, not judged.
- Domain age comes from [rdap.org](https://rdap.org), which receives the domain being checked.
- Before putting this online behind a proxy, set Express's `trust proxy`. Otherwise all visitors share one rate limit.
