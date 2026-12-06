// Tests for abs / absOut path rules. Run: npm test (or bun run test)
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expandHome, resolveRead, resolveWrite } from "./paths.ts";

// A fake frame-bridge folder (base) and a fake home folder.
const tmp = mkdtempSync(join(tmpdir(), "fb-paths-"));
const base = join(tmp, "base");
const home = join(tmp, "home");
mkdirSync(join(base, "specs"), { recursive: true });
mkdirSync(join(home, "Desktop"), { recursive: true });
writeFileSync(join(base, "specs", "a.json"), "{}");
writeFileSync(join(home, "Desktop", "b.json"), "{}");
writeFileSync(join(base, "both.json"), "{}");
writeFileSync(join(home, "both.json"), "{}");

test("expandHome: ~ and ~/… go to home, other paths are untouched", () => {
  assert.equal(expandHome("~", home), home);
  assert.equal(expandHome("~/Desktop/b.json", home), join(home, "Desktop", "b.json"));
  assert.equal(expandHome("~\\Desktop\\b.json", home), join(home, "Desktop\\b.json"));
  assert.equal(expandHome("specs/~a.json", home), "specs/~a.json");
  assert.equal(expandHome("~other/x", home), "~other/x");
});

test("abs: absolute paths are returned as given", () => {
  const p = join(tmp, "nowhere", "x.json");
  assert.equal(resolveRead(p, base, home), p);
});

test("abs: ~ paths resolve into home", () => {
  assert.equal(resolveRead("~/Desktop/b.json", base, home), join(home, "Desktop", "b.json"));
});

test("abs: relative file in base wins", () => {
  assert.equal(resolveRead("specs/a.json", base, home), join(base, "specs", "a.json"));
  assert.equal(resolveRead("both.json", base, home), join(base, "both.json"));
});

test("abs: relative file only in home falls back to home", () => {
  assert.equal(resolveRead("Desktop/b.json", base, home), join(home, "Desktop", "b.json"));
});

test("abs: missing everywhere → base (so the error names the frame-bridge path)", () => {
  assert.equal(resolveRead("missing.json", base, home), join(base, "missing.json"));
});

test("absOut: absolute and ~ paths", () => {
  const p = join(tmp, "out", "x.png");
  assert.equal(resolveWrite(p, base, home), p);
  assert.equal(resolveWrite("~/Desktop/x.png", base, home), join(home, "Desktop", "x.png"));
});

test("absOut: parent folder in base → base, even if the file doesn't exist yet", () => {
  assert.equal(resolveWrite("specs/new.png", base, home), join(base, "specs", "new.png"));
  assert.equal(resolveWrite("new.png", base, home), join(base, "new.png"));
});

test("absOut: parent folder only in home → home", () => {
  assert.equal(resolveWrite("Desktop/new.png", base, home), join(home, "Desktop", "new.png"));
});

test("absOut: parent folder missing everywhere → base (mkdir creates it)", () => {
  assert.equal(resolveWrite("exports/deep/new.png", base, home), join(base, "exports", "deep", "new.png"));
});
