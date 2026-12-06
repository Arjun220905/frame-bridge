// Design-to-code context: layer tree + Figma's own Dev Mode CSS + styles, variables and assets.

async function dcStyleName(id) {
  if (!id || id === figma.mixed) return undefined;
  try { var s = await figma.getStyleByIdAsync(id); return s ? s.name : undefined; } catch (e) { return undefined; }
}

async function dcVariables(n) {
  var bv = n.boundVariables;
  if (!bv) return undefined;
  var out = {};
  for (var field in bv) {
    var refs = Array.isArray(bv[field]) ? bv[field] : [bv[field]];
    var names = [];
    for (var i = 0; i < refs.length; i++) {
      if (!refs[i] || !refs[i].id) continue;
      var v = await figma.variables.getVariableByIdAsync(refs[i].id);
      names.push(v ? v.name : refs[i].id);
    }
    if (names.length) out[field] = names.length === 1 ? names[0] : names;
  }
  return Object.keys(out).length ? out : undefined;
}

async function dcNode(n, depth, ctx) {
  ctx.count++;
  var o = describe(n, 0);
  delete o.childCount;
  if (ctx.css && ctx.count <= ctx.cssLimit && "getCSSAsync" in n) {
    try { o.css = await n.getCSSAsync(); } catch (e) {}
  }
  var styles = {};
  if ("fillStyleId" in n) styles.fill = await dcStyleName(n.fillStyleId);
  if ("strokeStyleId" in n) styles.stroke = await dcStyleName(n.strokeStyleId);
  if ("effectStyleId" in n) styles.effect = await dcStyleName(n.effectStyleId);
  if (n.type === "TEXT") {
    styles.text = await dcStyleName(n.textStyleId);
    if (n.lineHeight !== figma.mixed) o.lineHeight = n.lineHeight.unit === "AUTO" ? "auto" : n.lineHeight.value + (n.lineHeight.unit === "PERCENT" ? "%" : "px");
    if (n.letterSpacing !== figma.mixed && n.letterSpacing.value) o.letterSpacing = n.letterSpacing.value + (n.letterSpacing.unit === "PERCENT" ? "%" : "px");
    o.textAlign = n.textAlignHorizontal;
    if (n.fontName === figma.mixed) {
      try {
        o.segments = n.getStyledTextSegments(["fontName", "fontSize", "fills", "textDecoration"]).slice(0, 40).map(function (s) {
          return { text: s.characters, font: s.fontName.family + " " + s.fontName.style, size: s.fontSize, color: s.fills[0] && s.fills[0].type === "SOLID" ? rgbHex(s.fills[0].color) : undefined };
        });
      } catch (e) {}
    }
  }
  Object.keys(styles).forEach(function (k) { if (!styles[k]) delete styles[k]; });
  if (Object.keys(styles).length) o.styles = styles;
  var vars = await dcVariables(n);
  if (vars) o.variables = vars;
  if ("fills" in n && n.fills !== figma.mixed) {
    n.fills.forEach(function (f) { if (f.type === "IMAGE" && f.imageHash) ctx.images.push({ layer: n.name, id: n.id, imageHash: f.imageHash, scaleMode: f.scaleMode }); });
  }
  if (n.type === "VECTOR" || n.type === "BOOLEAN_OPERATION" || n.type === "STAR" || n.type === "POLYGON") ctx.vectors.push({ layer: n.name, id: n.id });
  if (n.type === "INSTANCE") {
    try { var main = await n.getMainComponentAsync(); if (main) o.component = main.parent && main.parent.type === "COMPONENT_SET" ? main.parent.name + " / " + main.name : main.name; } catch (e) {}
  }
  if ("children" in n) {
    if (depth > 0 && ctx.count < ctx.maxNodes) {
      o.children = [];
      for (var i = 0; i < n.children.length && ctx.count < ctx.maxNodes; i++) {
        if (!n.children[i].visible && !ctx.includeHidden) continue;
        o.children.push(await dcNode(n.children[i], depth - 1, ctx));
      }
    } else o.childCount = n.children.length;
  }
  return o;
}

async function designContext(p) {
  var n = await nodeOrThrow(p.nodeId);
  var ctx = { count: 0, css: p.css !== false, cssLimit: p.cssLimit || 150, maxNodes: p.maxNodes || 400, includeHidden: !!p.includeHidden, images: [], vectors: [] };
  var tree = await dcNode(n, p.depth === undefined ? 6 : p.depth, ctx);
  var out = { tree: tree, nodes: ctx.count, truncated: ctx.count >= ctx.maxNodes, images: ctx.images, vectors: ctx.vectors.slice(0, 100) };
  if (p.screenshot !== false && "exportAsync" in n) {
    var scale = Math.min(2, Math.max(0.25, p.scale || (Math.max(n.width, n.height) > 1600 ? 1600 / Math.max(n.width, n.height) : 1)));
    var bytes = await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } });
    out.screenshot = figma.base64Encode(bytes);
  }
  return out;
}

// Export image fills (by layer) or vectors as files the caller can save
async function exportAssets(p) {
  var out = [];
  for (var i = 0; i < (p.items || []).length; i++) {
    var it = p.items[i];
    try {
      if (it.imageHash) {
        var img = figma.getImageByHash(it.imageHash);
        if (!img) throw new Error("image not found");
        out.push({ name: it.name || it.imageHash, format: "PNG", base64: figma.base64Encode(await img.getBytesAsync()) });
      } else {
        var n = await nodeOrThrow(it.nodeId);
        var fmt = (it.format || "SVG").toUpperCase();
        var bytes = await n.exportAsync(fmt === "SVG" ? { format: "SVG", svgOutlineText: false } : { format: fmt, constraint: { type: "SCALE", value: it.scale || 2 } });
        out.push({ name: it.name || n.name, format: fmt, base64: figma.base64Encode(bytes) });
      }
    } catch (e) { out.push({ name: it.name || it.nodeId || it.imageHash, error: e.message }); }
  }
  return out;
}
