# Reward Card

A simple digital loyalty stamp card for independent cafés.

- **Customers** just use their phone camera. No app, no sign-up, no password.
- **Staff** show a one-off QR code on their phone, choosing how many stamps it's worth. It works once and runs out after 2 minutes, so it can't be photographed and reused.
- **Free coffee** (or breakfast, or cake) works the same way, and the customer's screen goes green.
- **Backup:** customers photograph their card's QR. A short code on their paper card covers the rest.
- **Your brand:** add a logo and pick colours (it suggests them from your logo). Text colours adjust automatically so the card always stays readable.
- **Runs free** on Cloudflare's free plan. No personal data. No third-party code.

![Architecture](docs/architecture.png)

## Try it on your computer

Needs Node.js 22.5 or newer. Nothing to install.

```
npm test        # unit and API tests
npm run dev     # mock café at http://localhost:8787/staff
```

The full walkthrough is in [docs/SETUP-SHEET.md](docs/SETUP-SHEET.md).

## Put it online

```
npx wrangler login
npx wrangler deploy
```

Then open `/staff` on your new address **straight away** and set up your café.

## Docs

- [Setup sheet](docs/SETUP-SHEET.md): mock café, Cloudflare, and a staff crib sheet
- [Architecture and security](docs/ARCHITECTURE.md)
- [Project plan](docs/PLAN.md)
- [Screenshots](docs/screenshots/)

## Tests

- `npm test`: QR round-trip (encoded, rendered, decoded with OpenCV) plus palette-contrast checks and 30 API tests (single use, expiry, races, password lockout, password reset, force logout, replacement, deletion, cookie backup and more)
- `npm run test:e2e`: a real browser plays the staff and customer phones, reading every QR off the screen. Needs Playwright with Chromium, plus `pip install opencv-python-headless`.

## Licence

MIT. Provided as is, with no warranty. See [LICENSE](LICENSE).
