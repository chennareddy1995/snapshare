// Admin sign-in: one shared admin password (ADMIN_PASSWORD), remembered with a signed cookie.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./db');

const COOKIE = 'admin_session';
const SESSION_DAYS = 7;

function loadSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(DATA_DIR, '.session-secret');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
}
const SECRET = loadSecret();

const sign = (value) => crypto.createHmac('sha256', SECRET).update(value).digest('hex');

function safeEqual(a, b) {
  const ab = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function passwordMatches(input) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  // Compare hashes so the check takes the same time whatever the input length.
  const h = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
  return safeEqual(h(input), h(expected));
}

function issueSession(res) {
  const expires = Date.now() + SESSION_DAYS * 864e5;
  res.cookie(COOKIE, `${expires}.${sign(String(expires))}`, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_DAYS * 864e5,
  });
}

function isAdmin(req) {
  const raw = req.cookies?.[COOKIE];
  if (!raw) return false;
  const [expires, sig] = raw.split('.');
  return Boolean(sig) && safeEqual(sig, sign(expires)) && Number(expires) > Date.now();
}

function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();
  if (req.method === 'GET') return res.redirect('/admin/login');
  res.status(401).json({ error: 'Admin sign-in required' });
}

function clearSession(res) { res.clearCookie(COOKIE); }

module.exports = { passwordMatches, issueSession, isAdmin, requireAdmin, clearSession };
