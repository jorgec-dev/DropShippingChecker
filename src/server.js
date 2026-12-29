import { fileURLToPath } from 'node:url';
import express from 'express';
import { analyse } from './analyse.js';
import { FetchError } from './safeFetch.js';

const WINDOW = 60_000;
const MAX_CHECKS = 10; // per visitor per minute; each check makes about ten outgoing requests

export function createApp({ check = analyse } = {}) {
  const app = express();
  const visits = new Map();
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
      response.json(await check(request.body?.url, { signal: AbortSignal.timeout(40_000) }));
    } catch (error) {
      if (error instanceof FetchError) {
        return response.status(error.code === 'BAD_URL' ? 400 : 422).json({ error: error.message });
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
