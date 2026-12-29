import { fileURLToPath } from 'node:url';
import express from 'express';
import { analyse } from './analyse.js';
import { FetchError } from './safeFetch.js';

const WINDOW = 60_000;
const MAX_CHECKS = 10; // per visitor per minute; each check makes up to about 25 outgoing requests
const MAX_ACTIVE = 5; // checks running at once, for all visitors
const KEEP = 5 * 60_000; // a finished result is reused for this long

export function createApp({ check = analyse } = {}) {
  const app = express();
  const visits = new Map();
  const results = new Map();
  let active = 0;

  /** Repeated checks of one address share a single run, sparing the checked site. */
  function run(url) {
    const now = Date.now();
    for (const [key, entry] of results) if (now - entry.at > KEEP) results.delete(key);
    const key = typeof url === 'string' ? url.trim() : null;
    if (key && results.has(key)) return results.get(key).promise;
    if (active >= MAX_ACTIVE) throw new FetchError('BUSY', 'Too many checks are running. Try again in a moment.');
    active++;
    const promise = (async () => check(url, { signal: AbortSignal.timeout(40_000) }))().finally(() => { active--; });
    if (key) {
      const entry = { promise, at: now };
      const forget = () => { if (results.get(key) === entry) results.delete(key); };
      results.set(key, entry);
      // Trying again must help when the site was only temporarily unreadable.
      promise.then((result) => { if (result.partial || ['limited', 'blocked'].includes(result.verdict)) forget(); }, forget);
    }
    return promise;
  }

  app.disable('x-powered-by');
  app.use((_, response, next) => {
    response.set({
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  app.post('/api/check', express.json({ limit: '10kb' }), async (request, response) => {
    const now = Date.now();
    for (const [ip, times] of visits) if (now - times.at(-1) > WINDOW) visits.delete(ip);
    const recent = (visits.get(request.ip) ?? []).filter((time) => now - time < WINDOW);
    if (recent.length >= MAX_CHECKS) {
      return response.status(429).json({ error: 'Too many checks. Wait a minute and try again.' });
    }
    visits.set(request.ip, [...recent, now]);

    try {
      response.json(await run(request.body?.url));
    } catch (error) {
      if (error instanceof FetchError) {
        return response.status({ BAD_URL: 400, BUSY: 503 }[error.code] ?? 422).json({ error: error.message });
      }
      console.error(error);
      response.status(500).json({ error: 'The check failed because of a fault on our side. Try again.' });
    }
  });

  app.use((error, _request, response, _next) => {
    response.status(error.status ?? 500).json({ error: 'The request could not be read.' });
  });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT ?? 3000;
  createApp().listen(port, () => console.log(`Drop shipping checker running at http://localhost:${port}`));
}
