# Testing

## Automated
```
npm test           # QR round-trip, palette contrast and API tests
npm run test:e2e   # a real browser plays the staff phone and several customers
```
The end-to-end test reads every QR code off the screen, just as a phone camera would. It needs Playwright, sharp and OpenCV:
`npm install --no-save playwright sharp && npx playwright install chromium && pip3 install opencv-python-headless`

## By hand, with real phones
Automated tests can't prove that real phone cameras, browsers and Wi-Fi behave. Run through this with a practice café (setup guide, part A) and at least one iPhone and one Android, ideally including an older phone.

| # | Do this | You should see |
|---|---|---|
| 1 | Staff: open `/staff` and fill in setup | Big buttons: Add stamps, Free [reward], and so on |
| 2 | Staff: **New customer**, enter 2 stamps "from paper" | A big QR code and a short code like `K7QM-4TXP` |
| 3 | Customer: point the **Camera app** at the QR and tap the link | "Your card is saved", **2 of 10**. The staff phone shows "✓ The card is open on their phone". |
| 4 | Staff: **Add stamps**, tap 3, **Show code**. Customer scans. | Customer "3 stamps added", **5 of 10**. Staff green "✓ Done". |
| 5 | Customer: scan the same code again | "Those stamps are already on your card". Still 5. |
| 6 | Staff: **Free [reward]**. Customer scans. | "Not quite yet: you have 5 of 10". Nothing lost. |
| 7 | Add 6 more, then **Free [reward]** again | Customer's screen goes **green, dancing, with a ticking clock**, now **1 of 10** |
| 8 | Leave a stamp code unscanned for 2 minutes, then scan it | Both phones say the code ran out |
| 9 | A phone with no card scans a stamp code | "No card on this phone yet", with Camera app advice |
| 10 | Scan a stamp code with a QR scanner app instead of the Camera app | "No card on this phone yet". Rescanning with the Camera app works. |
| 11 | Scan the **counter poster** (Settings → Print counter poster) | Just shows the card |
| 12 | Customer: clear the browser's history and website data, then scan the **backup photo** | Card back, same stamps |
| 13 | Staff: Find a card → **Replace card** | Old phone says "This card was replaced". New scan works with the same stamps. |
| 14 | Staff: Find a card → **Delete card** | Customer's phone and backup photo both say "No card" |
| 15 | Staff: **Today** | Counts and a log of everything above |
| 16 | Staff: change the password in Settings | Other staff phones are sent back to log in |
| 17 | Staff: type the wrong password 5 times | Locked for 15 minutes on that phone |
| 18 | Staff: Settings → **Log out every staff phone** | All staff phones go back to log in. The same password works. |
| 19 | Staff: add a logo, pick a colour from it, choose a dark background | Logo on every screen and the poster, and text stays readable |
| 20 | Staff: Settings → set "Most stamps a card can get in any 24 hours" to 1, then stamp the same card twice | Second time: customer "Nothing was added", staff "Not added". Another card can still use that code. |
| 21 | Customer: add the card page to the home screen, wait two weeks, open it | Still there (checks the protection against Safari clearing site data) |
