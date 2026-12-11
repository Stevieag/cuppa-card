# Reward Card

A simple digital stamp card for independent cafés and shops. Free and open source, it runs on Cloudflare's free plan.

- **Customers just use their phone's Camera app.** No app, no sign-up, no password.
- **Staff show a code on their phone**, choosing how many stamps it's worth. Each code works once and runs out after 2 minutes, so it can't be photographed and reused.
- **The free reward** (coffee, breakfast, cake…) works the same way, and the customer's screen goes green and dances.
- **Backup by photo:** customers photograph their card's code, so a new phone is no problem.
- **Optional daily limit** on stamps per card, for bars where licensing rules restrict rewarding drinking within 24 hours, or just to stop over-stamping.
- **Your brand:** your logo and colours. Text colours adjust automatically so the card always stays readable.
- **No personal data:** no names, emails or phone numbers. No third-party code either; even the QR generator is built in.

<p>
  <img src="docs/screenshots/07-customer-stamped.png" alt="Customer's card after stamps are added" width="240">
  <img src="docs/screenshots/02-staff-home.png" alt="Staff home screen" width="240">
  <img src="docs/screenshots/09-customer-free-coffee.png" alt="Free reward screen" width="240">
</p>

## Get started
- **Try it on your computer** in 10 minutes, with no accounts: [setup guide, part A](docs/SETUP.md#a-try-it-on-your-computer)
- **Put it online for a café:** [setup guide, part B](docs/SETUP.md#b-put-it-online)
- **Crib sheet for the till:** [setup guide, part C](docs/SETUP.md#c-crib-sheet-for-the-till)

Quick version, if you know your way around a terminal:
```
git clone https://github.com/Stevieag/reward-card.git && cd reward-card
npm test && npm run dev          # practice café at http://localhost:8787/staff
npx wrangler deploy              # put it online (then open /staff straight away)
```

## Docs
- [Setup guide](docs/SETUP.md): try it, put it online, the till crib sheet, looking after it, troubleshooting. Also as a [printable PDF](docs/Reward%20Card%20setup%20guide.pdf).
- [How it works, and the security model](docs/ARCHITECTURE.md)
- [Testing](docs/TESTING.md): automated tests and a real-phone checklist
- [Changelog](CHANGELOG.md)

## Status
Young and actively tested, including on real phones, but not yet battle-hardened in a busy café. Please try it and report what you find.

## Contributing and security
Bug reports and ideas are welcome as GitHub issues. **Security problems: please report them privately**, as described in [SECURITY.md](SECURITY.md).

## Licence
MIT. Provided as is, with no warranty. See [LICENSE](LICENSE).
