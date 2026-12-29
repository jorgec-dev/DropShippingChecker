import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { hostProblem } from './address.js';

// Visitors choose which address this server connects to, so every connection
// (including each redirect hop) is checked against the *resolved* IP address.
// Checking inside the socket's own lookup also defeats DNS rebinding.

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(address, prefix, 'ipv4');

// Only global unicast IPv6 is allowed, minus the ranges that embed IPv4 or are reserved.
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  blocked.addSubnet(address, prefix, 'ipv6');
}

export function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  if (family === 6) return globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
  return false;
}

export class FetchError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const allowed = addresses.filter((entry) => isPublicAddress(entry.address));
    if (!allowed.length) {
      return callback(new FetchError('BLOCKED_ADDRESS', 'That address is not on the public internet.'));
    }
    if (options.all) return callback(null, allowed);
    callback(null, allowed[0].address, allowed[0].family);
  });
}

export function assertAllowed(url, allowPrivate = false) {
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new FetchError('BAD_URL', 'Only http and https addresses can be checked.');
  }
  if (url.username || url.password) {
    throw new FetchError('BAD_URL', 'Addresses with a username or password cannot be checked.');
  }
  if (allowPrivate) return;
  // URL drops the port when it is the scheme's default.
  if (url.port && !['80', '443'].includes(url.port)) {
    throw new FetchError('BAD_URL', 'Only the standard web ports can be checked.');
  }
  // Sockets skip the lookup for literal IPs, so this must refuse them.
  const problem = hostProblem(url.hostname);
  if (problem) throw new FetchError('BLOCKED_ADDRESS', problem);
}

// Cloudflare's filtering resolver answers 0.0.0.0 for known malware and phishing domains.
const FILTER = 'https://security.cloudflare-dns.com/dns-query';
const OWN_SERVICES = new Set(['rdap.org', 'judge.me']);
const KEEP = 10 * 60_000;
const screened = new Map();

/** True if known to be dangerous, false if not, null if the filter could not be asked. */
async function askFilter(hostname, signal) {
  try {
    const response = await requestOnce(new URL(`${FILTER}?name=${encodeURIComponent(hostname)}&type=A`), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]), maxBytes: 50_000, accept: 'application/dns-json',
    });
    if (response.status !== 200) return null;
    return isFlagged(JSON.parse(response.body));
  } catch {
    return null;
  }
}

export const isFlagged = (answer) => (answer.Answer ?? []).some((record) => record.data === '0.0.0.0');

async function screen(hostname, signal) {
  const known = screened.get(hostname);
  if (known && Date.now() < known.until) return known.dangerous;
  const dangerous = await askFilter(hostname, signal);
  if (screened.size >= 1000) screened.delete(screened.keys().next().value);
  // An unreachable filter is retried soon, but not before every single request.
  screened.set(hostname, { dangerous, until: Date.now() + (dangerous === null ? 30_000 : KEEP) });
  return dangerous;
}

function decode(buffer, contentType = '') {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    return new TextDecoder().decode(buffer);
  }
}

function requestOnce(url, { signal, maxBytes, insecure, allowPrivate, accept }) {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(url, {
      agent: false,
      signal,
      rejectUnauthorized: !insecure,
      ...(allowPrivate ? {} : { lookup: publicLookup }),
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; StoreChecker/1.0)',
        accept,
        'accept-language': 'en;q=0.9,*;q=0.5',
        'accept-encoding': 'gzip, deflate, br',
      },
    }, (response) => {
      const { statusCode: status, headers } = response;
      if (status >= 300 && status < 400 && headers.location) {
        response.destroy();
        return resolve({ status, headers, redirect: headers.location });
      }

      // Downloads, images and the like are never read.
      if (status === 200 && headers['content-type'] && !/text\/|html|xml|json/i.test(headers['content-type'])) {
        response.destroy();
        return reject(new FetchError('NOT_A_PAGE', 'That address leads to a file, not a web page.'));
      }

      const encoding = headers['content-encoding']?.toLowerCase();
      const decoder = encoding === 'br' ? zlib.createBrotliDecompress()
        : encoding === 'gzip' || encoding === 'deflate' ? zlib.createUnzip()
          : null;
      const body = decoder ? response.pipe(decoder) : response;
      const chunks = [];
      let size = 0;
      let finished = false;
      const finish = (truncated) => {
        if (finished) return;
        finished = true;
        resolve({ status, headers, truncated, body: decode(Buffer.concat(chunks), headers['content-type']) });
        if (truncated) request.destroy();
      };
      // The limit applies after decompression, so a zip bomb is cut off too.
      body.on('data', (chunk) => {
        if (finished) return;
        chunks.push(chunk);
        size += chunk.length;
        if (size > maxBytes) finish(true);
      });
      body.on('end', () => finish(false));
      body.on('error', reject);
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end();
  });
}

const CERTIFICATE_ERROR = /CERT|SELF_SIGNED|UNABLE_TO_(VERIFY|GET_ISSUER)|ALTNAME/;

function explain(error) {
  if (error instanceof FetchError) return error;
  if (error.cause instanceof FetchError) return error.cause;
  const code = error.code ?? '';
  if (CERTIFICATE_ERROR.test(code)) return new FetchError('CERTIFICATE', `The security certificate is not valid (${code}).`);
  if (code === 'ENOTFOUND' || code === 'ENODATA') return new FetchError('NOT_FOUND', 'No website exists at that address. Check the spelling.');
  if (code === 'ABORT_ERR' || error.name === 'AbortError' || error.name === 'TimeoutError') {
    return new FetchError('TIMEOUT', 'The website took too long to respond.');
  }
  return new FetchError('UNREACHABLE', 'The website could not be reached.');
}

/** GETs a URL, following redirects. Rejects with a FetchError whose message is safe to show. */
export async function safeFetch(input, options = {}) {
  const {
    timeout = 10_000, maxBytes = 3_000_000, maxRedirects = 5, insecure = false,
    allowPrivate = false, accept = 'text/html,application/xhtml+xml,*/*;q=0.8', signal,
  } = options;
  const timer = AbortSignal.timeout(timeout);
  const combined = signal ? AbortSignal.any([signal, timer]) : timer;
  try {
    let url = new URL(input);
    let safe = false;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      assertAllowed(url, allowPrivate);
      if (!allowPrivate && !OWN_SERVICES.has(url.hostname)) {
        const dangerous = await screen(url.hostname, combined);
        if (dangerous) {
          throw new FetchError('DANGEROUS', `${url.hostname} is on a list of malware and phishing sites, so it was not opened. Do not visit it.`);
        }
        safe = dangerous === false;
      }
      const result = await requestOnce(url, { signal: combined, maxBytes, insecure, allowPrivate, accept });
      if (!result.redirect) return { ...result, url: url.href, screened: safe };
      url = new URL(result.redirect, url);
    }
    throw new FetchError('REDIRECTS', 'The website redirects too many times.');
  } catch (error) {
    throw explain(error);
  }
}
