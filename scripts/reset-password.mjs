// Reset the staff password when it's been forgotten.
// Only someone with control of the server can do this: your computer for the mock café,
// or the café's Cloudflare account for a real one. That's deliberate: there's no email reset to attack.
//
//   npm run reset-password                    mock café on this computer (dev/local-cafe.db)
//   npm run reset-password -- --cloudflare    the live café on Cloudflare (needs `npx wrangler login`)
//   npm run logout-all                        just log every staff phone out, keep the password
//   npm run logout-all -- --cloudflare        same, on the live café
//
// A password reset also logs every staff phone out and clears any lockout from wrong guesses.
import { createInterface } from "node:readline";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { hashPin, randomId } from "../src/lib.js";

export const MIN_PASSWORD = 10;

export function checkPassword(p) {
  if (p.length < MIN_PASSWORD || p.length > 128 || /^(.)\1*$/.test(p)) {
    return `The password needs at least ${MIN_PASSWORD} characters. Three random words works well, like kettle-orange-bench.`;
  }
  return null;
}

/** SQL that sets the new password. Values are base64url, so they're safe to put straight into SQL. */
export async function resetSQL(password, now = Date.now()) {
  const { salt, hash } = await hashPin(password);
  const key = randomId() + randomId();
  for (const v of [salt, hash, key]) if (!/^[A-Za-z0-9_-]+$/.test(v)) throw new Error("unexpected value");
  return [
    `UPDATE settings SET v = '${salt}' WHERE k = 'pin_salt'`,
    `UPDATE settings SET v = '${hash}' WHERE k = 'pin_hash'`,
    `UPDATE settings SET v = '${key}' WHERE k = 'session_key'`,
    `DELETE FROM login_fail`,
    `INSERT INTO events (at, kind) VALUES (${Number(now)}, 'password_reset')`,
  ];
}

/** SQL that only logs every staff phone out (new signing key), keeping the password. */
export function logoutSQL(now = Date.now()) {
  const key = randomId() + randomId();
  if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error("unexpected value");
  return [
    `UPDATE settings SET v = '${key}' WHERE k = 'session_key'`,
    `INSERT INTO events (at, kind) VALUES (${Number(now)}, 'logged_out_all')`,
  ];
}

function ask(question, hidden) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(a); }));
}

async function main() {
  const cloud = process.argv.includes("--cloudflare");
  const logoutOnly = process.argv.includes("--logout-only");
  const where = cloud ? "the LIVE café (Cloudflare)" : "the mock café on this computer";
  let sql;
  if (logoutOnly) {
    console.log(`\nLogging out every staff phone on ${where}. The password stays the same.\n`);
    sql = logoutSQL();
  } else {
    console.log(`\nReset the staff password on ${where}.\n`);
    const p1 = await ask("New staff password: ", true);
    const problem = checkPassword(p1);
    if (problem) { console.error(problem); process.exit(1); }
    const p2 = await ask("Type it again: ", true);
    if (p1 !== p2) { console.error("The two passwords don't match. Nothing changed."); process.exit(1); }
    sql = await resetSQL(p1);
  }

  if (cloud) {
    const r = spawnSync("npx", ["wrangler", "d1", "execute", "cuppa-card", "--remote", "--command", sql.join("; ")], { stdio: "inherit" });
    if (r.status !== 0) { console.error("\nWrangler failed. Nothing may have changed. Check you've run `npx wrangler login`."); process.exit(1); }
  } else {
    const { createD1 } = await import("../dev/d1-shim.js");
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const db = createD1(process.env.DB || join(root, "dev", "local-cafe.db"));
    const row = await db.prepare("SELECT v FROM settings WHERE k = 'pin_hash'").first();
    if (!row) { console.error("This café hasn't been set up yet, so there's no password to reset. Open /staff to set it up."); process.exit(1); }
    await db.batch(sql.map((s) => db.prepare(s)));
    db.close();
  }
  console.log(logoutOnly
    ? "\nDone. Every staff phone has been logged out.\n"
    : "\nDone. Log in on /staff with the new password. Every staff phone has been logged out.\n");
}

if (import.meta.url === `file://${process.argv[1]}`) main();
