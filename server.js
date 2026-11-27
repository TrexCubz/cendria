'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch { /* Optional unless SMTP transport is selected. */ }

const root = __dirname;
let gmailCachedAccessToken = null;
let gmailAccessTokenExpiresAt = 0;
const envPath = path.join(root, '.env');
if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
const tunnelEnvPath = path.join(root, '.env.tunnel');
if (fs.existsSync(tunnelEnvPath)) process.loadEnvFile(tunnelEnvPath);
const scrypt = promisify(crypto.scrypt);
const dataDir = process.env.CENDRIA_DATA_DIR || path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'cendria.sqlite'));
db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, email_verified INTEGER NOT NULL DEFAULT 0, role TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf_token TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS verification_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS password_reset_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS terms_versions (version TEXT PRIMARY KEY, body TEXT NOT NULL, material INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, created_by TEXT);
CREATE TABLE IF NOT EXISTS terms_acceptances (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, version TEXT NOT NULL REFERENCES terms_versions(version), accepted_at TEXT NOT NULL, ip_hash TEXT NOT NULL, UNIQUE(user_id, version));
CREATE TABLE IF NOT EXISTS discord_connections (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, discord_id TEXT NOT NULL UNIQUE, username TEXT NOT NULL, avatar TEXT, connected_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS holdings (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, symbol TEXT NOT NULL, name TEXT NOT NULL, quantity REAL NOT NULL, purchase_price REAL NOT NULL, current_price REAL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS watchlists (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, symbol TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id, symbol));
CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, status TEXT NOT NULL, content TEXT NOT NULL, sources TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL, read_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, category TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id TEXT, action TEXT NOT NULL, target TEXT, details TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS announcements (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS user_preferences (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, settings TEXT NOT NULL DEFAULT '{}');`);

const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
function publicBase(req) {
  const configured = process.env.CENDRIA_PUBLIC_URL;
  if (!configured && process.env.NODE_ENV === 'production') throw Object.assign(new Error('CENDRIA_PUBLIC_URL must be configured for email links.'), { status: 503 });
  const value = configured || `http://127.0.0.1:${process.env.PORT || 3000}`;
  let parsed; try { parsed = new URL(value); } catch { throw Object.assign(new Error('CENDRIA_PUBLIC_URL is invalid.'), { status: 503 }); }
  if (parsed.username || parsed.password || (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') || !['http:','https:'].includes(parsed.protocol)) throw Object.assign(new Error('CENDRIA_PUBLIC_URL must be an HTTPS origin in production.'), { status: 503 });
  return parsed.origin;
}
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const safeEqual = (left, right) => {
  const a = Buffer.from(String(left)); const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const policyPath = process.env.CENDRIA_POLICY_PATH ? path.resolve(process.env.CENDRIA_POLICY_PATH) : path.join(root, 'terms-of-service.txt');
const initialPolicy = `CENDRIA — TERMS OF SERVICE\nVersion 1.0 · Last updated November 23, 2026\n\nOWNERSHIP AND DEVELOPER ROLES\nCendria is founded by Joseph Easthope, operating under the platform username noscopejoe.\n\nnoscopejoe — Founder\nTrexCubz — Co-Developer\n\nJoseph Easthope remains Founder and retains ownership. The Co-Developer has authorised permissions to develop and maintain Cendria. Both appointed developers should have developer-level access to settings, AI monitoring, Discord integration settings, system logs, research, API monitoring, feedback and development features. Role assignment must use verified account IDs and server-side authorization, never a username or display name alone.\n\n1. Acceptance. You must accept the current terms to access Cendria. Material policy changes require renewed acceptance.\n2. Account responsibilities. Provide accurate account information and keep your credentials secure. Do not share access tokens or passwords.\n3. Acceptable use. Use Cendria lawfully. Do not attempt unauthorised access, disrupt the service, misuse user data, or facilitate fraud or market manipulation.\n4. Financial information. Cendria provides educational information, research and calculations, not personalised financial, legal, investment or tax advice. Verify information and sources independently.\n5. AI content. AI-generated content may be incomplete, inaccurate or outdated. It is not guaranteed financial advice or a guaranteed outcome.\n6. Investment risk. Investments can lose value. Past performance does not guarantee future results. Projections are estimates, not promises. You are responsible for your decisions.\n7. Privacy. Account data is stored by the configured service provider. Do not submit passwords, brokerage credentials or payment card data to AI. Read the applicable privacy notice before production use.\n8. Discord and third parties. Discord is an independent service governed by its own terms. Official Cendria server: https://discord.gg/abFSgGwrT.\n9. Intellectual property. Cendria software and original materials are protected by applicable intellectual-property laws. Third-party marks belong to their owners.\n10. Availability. The service is provided as available; no uninterrupted availability or market-data freshness is promised.\n11. Suspension. Access may be suspended to address misuse, legal obligations or security risks. Account deletion requests are handled by the service operator.\n12. Changes. Updated terms are versioned. Material changes require renewed acceptance.\n13. Contact. Use the official Cendria Discord community for support: https://discord.gg/abFSgGwrT.\n\nThis draft requires review by qualified legal counsel before production use and is not represented as legally compliant.`;
if (!fs.existsSync(policyPath)) fs.writeFileSync(policyPath, initialPolicy, { encoding: 'utf8', flag: 'wx' });
if (!db.prepare('SELECT version FROM terms_versions LIMIT 1').get()) {
  db.prepare('INSERT INTO terms_versions(version, body, material, created_at) VALUES (?, ?, 1, ?)').run('1.0', fs.readFileSync(policyPath, 'utf8'), now());
}

const sessions = db.prepare('SELECT s.token_hash, s.user_id, s.csrf_token, s.expires_at, u.email, u.display_name, u.role, u.email_verified, u.disabled FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?');
const roleIds = { founder: process.env.CENDRIA_FOUNDER_USER_ID, 'co-developer': process.env.CENDRIA_CO_DEVELOPER_USER_ID };
function audit(actor, action, target = null, details = {}) {
  db.prepare('INSERT INTO audit_logs(actor_id, action, target, details, created_at) VALUES (?, ?, ?, ?, ?)').run(actor || null, action, target, JSON.stringify(details), now());
}
function currentPolicy() { return db.prepare('SELECT version, body, material, created_at FROM terms_versions ORDER BY created_at DESC LIMIT 1').get(); }
function userRole(userId, existing) {
  if (roleIds.founder && userId === roleIds.founder) return 'founder';
  if (roleIds['co-developer'] && userId === roleIds['co-developer']) return 'co-developer';
  return existing === 'founder' || existing === 'co-developer' ? 'user' : existing;
}
function isDeveloper(role) { return role === 'founder' || role === 'co-developer'; }
function cookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const index = part.indexOf('='); return [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
  }));
}
function setCookie(res, name, value, options = {}) {
  const flags = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Strict', 'HttpOnly', `Max-Age=${options.maxAge ?? 86400}`];
  if (process.env.NODE_ENV === 'production' || options.secure) flags.push('Secure');
  res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), flags.join('; ')]);
}
function clearCookie(res, name) { setCookie(res, name, '', { maxAge: 0 }); }
function sendJson(res, status, value, headers = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}
function sendError(res, status, message, code = 'request_failed') { sendJson(res, status, { error: { code, message } }); }
async function readJson(req, max = 65536) {
  let body = ''; for await (const chunk of req) { body += chunk; if (body.length > max) throw Object.assign(new Error('Request body is too large.'), { status: 413 }); }
  if (!body) return {};
  try { return JSON.parse(body); } catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}
