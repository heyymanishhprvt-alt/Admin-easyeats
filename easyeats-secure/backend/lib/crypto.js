'use strict';
// Shared by the server and scripts. Load dotenv BEFORE requiring this file.
const crypto = require('crypto');

const DATA_KEY = Buffer.from(process.env.DATA_KEY_HEX || '', 'hex');
if (DATA_KEY.length !== 32) throw new Error('DATA_KEY_HEX must be 64 hex chars (32 bytes)');
const INDEX_KEY = Buffer.from(crypto.hkdfSync('sha256', DATA_KEY, Buffer.alloc(0), 'blind-index', 32));

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const blindIndex = (s) => crypto.createHmac('sha256', INDEX_KEY).update(s).digest('hex');

// AES-256-GCM: encrypts AND detects tampering. Output = base64(iv | tag | ciphertext)
function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', DATA_KEY, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decrypt(b64) {
  const buf = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', DATA_KEY, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = { sha256, blindIndex, encrypt, decrypt, safeEqual };
