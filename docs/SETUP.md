# Reward Card: setup guide

Reward Card is a digital stamp card for independent cafés and shops. Customers use their phone's **Camera app**: there's no app to install and no sign-up. It runs on Cloudflare's free plan.

This guide covers:

- **A.** Trying it on your own computer (10 minutes, no accounts)
- **B.** Putting it online for a real café (about 30 minutes)
- **C.** A crib sheet for the till
- **D.** Looking after it
- **E.** If something's not right

You'll need to be comfortable typing a few commands into a terminal. If you're a café owner and that's not you, ask someone who is to do parts A and B with you once. After that, everything happens on your phone.

---

## A. Try it on your computer

**You need:** [Node.js](https://nodejs.org) 22.5 or newer (check with `node -v`), and git.

```
git clone https://github.com/Stevieag/reward-card.git
cd reward-card
npm test
npm run dev
```

- `npm test` should finish with `fail 0`. One QR check may show as *skipped*, because it needs optional tools. That's fine.
- `npm run dev` starts a practice café and prints two addresses: one for this computer, and one for phones on the same Wi-Fi (like `http://192.168.1.20:8787/staff`).

**To try it with real phones:**
1. Open the staff page using the **phone address** (the `192.168…` one), even on the computer itself. QR codes point at whatever address the staff page was opened on, and a phone can't reach your computer's `localhost`.
2. Keep the phones on the **same Wi-Fi** as the computer. Guest networks often block this.
3. If your computer asks whether to allow incoming connections for `node`, say **yes**.

Your practice data lives in `dev/local-cafe.db`. Delete that file to start again.

---

## B. Put it online

### 1. A Cloudflare account (the café's own)
1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com) using **the café's email address**. Use the free plan; no card is needed.
2. **Verify the email address.** Deploys fail with error 10034 until you do.
3. **Turn on two-factor login**, and **save the recovery codes** somewhere safe that isn't the same phone. Whoever controls this account controls the loyalty card.

### 2. Deploy
```
npx wrangler login
npx wrangler deploy
```
- The first time, Wrangler asks you to choose a **workers.dev name**, such as the café's name. Choose carefully: the card's address becomes `https://reward-card.<that-name>.workers.dev`, and **once customers have joined, the address shouldn't change.** Their phones remember their card against the exact address.
- Wrangler creates the database for you. If an older Wrangler asks for a `database_id`, run `npx wrangler d1 create reward-card`, paste the ID into `wrangler.toml`, and deploy again.
- If your shell offers to "correct" `wrangler` to `.wrangler`, answer **no**.

### 3. Set it up straight away
Open `https://reward-card.<your-name>.workers.dev/staff` **immediately** and fill in:
- the café name, the reward (one word works best: *coffee*, *breakfast*, *cake*) and how many stamps it takes
- a **staff password** of at least 10 characters. Three random words is easy to type and hard to guess, like `kettle-orange-bench`.

**Why straight away?** Until setup is done, whoever opens `/staff` first can claim the café. For belt and braces, run `npx wrangler secret put SETUP_CODE` before setup, and setup will then ask for that code.

**Serving alcohol?** UK licensing rules restrict rewarding people with free or discounted alcohol for buying and drinking alcohol within 24 hours. In **Settings**, set **"Most stamps a card can get in any 24 hours"** to **1**, so the reward takes several visits to earn, or offer a reward that isn't alcohol. Check with your council's licensing team if you're unsure; this isn't legal advice.

Then, in **Settings**, add your logo and colours (text colours adjust automatically so the card stays readable), and **print the counter poster**.

### 4. Tidy up
```
npx wrangler logout
```
`wrangler login` gives your computer a very broad key to the whole Cloudflare account. Log out when you've finished. If you look after the card for someone else, see "Using a limited key" in part D.

**Cost:** £0 on Cloudflare's free plan. A busy café uses roughly 2% of the free limits (see [ARCHITECTURE.md](ARCHITECTURE.md)).

---

## C. Crib sheet for the till

> Print this part and stick it by the till.

**Someone wants a card**
New customer → enter any stamps from their paper card → **Make their card** → they point their phone's **Camera app** at your screen and tap the link → **they take a photo of your screen** (that's their backup) → write the short code on their paper card and mark it "digital".

**They've bought something**
Add stamps → choose how many → **Show code** → they scan it with their **Camera app** → wait for the green ✓.

**Free one**
Free [reward] → they scan → their screen goes green and dances with a ticking clock → you see ✓ → hand it over.

**"My phone says no card, but I joined"**
They've used a different scanner app (for example the iPhone's Code Scanner). Ask them to scan the same code again with the **Camera app**. It keeps working for 2 minutes.

