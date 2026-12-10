# Cuppa Card: architecture

![Architecture](architecture.png)

## Parts

| Part | What it is | Where |
|---|---|---|
| Card page | What customers see. One page handles everything by reading the bit after `#` in the link. | `public/index.html`, `public/customer.js` |
| Staff page | Setup, log in, add stamps, free coffee, new customer, find card, today's activity, settings | `public/staff.html`, `public/staff.js` |
| Counter poster | Printable sign with a view-only QR | `public/poster.html` |
| QR encoder | Hand-written, no library (ISO/IEC 18004, byte mode, error correction M) | `public/qr.js` |
| API | Cloudflare Worker, about 400 lines | `src/worker.js` |
| Database | Cloudflare D1 (SQLite). Tables are created automatically on first use. | `src/schema.js` |
| Mock café server | Runs the same Worker on your laptop, using Node's built-in SQLite | `dev/server.js` |

## The three customer links

| QR shows | Made by | Does |
|---|---|---|
| `/` | Counter poster | Shows my card. Can't change anything. |
| `/#c=<card ID>` | Staff: New customer, or Find a card | Saves this card on the phone. This is the **backup photo**. |
| `/#s=<one-off code>` | Staff: Add stamps, or Free coffee | Adds stamps or claims the free one, once, within 2 minutes |

Everything after `#` stays on the phone. Browsers never send it to the server or into logs. The page reads it, sends the ID in the body of a request, then wipes it from the address bar so a refresh can't replay it.

## Stamping, step by step

![Stamp flow](stamp-flow.png)

## Data stored

| Table | Holds | Personal data? |
|---|---|---|
| `cards` | random 128-bit ID, 8-character short code, stamps, total, free ones claimed, status, optional note, dates | Only if staff type a name in the note. Keep it to first names. |
| `tokens` | one-off codes: type, number, expiry, which card used it | No. Deleted a day after expiry. |
| `events` | activity log: time, type, short code, number | No |
| `settings` | café name, reward, stamps needed, colour, PIN hash and salt, session key | No |
| `login_fail` | hashed IP and wrong-PIN count, kept 15 minutes | No: a one-way hash, short-lived |

The browser keeps the card ID in local storage and in an HttpOnly cookie scoped to `/api`. As far as I know, that counts as "strictly necessary" under UK PECR, so no cookie banner is needed. I'm not a lawyer, though, so get that checked before going wide.

## Security model

**Threat model:** the café loses free coffees. Nobody's money or identity is at stake. So the design aims for "not worth the effort", not bank grade.

| Control | How |
|---|---|
| Unforgeable stamps | Stamp codes are random 128-bit values held in the database, single use, valid 2 minutes. The claim is one conditional `UPDATE … WHERE used_at IS NULL AND expires >= now`, so exactly one phone can win. |
| Card ownership | The card ID is a random 128-bit secret (about 3×10³⁸ possibilities). Holding it means owning the card. |
| Staff access | PIN (6 to 12 digits) hashed with PBKDF2-SHA256 (10,000 rounds, kept low to fit the free plan's 10 ms CPU limit). Login gives a signed session (HMAC-SHA256) for 30 days. Changing the PIN rotates the signing key, which logs out every phone. |
| Brute force | 5 wrong PINs locks one address for 15 minutes. 50 in total locks all logins for 15 minutes. |
| Browser hardening | Strict Content-Security-Policy (scripts only from the site itself, no inline code), framing blocked, no referrer, camera, microphone and location turned off. All user text is shown as text, never as HTML. |
| Setup hijack | Setup only works once. An optional `SETUP_CODE` secret is required if set. |

**Least privilege, honestly:** it fails in one place. There's one shared staff PIN, so every staff phone can do everything, including settings and replacing cards, and the log can't say which staff member did what. That's accepted for v1 (small cafés, one or two staff). Separate staff and owner PINs would be the first upgrade.

**Defence in depth:** single-use codes plus expiry plus the activity log plus card replacement. A lost staff phone is the weakest point. The fix is changing the PIN, so the setup sheet says so.

## Free-tier headroom

Cloudflare Workers Free: 100,000 requests a day, 10 ms CPU per request, static pages free and unlimited. D1 Free: 5 million rows read and 100,000 rows written a day, 5 GB storage. (Checked against Cloudflare's docs, December 2026.)

A stamp costs about 6 API requests (making the code, the claim, roughly 4 staff-screen checks while waiting) and about 7 rows written. So a busy café doing 300 stamps a day uses around 1,800 requests and 2,100 writes. That's about 2% of the free allowance. The staff screen checks every 1.5 seconds only while a code is showing.

## Running many cafés

Each café deploys its own copy to its own free Cloudflare account. Name, reward, stamps needed and colour are all set on the setup screen, so no code changes are needed. Six breakfasts for a free one is just "breakfast" and "6".
