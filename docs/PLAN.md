# Reward Card: project plan

## Goal

A digital loyalty stamp card that a small, non-technical café can run for free, that older customers can use with just their phone camera, and that does one job: stamps in, free coffee out.

## Decisions made

| Decision | Why |
|---|---|
| Customer uses their phone's **camera**, no app, no account | Nothing to install or remember. Works for older customers. |
| Staff phone shows a **one-off QR** that expires in 2 minutes and works once | A printed stamp QR could be photographed and reused at home. A one-off code can't. |
| Staff pick **how many stamps** (1 to 20) before showing the code | Two coffees, two stamps, one scan. |
| Free coffee works the **same way** (staff show, customer scans) | One habit for everyone. The customer's phone goes full-screen green with a live clock, and the staff phone confirms. |
| **Backup = photo of the card QR**, plus a short code written on the paper card | The photo usually ends up in iCloud or Google Photos, so it survives a new phone. The short code covers a lost photo. |
| **Counter poster** QR just opens the card | It can't add anything, so it's safe to print. |
| **Cloudflare Workers + D1**, not KV | D1 lets "use this code once" happen in a single step, so two phones can't both claim one code. KV can't guarantee that. Both are free. |
| **One deployment per café**, open source (MIT) | Each café owns its data and its Cloudflare account. You're the author, not a service provider. That keeps GDPR and support simple. |
| **No personal data** | Only random card IDs, stamp counts and an optional first-name note. Failed-login tracking keeps a hash of the IP address for 15 minutes, never the address itself. |
| **Zero dependencies** | Even the QR generator is written in-house. No supply chain to patch, no CDN to fail. |

## Phases

| Phase | What | Status |
|---|---|---|
| 1. Build | API, staff and customer pages, QR encoder, local mock-café server | Done |
| 2. Test (automated) | 33 unit and API tests, plus a 13-step end-to-end test where a real browser plays staff and customers and every QR is read off the screen | Done, all passing |
| 3. Mock café (Steve) | Run locally on the Mac, then deploy to your own Cloudflare account, and test with real phones (iPhone and Android) | **Next** |
| 4. Pilot café 1 | Corner café: owner follows the setup sheet while you sit on your hands. Note every place they get stuck. | Planned |
| 5. Fix and simplify | Rewrite the setup sheet and screens from the pilot notes | Planned |
| 6. Pilot café 2 | The breakfast café (6 stamps, free breakfast) proves the settings work | Planned |
| 7. Publish | Public GitHub repo with a "Deploy to Cloudflare" button | Planned |

## What to test on real phones (can't be done here)

- [ ] iPhone camera opens the link from the staff screen (Safari)
- [ ] Android camera or Google Lens opens the link (Chrome)
- [ ] Scanning a **photo** of the card QR from the camera roll (iPhone: open photo, long-press QR; Android: Lens)
- [ ] Old or cracked phone cameras reading a QR off another phone's screen, with brightness up
- [ ] "Add to Home Screen" on iPhone keeps the card (it should: the page opens in Safari)
- [ ] The card is still there after 2+ weeks without a visit (cookie backup for Safari's 7-day storage wipe)
- [ ] Staff phone screen stays awake while a code is showing

## Risks and what's done about them

| Risk | Mitigation | Left over |
|---|---|---|
| Customer photographs a stamp code to reuse it | Single use, expires in 2 minutes | None |
| Two phones scan one code at the same instant | The database only lets one claim win (tested) | None |
| Someone takes the card-QR photo | They get the stamps, not money. Staff can replace the card, which kills the old one. | Accepted (it's a free coffee) |
| Staff stamp their friends | Activity log with times, viewable under "Today" | No per-staff accounts (one shared password). Accepted for v1. |
| Lost or stolen staff phone | Settings → Log out every staff phone (or change the password) | Thief has up to the time you notice |
| Password guessing | 10+ character password; 5 wrong tries locks that address for 15 minutes, 200 in total locks everyone | Guessing is hopeless. Someone with hundreds of addresses could still lock staff out for 15 minutes. Rare, visible, recoverable. |
| A stranger runs first-time setup before the owner | Do setup straight after deploying, or set a `SETUP_CODE` secret | Short window if not done |
| Cloudflare account taken over | Owner turns on 2-factor login on Cloudflare | Owner's responsibility (in the setup sheet) |
| Customer scans with a scanner app (e.g. iPhone Code Scanner) instead of the Camera app | Those apps open their own mini browser, which can't see the saved card. Join screen, stamp screen, poster and the "no card" page all say "use your Camera app", and the stamp code stays valid for a rescan. Found in Steve's own testing. | Some customers will still do it once |
| Paper and digital both stamped | Staff mark the paper card "digital" when moving it across | Relies on staff habit |
| Free tier runs out | A busy café uses roughly 1 to 5% of the free limits (see the architecture notes) | None at café scale |
