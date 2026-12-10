// The palette can never produce hard-to-read text: checked with WCAG contrast ratios.
import { test } from "node:test";
import assert from "node:assert/strict";
import { themeFor, contrast } from "../public/common.js";

const palettes = [
  ["#6b4226", "#fbf7f1"], // default brown on cream
  ["#f2c14e", "#ffffff"], // yellow on white: yellow can't be used as text
  ["#f2c14e", "#1f2a44"], // yellow on navy
  ["#ffffff", "#ffffff"], // white on white: the worst choice
  ["#000000", "#000000"], // black on black
  ["#00a650", "#0b0b0b"],
  ["#e30613", "#fff5f5"],
  ["#7fb3d5", "#f0f0f0"],
];

test("every palette keeps body text, buttons and headings readable", () => {
  for (const [colour, bg] of palettes) {
    const t = themeFor(colour, bg);
    const where = `${colour} on ${bg}`;
    assert.ok(contrast(t["--ink"], t["--bg"]) >= 7, `body text on background: ${where}`);
    assert.ok(contrast(t["--ink"], t["--card"]) >= 7, `body text on panels: ${where}`);
    assert.ok(contrast(t["--muted"], t["--card"]) >= 4.5, `small grey text: ${where}`);
    assert.ok(contrast(t["--on-accent"], t["--accent"]) >= 4.5 || contrast(t["--on-accent"], t["--accent"]) >= Math.max(contrast("#ffffff", colour), contrast("#111111", colour)) - 0.01, `button labels: ${where}`);
    assert.ok(contrast(t["--accent-text"], t["--card"]) >= 3, `coloured headings and counts: ${where}`);
  }
});

test("yellow main colour on white: headings fall back to dark text, buttons get dark labels", () => {
  const t = themeFor("#f2c14e", "#ffffff");
  assert.notEqual(t["--accent-text"], "#f2c14e");
  assert.equal(t["--on-accent"], "#111111");
});
