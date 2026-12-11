# Reward Card: mock café setup sheet

Two ways to run your mock café. Do **A** first: it takes about 10 minutes and needs no accounts. Do **B** when you want it on the internet like a real café would have it.

---

## A. Mock café on your Mac (no accounts, no cost)

**You need:** Node.js 22.5 or newer. Check by typing `node -v` in Terminal. If it's older or missing, install the LTS version from nodejs.org, or run `brew install node`.

1. Get the code into `~/repos/reward-card`: `git clone https://github.com/Stevieag/reward-card.git ~/repos/reward-card`
2. Open Terminal and run:
   ```
   cd ~/repos/reward-card
   npm test
   npm run dev
   ```
   `npm test` should say `fail 0`. One QR check shows as skipped unless you install its optional tools (sharp and OpenCV), which is fine. `npm run dev` prints two addresses, one for this computer and one for your phone, such as `http://192.168.1.20:8787/staff`.
3. If macOS asks whether to allow incoming connections for `node`, click **Allow**. Your phones need that to reach the Mac.
4. **Important:** open the staff page using the **phone address** (the 192.168… one), not `localhost`, even on the Mac. The QR codes point at whatever address the staff page was opened on, and a customer phone can't reach your Mac's `localhost`.
5. Your phones must be on the same Wi-Fi as the Mac.

**Your test kit:** the Mac or your iPhone as the "staff phone", plus one or two other phones as "customers". Borrow one from the family, ideally an Android and an older phone.

### Test script (tick as you go)

| # | Do this | You should see |
|---|---|---|
| 1 | Staff: open `/staff`, fill in the setup (name, "coffee", 10, colour, a staff password of three random words like `kettle-orange-bench`) | Big buttons: Add stamps, Free coffee, and so on |
| 2 | Staff: **New customer**, enter 2 stamps "from paper", note "Test" | Big QR plus a short code like `K7QM-4TXP` |
| 3 | Customer: point the **camera app** at the QR and tap the link | "Your card is saved", **2 of 10**. The staff phone shows "✓ The card is open on their phone". |
| 4 | Customer: take a **photo** of the staff screen | That's the backup |
| 5 | Staff: **Add stamps**, tap 3, **Show code**. Customer scans. | Customer "3 stamps added", **5 of 10**. Staff green "✓ Done". |
| 6 | Customer: scan the same code again | "Those stamps are already on your card". Still 5. |
| 7 | Staff: **Free coffee**. Customer scans. | "Not quite yet: you have 5 of 10". Nothing lost. |
| 8 | Add 6 more, then **Free coffee** again | Customer's screen goes **green with a ticking clock**, now **1 of 10**. Staff sees "Free coffee claimed". |
| 9 | Wait 2 minutes on a stamp code without scanning, then scan it | Staff "That code ran out". Customer "That code has run out". |
| 10 | Second customer phone with no card: scan a stamp code | "No card on this phone yet. Ask at the till." |
| 11 | Staff: **Settings → Print counter poster**. Customer scans the poster. | Just shows the card. Adds nothing. |
| 12 | Customer: in Safari, clear the history and website data, then scan the **backup photo** | Card back with the same stamps |
| 13 | Staff: **Find a card**, type the short code, **Lost or stolen: replace card** | New QR. Old phone says "This card was replaced". New scan works with the same stamps. |
| 14 | Staff: **Today** | Counts and a log of everything you just did |
| 15 | Staff: **Settings**, change the password | Any other logged-in staff phone is sent back to the log-in screen |
| 16 | Staff: type the wrong password 5 times | Locked for 15 minutes on that phone |
| 17 | Staff: **Find a card** → **Delete card** | Customer's phone says "No card on this phone yet". Scanning the backup photo says the same. |
| 18 | Staff: **Settings → Log out every staff phone** | This phone (and any other) goes back to the log-in screen. The same password still works. |
| 19 | Staff: **Settings → Logo and colours**: pick a logo, tap a colour from it, choose a dark background, Save | Logo on every screen and the poster. Text stays easy to read whatever colours you pick. |
| 20 | Customer: scan a stamp code with the iPhone **Code Scanner** (Control Centre) instead of the Camera app | "No card on this phone yet", explaining to use the Camera app. Scan the same code with the Camera app and the stamps go on. |

Note anything confusing, especially the wording. If **you** hesitate, a café owner will stop.

