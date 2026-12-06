// Photo storage on the server's disk. Every upload is saved twice:
//   <key>.jpg       full-size photo (rotated upright, max 4000px) for viewing/downloading
//   <key>_t.webp    small thumbnail for the gallery grid
// To move to cloud storage later (S3, Cloudflare R2, ...) only this file needs to change.
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const sharp = require('sharp');
const { DATA_DIR } = require('./db');

const PHOTO_DIR = path.join(DATA_DIR, 'photos');

function fullPath(key) { return path.join(PHOTO_DIR, `${key}.jpg`); }
function thumbPath(key) { return path.join(PHOTO_DIR, `${key}_t.webp`); }

async function savePhoto(input) { // input: a file path or a Buffer
  const key = crypto.randomBytes(16).toString('hex');
  // .rotate() applies the phone's EXIF orientation; output strips EXIF (incl. GPS location) for guest privacy.
  const full = sharp(input, { failOn: 'error' }).rotate().resize(4000, 4000, { fit: 'inside', withoutEnlargement: true });
  const info = await full.clone().jpeg({ quality: 88, mozjpeg: true }).toFile(fullPath(key));
  await full.clone().resize(600, 600, { fit: 'inside' }).webp({ quality: 75 }).toFile(thumbPath(key));
  return { key, width: info.width, height: info.height, bytes: info.size };
}

// Event background: one large image, upright, max 2400px, location data removed.
function backgroundPath(key) { return path.join(PHOTO_DIR, `bg_${key}.jpg`); }
async function saveBackground(input) {
  const key = crypto.randomBytes(16).toString('hex');
  await sharp(input, { failOn: 'error' }).rotate()
    .resize(2400, 2400, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true }).toFile(backgroundPath(key));
  return key;
}
async function deleteBackground(key) {
  if (key) await fs.unlink(backgroundPath(key)).catch(() => {});
}

async function deletePhoto(key) {
  await Promise.allSettled([fs.unlink(fullPath(key)), fs.unlink(thumbPath(key))]);
}

module.exports = { savePhoto, deletePhoto, fullPath, thumbPath, saveBackground, deleteBackground, backgroundPath };
