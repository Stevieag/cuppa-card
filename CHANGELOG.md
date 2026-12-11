# Changelog

## v1.2.1 (December 2026)
- Fix: a card that's exactly full now shows **10 of 10, card full**, until the reward is claimed. Before, it showed an empty "0 of 10" underneath the "Free coffee ready!" banner, which looked as if the stamps had vanished. The staff screens match.

## v1.2.0 (December 2026)
- **Daily limit:** optional "most stamps a card can get in any 24 hours" (Settings). It's a rolling 24 hours, not per calendar day. Over the limit, nothing is added, the code stays usable by others, and both phones say why. Staff can still make an exception with Find a card → Add 1.
- Setup guide: a note for licensed premises.

## v1.1.0 (December 2026)
- **New name: Reward Card** (was Cuppa Card). It works for coffee, breakfast, cake, anything.
- The default Worker and database are now called `reward-card`, so a new café's address is `https://reward-card.<your-name>.workers.dev`.
- The password reset and logout commands now read the database name from `wrangler.toml`, or take `--db=<name>`.
- Fresh start: there were no live cafés on v1.0.0, so there's nothing to migrate.

## v1.0.0 (December 2026)
- First release: QR stamps from the staff phone, single-use codes, dancing free-reward screen, backup by photo, staff passwords with lockout, delete and replace cards, logo and brand palette, password reset and force logout.
