// ---------- execute_code: run arbitrary plugin-API JavaScript ----------
function ecSerialize(v, depth, seen) {
  if (depth > 6) return "[…]";
  if (v === null || v === undefined) return v === undefined ? null : v;
  const t = typeof v;
  if (t === "string" || t === "number" || t === "boolean") return v;
  if (t === "function") return "[function]";
  if (t === "symbol" || t === "bigint") return String(v);
  if (seen.indexOf(v) !== -1) return "[circular]";
  // Figma nodes: return a compact handle instead of the whole object graph
  if (v && typeof v.id === "string" && typeof v.type === "string" && "name" in v) {
    const o = { id: v.id, name: v.name, type: v.type };
    if ("x" in v) { o.x = v.x; o.y = v.y; }
    if ("width" in v) { o.width = v.width; o.height = v.height; }
    if (v.type === "TEXT") o.characters = String(v.characters).slice(0, 200);
    return o;
  }
  seen = seen.concat([v]);
  if (Array.isArray(v) || (v && typeof v.length === "number" && typeof v !== "string" && v[Symbol.iterator])) {
    const arr = Array.from(v);
    const out = arr.slice(0, 500).map(x => ecSerialize(x, depth + 1, seen));
    if (arr.length > 500) out.push("[+" + (arr.length - 500) + " more]");
    return out;
  }
  if (v instanceof Uint8Array) return "[Uint8Array " + v.length + " bytes]";
  const o = {};
  let n = 0;
  for (const k in v) {
    if (n++ > 200) { o["…"] = "truncated"; break; }
    try { o[k] = ecSerialize(v[k], depth + 1, seen); } catch (e) { o[k] = "[unreadable]"; }
  }
  return o;
}

async function executeCode(params) {
  const code = params && params.code;
  if (!code || typeof code !== "string") throw new Error("Missing code");
  const logs = [];
  const fmt = a => { try { return typeof a === "string" ? a : JSON.stringify(ecSerialize(a, 0, [])); } catch (e) { return String(a); } };
  const log = (...a) => { if (logs.length < 500) logs.push(a.map(fmt).join(" ")); };
  const consoleShim = { log: log, info: log, warn: (...a) => log("[warn]", ...a), error: (...a) => log("[error]", ...a) };
  let fn;
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    fn = new AsyncFunction("figma", "console", "log", "params", code);
  } catch (e) {
    if (e instanceof SyntaxError) throw new Error("SyntaxError: " + e.message);
    // Fallback for sandboxes without the Function constructor
    fn = eval("(async function (figma, console, log, params) {\n" + code + "\n})");
  }
  const started = Date.now();
  try {
    const result = await fn(figma, consoleShim, log, params.args || {});
    return { ok: true, result: ecSerialize(result, 0, []), logs, ms: Date.now() - started };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e), stack: e && e.stack ? String(e.stack).split("\n").slice(0, 6).join("\n") : undefined, logs, ms: Date.now() - started };
  }
}


