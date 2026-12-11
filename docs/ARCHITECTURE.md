# Reward Card: architecture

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
| Practice café server | Runs the same Worker on your laptop, using Node's built-in SQLite | `dev/server.js` |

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
| `settings` | café name, reward, stamps needed, colour, password hash and salt, session key | No |
| `logo` | the café logo, one row: PNG, JPEG or WebP, at most 300 KB (phones shrink it to 400 px first) | No. Re-drawing it on the phone also strips hidden photo data such as GPS location. |
| `login_fail` | hashed IP and wrong-password count, kept 15 minutes | No: a one-way hash, short-lived |

**Deleting a card** (staff: Find a card → Delete card) removes its row completely, so it also covers a GDPR erasure request. The activity log keeps a "deleted" line with the short code and stamp count, which can't identify anyone. The customer's phone clears the card and its cookie the next time it opens.

The browser keeps the card ID in local storage and in an HttpOnly cookie scoped to `/api`. As far as I know, that counts as "strictly necessary" under UK PECR, so no cookie banner is needed. I'm not a lawyer, though, so get that checked before going wide.

## Security model

**Threat model:** the café loses free coffees. Nobody's money or identity is at stake. So the design aims for "not worth the effort", not bank grade.

| Control | How |
|---|---|
| Unforgeable stamps | Stamp codes are random 128-bit values held in the database, single use, valid 2 minutes. The claim is one conditional `UPDATE … WHERE used_at IS NULL AND expires >= now`, so exactly one phone can win. |
| Card ownership | The card ID is a random 128-bit secret (about 3×10³⁸ possibilities). Holding it means owning the card. |
| Staff access | Staff password, at least 10 characters (three random words suggested), hashed with PBKDF2-SHA256 (10,000 rounds, kept low to fit the free plan's 10 ms CPU limit). Login gives a signed session (HMAC-SHA256) for 30 days, so each phone types it about once a month. Changing the password, "Log out every staff phone" in Settings, or the owner's `npm run logout-all` command all rotate the signing key, which logs out every phone at once. A forgotten password is reset with `npm run reset-password` on the server side, so only whoever controls the café's Cloudflare account can do it. There's no email reset to attack. Cafés set up with an old 6-digit PIN can still log in, but get a warning until they change it. |
| Brute force | 5 wrong passwords locks one address for 15 minutes. 200 in total locks all logins for 15 minutes. That's about 19,000 guesses a day at most, against roughly 10¹² three-word combinations, so not a realistic attack. The everyone-lockout is set high so a stranger can't easily lock staff out on purpose. Guarding the /staff page alone would not help: attackers skip the page and call the login API directly, which is where these limits live. |
| Browser hardening | Strict Content-Security-Policy (scripts only from the site itself, no inline code), framing blocked, no referrer, camera, microphone and location turned off. All user text is shown as text, never as HTML. |
| Daily limit | Optional "most stamps per card in any 24 hours". Rolling 24 hours rather than per calendar day, so 23:59 and 00:01 can't both count. The check and the stamp happen in one database transaction, so two scans at the same instant can't both slip under it. A refused code isn't used up, and the staff phone is told why. Useful for licensed premises, where rewarding drinking within 24 hours is restricted, and against over-stamping. |
| Logo uploads | Only PNG, JPEG or WebP, identified by the file's first bytes, never by its claimed type. SVG is refused because it can carry script. Served with its own lock-down headers (`sandbox`, `nosniff`), so even a disguised file can't run. Changing it needs the current password. |
| Brand palette | The café picks a main colour and a background. Text and button-label colours are worked out for WCAG contrast (body text at least 7:1, small grey text at least 4.5:1), so no palette can make the card unreadable. Tested with deliberately bad palettes, including white on white. |
| Setup hijack | Setup only works once. An optional `SETUP_CODE` secret is required if set. |

**Least privilege, honestly:** it fails in one place. There's one shared staff password, so every staff phone can do everything, including settings and replacing cards, and the log can't say which staff member did what. That's accepted for v1 (small cafés, one or two staff). Separate staff and owner passwords would be the first upgrade.

**Defence in depth:** single-use codes plus expiry plus the activity log plus card replacement. A lost staff phone is the weakest point. The fix is "Log out every staff phone", so the setup guide says so.

## Free-tier headroom

Cloudflare Workers Free: 100,000 requests a day, 10 ms CPU per request, static pages free and unlimited. D1 Free: 5 million rows read and 100,000 rows written a day, 5 GB storage. (Checked against Cloudflare's docs, December 2026.)

A stamp costs about 6 API requests (making the code, the claim, roughly 4 staff-screen checks while waiting) and about 7 rows written. So a busy café doing 300 stamps a day uses around 1,800 requests and 2,100 writes. That's about 2% of the free allowance. The staff screen checks every 1.5 seconds only while a code is showing.

## Running many cafés

Each café deploys its own copy to its own free Cloudflare account. Name, reward, stamps needed and colour are all set on the setup screen, so no code changes are needed. Six breakfasts for a free one is just "breakfast" and "6".
