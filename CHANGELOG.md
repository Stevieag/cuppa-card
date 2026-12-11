# Changelog

## v1.1.0 (December 2026)
- **New name: Reward Card** (was Cuppa Card). It works for coffee, breakfast, cake, anything.
- The default Worker and database are now called `reward-card`, so a new café's address is `https://reward-card.<your-name>.workers.dev`.
- The password reset and logout commands now read the database name from `wrangler.toml`, or take `--db=<name>`.
- Fresh start: there were no live cafés on v1.0.0, so there's nothing to migrate.

## v1.0.0 (December 2026)
- First release: QR stamps from the staff phone, single-use codes, dancing free-reward screen, backup by photo, staff passwords with lockout, delete and replace cards, logo and brand palette, password reset and force logout.
