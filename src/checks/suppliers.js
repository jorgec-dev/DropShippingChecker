// Fingerprints left behind by drop shipping suppliers and import tools.

export const SUPPLIER_CODE = [
  ['AliExpress', /\b(ae\d+|cbu\d+|img)\.alicdn\.com|aliexpress-media\.com/i],
  ['CJdropshipping', /cjdropshipping\.com|cc-west-usa\.oss/i],
  ['DSers', /\bdsers\b/i],
  ['Oberlo', /\boberlo\b/i],
  ['AliDropship', /alidropship|\/plugins\/alids|\/themes\/(davinci|raphael|michelangelo|rembrandt)\b/i],
  ['Zendrop', /\bzendrop\b/i],
  ['Spocket', /\bspocket\b/i],
  ['AutoDS', /\bautods\b/i],
  ['EPROLO', /\beprolo\b/i],
  ['HyperSKU', /\bhypersku\b/i],
  ['Dropified', /\bdropified\b/i],
  ['Trendsi', /\btrendsi\b/i],
];

// "14:193#Red;5:100014064": AliExpress property ids, copied as-is by import tools.
export const ALIEXPRESS_SKU = /(^|;)\d{1,10}:\d{2,12}(#[^;]*)?(;|$)/;
// "CJYD2137843" and "CJJT104321401AZ"
export const CJ_SKU = /^CJ[A-Z]{2,6}\d{6,}/;
// Hosted by the supplier, or re-uploaded under the supplier's file name (S + 32 hex digits + letter).
export const SUPPLIER_IMAGE = /alicdn\.com|aliexpress-media\.com|cjdropshipping\.com|cc-west-usa\.oss|\/[SHU][0-9a-f]{32}[A-Za-z][._]/;
// Specification lines that only appear in AliExpress listings.
export const SUPPLIER_DESCRIPTION = /Hign-concerned Chemical|NoEnName_Null|Origin\s*:\s*(<[^>]{1,200}>\s*){0,5}(Mainland China|CN\(Origin\))|ae\d+\.alicdn\.com|detailmodule_|aliexpress/i;
export const SUPPLIER_VENDOR = /^(aliexpress|cj ?dropshipping|dsers|eprolo|zendrop|spocket|hypersku|autods|oberlo)\b/i;