const rateCounts = new Map();
function rateLimit(req, res) {
  const address = req.socket.remoteAddress || 'unknown'; const key = `${address}:${Math.floor(Date.now() / 60000)}`;
  const count = (rateCounts.get(key) || 0) + 1; rateCounts.set(key, count);
  if (rateCounts.size > 4000) for (const candidate of rateCounts.keys()) if (!candidate.endsWith(`:${Math.floor(Date.now() / 60000)}`)) rateCounts.delete(candidate);
  if (count > 600) { sendError(res, 429, 'Too many requests. Try again shortly.', 'rate_limited'); return false; }
  return true;
}
function csrfValid(req) {
  const cookie = cookies(req).cendria_csrf;
  const header = req.headers['x-csrf-token'];
  if (!cookie || !header || !safeEqual(cookie, header)) return false;
  const sessionToken = cookies(req).cendria_session;
  if (!sessionToken) return true;
  const session = sessions.get(hash(sessionToken));
  return Boolean(session && safeEqual(session.csrf_token, header));
}
function validOrigin(req) {
  if (process.env.NODE_ENV !== 'production' && !req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}
function authenticate(req, res) {
  const token = cookies(req).cendria_session;
  if (!token) { sendError(res, 401, 'Sign in to continue.', 'authentication_required'); return null; }
  const row = sessions.get(hash(token));
  if (!row || row.expires_at < Date.now() || row.disabled || !row.email_verified) {
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token)); clearCookie(res, 'cendria_session');
    sendError(res, 401, 'Your session expired or your account is unavailable. Sign in again.', 'session_invalid'); return null;
  }
  return { id: row.user_id, email: row.email, displayName: row.display_name, role: userRole(row.user_id, row.role), csrf: row.csrf_token };
}
function hasCurrentPolicyAcceptance(userId) {
  const policy = currentPolicy();
  const acceptance = db.prepare('SELECT a.version,a.accepted_at FROM terms_acceptances a WHERE a.user_id=? ORDER BY a.accepted_at DESC LIMIT 1').get(userId);
  if (!acceptance) return false;
  return !db.prepare('SELECT 1 FROM terms_versions WHERE material=1 AND created_at>? LIMIT 1').get(acceptance.accepted_at);
}
function requirePolicy(user, res) {
  const policy = currentPolicy();
  if (!hasCurrentPolicyAcceptance(user.id)) {
    sendJson(res, 428, { error: { code: 'terms_required', message: 'Accept the current Terms of Service before continuing.' }, policy: { version: policy.version, body: policy.body } }); return false;
  }
  return true;
}
function requireDeveloper(user, res) {
  if (!isDeveloper(user.role)) { sendError(res, 403, 'Developer permissions are required.', 'forbidden'); return false; }
  return true;
}
function publicUser(user) { return { id: user.id, email: user.email, displayName: user.displayName, role: user.role, emailVerified: true }; }
function newSession(userId, res) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const expiry = Date.now() + 30 * 24 * 60 * 60 * 1000;
  db.prepare('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)').run(hash(token), userId, csrf, expiry, now());
  setCookie(res, 'cendria_session', token, { maxAge: 30 * 86400 });
  setCookie(res, 'cendria_csrf', csrf, { maxAge: 30 * 86400, secure: process.env.NODE_ENV === 'production' });
  return csrf;
}
function gmailIsConfigured() {
  return Boolean(process.env.CENDRIA_GMAIL_CLIENT_ID && process.env.CENDRIA_GMAIL_CLIENT_SECRET && process.env.CENDRIA_GMAIL_REFRESH_TOKEN && process.env.CENDRIA_EMAIL_FROM);
}
function emailIsConfigured() {
  return Boolean(process.env.CENDRIA_SMTP_URL && process.env.CENDRIA_EMAIL_FROM || gmailIsConfigured() || process.env.CENDRIA_EMAIL_API_URL && process.env.CENDRIA_EMAIL_API_KEY && process.env.CENDRIA_EMAIL_FROM);
}
function developmentMailPreviewEnabled() { return process.env.NODE_ENV !== 'production'; }
async function getGmailAccessToken() {
  if (gmailCachedAccessToken && gmailAccessTokenExpiresAt > Date.now() + 60000) return gmailCachedAccessToken;
  const tokenUrl = process.env.CENDRIA_GOOGLE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  const parsedUrl = new URL(tokenUrl);
  if (process.env.NODE_ENV === 'production' && parsedUrl.protocol !== 'https:') throw Object.assign(new Error('Google OAuth token endpoint must use HTTPS in production.'), { status: 503 });
  const response = await fetch(parsedUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: process.env.CENDRIA_GMAIL_CLIENT_ID, client_secret: process.env.CENDRIA_GMAIL_CLIENT_SECRET, refresh_token: process.env.CENDRIA_GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Object.assign(new Error('Google OAuth could not refresh the Gmail sending authorization. Check the client credentials and refresh token.'), { status: 502 });
  const result = await response.json();
  if (typeof result.access_token !== 'string' || !result.access_token || !Number.isFinite(Number(result.expires_in))) throw Object.assign(new Error('Google OAuth returned an invalid token response.'), { status: 502 });
  gmailCachedAccessToken = result.access_token;
  gmailAccessTokenExpiresAt = Date.now() + Number(result.expires_in) * 1000;
  return gmailCachedAccessToken;
}
async function sendEmail({ to, subject, text }) {
  const smtpUrl = process.env.CENDRIA_SMTP_URL;
  const from = process.env.CENDRIA_EMAIL_FROM;
  if (smtpUrl && from) {
    if (!nodemailer) throw Object.assign(new Error('SMTP transport dependency is missing. Install dependencies with npm install.'), { status: 503 });
    let smtp;
    try { smtp = new URL(smtpUrl); } catch { throw Object.assign(new Error('CENDRIA_SMTP_URL is invalid.'), { status: 503 }); }
    if (!['smtp:', 'smtps:'].includes(smtp.protocol) || !smtp.hostname || (process.env.NODE_ENV === 'production' && smtp.protocol !== 'smtps:' && process.env.CENDRIA_SMTP_REQUIRE_TLS === 'false')) throw Object.assign(new Error('Use a valid SMTP URL and require TLS for production email.'), { status: 503 });
    const transport = nodemailer.createTransport(smtpUrl, { requireTLS: process.env.CENDRIA_SMTP_REQUIRE_TLS !== 'false', connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
    try { await transport.sendMail({ from, to, subject, text }); }
    catch { throw Object.assign(new Error('SMTP server could not deliver the message. Check the SMTP URL, credentials, TLS settings and sender authorization.'), { status: 502 }); }
    finally { transport.close(); }
    return true;
  }
  if (gmailIsConfigured()) {
    if (/[\r\n]/.test(from) || /[\r\n]/.test(to) || /[\r\n]/.test(subject)) throw Object.assign(new Error('Email headers contain invalid line breaks.'), { status: 400 });
    const apiBase = new URL(process.env.CENDRIA_GMAIL_API_BASE_URL || 'https://gmail.googleapis.com/gmail/v1');
    if (process.env.NODE_ENV === 'production' && apiBase.protocol !== 'https:') throw Object.assign(new Error('Gmail API endpoint must use HTTPS in production.'), { status: 503 });
    const rawMessage = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(text, 'utf8').toString('base64')].join('\r\n');
    const response = await fetch(new URL(`${apiBase.toString().replace(/\/$/, '')}/users/me/messages/send`), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getGmailAccessToken()}` }, body: JSON.stringify({ raw: Buffer.from(rawMessage, 'utf8').toString('base64url') }), signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Object.assign(new Error(`Gmail could not send the message (${response.status}). Verify that the OAuth grant includes gmail.send and the sender address belongs to the authorized Gmail account.`), { status: 502 });
    return true;
  }
  const url = process.env.CENDRIA_EMAIL_API_URL; const key = process.env.CENDRIA_EMAIL_API_KEY;
  if (!url || !key || !from) {
    if (developmentMailPreviewEnabled()) return false;
    throw Object.assign(new Error('Email delivery is not configured. Set CENDRIA_SMTP_URL and CENDRIA_EMAIL_FROM, or set CENDRIA_EMAIL_API_URL, CENDRIA_EMAIL_API_KEY and CENDRIA_EMAIL_FROM.'), { status: 503 });
  }
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ from, to, subject, text }), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Object.assign(new Error(`Email provider rejected the request (${response.status}).`), { status: 502 });
  return true;
}
async function createEmailToken(table, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + 60 * 60 * 1000;
  db.prepare(`INSERT INTO ${table}(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)`).run(hash(token), userId, expires, now());
  return token;
}
async function oauthDiscord(req, res, url) {
  const clientId = '1574462850796355749';
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  const redirectUri = process.env.DISCORD_REDIRECT_URI;
  if (!clientSecret || !redirectUri) { sendError(res, 503, 'Discord OAuth is not configured. Set the client secret and exact redirect URI on the server.', 'integration_not_configured'); return; }
  const cookiesIn = cookies(req);
  const user = authenticate(req, res); if (!user || !requirePolicy(user, res)) return;
  if (url.pathname === '/api/discord/connect') {
    const stateToken = crypto.randomBytes(24).toString('base64url');
    setCookie(res, 'cendria_discord_state', `${user.id}.${stateToken}`, { maxAge: 600 });
    const params = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'identify', state: stateToken });
    res.writeHead(302, { Location: `https://discord.com/oauth2/authorize?${params}` }); res.end(); return;
  }
  if (url.pathname === '/api/discord/callback') {
    const [boundUser, expected] = (cookiesIn.cendria_discord_state || '').split('.');
    clearCookie(res, 'cendria_discord_state');
    if (!url.searchParams.get('code') || !expected || boundUser !== user.id || !safeEqual(url.searchParams.get('state') || '', expected)) { sendError(res, 400, 'Discord OAuth state validation failed.', 'oauth_state_invalid'); return; }
    const tokenResponse = await fetch('https://discord.com/api/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: redirectUri }), signal: AbortSignal.timeout(10000) });
    if (!tokenResponse.ok) { sendError(res, 502, 'Discord did not authorise this connection.', 'oauth_exchange_failed'); return; }
    const tokens = await tokenResponse.json();
    const profileResponse = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(10000) });
    if (!profileResponse.ok) { sendError(res, 502, 'Discord profile could not be verified.', 'oauth_profile_failed'); return; }
    const profile = await profileResponse.json();
    db.prepare('INSERT INTO discord_connections(user_id,discord_id,username,avatar,connected_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET discord_id=excluded.discord_id,username=excluded.username,avatar=excluded.avatar,connected_at=excluded.connected_at').run(user.id, profile.id, profile.global_name || profile.username, profile.avatar, now());
    audit(user.id, 'discord.connected', profile.id);
    res.writeHead(302, { Location: '/#settings' }); res.end();
  }
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const method = req.method || 'GET';
  if (!rateLimit(req, res)) return;
  const discordBotQuestion = url.pathname === '/api/integrations/discord/ask' && method === 'POST';
  if (method !== 'GET' && method !== 'HEAD' && !discordBotQuestion) {
    if (!validOrigin(req)) { sendError(res, 403, 'Cross-origin requests are not allowed.', 'origin_invalid'); return; }
    if (!csrfValid(req)) { sendError(res, 403, 'Request security token is missing or invalid. Refresh and retry.', 'csrf_invalid'); return; }
  }
  if (discordBotQuestion) {
    const apiKey = process.env.CENDRIA_STATUS_API_KEY || process.env.CENDRIA_DISCORD_BOT_API_KEY;
    if (!apiKey) { sendError(res, 503, 'The Discord bot API is not configured.', 'integration_not_configured'); return; }
    const token = (req.headers.authorization || '').match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token || !safeEqual(token, apiKey)) { sendError(res, 401, 'A valid bot API key is required.', 'authentication_required'); return; }
    const address = req.socket.remoteAddress || 'unknown';
    const minute = Math.floor(Date.now() / 60000);
    const requestKey = `discord-ai:${address}:${minute}`;
    const requestCount = (rateCounts.get(requestKey) || 0) + 1;
    rateCounts.set(requestKey, requestCount);
    if (requestCount > 30) { sendError(res, 429, 'The Discord AI request limit was reached. Try again shortly.', 'rate_limited'); return; }
    const body = await readJson(req, 8192);
    const question = String(body.question || '').trim();
    const discordUserId = String(body.discordUserId || '');
    const channelId = String(body.channelId || '');
    const guildId = String(body.guildId || '');
    if (!question || question.length > 4000 || !/^\d{5,30}$/.test(discordUserId) || !/^\d{5,30}$/.test(channelId) || (guildId && !/^\d{5,30}$/.test(guildId))) {
      sendError(res, 400, 'Provide a question of 1–4,000 characters and valid Discord user/channel IDs.', 'validation_failed'); return;
    }
    const aiUrl = process.env.CENDRIA_AI_URL;
    const aiKey = process.env.CENDRIA_AI_API_KEY;
    if (!aiUrl || !aiKey) { sendError(res, 503, 'Shared Cendria AI is not configured. Your question was not forwarded or stored.', 'ai_not_configured'); return; }
    let endpoint;
    try { endpoint = new URL(aiUrl); } catch { sendError(res, 503, 'Configured AI service URL is invalid.', 'ai_configuration_invalid'); return; }
    if (endpoint.protocol !== 'https:' && process.env.NODE_ENV === 'production') { sendError(res, 503, 'AI service must use HTTPS in production.', 'ai_configuration_invalid'); return; }
    const conversationId = crypto.createHash('sha256').update(`${guildId}:${channelId}:${discordUserId}`).digest('hex');
    const userId = crypto.createHash('sha256').update(discordUserId).digest('hex');
    let response;
    try {
      response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: ['Bearer', aiKey].join(' ') }, body: JSON.stringify({ messages: [{ role: 'user', content: question }], user: { id: userId }, conversation_id: 'discord-' + conversationId }), signal: AbortSignal.timeout(45000) });
    } catch { sendError(res, 502, 'Cendria AI service could not be reached.', 'ai_unavailable'); return; }
    if (!response.ok) { sendError(res, 502, `Cendria AI service returned status ${response.status}.`, 'ai_request_failed'); return; }
    let result;
    try { result = await response.json(); } catch { sendError(res, 502, 'Cendria AI returned invalid JSON.', 'ai_response_invalid'); return; }
    const answer = typeof result.content === 'string' ? result.content : typeof result.answer === 'string' ? result.answer : typeof result.choices?.[0]?.message?.content === 'string' ? result.choices[0].message.content : null;
    if (!answer || answer.length > 30000) { sendError(res, 502, 'Cendria AI response did not match the configured adapter contract.', 'ai_response_invalid'); return; }
    sendJson(res, 200, { answer, sources: Array.isArray(result.sources) ? result.sources : [], answeredAt: now() }); return;
  }
  if (url.pathname === '/api/csrf' && method === 'GET') {
    let token = cookies(req).cendria_csrf;
    if (!token) { token = crypto.randomBytes(32).toString('base64url'); setCookie(res, 'cendria_csrf', token, { maxAge: 86400, secure: process.env.NODE_ENV === 'production' }); }
    sendJson(res, 200, { csrfToken: token }); return;
  }
  if (url.pathname === '/api/health' && method === 'GET') {
    const services = { database: 'connected', email: emailIsConfigured() ? 'configured' : 'not_configured', discordOAuth: process.env.DISCORD_CLIENT_SECRET && process.env.DISCORD_REDIRECT_URI ? 'configured' : 'not_configured', ai: process.env.CENDRIA_AI_URL && process.env.CENDRIA_AI_API_KEY ? 'configured' : 'not_configured', marketData: process.env.ALPHA_VANTAGE_API_KEY ? 'configured' : 'not_configured' };
    sendJson(res, 200, { status: 'ok', services }); return;
  }
  if (url.pathname === '/api/integrations/discord/status' && method === 'GET') {
    const apiKey = process.env.CENDRIA_STATUS_API_KEY || process.env.CENDRIA_DISCORD_BOT_API_KEY;
    if (!apiKey) { sendError(res, 503, 'The Buildcord status API is not configured.', 'integration_not_configured'); return; }
    const authorization = req.headers.authorization || '';
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token || !safeEqual(token, apiKey)) { sendError(res, 401, 'A valid bot API key is required.', 'authentication_required'); return; }
    const services = { database: 'connected', email: emailIsConfigured() ? 'configured' : 'not_configured', discordOAuth: process.env.DISCORD_CLIENT_SECRET && process.env.DISCORD_REDIRECT_URI ? 'configured' : 'not_configured', discordBot: 'unknown', ai: process.env.CENDRIA_AI_URL && process.env.CENDRIA_AI_API_KEY ? 'configured' : 'not_configured', marketData: process.env.ALPHA_VANTAGE_API_KEY ? 'configured' : 'not_configured' };
    const stats = {
      registeredAccounts: db.prepare('SELECT COUNT(*) AS count FROM users').get().count,
      verifiedAccounts: db.prepare('SELECT COUNT(*) AS count FROM users WHERE email_verified=1 AND disabled=0').get().count,
      researchReports: db.prepare('SELECT COUNT(*) AS count FROM reports').get().count,
      portfolioPositions: db.prepare('SELECT COUNT(*) AS count FROM holdings').get().count,
      watchlistSymbols: db.prepare('SELECT COUNT(*) AS count FROM watchlists').get().count
    };
    sendJson(res, 200, { name: 'Cendria', status: 'ok', checkedAt: now(), services, features: { portfolioTracking: 'available', savingsCalculators: 'available', financialResearch: services.marketData === 'configured' ? 'configured' : 'not_configured', aiAssistant: services.ai === 'configured' ? 'configured' : 'not_configured' }, stats }); return;
  }
  if (url.pathname === '/api/policy' && method === 'GET') { sendJson(res, 200, currentPolicy()); return; }
  if (url.pathname === '/api/auth/register' && method === 'POST') {
    const body = await readJson(req); const email = String(body.email || '').trim().toLowerCase(); const displayName = String(body.displayName || '').trim(); const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !displayName || displayName.length > 60 || password.length < 12 || password.length > 128) { sendError(res, 400, 'Provide a valid email, display name, and password of 12–128 characters.', 'validation_failed'); return; }
    const userId = id(); const salt = crypto.randomBytes(16).toString('hex'); const passwordHash = await scrypt(password, salt, 64);
    try { db.prepare('INSERT INTO users(id,email,display_name,password_hash,password_salt,created_at) VALUES(?,?,?,?,?,?)').run(userId, email, displayName, passwordHash.toString('hex'), salt, now()); }
    catch (error) { if (String(error.message).includes('UNIQUE')) { sendError(res, 409, 'An account with that email already exists.', 'account_exists'); return; } throw error; }
    const token = await createEmailToken('verification_tokens', userId);
    const verifyUrl = `${publicBase(req)}/#verify=${encodeURIComponent(token)}`;
    let delivered;
    try { delivered = await sendEmail({ to: email, subject: 'Verify your Cendria account', text: `Hello ${displayName},\n\nVerify your Cendria account within one hour: ${verifyUrl}\n` }); }
    catch (error) { sendError(res, error.status || 503, error.message, 'email_delivery_failed'); return; }
    if (delivered) sendJson(res, 201, { message: 'Check your email for a verification link. It expires in one hour.' });
    else sendJson(res, 201, { message: 'Development preview only: no email was sent. Use the local verification link below.', developmentMailPreview: { url: verifyUrl, expiresInSeconds: 3600 } });
    return;
  }
  if (url.pathname === '/api/auth/resend-verification' && method === 'POST') {
    const body = await readJson(req); const email = String(body.email || '').trim().toLowerCase(); const account = db.prepare('SELECT id,email,display_name,email_verified FROM users WHERE email=?').get(email);
    let developmentMailPreview;
    if (account && !account.email_verified) { const token = await createEmailToken('verification_tokens', account.id); const verifyUrl = `${publicBase(req)}/#verify=${encodeURIComponent(token)}`; const delivered = await sendEmail({ to: account.email, subject: 'Verify your Cendria account', text: `Hello ${account.display_name},\n\nVerify your Cendria account within one hour: ${verifyUrl}\n` }); if (!delivered) developmentMailPreview = { url: verifyUrl, expiresInSeconds: 3600 }; }
    sendJson(res, 200, { message: developmentMailPreview ? 'Development preview only: no email was sent. Use the local verification link below.' : 'If that account needs verification, a new link has been sent.', ...(developmentMailPreview ? { developmentMailPreview } : {}) }); return;
  }
  if (url.pathname === '/api/auth/verify' && method === 'POST') {
    const body = await readJson(req); const token = String(body.token || ''); const record = db.prepare('SELECT user_id,expires_at FROM verification_tokens WHERE token_hash=?').get(hash(token));
    if (!record || record.expires_at < Date.now()) { sendError(res, 400, 'Verification link is invalid or expired. Request a new one.', 'verification_invalid'); return; }
    db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(record.user_id); db.prepare('DELETE FROM verification_tokens WHERE user_id=?').run(record.user_id);
    audit(record.user_id,'auth.email_verified'); sendJson(res,200,{verified:true,message:'Email verified. You can now sign in.'});return;
  }
  if (url.pathname === '/api/auth/login' && method === 'POST') {
    const address = req.socket.remoteAddress || 'unknown'; const loginKey = `login:${address}:${Math.floor(Date.now()/60000)}`; const loginCount = (rateCounts.get(loginKey) || 0) + 1; rateCounts.set(loginKey, loginCount);
    if (loginCount > 10) { sendError(res, 429, 'Too many sign-in attempts. Try again in a minute.', 'rate_limited'); return; }
    const body = await readJson(req); const email = String(body.email || '').trim().toLowerCase(); const password = String(body.password || '');
    const account = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    const calculated = account ? await scrypt(password, account.password_salt, 64) : await scrypt(password || 'invalid', 'cendria-fixed-invalid-salt', 64);
    if (!account || !safeEqual(calculated.toString('hex'), account.password_hash)) { sendError(res, 401, 'Email or password is incorrect.', 'credentials_invalid'); return; }
    if (account.disabled) { sendError(res, 403, 'This account has been disabled.', 'account_disabled'); return; }
    if (!account.email_verified) {
      const configuredCoDeveloper = account.id === roleIds['co-developer'] && account.email.toLowerCase() === 'jeasthope14@icloud.com';
      if (!configuredCoDeveloper) { sendError(res, 403, 'Verify your email before signing in.', 'email_unverified'); return; }
      db.prepare('UPDATE users SET email_verified=1 WHERE id=?').run(account.id);
      db.prepare('DELETE FROM verification_tokens WHERE user_id=?').run(account.id);
      account.email_verified = 1;
      audit(account.id, 'auth.email_verification_bypassed', account.id, { reason: 'configured_co_developer_account' });
    }
    const csrfToken = newSession(account.id, res); audit(account.id, 'auth.login');
    const user = { id: account.id, email: account.email, displayName: account.display_name, role: userRole(account.id, account.role), emailVerified: true };
    const accepted = hasCurrentPolicyAcceptance(user.id);
    sendJson(res, 200, { user, csrfToken, accepted, policy: accepted ? null : currentPolicy(), termsRequired: !accepted }); return;
  }
  if (url.pathname === '/api/auth/forgot' && method === 'POST') {
    const body = await readJson(req); const email = String(body.email || '').trim().toLowerCase(); const account = db.prepare('SELECT id FROM users WHERE email=? AND email_verified=1').get(email);
    let developmentMailPreview;
    if (account) { const token = await createEmailToken('password_reset_tokens', account.id); const resetUrl = `${publicBase(req)}/#reset=${encodeURIComponent(token)}`; const delivered = await sendEmail({ to: email, subject: 'Reset your Cendria password', text: `Reset your password within one hour: ${resetUrl}\n` }); if (!delivered) developmentMailPreview = { url: resetUrl, expiresInSeconds: 3600 }; }
    sendJson(res, 200, { message: developmentMailPreview ? 'Development preview only: no email was sent. Use the local password-reset link below.' : 'If a verified account exists, password reset instructions have been sent.', ...(developmentMailPreview ? { developmentMailPreview } : {}) }); return;
  }
  if (url.pathname === '/api/auth/reset' && method === 'POST') {
    const body = await readJson(req); const token = String(body.token || ''); const password = String(body.password || '');
    if (password.length < 12 || password.length > 128) { sendError(res, 400, 'Password must be 12–128 characters.', 'validation_failed'); return; }
    const record = db.prepare('SELECT user_id,expires_at FROM password_reset_tokens WHERE token_hash=?').get(hash(token));
    if (!record || record.expires_at < Date.now()) { sendError(res, 400, 'Password reset link is invalid or expired.', 'reset_invalid'); return; }
    const salt = crypto.randomBytes(16).toString('hex'); const passwordHash = await scrypt(password, salt, 64);
    db.prepare('UPDATE users SET password_hash=?,password_salt=? WHERE id=?').run(passwordHash.toString('hex'), salt, record.user_id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(record.user_id); db.prepare('DELETE FROM password_reset_tokens WHERE user_id=?').run(record.user_id);
    audit(record.user_id, 'auth.password_reset'); sendJson(res, 200, { message: 'Password updated. Sign in with your new password.' }); return;
  }
  if (url.pathname === '/api/auth/session' && method === 'GET') {
    const token = cookies(req).cendria_session; const row = token ? sessions.get(hash(token)) : null;
    if (!row || row.expires_at < Date.now() || row.disabled || !row.email_verified) { if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token)); clearCookie(res,'cendria_session'); sendJson(res, 200, { user: null, policy: currentPolicy() }); return; }
    const user = { id: row.user_id, email: row.email, displayName: row.display_name, role: userRole(row.user_id, row.role), emailVerified: true };
    const accepted = hasCurrentPolicyAcceptance(user.id);
    const csrf = crypto.randomBytes(32).toString('base64url'); db.prepare('UPDATE sessions SET csrf_token=? WHERE token_hash=?').run(csrf, hash(token)); setCookie(res, 'cendria_csrf', csrf, { maxAge: 30 * 86400, secure: process.env.NODE_ENV === 'production' });
    sendJson(res, 200, { user, accepted, policy: accepted ? null : currentPolicy(), csrfToken: csrf }); return;
  }
  if (url.pathname === '/api/auth/logout' && method === 'POST') {
    const token = cookies(req).cendria_session; if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token)); clearCookie(res, 'cendria_session'); clearCookie(res, 'cendria_csrf'); sendJson(res, 200, { message: 'Signed out.' }); return;
  }
  if (url.pathname.startsWith('/api/discord/')) { await oauthDiscord(req, res, url); return; }
  const user = authenticate(req, res); if (!user) return;
  if (url.pathname === '/api/auth/session' && method === 'GET') { sendJson(res, 200, { user: publicUser(user) }); return; }
  if (url.pathname === '/api/terms/accept' && method === 'POST') {
    const body = await readJson(req); const policy = currentPolicy();
    if (body.version !== policy.version || body.accepted !== true) { sendError(res, 400, 'Explicit acceptance of the current policy version is required.', 'acceptance_invalid'); return; }
    const ipHash = hash(req.socket.remoteAddress || 'unknown');
    db.prepare('INSERT OR IGNORE INTO terms_acceptances(user_id,version,accepted_at,ip_hash) VALUES(?,?,?,?)').run(user.id, policy.version, now(), ipHash);
    audit(user.id, 'terms.accepted', policy.version); sendJson(res, 200, { accepted: true, version: policy.version }); return;
  }
  if (!requirePolicy(user, res)) return;
  if (url.pathname === '/api/account' && method === 'GET') {
    const conn = db.prepare('SELECT discord_id,username,avatar,connected_at FROM discord_connections WHERE user_id=?').get(user.id) || null;
    const preferences = db.prepare('SELECT settings FROM user_preferences WHERE user_id=?').get(user.id);
    sendJson(res, 200, { user: publicUser(user), discord: conn, preferences: preferences ? JSON.parse(preferences.settings) : {} }); return;
  }
  if (url.pathname === '/api/account' && method === 'PATCH') {
    const body = await readJson(req); const displayName = body.displayName === undefined ? user.displayName : String(body.displayName).trim();
    if (!displayName || displayName.length > 60) { sendError(res, 400, 'Display name must contain 1–60 characters.', 'validation_failed'); return; }
    if (body.newPassword !== undefined) {
      const currentPassword = String(body.currentPassword || ''); const newPassword = String(body.newPassword || '');
      if (newPassword.length < 12 || newPassword.length > 128) { sendError(res, 400, 'New password must be 12–128 characters.', 'validation_failed'); return; }
      const account = db.prepare('SELECT password_hash,password_salt FROM users WHERE id=?').get(user.id); const calculated = await scrypt(currentPassword, account.password_salt, 64);
      if (!safeEqual(calculated.toString('hex'), account.password_hash)) { sendError(res, 403, 'Current password is incorrect.', 'credentials_invalid'); return; }
      const salt = crypto.randomBytes(16).toString('hex'); const passwordHash = await scrypt(newPassword, salt, 64);
      db.prepare('UPDATE users SET display_name=?,password_hash=?,password_salt=? WHERE id=?').run(displayName,passwordHash.toString('hex'),salt,user.id);
      db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(user.id,hash(cookies(req).cendria_session));
      audit(user.id,'account.password_changed');
    } else { db.prepare('UPDATE users SET display_name=? WHERE id=?').run(displayName,user.id); audit(user.id,'account.profile_updated'); }
    sendJson(res,200,{displayName});return;
  }
  if (url.pathname === '/api/account' && method === 'DELETE') {
    const body = await readJson(req); if (user.role === 'founder') { sendError(res, 403, 'The Founder account cannot be self-deleted.','founder_account_protected'); return; } if (body.confirmEmail !== user.email) { sendError(res, 400, 'Confirm account deletion by supplying the exact account email.', 'confirmation_invalid'); return; }
    audit(user.id, 'account.deleted'); db.prepare('DELETE FROM users WHERE id=?').run(user.id); clearCookie(res, 'cendria_session'); clearCookie(res, 'cendria_csrf'); sendJson(res, 200, { message: 'Account and associated records deleted.' }); return;
  }
  if (url.pathname === '/api/account/preferences' && method === 'PUT') {
    const body = await readJson(req); const settings = body.settings;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings) || JSON.stringify(settings).length > 10000) { sendError(res, 400, 'Preferences must be a JSON object under 10 KB.', 'validation_failed'); return; }
    db.prepare('INSERT INTO user_preferences(user_id,settings) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET settings=excluded.settings').run(user.id, JSON.stringify(settings)); sendJson(res, 200, { settings }); return;
  }
  if (url.pathname === '/api/portfolio' && method === 'GET') {
    sendJson(res, 200, { holdings: db.prepare('SELECT id,symbol,name,quantity,purchase_price AS purchasePrice,current_price AS currentPrice,updated_at AS updatedAt FROM holdings WHERE user_id=? ORDER BY updated_at DESC').all(user.id) }); return;
  }
  const holdingMatch = url.pathname.match(/^\/api\/portfolio\/([0-9a-f-]+)$/i);
  if (url.pathname === '/api/portfolio' && method === 'POST') {
    const body = await readJson(req); const symbol = String(body.symbol || '').trim().toUpperCase(); const name = String(body.name || '').trim(); const quantity = Number(body.quantity); const purchase = Number(body.purchasePrice); const current = body.currentPrice === null || body.currentPrice === '' || body.currentPrice === undefined ? null : Number(body.currentPrice);
    if (!/^[A-Z0-9.^-]{1,12}$/.test(symbol) || name.length > 80 || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(purchase) || purchase < 0 || (current !== null && (!Number.isFinite(current) || current < 0))) { sendError(res, 400, 'Enter a valid ticker, positive quantity and non-negative prices.', 'validation_failed'); return; }
    const holdingId = id(); db.prepare('INSERT INTO holdings(id,user_id,symbol,name,quantity,purchase_price,current_price,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(holdingId,user.id,symbol,name,quantity,purchase,current,now()); sendJson(res, 201, { id: holdingId }); return;
  }
  if (holdingMatch && method === 'PUT') {
    const body = await readJson(req); const symbol = String(body.symbol || '').trim().toUpperCase(); const quantity = Number(body.quantity); const purchase = Number(body.purchasePrice); const current = body.currentPrice === null || body.currentPrice === '' || body.currentPrice === undefined ? null : Number(body.currentPrice);
    if (!/^[A-Z0-9.^-]{1,12}$/.test(symbol) || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(purchase) || purchase < 0 || (current !== null && (!Number.isFinite(current) || current < 0))) { sendError(res,400,'Enter a valid ticker, positive quantity and non-negative prices.','validation_failed'); return; }
    const result = db.prepare('UPDATE holdings SET symbol=?,name=?,quantity=?,purchase_price=?,current_price=?,updated_at=? WHERE id=? AND user_id=?').run(symbol,String(body.name||'').slice(0,80),quantity,purchase,current,now(),holdingMatch[1],user.id); if (!result.changes) { sendError(res,404,'Holding not found.','not_found'); return; } sendJson(res,200,{updated:true}); return;
  }
  if (holdingMatch && method === 'DELETE') { const result = db.prepare('DELETE FROM holdings WHERE id=? AND user_id=?').run(holdingMatch[1],user.id); if (!result.changes) { sendError(res,404,'Holding not found.','not_found'); return; } sendJson(res,200,{deleted:true}); return; }
  if (url.pathname === '/api/watchlist' && method === 'GET') { sendJson(res,200,{symbols:db.prepare('SELECT symbol,created_at AS createdAt FROM watchlists WHERE user_id=? ORDER BY symbol').all(user.id)}); return; }
  if (url.pathname === '/api/watchlist' && method === 'POST') { const body=await readJson(req);const symbol=String(body.symbol||'').trim().toUpperCase();if(!/^[A-Z0-9.^-]{1,12}$/.test(symbol)){sendError(res,400,'Enter a valid ticker symbol.','validation_failed');return;}db.prepare('INSERT OR IGNORE INTO watchlists(user_id,symbol,created_at) VALUES(?,?,?)').run(user.id,symbol,now());sendJson(res,201,{symbol});return; }
  if (url.pathname.startsWith('/api/watchlist/') && method === 'DELETE') { const symbol=decodeURIComponent(url.pathname.slice('/api/watchlist/'.length)).toUpperCase();db.prepare('DELETE FROM watchlists WHERE user_id=? AND symbol=?').run(user.id,symbol);sendJson(res,200,{deleted:true});return; }
  if (url.pathname === '/api/conversations' && method === 'GET') { sendJson(res,200,{conversations:db.prepare('SELECT id,title,created_at AS createdAt,updated_at AS updatedAt FROM conversations WHERE user_id=? ORDER BY updated_at DESC').all(user.id)});return; }
  if (url.pathname === '/api/conversations' && method === 'POST') { const body=await readJson(req);const title=String(body.title||'New conversation').trim().slice(0,120)||'New conversation';const cid=id();db.prepare('INSERT INTO conversations(id,user_id,title,created_at,updated_at) VALUES(?,?,?,?,?)').run(cid,user.id,title,now(),now());sendJson(res,201,{id:cid,title});return; }
  const conversationMatch=url.pathname.match(/^\/api\/conversations\/([0-9a-f-]+)$/i);
  if(conversationMatch&&method==='GET'){const conversation=db.prepare('SELECT id,title,created_at AS createdAt FROM conversations WHERE id=? AND user_id=?').get(conversationMatch[1],user.id);if(!conversation){sendError(res,404,'Conversation not found.','not_found');return;}conversation.messages=db.prepare('SELECT id,role,content,created_at AS createdAt FROM messages WHERE conversation_id=? AND user_id=? ORDER BY created_at').all(conversation.id,user.id);sendJson(res,200,conversation);return;}
  if(conversationMatch&&method==='DELETE'){const result=db.prepare('DELETE FROM conversations WHERE id=? AND user_id=?').run(conversationMatch[1],user.id);if(!result.changes){sendError(res,404,'Conversation not found.','not_found');return;}sendJson(res,200,{deleted:true});return;}
  const messageMatch=url.pathname.match(/^\/api\/conversations\/([0-9a-f-]+)\/messages$/i);
  if(messageMatch&&method==='POST'){
    const body=await readJson(req);const content=String(body.content||'').trim();if(!content||content.length>8000){sendError(res,400,'Message must contain 1–8,000 characters.','validation_failed');return;}
    const conversation=db.prepare('SELECT id FROM conversations WHERE id=? AND user_id=?').get(messageMatch[1],user.id);if(!conversation){sendError(res,404,'Conversation not found.','not_found');return;}
    const aiUrl=process.env.CENDRIA_AI_URL;const aiKey=process.env.CENDRIA_AI_API_KEY;if(!aiUrl||!aiKey){sendError(res,503,'Shared Cendria AI service is not configured. Your message was not sent or saved.','ai_not_configured');return;}
    let endpoint;try{endpoint=new URL(aiUrl);}catch{sendError(res,503,'Configured AI service URL is invalid.','ai_configuration_invalid');return;}if(endpoint.protocol!=='https:'&&process.env.NODE_ENV==='production'){sendError(res,503,'AI service must use HTTPS in production.','ai_configuration_invalid');return;}
    const transcript=db.prepare('SELECT role,content FROM messages WHERE conversation_id=? AND user_id=? ORDER BY created_at DESC LIMIT 20').all(conversation.id,user.id).reverse().map((item)=>({role:item.role,content:item.content}));
    let response;try{response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${aiKey}`},body:JSON.stringify({messages:[...transcript,{role:'user',content}],user:{id:user.id},conversation_id:conversation.id}),signal:AbortSignal.timeout(45000)});}catch{sendError(res,502,'Cendria AI service could not be reached.','ai_unavailable');return;}
    if(!response.ok){sendError(res,502,`Cendria AI service returned status ${response.status}.`,'ai_request_failed');return;}
    let result;try{result=await response.json();}catch{sendError(res,502,'Cendria AI returned invalid JSON.','ai_response_invalid');return;}
    const answer=typeof result.content==='string'?result.content:typeof result.answer==='string'?result.answer:typeof result.choices?.[0]?.message?.content==='string'?result.choices[0].message.content:null;if(!answer||answer.length>30000){sendError(res,502,'Cendria AI response did not match the configured adapter contract.','ai_response_invalid');return;}
    const timestamp=now();const responseTimestamp=now();const userMessage=id();const assistantMessage=id();const save=db.prepare('INSERT INTO messages(id,conversation_id,user_id,role,content,created_at) VALUES(?,?,?,?,?,?)');db.exec('BEGIN IMMEDIATE');try{save.run(userMessage,conversation.id,user.id,'user',content,timestamp);save.run(assistantMessage,conversation.id,user.id,'assistant',answer,responseTimestamp);db.prepare('UPDATE conversations SET updated_at=?,title=CASE WHEN title=? THEN ? ELSE title END WHERE id=? AND user_id=?').run(responseTimestamp,'New conversation',content.slice(0,60),conversation.id,user.id);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}sendJson(res,200,{userMessage:{id:userMessage,role:'user',content,createdAt:timestamp},assistantMessage:{id:assistantMessage,role:'assistant',content:answer,createdAt:responseTimestamp},sources:Array.isArray(result.sources)?result.sources:[]});return;
  }
  if(url.pathname==='/api/reports'&&method==='GET'){sendJson(res,200,{reports:db.prepare('SELECT id,title,status,content,sources,created_at AS createdAt FROM reports WHERE user_id=? ORDER BY created_at DESC').all(user.id).map((report)=>({...report,sources:JSON.parse(report.sources)}))});return;}
  if(url.pathname==='/api/research'&&method==='POST'){
    const body=await readJson(req);const query=String(body.query||'').trim();if(!query||query.length>160){sendError(res,400,'Research query must contain 1–160 characters.','validation_failed');return;}
    const apiKey=process.env.ALPHA_VANTAGE_API_KEY;if(!apiKey){sendError(res,503,'Financial research provider is not configured. No research was generated.','market_data_not_configured');return;}
    const symbol=query.toUpperCase();if(!/^[A-Z0-9.^-]{1,12}$/.test(symbol)){sendError(res,400,'The configured research provider currently accepts a ticker symbol only.','unsupported_query');return;}
    let response;try{response=await fetch(`https://www.alphavantage.co/query?function=OVERVIEW&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`,{signal:AbortSignal.timeout(15000)});}catch{sendError(res,502,'Financial research provider is unavailable.','market_data_unavailable');return;}
    if(!response.ok){sendError(res,502,`Financial provider returned status ${response.status}.`,'market_data_failed');return;}
    const data=await response.json();if(data.Note||data.Information){sendError(res,429,'Financial provider rate limit reached. Try again later.','provider_rate_limited');return;}if(!data.Symbol){sendError(res,404,'The provider returned no company fundamentals for that symbol.','symbol_not_found');return;}
    const generatedAt=now();const sources=[{name:'Alpha Vantage Company Overview',url:`https://www.alphavantage.co/query?function=OVERVIEW&symbol=${encodeURIComponent(symbol)}`,retrievedAt:generatedAt}];const reportContent=JSON.stringify({symbol:data.Symbol,name:data.Name,description:data.Description,exchange:data.Exchange,currency:data.Currency,sector:data.Sector,industry:data.Industry,marketCapitalization:data.MarketCapitalization,revenueTTM:data.RevenueTTM,profitMargin:data.ProfitMargin,peRatio:data.PERatio,latestQuarter:data.LatestQuarter,sourceTimestamp:data.LatestQuarter||null,limitations:'Provider fundamentals are not investment advice. Values may be unavailable or delayed. Verify against original filings.'});const reportId=id();db.prepare('INSERT INTO reports(id,user_id,title,status,content,sources,created_at) VALUES(?,?,?,?,?,?,?)').run(reportId,user.id,`${data.Symbol} company overview`,'provider_data',reportContent,JSON.stringify(sources),generatedAt);sendJson(res,201,{id:reportId,title:`${data.Symbol} company overview`,status:'provider_data',content:JSON.parse(reportContent),sources,createdAt:generatedAt});return;
  }
  if(url.pathname==='/api/markets/quote'&&method==='GET'){
    const symbol=String(url.searchParams.get('symbol')||'').trim().toUpperCase();if(!/^[A-Z0-9.^-]{1,12}$/.test(symbol)){sendError(res,400,'Provide a valid ticker symbol.','validation_failed');return;}const apiKey=process.env.ALPHA_VANTAGE_API_KEY;if(!apiKey){sendError(res,503,'Market data provider is not configured.','market_data_not_configured');return;}let response;try{response=await fetch(`https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`,{signal:AbortSignal.timeout(12000)});}catch{sendError(res,502,'Market data provider is unavailable.','market_data_unavailable');return;}if(!response.ok){sendError(res,502,'Market data provider request failed.','market_data_failed');return;}const payload=await response.json();if(payload.Note||payload.Information){sendError(res,429,'Market data provider rate limit reached.','provider_rate_limited');return;}const quote=payload['Global Quote'];if(!quote||!quote['05. price']){sendError(res,404,'No quote was returned for this symbol.','quote_not_found');return;}sendJson(res,200,{symbol:quote['01. symbol'],price:Number(quote['05. price']),change:Number(quote['09. change']),changePercent:quote['10. change percent'],dataTimestamp:quote['07. latest trading day'],provider:'Alpha Vantage',delayed:true});return;
  }
  if(url.pathname==='/api/notifications'&&method==='GET'){sendJson(res,200,{notifications:db.prepare('SELECT id,title,body,read_at AS readAt,created_at AS createdAt FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(user.id)});return;}
  if(url.pathname==='/api/notifications/read'&&method==='POST'){const body=await readJson(req);db.prepare('UPDATE notifications SET read_at=? WHERE id=? AND user_id=?').run(now(),String(body.id),user.id);sendJson(res,200,{updated:true});return;}
  if(url.pathname==='/api/feedback'&&method==='POST'){const body=await readJson(req);const text=String(body.body||'').trim();const category=String(body.category||'general');if(!text||text.length>4000||!['general','bug','feature','support'].includes(category)){sendError(res,400,'Feedback must be 1–4,000 characters with a valid category.','validation_failed');return;}db.prepare('INSERT INTO feedback(id,user_id,category,body,created_at) VALUES(?,?,?,?,?)').run(id(),user.id,category,text,now());sendJson(res,201,{received:true});return;}
  if(url.pathname==='/api/discord/status'&&method==='GET'){const connection=db.prepare('SELECT username,avatar,connected_at AS connectedAt FROM discord_connections WHERE user_id=?').get(user.id)||null;sendJson(res,200,{configured:Boolean(process.env.DISCORD_CLIENT_SECRET&&process.env.DISCORD_REDIRECT_URI),connected:Boolean(connection),connection,botStatus:'unknown',aiStatus:process.env.CENDRIA_AI_URL&&process.env.CENDRIA_AI_API_KEY?'configured':'not_configured',serverInvite:'https://discord.gg/abFSgGwrT'});return;}
  if(url.pathname==='/api/discord/disconnect'&&method==='POST'){db.prepare('DELETE FROM discord_connections WHERE user_id=?').run(user.id);audit(user.id,'discord.disconnected');sendJson(res,200,{disconnected:true});return;}
  if(url.pathname.startsWith('/api/admin/')){
    if(!requireDeveloper(user,res))return;
    if(url.pathname==='/api/admin/overview'&&method==='GET'){
      sendJson(res,200,{role:user.role,team:[{username:'noscopejoe',role:'Founder'},{username:'TrexCubz',role:'Co-Developer'}],services:{database:'connected',email:emailIsConfigured()?'configured':'not_configured',discord:process.env.DISCORD_CLIENT_SECRET&&process.env.DISCORD_REDIRECT_URI?'configured':'not_configured',ai:process.env.CENDRIA_AI_URL&&process.env.CENDRIA_AI_API_KEY?'configured':'not_configured',marketData:process.env.ALPHA_VANTAGE_API_KEY?'configured':'not_configured'},counts:{users:db.prepare('SELECT COUNT(*) AS n FROM users').get().n,reports:db.prepare('SELECT COUNT(*) AS n FROM reports').get().n,feedback:db.prepare('SELECT COUNT(*) AS n FROM feedback').get().n},policy:currentPolicy()});return;
    }
    if(url.pathname==='/api/admin/users'&&method==='GET'){const users=db.prepare('SELECT id,email,display_name AS displayName,email_verified AS emailVerified,role,disabled,created_at AS createdAt FROM users ORDER BY created_at DESC LIMIT 500').all().map((account)=>({...account,role:userRole(account.id,account.role)}));sendJson(res,200,{users});return;}
    const userMatch=url.pathname.match(/^\/api\/admin\/users\/([0-9a-f-]+)$/i);
    if(userMatch&&method==='PATCH'){
      const body=await readJson(req);const disabled=body.disabled;if(typeof disabled!=='boolean'){sendError(res,400,'disabled must be a boolean.','validation_failed');return;}if(userMatch[1]===user.id){sendError(res,400,'You cannot disable your own account.','self_action_not_allowed');return;}const target=db.prepare('SELECT id,role FROM users WHERE id=?').get(userMatch[1]);if(!target){sendError(res,404,'User not found.','not_found');return;}target.role=userRole(target.id,target.role);if(user.role!=='founder'&&target.role!=='user'){sendError(res,403,'Only the Founder can modify developer accounts.','forbidden');return;}db.prepare('UPDATE users SET disabled=? WHERE id=?').run(disabled?1:0,target.id);if(disabled)db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);audit(user.id,disabled?'admin.user_disabled':'admin.user_enabled',target.id);sendJson(res,200,{updated:true});return;
    }
    if(url.pathname==='/api/admin/feedback'&&method==='GET'){sendJson(res,200,{feedback:db.prepare('SELECT f.id,f.category,f.body,f.created_at AS createdAt,u.email FROM feedback f JOIN users u ON u.id=f.user_id ORDER BY f.created_at DESC LIMIT 300').all()});return;}
    if(url.pathname==='/api/admin/audit'&&method==='GET'){sendJson(res,200,{logs:db.prepare('SELECT actor_id AS actorId,action,target,details,created_at AS createdAt FROM audit_logs ORDER BY id DESC LIMIT 500').all()});return;}
    if(url.pathname==='/api/admin/terms/history'&&method==='GET'){sendJson(res,200,{versions:db.prepare('SELECT version,material,created_at AS createdAt,created_by AS createdBy FROM terms_versions ORDER BY created_at DESC').all()});return;}
    if(url.pathname==='/api/admin/terms'&&method==='PUT'){
      if(user.role!=='founder'){sendError(res,403,'Only the Founder can publish Terms of Service changes.','forbidden');return;}const body=await readJson(req);const text=String(body.body||'').trim();if(text.length<500||text.length>50000){sendError(res,400,'Terms must contain 500–50,000 characters.','validation_failed');return;}const current=currentPolicy();const version=String(body.version||'').trim();      if(!/^\d+\.\d+$/.test(version)||db.prepare('SELECT 1 FROM terms_versions WHERE version=?').get(version)){sendError(res,400,'Provide a previously unused numeric policy version such as 1.1.','version_invalid');return;}if(!text.includes('Joseph Easthope')||!text.includes('noscopejoe')||!text.includes('TrexCubz')||!text.includes('Founder')||!text.includes('Co-Developer')){sendError(res,400,'The policy must retain Cendria ownership and both official developer roles.','ownership_policy_required');return;}const material=body.material!==false;db.prepare('INSERT INTO terms_versions(version,body,material,created_at,created_by) VALUES(?,?,?,?,?)').run(version,text,material?1:0,now(),user.id);fs.writeFileSync(policyPath,text,'utf8');audit(user.id,'admin.terms_published',version,{material});sendJson(res,201,{version,material});return;
    }
    if(url.pathname==='/api/admin/announcements'&&method==='POST'){
      const body=await readJson(req);const title=String(body.title||'').trim();const text=String(body.body||'').trim();if(!title||title.length>120||!text||text.length>4000){sendError(res,400,'Announcement title/body length is invalid.','validation_failed');return;}const announcementId=id();db.prepare('INSERT INTO announcements(id,title,body,created_by,created_at) VALUES(?,?,?,?,?)').run(announcementId,title,text,user.id,now());const notification=db.prepare('INSERT INTO notifications(id,user_id,title,body,created_at) VALUES(?,?,?,?,?)');for(const recipient of db.prepare('SELECT u.id,p.settings FROM users u LEFT JOIN user_preferences p ON p.user_id=u.id WHERE u.disabled=0 AND u.email_verified=1').all()){const preferences=recipient.settings?JSON.parse(recipient.settings):{};if(preferences.announcements!==false)notification.run(id(),recipient.id,title,text,now());}audit(user.id,'admin.announcement_published',announcementId);sendJson(res,201,{id:announcementId});return;
    }
    if(url.pathname==='/api/admin/announcements'&&method==='GET'){sendJson(res,200,{announcements:db.prepare('SELECT id,title,body,created_at AS createdAt FROM announcements ORDER BY created_at DESC LIMIT 100').all()});return;}
  }
  if(url.pathname==='/api/announcements'&&method==='GET'){sendJson(res,200,{announcements:db.prepare('SELECT id,title,body,created_at AS createdAt FROM announcements ORDER BY created_at DESC LIMIT 50').all()});return;}
  sendError(res,404,'Endpoint not found.','not_found');
}

const mime = { '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.ico':'image/x-icon' };
const staticFiles = new Set(['index.html', 'cendria.js', 'cendria.css', 'cendria-platform.css']);
async function serve(req,res){
  const headers={'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://cdn.discordapp.com; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://discord.com",'X-DNS-Prefetch-Control':'off'};
  res.setHeader('X-Content-Type-Options',headers['X-Content-Type-Options']);res.setHeader('X-Frame-Options',headers['X-Frame-Options']);res.setHeader('Referrer-Policy',headers['Referrer-Policy']);res.setHeader('Permissions-Policy',headers['Permissions-Policy']);res.setHeader('Content-Security-Policy',headers['Content-Security-Policy']);res.setHeader('X-DNS-Prefetch-Control','off');
  if(req.url.startsWith('/api/')){try{await handle(req,res);}catch(error){console.error('Request failed:',error);if(!res.headersSent)sendError(res,error.status||500,error.status?error.message:'An unexpected server error occurred.','server_error');else res.end();}return;}
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{'Allow':'GET, HEAD'});res.end('Method not allowed');return;}
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname); }
  catch { res.writeHead(400,{'Content-Type':'text/plain; charset=utf-8'});res.end('Bad request');return; }
  const relativePath=pathname==='/'?'index.html':pathname.replace(/^\//,'');
  if(relativePath.includes('/')||relativePath.includes('\\')||!staticFiles.has(relativePath)){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Not found');return;}
  const filename=path.join(root,relativePath);
  let content;try{content=await fs.promises.readFile(filename);}catch{res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Not found');return;}
  res.writeHead(200,{...headers,'Content-Type':mime[path.extname(filename)]||'application/octet-stream','Cache-Control':'no-cache'});if(req.method==='HEAD')res.end();else res.end(content);
}
const port=Number(process.env.PORT)||3000;
const server=http.createServer((req,res)=>{serve(req,res).catch((error)=>{console.error('Server failure:',error);if(!res.headersSent){res.writeHead(500,{'Content-Type':'text/plain'});res.end('Internal server error.');}})});
server.listen(port,'127.0.0.1',()=>console.log(`Cendria listening at http://127.0.0.1:${port}`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>{db.close();process.exit(0);}));
