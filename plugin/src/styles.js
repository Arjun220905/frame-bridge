// Local styles and variables.

function hexOf(c) { return rgbHex(c) + (c.a !== undefined && c.a < 1 ? Math.round(c.a * 255).toString(16).padStart(2, "0") : ""); }

async function listStyles(p) {
  var out = {};
  var paints = await figma.getLocalPaintStylesAsync();
  out.paint = paints.map(function (s) { return { id: s.id, key: s.key, name: s.name, paints: describePaints(s.paints) }; });
  var texts = await figma.getLocalTextStylesAsync();
  out.text = texts.map(function (s) {
    return { id: s.id, key: s.key, name: s.name, fontName: s.fontName, fontSize: s.fontSize,
      lineHeight: s.lineHeight.unit === "AUTO" ? "auto" : s.lineHeight.value + (s.lineHeight.unit === "PERCENT" ? "%" : "px"),
      letterSpacing: s.letterSpacing.value + (s.letterSpacing.unit === "PERCENT" ? "%" : "px"), textCase: s.textCase };
  });
  var effects = await figma.getLocalEffectStylesAsync();
  out.effect = effects.map(function (s) { return { id: s.id, key: s.key, name: s.name, effects: s.effects.map(function (e) { return e.type; }) }; });
  var grids = await figma.getLocalGridStylesAsync();
  out.grid = grids.map(function (s) { return { id: s.id, key: s.key, name: s.name }; });
  return out;
}

async function listVariables(p) {
  var cols = await figma.variables.getLocalVariableCollectionsAsync();
  var out = [];
  for (var i = 0; i < cols.length; i++) {
    var col = cols[i];
    var vars = [];
    for (var j = 0; j < col.variableIds.length; j++) {
      var v = await figma.variables.getVariableByIdAsync(col.variableIds[j]);
      if (!v) continue;
      var values = {};
      for (var m = 0; m < col.modes.length; m++) {
        var raw = v.valuesByMode[col.modes[m].modeId];
        var shown = raw;
        if (raw && raw.type === "VARIABLE_ALIAS") {
          var target = await figma.variables.getVariableByIdAsync(raw.id);
          shown = "→ " + (target ? target.name : raw.id);
        } else if (v.resolvedType === "COLOR" && raw && typeof raw === "object") shown = hexOf(raw);
        values[col.modes[m].name] = shown;
      }
      vars.push({ id: v.id, name: v.name, type: v.resolvedType, values: values });
    }
    out.push({ id: col.id, name: col.name, modes: col.modes.map(function (m) { return m.name; }), variables: vars });
  }
  return out;
}

async function createStyle(p) {
  var s;
  if (p.kind === "paint") {
    s = figma.createPaintStyle();
    s.paints = tbPaints(p.paints || [], {});
  } else if (p.kind === "text") {
    s = figma.createTextStyle();
    s.fontName = await tbLoadFont(p.fontFamily || "Inter", p.fontStyle || tbStyleName(p.fontWeight || 400, p.italic));
    if (p.fontSize) s.fontSize = p.fontSize;
    if (p.lineHeight) s.lineHeight = p.lineHeight === "auto" ? { unit: "AUTO" } : { value: p.lineHeight, unit: "PIXELS" };
    if (p.letterSpacing !== undefined) s.letterSpacing = { value: p.letterSpacing, unit: "PIXELS" };
    if (p.textCase) s.textCase = p.textCase;
  } else if (p.kind === "effect") {
    s = figma.createEffectStyle();
    s.effects = tbEffects(p.effects || []);
  } else throw new Error("kind must be paint, text or effect");
  s.name = p.name;
  if (p.description) s.description = p.description;
  return { id: s.id, key: s.key, name: s.name };
}

async function findLocalStyle(ref) {
  if (/^S:/.test(ref)) { var byId = await figma.getStyleByIdAsync(ref); if (byId) return byId; }
  var lists = [await figma.getLocalPaintStylesAsync(), await figma.getLocalTextStylesAsync(), await figma.getLocalEffectStylesAsync(), await figma.getLocalGridStylesAsync()];
  var q = String(ref).toLowerCase();
  for (var i = 0; i < lists.length; i++) for (var j = 0; j < lists[i].length; j++) if (lists[i][j].name.toLowerCase() === q) return lists[i][j];
  throw new Error("No local style " + ref);
}

