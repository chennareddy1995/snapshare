# Snapshare: event photo sharing

Guests scan a QR code, add photos from their phone, and browse and download everyone's photos.
The admin signs in, creates events, prints the QR poster, and can delete photos or whole events.

| Who | Can do |
|---|---|
| Admin (password) | Create/delete events, print QR, open/close uploads, view, download, **delete** photos, download all as zip |
| Guest (QR link, no account) | Upload, view, download one photo or all as zip. **Cannot** edit or delete anything |

## Run it on your computer

1. Install Node.js 22.13 or newer (LTS): https://nodejs.org
2. In this folder:
   ```bash
   npm install
   ADMIN_PASSWORD=choose-a-password npm start          # macOS / Linux
   # Windows PowerShell:  $env:ADMIN_PASSWORD="choose-a-password"; npm start
   ```
3. Open http://localhost:3000 and sign in.

Run the checks with `npm test`.

## Settings (environment variables)

| Name | Needed | What it does |
|---|---|---|
| `ADMIN_PASSWORD` | yes | Admin password |
| `DATA_DIR` | on a host | Where the database and photos live. Must be a persistent disk/volume (e.g. `/data`). On Railway the volume path is picked up automatically |
| `PUBLIC_URL` | recommended | Your site's address, e.g. `https://photos.example.com`, so QR codes point to it |
| `SESSION_SECRET` | optional | Long random text used to sign the admin cookie (auto-generated into `DATA_DIR` if unset) |
| `MAX_FILE_MB` | optional | Biggest photo a guest can upload (default 200) |
| `PORT` | set by host | Port to listen on (default 3000) |
| `NODE_ENV` | on a host | Set to `production` so the admin cookie is HTTPS-only |

## How data is stored

Everything lives in `DATA_DIR`:

```
data/
  app.db              SQLite database: events + photo records
  photos/<key>.jpg    full-size photo (upright, location data removed)
  photos/<key>_t.webp small thumbnail for the gallery
  .session-secret     key for signing admin sign-ins
```

Back up the whole folder to back up everything.

## Code map

- `src/server.js`: all web routes; the guest routes only allow add/view/download
- `src/auth.js`: admin password check and signed cookie
- `src/db.js`: database tables
- `src/storage.js`: saving/resizing photos (swap this file to move to S3/R2 later)
- `src/views.js`: HTML pages
- `public/guest.js`, `public/style.css`: guest page behaviour and styling
- `test/app.test.js`: end-to-end permission checks
