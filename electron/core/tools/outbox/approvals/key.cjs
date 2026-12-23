// This PC's secret key for approvals (2026-12-11): 32 random bytes kept in the profile folder, encrypted with
// Windows' own protection (Electron safeStorage) when it's there. Used for HMAC seals on approval records and on
// approved posts, so a record changed on disk (by hand, a pipeline or the AI) stops counting as approved.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function loadKey(keyFile, safe = null) {
  const enc = !!(safe && safe.isEncryptionAvailable && safe.isEncryptionAvailable());
  let raw = null;
  try {
    raw = fs.readFileSync(keyFile);
  } catch {}
  if (raw && raw.length) {
    try {
      const txt = enc && raw[0] !== 0x7b ? safe.decryptString(raw) : raw.toString('utf8');
      const j = JSON.parse(txt);
      if (j && typeof j.k === 'string') return Buffer.from(j.k, 'base64');
    } catch {}
  }
  const k = crypto.randomBytes(32);
  const txt = JSON.stringify({ k: k.toString('base64') });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, enc ? safe.encryptString(txt) : Buffer.from(txt, 'utf8'));
  return k;
}

module.exports = { loadKey };
