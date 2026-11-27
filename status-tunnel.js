'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = __dirname;
for (const file of ['.env', '.env.tunnel']) {
  const envFile = path.join(root, file);
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
}

const apiKey = process.env.CENDRIA_STATUS_API_KEY || process.env.CENDRIA_DISCORD_BOT_API_KEY;
if (!apiKey || apiKey.length < 32) throw new Error('Set a random 32-character-or-longer CENDRIA_STATUS_API_KEY in .env.tunnel.');
const port = Number(process.env.CENDRIA_STATUS_GATEWAY_PORT) || 3001;
const rateCounts = new Map();
const safeEqual = (left, right) => {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const allowedRoute = (req.method === 'GET' && req.url === '/api/integrations/discord/status') || (req.method === 'POST' && req.url === '/api/integrations/discord/ask');
  if (!allowedRoute) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found.' }));
    return;
  }

  const minute = Math.floor(Date.now() / 60000);
  const address = req.socket.remoteAddress || 'unknown';
  const key = `${address}:${minute}`;
  const count = (rateCounts.get(key) || 0) + 1;
  rateCounts.set(key, count);
  if (rateCounts.size > 2000) {
    for (const candidate of rateCounts.keys()) if (!candidate.endsWith(`:${minute}`)) rateCounts.delete(candidate);
  }
  if (count > 60) {
    res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '60' });
    res.end(JSON.stringify({ error: 'Too many status requests. Try again shortly.' }));
    return;
  }

  const bearer = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer || !safeEqual(bearer, apiKey)) {
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'WWW-Authenticate': 'Bearer' });
    res.end(JSON.stringify({ error: 'A valid bot API key is required.' }));
    return;
  }

  try {
    let body;
    if (req.method === 'POST') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) {
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Request body is too large.' }));
          return;
        }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    const upstream = await fetch(`http://127.0.0.1:3000${req.url}`, {
      method: req.method,
      headers: { Authorization: `Bearer ${apiKey}` },
      body,
      signal: AbortSignal.timeout(50000)
    });
    res.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(await upstream.text());
  } catch {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Cendria status service is unavailable.' }));
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Cendria status-only tunnel gateway listening at http://127.0.0.1:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
