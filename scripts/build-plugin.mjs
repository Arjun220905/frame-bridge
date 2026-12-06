// Concatenate plugin/src/*.js into plugin/code.js (Figma loads a single file).
import { readFileSync, writeFileSync } from "node:fs";
const parts = ["core.js", "builder.js", "layout.js", "components.js", "batch.js", "styles.js", "organize.js", "context.js", "figjam.js", "motion.js", "code-runner.js", "library.js"];
const out = ["// Frame Bridge plugin — built from plugin/src by scripts/build-plugin.mjs. Edit the sources, not this file.", ""];
for (const p of parts) out.push(`// ===== ${p} =====`, readFileSync(new URL(`../plugin/src/${p}`, import.meta.url), "utf8"), "");
writeFileSync(new URL("../plugin/code.js", import.meta.url), out.join("\n"));
console.log("plugin/code.js built");