**"I've got a new phone"**
They scan the photo of their card with the Camera app. No photo? Find a card → type the code from their paper card → **Show their card QR again**.

**Phone stolen?** Find a card → **Replace card**. The old one stops working, and the stamps move across.
**Staff phone says "Not added"?** The café has a daily limit, and this card has already had its stamps in the last 24 hours. If you want to make an exception, use Find a card → Add 1.
**Mistake?** Find a card → Take 1 off / Add 1.
**Customer wants their card removed?** Find a card → **Delete card**. It's gone for good, stamps and all.
**Staff phone lost, or someone's left?** Settings → **Log out every staff phone**. Change the password too if it may have got out.

---

## D. Looking after it

### Forgotten the staff password
Only someone who controls the Cloudflare account can reset it. That's deliberate: there's no email reset for anyone to attack.
```
npm run reset-password -- --cloudflare
```
To log every staff phone out without changing the password: `npm run logout-all -- --cloudflare`. On a practice café, leave off `-- --cloudflare`.

### Updating to a new version
```
git pull
npx wrangler deploy
```
Check [CHANGELOG.md](../CHANGELOG.md) first. Cards and stamps are kept.

### Using a limited key instead of `wrangler login`
If you look after a café for someone else, don't hold the keys to their whole account. Have the owner create an **API token** (Manage Account → Account API Tokens → Create Token → Custom) with only:
- **Workers** → the `reward-card` Worker → **Editor**
- **D1** → the `reward-card` database → **Editor**
- an **expiry date** (90 days is sensible)

Then deploy with it:
```
CLOUDFLARE_ACCOUNT_ID=<their account ID> CLOUDFLARE_API_TOKEN=<the token> npx wrangler deploy
```
The very first deploy *creates* the Worker and database, which an Editor key can't do. For that one deploy, the owner can log in themselves, or create a short-lived token with **Admin** on Workers and D1 and delete it straight afterwards. Keep tokens in a password manager or your system keychain, never in files, email or chat. The owner can delete the token at any time to end your access.

### Looking at the data
Cloudflare dashboard → **Storage & Databases → D1 → reward-card**. Look, but don't edit: one typo there can wipe every card. Use the staff page for fixes. **Don't share the `settings` table**: it holds the password hash and the key that signs staff logins.

### Privacy
Reward Card stores **no names, emails or phone numbers**: just random card IDs, stamp counts and an optional short note that staff can add (keep it to a first name, if anything). Failed logins are tracked by a one-way hash of the internet address, kept for 15 minutes. Deleting a card removes it completely, which is how you'd handle a request to be forgotten. *This isn't legal advice. If you're unsure about your obligations, check with the ICO or a professional.*

### Starting again or removing it
- **Wipe the data:** `npx wrangler d1 execute reward-card --remote --command "DROP TABLE cards; DROP TABLE tokens; DROP TABLE events; DROP TABLE settings; DROP TABLE login_fail; DROP TABLE logo;"` then `npx wrangler deploy`.
- **Remove it entirely:** Cloudflare dashboard → Workers & Pages → reward-card → Settings → Delete, then Storage & Databases → D1 → reward-card → Delete. **That deletes every customer's stamps**, so tell customers first.

---

## E. If something's not right

| What you see | What's going on | Fix |
|---|---|---|
| Customer's phone says "No card on this phone yet" but they joined | They scanned with a scanner app, not the Camera app. Scanner apps open their own browser, which can't see the saved card. | Rescan with the **Camera app**. |
| Cards vanished after the address changed | Phones remember cards against the exact address | Find a card → Show their card QR again, for each customer. Avoid changing the address once you're live. |
| Practice café: phone can't open the page | Different Wi-Fi, a firewall, or `localhost` in the address | Use the `192.168…` address and the same Wi-Fi, and allow `node` through the firewall. |
| Deploy fails with error 10034 | Cloudflare email not verified | Click the link in Cloudflare's email, then deploy again. |
| Deploy fails with a permissions error | Your token is missing a permission | The error names it. Add just that one. |
| Staff phone says "Not added", customer's says "Nothing was added" | The daily limit is set and this card has reached it | Working as intended. Change it in Settings, or Find a card → Add 1 as a one-off. |
| "Too many wrong passwords" | Lockout after 5 tries | Wait 15 minutes, or reset the password (which clears it). |
| Staff screen shows the old version after an update | The phone has cached the page | Pull down to refresh. |

Found a bug? Open an issue on GitHub. Found a **security** problem? Please report it privately; see [SECURITY.md](../SECURITY.md).
