// Versioned links to the files in /public, e.g. /static/guest.js?v=3f9c2a1b.
// The version is a fingerprint of the file's contents, so after an update every browser
// fetches the new file instead of reusing an old cached copy.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const versions = new Map();

function asset(name) {
  if (!versions.has(name)) {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(PUBLIC_DIR, name))).digest('hex').slice(0, 10);
    versions.set(name, hash);
  }
  return `/static/${name}?v=${versions.get(name)}`;
}

module.exports = { asset, PUBLIC_DIR };