async function applyStyle(p) {
  var style = await findLocalStyle(p.style);
  var target = p.target || (style.type === "TEXT" ? "text" : style.type === "EFFECT" ? "effect" : style.type === "GRID" ? "grid" : "fill");
  var done = 0, errors = [];
  for (var i = 0; i < (p.nodeIds || []).length; i++) {
    try {
      var n = await nodeOrThrow(p.nodeIds[i]);
      if (target === "fill") await n.setFillStyleIdAsync(style.id);
      else if (target === "stroke") await n.setStrokeStyleIdAsync(style.id);
      else if (target === "text") { await loadFontsUnder(n); await n.setTextStyleIdAsync(style.id); }
      else if (target === "effect") await n.setEffectStyleIdAsync(style.id);
      else if (target === "grid") await n.setGridStyleIdAsync(style.id);
      done++;
    } catch (e) { errors.push({ id: p.nodeIds[i], error: e.message }); }
  }
  return { style: style.name, applied: target, count: done, errors: errors };
}

async function findVariable(ref) {
  var v = await figma.variables.getVariableByIdAsync(ref);
  if (v) return v;
  var all = await figma.variables.getLocalVariablesAsync();
  var q = String(ref).toLowerCase();
  v = all.find(function (x) { return x.name.toLowerCase() === q; });
  if (!v) throw new Error("No local variable " + ref);
  return v;
}

// Create (or reuse) a collection and add variables: [{name, type: COLOR|FLOAT|STRING|BOOLEAN, value | values: {mode: value}}]
async function createVariables(p) {
  var cols = await figma.variables.getLocalVariableCollectionsAsync();
  var col = cols.find(function (c) { return c.name === p.collection; }) || figma.variables.createVariableCollection(p.collection);
  var warnings = [];
  (p.modes || []).forEach(function (m, i) {
    if (i === 0 && col.modes.length === 1 && !col.modes.some(function (x) { return x.name === m; })) col.renameMode(col.modes[0].modeId, m);
    else if (!col.modes.some(function (x) { return x.name === m; })) {
      try { col.addMode(m); }
      catch (e) { warnings.push("Couldn't add mode \"" + m + "\": " + e.message + " (Figma's free plan allows one mode per collection). Values for it were skipped."); }
    }
  });
  var made = [];
  for (var i = 0; i < (p.variables || []).length; i++) {
    var d = p.variables[i];
    var type = String(d.type || "COLOR").toUpperCase();
    var existing = (await figma.variables.getLocalVariablesAsync()).find(function (x) { return x.name === d.name && x.variableCollectionId === col.id; });
    var v = existing || figma.variables.createVariable(d.name, col, type);
    var vals = d.values || { _default: d.value };
    for (var modeName in vals) {
      var mode = modeName === "_default" ? col.modes[0] : col.modes.find(function (m) { return m.name === modeName; });
      if (!mode) { if (warnings.length) continue; throw new Error("No mode " + modeName + " in " + col.name); }
      var val = vals[modeName];
      if (typeof val === "string" && val.indexOf("→") === 0) val = figma.variables.createVariableAlias(await findVariable(val.slice(1).trim()));
      else if (type === "COLOR") val = tbColor(val);
      v.setValueForMode(mode.modeId, val);
    }
    made.push({ id: v.id, name: v.name, type: type });
  }
  var res = { collection: col.name, modes: col.modes.map(function (m) { return m.name; }), variables: made };
  if (warnings.length) res.warnings = warnings;
  return res;
}

// Bind a variable to a layer field: fill / stroke (colour), or a number field like itemSpacing, paddingLeft, cornerRadius, width, opacity, fontSize
async function bindVariable(p) {
  var v = await findVariable(p.variable);
  var results = [];
  for (var i = 0; i < (p.nodeIds || []).length; i++) {
    try {
      var n = await nodeOrThrow(p.nodeIds[i]);
      if (p.field === "fill" || p.field === "stroke") {
        var key = p.field === "fill" ? "fills" : "strokes";
        var list = n[key] !== figma.mixed && n[key].length ? n[key].slice() : [{ type: "SOLID", color: { r: 0, g: 0, b: 0 } }];
        list[0] = figma.variables.setBoundVariableForPaint(list[0], "color", v);
        n[key] = list;
      } else {
        if (n.type === "TEXT" && p.field.indexOf("font") === 0) await loadFontsUnder(n);
        n.setBoundVariable(p.field, v);
      }
      results.push({ id: n.id, ok: true });
    } catch (e) { results.push({ id: p.nodeIds[i], error: e.message }); }
  }
  return { variable: v.name, field: p.field, results: results };
}
