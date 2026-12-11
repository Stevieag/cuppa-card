# Security

## Reporting a problem
If you find a security issue in Reward Card, please **don't open a public issue**. Use GitHub's private reporting instead: **Security → Report a vulnerability** on this repository.

Please include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply within a week. Fixes are released as a new version and noted in the release notes, with credit if you'd like it.

## What's in scope
- The Worker API (`src/`) and the pages in `public/`
- The password reset and logout scripts in `scripts/`

Cloudflare's own platform is out of scope. Report those issues to Cloudflare.

## How it's designed
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#security-model) for the threat model and controls: single-use stamp codes, staff passwords with lockout, a strict Content-Security-Policy, sandboxed logo serving, and no personal data.
