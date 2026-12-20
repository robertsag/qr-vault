# QR Vault

A mobile web app (installable PWA) that scans QR codes and saves each one with **where** and **when** you scanned it.

## What it does
- **Scan** with the live rear camera (uses the built-in `BarcodeDetector` where available, `jsQR` otherwise — works on iPhone Safari and Android Chrome). **From photo** scans a picture instead.
- On each scan it saves: the decoded content, a cropped image of the code, the GPS position (lat/lng and accuracy), the date and time, a place name you type (or fill in with **Look up** using OpenStreetMap), and an optional note.
- Recognises links, Wi-Fi (with **Copy Wi-Fi password**), UPI payments, contacts, email, phone, SMS, map points and events.
- **Saved** lists scans by day, with search. Tap one to open the link, copy it, or edit or delete the scan. It warns you if you've scanned the same code before.
- **Settings**: export and import a JSON backup, turn GPS on or off, turn automatic place-name lookup on or off, delete everything.
- Works offline after the first visit. All data stays on the device (IndexedDB); nothing is uploaded.

## Run it locally
The camera and GPS only work over **https** or on `localhost`.

```bash
cd qr-vault
python3 -m http.server 8000      # then open http://localhost:8000
```

To try it on your phone, serve it over https. Any static host works: GitHub Pages, Netlify, Cloudflare Pages or Vercel. Or tunnel your laptop with `npx localtunnel --port 8000` or `cloudflared tunnel --url http://localhost:8000`. Then use **Add to Home Screen** to install it.

## Files
| File | Purpose |
|---|---|
| `index.html` | Layout: Scan, Saved and Settings tabs, plus the save/detail sheet |
| `app.js` | Camera, decoding, location, list and backup logic |
| `db.js` | IndexedDB storage (`scans` store) |
| `styles.css` | Styles (light and dark) |
| `sw.js` | Offline cache. Bump `VERSION` when you change files |
| `manifest.webmanifest`, `icon*.png`, `icon.svg` | Install metadata and icons |
| `jsQR.js` | QR decoder (jsQR 1.4.0, Apache-2.0) |

## Stored record
```json
{ "id": "…", "content": "https://…", "kind": "Link", "image": "data:image/jpeg;base64,…",
  "scannedAt": "2026-12-20T13:06:00.000Z", "place": "Corner café", "note": "",
  "lat": 12.9716, "lng": 77.5946, "accuracy": 9, "createdAt": "…", "updatedAt": "…" }
```

## Ideas for next steps
Map view of scans, tags or folders, a check for unsafe links before opening them, cloud sync and login, and native app wrappers (Capacitor).
