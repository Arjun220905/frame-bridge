// Path rules for files the server reads and writes. Kept separate so they can be tested.
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

// "~" or "~/…" / "~\\…" → the home folder
export const expandHome = (p: string, home: string) =>
  p === "~" ? home : /^~[\\/]/.test(p) ? join(home, p.slice(2)) : p;

// Paths we read: absolute or ~ as given; relative → `base`, else home if it only exists there.
export function resolveRead(p: string, base: string, home: string) {
  p = expandHome(p, home);
  if (isAbsolute(p)) return p;
  const local = join(base, p);
  if (existsSync(local)) return local;
  const inHome = join(home, p);
  return existsSync(inHome) ? inHome : local;
}

// Paths we write: same rules, but judged by whether the parent folder exists.
export function resolveWrite(p: string, base: string, home: string) {
  p = expandHome(p, home);
  if (isAbsolute(p)) return p;
  const local = join(base, p);
  if (existsSync(dirname(local))) return local;
  const inHome = join(home, p);
  return existsSync(dirname(inHome)) ? inHome : local;
}
