import net from 'node:net';
import { domainToUnicode } from 'node:url';
import { parse } from 'tldts';

// Everything here runs before any connection is made, on what the visitor typed
// and again on every redirect.

const TRACKING = /^(utm_\w+|fbclid|gclid|gbraid|wbraid|msclkid|ttclid|yclid|igshid|srsltid|mc_[ce]id|_ga|_gl|ref_src)$/i;
// Control, zero-width and text-direction characters. They are invisible and can disguise an address.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const OTHER_ALPHABET = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/u;
// A whole label of Cyrillic letters that look Latin, such as "арр".
const ALL_LOOKALIKES = /^[аеорсухіјѕһԁԛԝӏ\d-]+$/u;

/** Removes what copying from a message or document tends to add around an address. */
export function cleanInput(input) {
  let text = typeof input === 'string' ? input.replace(INVISIBLE, '').trim() : '';
  text = text.replace(/^[<>"'`“”‘’«»([{\s]+/, '').replace(/[<>"'`“”‘’«»\]}\s.,;:!]+$/, '');
  return text.includes('(') ? text : text.replace(/[).,;:!]+$/, '');
}

export function dropTracking(url) {
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  url.hash = '';
  return url;
}

/** Whether a host name uses foreign letters to pass for another one. */
export function isLookalike(hostname) {
  const labels = domainToUnicode(hostname).split('.');
  const asciiEnding = /^[a-z]+$/.test(labels.at(-1));
  return labels.some((label) => OTHER_ALPHABET.test(label)
    && (/[a-z]/i.test(label) || (asciiEnding && ALL_LOOKALIKES.test(label))));
}

/** Why a host must not be contacted, or null if nothing is wrong with its name. */
export function hostProblem(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return 'Numeric addresses cannot be checked. Enter the store’s domain name.';
  if (isLookalike(host)) return 'This address mixes alphabets to look like another one, a common phishing trick. It was not opened.';
  if (!parse(host).isIcann) return 'That address is not on the public internet.';
  return null;
}
