// Batch edits: many layers per call.

// [{nodeId, props}] → same props as update_node. Keeps going past errors.
async function updateNodes(p) {
  var edits = p.edits || [];
  var results = [], failed = 0;
  for (var i = 0; i < edits.length; i++) {
    try {
      var r = await updateNode({ nodeId: edits[i].nodeId, props: edits[i].props || {}, images: p.images });
      results.push({ id: r.id, ok: true, warnings: r.warnings });
    } catch (e) {
      failed++;
      results.push({ id: edits[i].nodeId, ok: false, error: e.message });
    }
  }
  return { updated: edits.length - failed, failed: failed, results: results };
}

// Find and replace text inside a page or layer. find: plain text, or a regex when regex: true.
async function replaceText(p) {
  if (p.find === undefined || p.replace === undefined) throw new Error("Give find and replace");
  var scope = p.within ? await nodeOrThrow(p.within) : figma.currentPage;
  var texts = scope.type === "TEXT" ? [scope] : scope.findAllWithCriteria({ types: ["TEXT"] });
  var re;
  if (p.regex) re = new RegExp(p.find, p.caseSensitive ? "g" : "gi");
  else re = new RegExp(String(p.find).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), p.caseSensitive ? "g" : "gi");
  var changed = [], skipped = [];
  for (var i = 0; i < texts.length; i++) {
    var t = texts[i];
    re.lastIndex = 0;
    if (!re.test(t.characters)) continue;
    re.lastIndex = 0;
    var next = t.characters.replace(re, p.replace);
    if (p.dryRun) { changed.push({ id: t.id, name: t.name, before: t.characters.slice(0, 120), after: next.slice(0, 120) }); continue; }
    try {
      await loadFontsUnder(t);
      if (t.fontName === figma.mixed && !p.allowMixed) {
        // Keep per-character styling: replace match by match from the end
        var matches = [], m;
        re.lastIndex = 0;
        while ((m = re.exec(t.characters)) !== null) { matches.push({ i: m.index, len: m[0].length, text: m[0].replace(new RegExp(re.source, re.flags.replace("g", "")), p.replace) }); if (!m[0].length) re.lastIndex++; }
        for (var k = matches.length - 1; k >= 0; k--) {
          var mt = matches[k];
          if (mt.text.length) t.insertCharacters(mt.i + mt.len, mt.text, "BEFORE");
          t.deleteCharacters(mt.i, mt.i + mt.len);
        }
      } else {
        t.characters = next;
      }
      changed.push({ id: t.id, name: t.name });
    } catch (e) { skipped.push({ id: t.id, error: e.message }); }
  }
  return { matched: changed.length, dryRun: !!p.dryRun, changed: changed.slice(0, 200), skipped: skipped };
}