**Forgotten the staff password?** In a second Terminal window: `cd ~/repos/reward-card` then `npm run reset-password`. Type a new one (it won't show as you type). Your cards and stamps are kept, and every staff phone is logged out. To log every phone out without changing the password: `npm run logout-all`.

**Start again from scratch:** stop the server (Ctrl+C), delete `dev/local-cafe.db`, then `npm run dev` again.

---

## B. Mock café on Cloudflare (free, on the real internet)

This is exactly what a real café would do, so it's also your rehearsal for helping them.

1. **Make a Cloudflare account** at dash.cloudflare.com (free plan). **Turn on two-factor login straight away** (My Profile → Authentication). Whoever controls this account controls the loyalty cards.
2. In Terminal:
   ```
   cd ~/repos/reward-card
   npx wrangler login        # opens the browser, click Allow
   npx wrangler deploy
   ```
   Wrangler 4.45 or newer creates the database for you. If it asks for a `database_id` instead, run `npx wrangler d1 create reward-card`, paste the ID it prints into `wrangler.toml` (remove the `#` on the `database_id` line), and deploy again.
3. It prints your address, like `https://reward-card.<your-name>.workers.dev`.
4. **Straight away**, open `https://…workers.dev/staff` and do setup. Until you do, anyone who finds the address could set it up first.
   *Belt and braces:* after step 2 and before setup, run `npx wrangler secret put SETUP_CODE` and type a code. Setup will then ask for it.
5. Run the same test script as above, on mobile data as well as Wi-Fi.
6. Add your mock café to your home screen on the customer phone, leave it alone for **two weeks**, then open it. The card should still be there. That checks the Safari 7-day storage wipe protection, which only a real wait can prove.

**Forgotten the staff password?** `cd ~/repos/reward-card` then `npm run reset-password -- --cloudflare`. This only works for whoever is logged in to the café's Cloudflare account, which is the point. That's why 2-factor login on that account matters. To just log every staff phone out: `npm run logout-all -- --cloudflare`.

**Good to know from a real deploy:**
- Cloudflare makes you **verify your email address** before the first deploy works. If you see error 10034, click the link in their email and run `npx wrangler deploy` again.
- The first deploy asks you to **pick a workers.dev name** (for example `stevescafe`). That becomes part of the café's address, so choose something you'd be happy showing customers.
- If zsh asks `correct 'wrangler' to '.wrangler'?`, answer **n**.
- `npx wrangler login` gives this computer a very broad key to the Cloudflare account, covering billing and much more. When you've finished, run `npx wrangler logout`. When you set up a café for someone else, log out afterwards so your laptop doesn't keep a key to their account.
- Wrangler sends anonymous usage data to Cloudflare. To turn that off: `npx wrangler telemetry disable`.

**Costs:** £0. Free-plan limits are roughly 50 times what a busy café uses (see ARCHITECTURE.md).

**Start again from scratch on Cloudflare:**
```
npx wrangler d1 execute reward-card --remote --command "DROP TABLE cards; DROP TABLE tokens; DROP TABLE events; DROP TABLE settings; DROP TABLE login_fail;"
npx wrangler deploy
```
(The second deploy makes the Worker rebuild the empty tables.)

**Delete it entirely:** Cloudflare dashboard → Workers & Pages → reward-card → Settings → Delete, then Storage & Databases → D1 → reward-card → Delete.

---

## C. One-page card for café staff (print and stick by the till)

**Someone wants a card**
New customer → enter any stamps from their paper card → Make their card → they scan it with their **Camera app** (not a QR scanner app) → **they take a photo of your screen** → write the code on the back of their paper card and mark it "digital".

**They've bought something**
Add stamps → choose how many → Show code → they scan → wait for the green ✓.

**Customer's phone says "No card on this phone yet" but they joined?**
They've almost certainly scanned with a different app, such as the iPhone's Code Scanner. Ask them to scan the same code again with their **Camera app**. The code keeps working for 2 minutes.

**Free coffee**
Free coffee → they scan → their screen goes green with a ticking clock → you see ✓ → hand it over.

**"I've got a new phone" / "I lost my card"**
Photo still there? They just scan their photo. No photo? Find a card → type the code from their paper card → Show their card QR again. If the phone was **stolen**, use **Replace card** instead.

**Mistake?** Find a card → Take 1 off / Add 1.

**Customer wants their card removed?** Find a card → Delete card. It's gone for good, stamps and all.

**Lost the staff phone, or someone's left?** On another phone: Settings → **Log out every staff phone**. Then log back in. If you think the password got out too, change it as well.

**Forgotten the password?** Ask whoever set the loyalty card up. They can reset it from their computer.
