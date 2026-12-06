// Declarative tree builder: turns a JSON node tree into real Figma layers in one pass.

var TB_WEIGHTS = { 100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black" };

function tbStyleName(weight, italic) {
  var w = Math.round((Number(weight) || 400) / 100) * 100;
  if (w < 100) w = 100;
  if (w > 900) w = 900;
  var name = TB_WEIGHTS[w] || "Regular";
  if (italic) name = name === "Regular" ? "Italic" : name + " Italic";
  return name;
}

function tbHexToRgb(hex) {
  var h = String(hex).replace("#", "");
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  var n = parseInt(h.slice(0, 6), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

function tbColor(c) {
  if (!c) return { r: 0, g: 0, b: 0 };
  if (typeof c === "string") return tbHexToRgb(c);
  return { r: c.r, g: c.g, b: c.b };
}

var tbFontCache = {};
var tbMissingFonts = {};
var tbStylesByFamily = null;

// Style names differ between fonts ("SemiBold" vs "Semi Bold", "ExtraBold" vs "Extra Bold"),
// so match them ignoring spaces, dashes and case against the styles the family really has.
function tbNorm(s) { return String(s).toLowerCase().replace(/[\s_-]+/g, ""); }
async function tbFindStyle(family, style) {
  if (!tbStylesByFamily) {
    tbStylesByFamily = {};
    var all = await figma.listAvailableFontsAsync();
    for (var i = 0; i < all.length; i++) {
      var fn = all[i].fontName;
      (tbStylesByFamily[fn.family] = tbStylesByFamily[fn.family] || []).push(fn.style);
    }
  }
  var styles = tbStylesByFamily[family] || [];
  var want = tbNorm(style);
  for (var j = 0; j < styles.length; j++) if (tbNorm(styles[j]) === want) return styles[j];
  return null;
}

async function tbTryLoad(family, style) {
  try { await figma.loadFontAsync({ family: family, style: style }); return { family: family, style: style }; }
  catch (e) {}
  var real = await tbFindStyle(family, style);
  if (real && real !== style) {
    try { await figma.loadFontAsync({ family: family, style: real }); return { family: family, style: real }; }
    catch (e2) {}
  }
  return null;
}

async function tbLoadFont(family, style) {
  var key = family + "::" + style;
  if (tbFontCache[key]) return tbFontCache[key];
  var font = await tbTryLoad(family, style);
  if (!font) {
    tbMissingFonts[key] = true;
    font = (await tbTryLoad("Inter", style)) || { family: "Inter", style: "Regular" };
    if (font.style === "Regular") await figma.loadFontAsync(font);
  }
  tbFontCache[key] = font;
  return font;
}

function tbImageHash(images, key) {
  if (!images || !images[key]) throw new Error("Image not provided: " + key);
  if (!images.__hashes) images.__hashes = {};
  if (images.__hashes[key]) return images.__hashes[key];
  var img = figma.createImage(figma.base64Decode(images[key]));
  images.__hashes[key] = img.hash;
  return img.hash;
}

function tbPaint(p, images) {
  if (!p) return null;
  var type = p.type || "SOLID";
  if (type === "SOLID") {
    return { type: "SOLID", color: tbColor(p.color), opacity: p.opacity === undefined ? 1 : p.opacity, visible: p.visible !== false };
  }
  if (type === "GRADIENT_LINEAR" || type === "GRADIENT_RADIAL" || type === "GRADIENT_ANGULAR" || type === "GRADIENT_DIAMOND") {
    var stops = (p.stops || []).map(function (s) {
      var c = tbColor(s.color);
      return { position: s.position, color: { r: c.r, g: c.g, b: c.b, a: s.opacity === undefined ? 1 : s.opacity } };
    });
    var t = p.transform || [[1, 0, 0], [0, 1, 0]];
    return { type: type, gradientStops: stops, gradientTransform: t, opacity: p.opacity === undefined ? 1 : p.opacity };
  }
  if (type === "IMAGE") {
    var paint = { type: "IMAGE", scaleMode: p.scaleMode || "FILL", imageHash: tbImageHash(images, p.imageKey) };
    if (p.imageTransform) paint.imageTransform = p.imageTransform;
    if (p.opacity !== undefined) paint.opacity = p.opacity;
    return paint;
  }
  throw new Error("Unknown paint type: " + type);
}

function tbPaints(list, images) {
  return (list || []).map(function (p) { return tbPaint(p, images); }).filter(Boolean);
}

function tbEffects(list) {
  return (list || []).map(function (e) {
    if (e.type === "LAYER_BLUR" || e.type === "BACKGROUND_BLUR") {
      return { type: e.type, radius: e.radius || 0, visible: true };
    }
    var c = tbColor(e.color || "#000000");
    return {
      type: e.type || "DROP_SHADOW",
      color: { r: c.r, g: c.g, b: c.b, a: e.opacity === undefined ? 0.25 : e.opacity },
      offset: { x: (e.offset && e.offset[0]) || 0, y: (e.offset && e.offset[1]) || 0 },
      radius: e.radius || 0,
      spread: e.spread || 0,
      visible: true,
      blendMode: "NORMAL",
    };
  });
}

// Common properties shared by frames, shapes, text, clones, svg nodes.
function tbApplyCommon(node, spec, images) {
  if (spec.name) node.name = spec.name;
  if (spec.fills !== undefined && "fills" in node) node.fills = tbPaints(spec.fills, images);
  if (spec.strokes !== undefined && "strokes" in node) node.strokes = tbPaints(spec.strokes, images);
  if (spec.strokeWeight !== undefined && "strokeWeight" in node) node.strokeWeight = spec.strokeWeight;
  if (spec.strokeSides && "strokeTopWeight" in node) {
    node.strokeTopWeight = spec.strokeSides[0];
    node.strokeRightWeight = spec.strokeSides[1];
    node.strokeBottomWeight = spec.strokeSides[2];
    node.strokeLeftWeight = spec.strokeSides[3];
  }
  if (spec.strokeAlign && "strokeAlign" in node) node.strokeAlign = spec.strokeAlign;
  if (spec.dashPattern && "dashPattern" in node) node.dashPattern = spec.dashPattern;
  if (spec.radii && "topLeftRadius" in node) {
    node.topLeftRadius = spec.radii[0];
    node.topRightRadius = spec.radii[1];
    node.bottomRightRadius = spec.radii[2];
    node.bottomLeftRadius = spec.radii[3];
  } else if (spec.cornerRadius !== undefined && "cornerRadius" in node) {
    node.cornerRadius = spec.cornerRadius;
  }
  if (spec.clipsContent !== undefined && "clipsContent" in node) node.clipsContent = spec.clipsContent;
  if (spec.effects && "effects" in node) node.effects = tbEffects(spec.effects);
  if (spec.opacity !== undefined) node.opacity = spec.opacity;
  if (spec.blendMode) node.blendMode = spec.blendMode;
  if (spec.visible === false) node.visible = false;
  if (spec.locked) node.locked = true;
}

function tbPlace(node, spec) {
  if (spec.width !== undefined && spec.height !== undefined && node.type !== "TEXT") {
    if ("resize" in node) node.resize(Math.max(0.01, spec.width), Math.max(0.01, spec.height));
    else if ("resizeWithoutConstraints" in node) node.resizeWithoutConstraints(Math.max(0.01, spec.width), Math.max(0.01, spec.height));
  }
  node.x = spec.x || 0;
  node.y = spec.y || 0;
  if (spec.rotation) node.rotation = spec.rotation;
}

async function tbBuildText(spec) {
  var node = figma.createText();
  var family = spec.fontFamily || "Inter";
  var weight = spec.fontWeight || 400;
  var font = await tbLoadFont(family, spec.fontStyle || tbStyleName(weight, spec.italic));
  node.fontName = font;
  // Load every range font before touching characters.
  var ranges = spec.ranges || [];
  for (var i = 0; i < ranges.length; i++) {
    var r = ranges[i];
    if (r.fontWeight || r.italic || r.fontFamily || r.fontStyle) {
      r.__font = await tbLoadFont(r.fontFamily || family, r.fontStyle || tbStyleName(r.fontWeight || weight, r.italic));
    }
  }
  node.characters = spec.characters || "";
  if (spec.fontSize) node.fontSize = spec.fontSize;
  if (spec.lineHeight) node.lineHeight = { value: spec.lineHeight, unit: "PIXELS" };
  if (spec.letterSpacing) node.letterSpacing = { value: spec.letterSpacing, unit: "PIXELS" };
  if (spec.textAlign) node.textAlignHorizontal = spec.textAlign;
  if (spec.textAlignVertical) node.textAlignVertical = spec.textAlignVertical;
  if (spec.textCase) node.textCase = spec.textCase;
  if (spec.textDecoration) node.textDecoration = spec.textDecoration;
  node.fills = tbPaints(spec.fills || [{ type: "SOLID", color: "#000000" }], null);
  var len = node.characters.length;
  for (var j = 0; j < ranges.length; j++) {
    var rg = ranges[j];
    var s = Math.max(0, rg.start), e = Math.min(len, rg.end);
    if (e <= s) continue;
    if (rg.__font) node.setRangeFontName(s, e, rg.__font);
    if (rg.fontSize) node.setRangeFontSize(s, e, rg.fontSize);
    if (rg.fills) node.setRangeFills(s, e, tbPaints(rg.fills, null));
    if (rg.letterSpacing !== undefined) node.setRangeLetterSpacing(s, e, { value: rg.letterSpacing, unit: "PIXELS" });
    if (rg.textDecoration) node.setRangeTextDecoration(s, e, rg.textDecoration);
    if (rg.textCase) node.setRangeTextCase(s, e, rg.textCase);
  }
  var mode = spec.textAutoResize || (spec.width ? "HEIGHT" : "WIDTH_AND_HEIGHT");
  node.textAutoResize = mode;
  if (spec.width && mode !== "WIDTH_AND_HEIGHT") {
    node.resize(Math.max(1, spec.width), mode === "NONE" ? Math.max(1, spec.height || node.height) : node.height);
  }
  if (spec.lines && spec.lines.length > 1 && mode === "HEIGHT") await tbFitLines(node, spec.lines, spec.width);
  return node;
}

function tbRecolor(node, color) {
  var paint = [{ type: "SOLID", color: tbColor(color) }];
  var stack = [node];
  while (stack.length) {
    var n = stack.pop();
    if ("fills" in n && n.type !== "FRAME" && n.type !== "GROUP" && n.type !== "SECTION") {
      try { if (Array.isArray(n.fills) && n.fills.length) n.fills = paint; } catch (e) {}
    }
    if ("children" in n) for (var i = 0; i < n.children.length; i++) stack.push(n.children[i]);
  }
}

// Fit an image-filled node inside/over the spec box ("contain" or "cover").
async function tbFitImage(node, spec) {
  var fit = spec.fit;
  if (!fit || !("fills" in node)) return;
  var fills = node.fills;
  if (!Array.isArray(fills)) return;
  var idx = -1;
  for (var i = 0; i < fills.length; i++) if (fills[i].type === "IMAGE") { idx = i; break; }
  if (idx < 0) return;
  var img = figma.getImageByHash(fills[idx].imageHash);
  if (!img) return;
  var size = await img.getSizeAsync();
  var bw = spec.width, bh = spec.height;
  var pos = fit.position || [0.5, 0.5];
  if (fit.mode === "contain") {
    var s = Math.min(bw / size.width, bh / size.height);
    var w = size.width * s, h = size.height * s;
    node.resize(w, h);
    node.x = (spec.x || 0) + (bw - w) * pos[0];
    node.y = (spec.y || 0) + (bh - h) * pos[1];
    var f = JSON.parse(JSON.stringify(fills));
    f[idx].scaleMode = "FILL";
    node.fills = f;
  } else {
    var sc = Math.max(bw / size.width, bh / size.height);
    var fx = bw / (size.width * sc), fy = bh / (size.height * sc);
    var ox = (1 - fx) * pos[0], oy = (1 - fy) * pos[1];
    var f2 = JSON.parse(JSON.stringify(fills));
    f2[idx].scaleMode = "CROP";
    f2[idx].imageTransform = [[fx, 0, ox], [0, fy, oy]];
    node.fills = f2;
  }
}

async function tbBuildNode(spec, parent, images, report) {
  var type = (spec.type || "FRAME").toUpperCase();
  if (report.path) report.path.push(spec.name || type);
  var node;
  if (type === "FRAME") {
    node = figma.createFrame();
    node.fills = [];
    node.clipsContent = false;
  } else if (type === "SECTION") {
    node = figma.createSection();
  } else if (type === "STICKY" || type === "SHAPE") {
    node = await fjCreateItem(spec);
  } else if (type === "RECT" || type === "RECTANGLE") {
    node = figma.createRectangle();
  } else if (type === "ELLIPSE") {
    node = figma.createEllipse();
  } else if (type === "LINE") {
    node = figma.createLine();
  } else if (type === "TEXT") {
    node = await tbBuildText(spec);
  } else if (type === "SVG") {
    node = figma.createNodeFromSvg(spec.svg);
  } else if (type === "CLONE") {
    var src = await figma.getNodeByIdAsync(spec.sourceId);
    if (!src) throw new Error("Clone source not found: " + spec.sourceId);
    node = src.clone();
    if (node.rotation) node.rotation = 0;
  } else {
    throw new Error("Unknown node type: " + type);
  }
  parent.appendChild(node);
  if (!report.root) report.root = node;
  // Absolute children must be switched before x/y are set, or auto layout ignores the position
  if (spec.absolute && isAutoLayout(parent)) node.layoutPositioning = "ABSOLUTE";
  if (type !== "TEXT") tbApplyCommon(node, spec, images);
  else {
    if (spec.name) node.name = spec.name;
    if (spec.opacity !== undefined) node.opacity = spec.opacity;
    if (spec.effects) node.effects = tbEffects(spec.effects);
  }
  if (type === "CLONE" && spec.recolor) tbRecolor(node, spec.recolor);
  if (type === "TEXT") {
    node.x = spec.x || 0;
    node.y = spec.y || 0;
    if (spec.singleLine && !spec.rotation) {
      // One line in the source: auto width so it can never wrap, anchored the way it was aligned
      node.textAutoResize = "WIDTH_AND_HEIGHT";
      if (spec.width) {
        if (spec.textAlign === "RIGHT") node.x = (spec.x || 0) + spec.width - node.width;
        else if (spec.textAlign === "CENTER") node.x = (spec.x || 0) + (spec.width - node.width) / 2;
      }
    }
    if (spec.rotation) node.rotation = spec.rotation;
  } else {
    tbPlace(node, spec);
    if (spec.fit) await tbFitImage(node, spec);
  }
  report.count++;
  if (spec.motion) (report.motion = report.motion || []).push({ node: node, motion: spec.motion });
  if (spec.layout) applyContainerLayout(node, spec.layout);
  if (spec.children && "appendChild" in node) {
    for (var i = 0; i < spec.children.length; i++) {
      await tbBuildNode(spec.children[i], node, images, report);
    }
  }
  // Sizing last: hug/fill depend on the parent and children being in place
  if (spec.sizing || spec.absolute !== undefined || spec.minWidth !== undefined || spec.maxWidth !== undefined || spec.minHeight !== undefined || spec.maxHeight !== undefined) {
    applyChildLayout(node, Object.assign({}, spec, { absolute: undefined }), report.warnings || (report.warnings = []));
  }
  if (report.path) report.path.pop();
  return node;
}

// Drop empty values (null / NaN) anywhere in a spec, so one bad value never fails a whole build
function tbClean(v) {
  if (Array.isArray(v)) return v.map(tbClean);
  if (v && typeof v === "object") {
    var o = {};
    for (var k in v) {
      var x = v[k];
      if (x === null || x === undefined || (typeof x === "number" && isNaN(x))) continue;
      o[k] = tbClean(x);
    }
    return o;
  }
  return v;
}

async function buildTree(params) {
  if (!params.tree) throw new Error("Missing tree");
  var tree = tbClean(params.tree);
  // Place the root at its final position from the start
  if (params.x !== undefined) tree.x = params.x;
  if (params.y !== undefined) tree.y = params.y;
  var images = params.images || {};
  var parent = figma.currentPage;
  if (params.parentId) {
    parent = await figma.getNodeByIdAsync(params.parentId);
    if (!parent || !("appendChild" in parent)) throw new Error("Invalid parentId");
  }
  tbMissingFonts = {};
  var report = { count: 0, path: [] };
  var root;
  try {
    root = await tbBuildNode(tree, parent, images, report);
  } catch (e) {
    // All or nothing: never leave a half-built design behind
    if (report.root && !report.root.removed) report.root.remove();
    throw new Error("Build failed at \"" + report.path.join(" › ") + "\": " + ((e && e.message) || e) + ". Nothing was left behind.");
  }
  if (params.focus) {
    figma.currentPage.selection = [root];
    figma.viewport.scrollAndZoomIntoView([root]);
  }
  var out = { id: root.id, name: root.name, nodesCreated: report.count, missingFonts: Object.keys(tbMissingFonts) };
  // Nodes with a motion prop are animated after the whole tree exists (the timeline belongs to the top-level frame)
  if (report.motion) {
    try {
      var items = report.motion.map(function (m) { return Object.assign({}, m.motion, { nodeId: m.node.id }); });
      out.motion = (await animate({ items: items, stagger: params.motionStagger })).animated.map(function (a) { return { id: a.id, name: a.name, start: a.start, end: a.end }; });
    } catch (e) {
      (report.warnings = report.warnings || []).push("Design built, but motion wasn't applied: " + ((e && e.message) || e));
    }
  }
  if (report.warnings && report.warnings.length) out.warnings = report.warnings;
  return out;
}

async function tbGet(nodeId) {
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error("Node not found: " + nodeId);
  return node;
}

async function createSvg(params) {
  var parent = figma.currentPage;
  if (params.parentId) parent = await tbGet(params.parentId);
  var node = figma.createNodeFromSvg(params.svg);
  parent.appendChild(node);
  if (params.name) node.name = params.name;
  if (params.width && params.height) node.resize(params.width, params.height);
  node.x = params.x || 0;
  node.y = params.y || 0;
  return { id: node.id, name: node.name };
}




// Pick a box width at which Figma wraps exactly at the given line breaks, so the text stays
// naturally wrapping (and editable) but matches the source layout word for word.
// Widths are found with Figma's own wrapping (binary search on a copy), not reported text widths,
// which Figma rounds up to whole pixels.
async function tbOneLineWidth(node, start, end) {
  var c = node.clone();
  node.parent.appendChild(c);
  var len = c.characters.length;
  if (end < len) c.deleteCharacters(end, len);
  if (start > 0) c.deleteCharacters(0, start);
  c.textAutoResize = "WIDTH_AND_HEIGHT";
  var single = c.height;
  var lo = 1, hi = Math.ceil(c.width) + 2;
  c.textAutoResize = "HEIGHT";
  for (var k = 0; k < 18; k++) {
    var m = (lo + hi) / 2;
    c.resize(m, c.height);
    if (c.height <= single + 0.5) hi = m; else lo = m;
  }
  c.remove();
  return hi;
}

async function tbFitLines(node, lines, targetW) {
  var text = node.characters;
  var starts = [], ends = [], cursor = 0;
  for (var i = 0; i < lines.length; i++) {
    var first = lines[i].split(" ")[0];
    var at = text.indexOf(first, cursor);
    if (at === -1) return false;
    var flat = lines[i].replace(/\s+/g, ""), j = 0, k = at;
    while (k < text.length && j < flat.length) { if (!/\s/.test(text[k])) j++; k++; }
    starts.push(at); ends.push(k); cursor = k;
  }
  var lo = 0, hi = Infinity;
  for (var n = 0; n < lines.length; n++) {
    lo = Math.max(lo, await tbOneLineWidth(node, starts[n], ends[n]));
    if (n < lines.length - 1) {
      var m = /\S+/.exec(text.slice(starts[n + 1]));
      var nextEnd = starts[n + 1] + (m ? m.index + m[0].length : 0);
      hi = Math.min(hi, await tbOneLineWidth(node, starts[n], nextEnd));
    }
  }
  if (!(lo < hi)) return false;
  var margin = Math.min(0.5, (hi - lo) / 4);
  var W = Math.min(Math.max(targetW, lo + margin), hi - margin);
  node.resize(W, node.height);
  return true;
}
