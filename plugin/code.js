// Frame Bridge plugin — built from plugin/src by scripts/build-plugin.mjs. Edit the sources, not this file.

// ===== core.js =====
// Frame Bridge plugin — main thread.
// The UI window holds the WebSocket; this side runs commands against the Figma API.

figma.showUI(__html__, { width: 300, height: 220, themeColors: true });

// ---------- link with the UI ----------
function fileInfo() {
  return { name: figma.root.name, key: figma.fileKey || null, editorType: figma.editorType, page: figma.currentPage.name };
}

(async function init() {
  var token = await figma.clientStorage.getAsync("bridgeToken");
  figma.ui.postMessage({ type: "init", token: token || null, file: fileInfo() });
})();

figma.on("currentpagechange", function () { figma.ui.postMessage({ type: "file", file: fileInfo() }); });

figma.ui.onmessage = async function (msg) {
  if (!msg) return;
  if (msg.type === "save-token") {
    await figma.clientStorage.setAsync("bridgeToken", msg.token);
    return;
  }
  if (msg.type === "forget-token") {
    await figma.clientStorage.deleteAsync("bridgeToken");
    return;
  }
  if (msg.type === "cmd") {
    try {
      // Close off whatever happened before (including the user's own edits) as its own undo step
      figma.commitUndo();
      var result = await runCommand(msg.cmd, msg.params || {}, msg.id);
      // …so this whole command becomes exactly one Ctrl+Z
      figma.commitUndo();
      figma.ui.postMessage({ type: "res", id: msg.id, ok: true, result: result === undefined ? null : safeResult(result, 0) });
    } catch (e) {
      figma.ui.postMessage({ type: "res", id: msg.id, ok: false, error: (e && e.message) || String(e) });
    }
  }
};

// Make a result safe to send: Figma's "mixed" symbol (and functions) can't cross postMessage
function safeResult(v, depth) {
  if (v === figma.mixed) return "mixed";
  var t = typeof v;
  if (t === "symbol" || t === "function") return String(t === "symbol" ? "mixed" : "[function]");
  if (v === null || t !== "object" || depth > 40) return v;
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return v.map(function (x) { return safeResult(x, depth + 1); });
  var o = {};
  for (var k in v) o[k] = safeResult(v[k], depth + 1);
  return o;
}

// Keep long commands alive (resets the server's timeout)
function progress(id) { if (id) figma.ui.postMessage({ type: "progress", id: id }); }

async function runCommand(cmd, p, id) {
  switch (cmd) {
    case "get_document": return getDocument();
    case "get_selection": return figma.currentPage.selection.map(function (n) { return describe(n, p.depth === undefined ? 1 : p.depth); });
    case "get_nodes": return getNodes(p);
    case "find_nodes": return findNodes(p);
    case "export_image": progress(id); return exportImage(p);
    case "list_fonts": return listFonts(p);
    case "build_tree": progress(id); return buildTree(p);
    case "update_node": return updateNode(p);
    case "create_svg": return createSvg(p);
    case "clone_nodes": return cloneNodes(p);
    case "delete_nodes": return deleteNodes(p);
    case "select": return selectNodes(p);
    case "auto_layout": return autoLayout(p);
    case "undo": return undoSteps(p);
    case "layer_boxes": return layerBoxes(p);
    case "update_nodes": return updateNodes(p);
    case "replace_text": return replaceText(p);
    case "list_components": return listComponents(p);
    case "create_instance": return createInstance(p);
    case "create_components": return createComponents(p);
    case "set_instance_props": return setInstanceProps(p);
    case "get_instance": return getInstanceInfo(p);
    case "copy_overrides": return copyOverrides(p);
    case "list_styles": return listStyles(p);
    case "list_variables": return listVariables(p);
    case "create_style": return createStyle(p);
    case "apply_style": return applyStyle(p);
    case "create_variables": return createVariables(p);
    case "bind_variable": return bindVariable(p);
    case "create_section": return createSection(p);
    case "get_annotations": return getAnnotations(p);
    case "set_annotations": return setAnnotations(p);
    case "get_prototype": return getPrototype(p);
    case "link_prototype": return linkPrototype(p);
    case "design_context": progress(id); return designContext(p);
    case "export_assets": progress(id); return exportAssets(p);
    case "figjam_board": progress(id); return figjamBoard(p);
    case "motion_context": return motionContext(p);
    case "animate": progress(id); return animate(p);
    case "remove_motion": return removeMotion(p);
    case "edit_keyframes": return editKeyframes(p);
    case "copy_motion": return copyMotion(p);
    case "edit_motion_style": return editMotionStyle(p);
    case "set_timeline": return setTimeline(p);
    case "execute_code": return executeCode(p);
    case "catalog_library": progress(id); return catalogLibrary(p);
    case "insert_library_component": return insertLibraryComponent(p);
    case "apply_library_style": return applyLibraryStyle(p);
    case "list_enabled_library_variables": return listEnabledLibraryVariables(p);
    default: throw new Error("Unknown command: " + cmd);
  }
}

// ---------- reading ----------
function rgbHex(c) {
  return "#" + [c.r, c.g, c.b].map(function (v) { return Math.round(v * 255).toString(16).padStart(2, "0"); }).join("");
}

function describePaints(list) {
  if (!list || list === figma.mixed) return list === figma.mixed ? "mixed" : undefined;
  return list.map(function (f) {
    if (f.type === "SOLID") return { type: "SOLID", color: rgbHex(f.color), opacity: f.opacity };
    if (f.type === "IMAGE") return { type: "IMAGE", scaleMode: f.scaleMode, imageHash: f.imageHash };
    if (f.type.indexOf("GRADIENT") === 0) return { type: f.type, stops: f.gradientStops.map(function (s) { return { position: s.position, color: rgbHex(s.color), a: s.color.a }; }) };
    return { type: f.type };
  });
}

function describe(n, depth) {
  var o = { id: n.id, name: n.name, type: n.type };
  if ("x" in n) { o.x = Math.round(n.x * 100) / 100; o.y = Math.round(n.y * 100) / 100; }
  if ("width" in n) { o.width = Math.round(n.width * 100) / 100; o.height = Math.round(n.height * 100) / 100; }
  if ("rotation" in n && n.rotation) o.rotation = n.rotation;
  if ("visible" in n && !n.visible) o.visible = false;
  if ("opacity" in n && n.opacity !== 1) o.opacity = n.opacity;
  if ("fills" in n) { var f = describePaints(n.fills); if (f && (f === "mixed" || f.length)) o.fills = f; }
  if ("strokes" in n && n.strokes.length) { o.strokes = describePaints(n.strokes); o.strokeWeight = n.strokeWeight; }
  if ("cornerRadius" in n) {
    if (n.cornerRadius === figma.mixed) o.radii = [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius];
    else if (n.cornerRadius) o.cornerRadius = n.cornerRadius;
  }
  if ("strokeWeight" in o && o.strokeWeight === figma.mixed) o.strokeWeight = "mixed";
  if ("effects" in n && n.effects.length) o.effects = n.effects.map(function (e) { return e.type; });
  describeLayout(n, o);
  if (n.type === "TEXT") {
    o.characters = n.characters.length > 500 ? n.characters.slice(0, 500) + "…" : n.characters;
    o.fontName = n.fontName === figma.mixed ? "mixed" : n.fontName;
    o.fontSize = n.fontSize === figma.mixed ? "mixed" : n.fontSize;
  }
  if (n.type === "INSTANCE") o.instance = true; // use get_instance for its component (needs the async API)
  if ("children" in n) {
    if (depth > 0) o.children = n.children.slice(0, 300).map(function (c) { return describe(c, depth - 1); });
    else o.childCount = n.children.length;
  }
  return o;
}

async function getDocument() {
  return {
    file: fileInfo(),
    pages: figma.root.children.map(function (pg) { return { id: pg.id, name: pg.name, current: pg === figma.currentPage }; }),
    currentPage: { id: figma.currentPage.id, name: figma.currentPage.name, layers: figma.currentPage.children.map(function (c) { return describe(c, 0); }) },
    selection: figma.currentPage.selection.map(function (n) { return n.id; }),
  };
}

async function nodeOrThrow(id) {
  var n = await figma.getNodeByIdAsync(id);
  if (!n) throw new Error("No layer with id " + id);
  return n;
}

async function getNodes(p) {
  var out = [];
  for (var i = 0; i < (p.ids || []).length; i++) {
    var n = await figma.getNodeByIdAsync(p.ids[i]);
    out.push(n ? describe(n, p.depth === undefined ? 1 : p.depth) : { id: p.ids[i], error: "not found" });
  }
  return out;
}

async function findNodes(p) {
  var scope = p.within ? await nodeOrThrow(p.within) : figma.currentPage;
  if (!("findAll" in scope)) throw new Error("That layer has no children");
  var q = p.name ? String(p.name).toLowerCase() : null;
  var type = p.type ? String(p.type).toUpperCase() : null;
  var hits = scope.findAll(function (n) {
    return (!type || n.type === type) && (!q || n.name.toLowerCase().indexOf(q) !== -1 || (n.type === "TEXT" && n.characters.toLowerCase().indexOf(q) !== -1));
  });
  return { total: hits.length, nodes: hits.slice(0, p.limit || 100).map(function (n) { return describe(n, 0); }) };
}

async function exportImage(p) {
  var n = await nodeOrThrow(p.nodeId);
  if (!("exportAsync" in n)) throw new Error("This layer can't be exported");
  var format = p.format || "PNG";
  var settings = format === "SVG" ? { format: "SVG", svgOutlineText: false } : format === "PDF" ? { format: "PDF" } : { format: format, constraint: { type: "SCALE", value: p.scale || 1 } };
  var bytes = await n.exportAsync(settings);
  return { base64: figma.base64Encode(bytes), width: Math.round(n.width * (p.scale || 1)), height: Math.round(n.height * (p.scale || 1)) };
}

async function listFonts(p) {
  var fonts = await figma.listAvailableFontsAsync();
  var q = p.family ? String(p.family).toLowerCase() : null;
  var fams = {};
  fonts.forEach(function (f) {
    if (q && f.fontName.family.toLowerCase().indexOf(q) === -1) return;
    (fams[f.fontName.family] = fams[f.fontName.family] || []).push(f.fontName.style);
  });
  var names = Object.keys(fams);
  return { families: names.length, fonts: names.slice(0, 200).map(function (k) { return { family: k, styles: fams[k] }; }) };
}

// ---------- editing ----------
async function updateNode(p) {
  var n = await nodeOrThrow(p.nodeId);
  var s = tbClean(p.props || {});
  if (n.type === "TEXT" && (s.characters !== undefined || s.fontFamily || s.fontWeight || s.fontStyle || s.italic !== undefined || s.fontSize || s.lineHeight || s.letterSpacing !== undefined || s.textAlign || s.textCase)) {
    var cur = n.fontName === figma.mixed ? { family: "Inter", style: "Regular" } : n.fontName;
    var wantFont = (s.fontFamily || s.fontWeight || s.fontStyle || s.italic !== undefined);
    if (n.fontName === figma.mixed) {
      var used = n.getRangeAllFontNames(0, n.characters.length);
      for (var i = 0; i < used.length; i++) await figma.loadFontAsync(used[i]);
    } else {
      await figma.loadFontAsync(cur);
    }
    if (wantFont) n.fontName = await tbLoadFont(s.fontFamily || cur.family, s.fontStyle || tbStyleName(s.fontWeight || 400, s.italic));
    if (s.characters !== undefined) n.characters = String(s.characters);
    if (s.fontSize) n.fontSize = s.fontSize;
    if (s.lineHeight) n.lineHeight = s.lineHeight === "auto" ? { unit: "AUTO" } : { value: s.lineHeight, unit: "PIXELS" };
    if (s.letterSpacing !== undefined) n.letterSpacing = { value: s.letterSpacing, unit: "PIXELS" };
    if (s.textAlign) n.textAlignHorizontal = s.textAlign;
    if (s.textCase) n.textCase = s.textCase;
  }
  tbApplyCommon(n, s, p.images || {});
  if (s.parentId) {
    var parent = await nodeOrThrow(s.parentId);
    if (s.index !== undefined) parent.insertChild(s.index, n); else parent.appendChild(n);
  } else if (s.index !== undefined && n.parent) {
    n.parent.insertChild(s.index, n);
  }
  if ((s.width !== undefined || s.height !== undefined) && "resize" in n) {
    n.resize(Math.max(0.01, s.width !== undefined ? s.width : n.width), Math.max(0.01, s.height !== undefined ? s.height : n.height));
  }
  if (s.layout) applyContainerLayout(n, s.layout);
  if (s.absolute !== undefined && isAutoLayout(n.parent)) n.layoutPositioning = s.absolute ? "ABSOLUTE" : "AUTO";
  if (s.x !== undefined) n.x = s.x;
  if (s.y !== undefined) n.y = s.y;
  if (s.rotation !== undefined) n.rotation = s.rotation;
  if (s.visible !== undefined) n.visible = !!s.visible;
  if (s.locked !== undefined) n.locked = !!s.locked;
  var warnings = [];
  applyChildLayout(n, { sizing: s.sizing, minWidth: s.minWidth, maxWidth: s.maxWidth, minHeight: s.minHeight, maxHeight: s.maxHeight }, warnings);
  var out = describe(n, 0);
  if (warnings.length) out.warnings = warnings;
  return out;
}

async function cloneNodes(p) {
  var parent = p.parentId ? await nodeOrThrow(p.parentId) : null;
  var out = [];
  for (var i = 0; i < (p.ids || []).length; i++) {
    var src = await nodeOrThrow(p.ids[i]);
    var c = src.clone();
    if (parent) parent.appendChild(c);
    c.x = src.x + (p.dx || 0);
    c.y = src.y + (p.dy || 0);
    out.push(describe(c, 0));
  }
  return out;
}

async function deleteNodes(p) {
  var deleted = [], missing = [];
  for (var i = 0; i < (p.ids || []).length; i++) {
    var n = await figma.getNodeByIdAsync(p.ids[i]);
    if (n && !n.removed) { n.remove(); deleted.push(p.ids[i]); } else missing.push(p.ids[i]);
  }
  return { deleted: deleted, missing: missing };
}

async function selectNodes(p) {
  var nodes = [];
  for (var i = 0; i < (p.ids || []).length; i++) {
    var n = await figma.getNodeByIdAsync(p.ids[i]);
    if (n) nodes.push(n);
  }
  if (nodes.length && nodes[0].parent && nodes[0].parent.type === "PAGE" && nodes[0].parent !== figma.currentPage) {
    await figma.setCurrentPageAsync(nodes[0].parent);
  }
  figma.currentPage.selection = nodes.filter(function (n) { return n.type !== "PAGE" && n.type !== "DOCUMENT"; });
  if (p.zoom && nodes.length) figma.viewport.scrollAndZoomIntoView(nodes);
  return { selected: nodes.length };
}

// ---------- undo ----------
// Each command is one undo step, so steps = number of Claude actions to take back.
// Note: this is Figma's normal undo, so if the user edited after Claude, that edit is undone first.
function undoSteps(p) {
  var n = Math.max(1, Math.min(50, p.steps || 1));
  for (var i = 0; i < n; i++) figma.triggerUndo();
  return { undone: n };
}

// Visible layer rectangles relative to a root frame (for mapping visual differences to layers)
async function layerBoxes(p) {
  var root = await nodeOrThrow(p.nodeId);
  var rb = root.absoluteBoundingBox || { x: root.x, y: root.y, width: root.width, height: root.height };
  var out = [];
  var walk = function (n, depth) {
    if (!n.visible) return;
    var b = n.absoluteRenderBounds || n.absoluteBoundingBox;
    if (b && n !== root) out.push({ id: n.id, name: n.name, type: n.type, depth: depth, x: b.x - rb.x, y: b.y - rb.y, width: b.width, height: b.height });
    if ("children" in n && out.length < 2000) n.children.forEach(function (c) { walk(c, depth + 1); });
  };
  walk(root, 0);
  return { width: rb.width, height: rb.height, layers: out };
}


// ===== builder.js =====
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


// ===== layout.js =====
// Auto layout: container settings (on frames) and child settings (sizing, absolute, min/max).
//
// Container: layout: { mode: "row"|"column"|"none" (or HORIZONTAL/VERTICAL/NONE), gap, counterGap, wrap,
//   padding: n | [v,h] | [t,r,b,l] | {top,right,bottom,left}, align: start|center|end|between,
//   crossAlign: start|center|end|baseline, strokesIncluded, reverseZ }
// Child (or the container itself): sizing: { w: "fixed"|"hug"|"fill", h: ... } (or "fill" / "hug" for both),
//   absolute: true, minWidth, maxWidth, minHeight, maxHeight

var AL_MODE = { row: "HORIZONTAL", horizontal: "HORIZONTAL", column: "VERTICAL", col: "VERTICAL", vertical: "VERTICAL", none: "NONE" };
var AL_MAIN = { start: "MIN", min: "MIN", center: "CENTER", end: "MAX", max: "MAX", between: "SPACE_BETWEEN", space_between: "SPACE_BETWEEN" };
var AL_CROSS = { start: "MIN", min: "MIN", center: "CENTER", end: "MAX", max: "MAX", baseline: "BASELINE" };
var AL_SIZE = { fixed: "FIXED", hug: "HUG", fill: "FILL" };

function alKey(map, v, what) {
  var k = String(v).toLowerCase().replace(/-/g, "_");
  if (!(k in map)) throw new Error("Unknown " + what + ": " + v + " (use " + Object.keys(map).join(", ") + ")");
  return map[k];
}

function alPadding(p) {
  if (p === undefined || p === null) return null;
  if (typeof p === "number") return [p, p, p, p];
  if (Array.isArray(p)) {
    if (p.length === 1) return [p[0], p[0], p[0], p[0]];
    if (p.length === 2) return [p[0], p[1], p[0], p[1]];
    if (p.length === 4) return p;
  }
  if (typeof p === "object") return [p.top || 0, p.right || 0, p.bottom || 0, p.left || 0];
  throw new Error("padding must be a number, [v,h], [t,r,b,l] or {top,right,bottom,left}");
}

function isAutoLayout(n) { return n && "layoutMode" in n && n.layoutMode !== "NONE"; }

function applyContainerLayout(node, L) {
  if (!L) return;
  if (!("layoutMode" in node)) throw new Error(node.type + " can't have auto layout (use a FRAME)");
  if (L.mode !== undefined) node.layoutMode = alKey(AL_MODE, L.mode, "layout mode");
  else if (node.layoutMode === "NONE") node.layoutMode = "HORIZONTAL";
  if (node.layoutMode === "NONE") return;
  if (L.wrap !== undefined) node.layoutWrap = L.wrap ? "WRAP" : "NO_WRAP";
  if (L.gap !== undefined) node.itemSpacing = L.gap;
  if (L.counterGap !== undefined) node.counterAxisSpacing = L.counterGap;
  var pad = alPadding(L.padding);
  if (pad) { node.paddingTop = pad[0]; node.paddingRight = pad[1]; node.paddingBottom = pad[2]; node.paddingLeft = pad[3]; }
  if (L.align !== undefined) node.primaryAxisAlignItems = alKey(AL_MAIN, L.align, "align");
  if (L.crossAlign !== undefined) node.counterAxisAlignItems = alKey(AL_CROSS, L.crossAlign, "crossAlign");
  if (L.strokesIncluded !== undefined) node.strokesIncludedInLayout = !!L.strokesIncluded;
  if (L.reverseZ !== undefined) node.itemReverseZIndex = !!L.reverseZ;
}

// Must run after the node is inside its parent. Returns warnings instead of throwing for soft problems.
function applyChildLayout(node, spec, warnings) {
  var parentAL = isAutoLayout(node.parent);
  if (spec.absolute !== undefined) {
    if (parentAL) node.layoutPositioning = spec.absolute ? "ABSOLUTE" : "AUTO";
    else if (spec.absolute) warnings.push(node.name + ": absolute only applies inside an auto layout frame");
  }
  var sz = spec.sizing;
  if (typeof sz === "string") sz = { w: sz, h: sz };
  if (sz) {
    var pairs = [["w", "layoutSizingHorizontal"], ["h", "layoutSizingVertical"]];
    for (var i = 0; i < pairs.length; i++) {
      var v = sz[pairs[i][0]] !== undefined ? sz[pairs[i][0]] : sz[pairs[i][0] === "w" ? "horizontal" : "vertical"];
      if (v === undefined) continue;
      var mode = alKey(AL_SIZE, v, "sizing");
      if (mode === "FILL" && !parentAL) { warnings.push(node.name + ": fill needs an auto layout parent"); continue; }
      if (mode === "HUG" && !isAutoLayout(node) && node.type !== "TEXT") { warnings.push(node.name + ": hug needs auto layout on this frame (or text)"); continue; }
      try { node[pairs[i][1]] = mode; } catch (e) { warnings.push(node.name + ": " + e.message); }
    }
  }
  var lim = ["minWidth", "maxWidth", "minHeight", "maxHeight"];
  for (var j = 0; j < lim.length; j++) {
    if (spec[lim[j]] === undefined) continue;
    try { node[lim[j]] = spec[lim[j]]; } catch (e) { warnings.push(node.name + ": " + lim[j] + " needs auto layout (" + e.message + ")"); }
  }
}

function describeLayout(n, o) {
  if (isAutoLayout(n)) {
    o.layout = {
      mode: n.layoutMode, gap: n.itemSpacing, wrap: n.layoutWrap === "WRAP",
      padding: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft],
      align: n.primaryAxisAlignItems, crossAlign: n.counterAxisAlignItems,
    };
  }
  if (n.parent && isAutoLayout(n.parent) && "layoutSizingHorizontal" in n) {
    o.sizing = { w: n.layoutSizingHorizontal, h: n.layoutSizingVertical };
    if (n.layoutPositioning === "ABSOLUTE") o.absolute = true;
  } else if (isAutoLayout(n)) {
    o.sizing = { w: n.layoutSizingHorizontal, h: n.layoutSizingVertical };
  }
}

// Wrap layers in a new auto layout frame (like Shift+A), or add auto layout to a single frame.
async function autoLayout(p) {
  var nodes = [];
  for (var i = 0; i < (p.ids || []).length; i++) nodes.push(await nodeOrThrow(p.ids[i]));
  if (!nodes.length) throw new Error("Give at least one layer id");
  var L = p.layout || {};
  var warnings = [];

  // Single frame without a wrapper request: turn on auto layout in place
  if (nodes.length === 1 && "layoutMode" in nodes[0] && !p.wrap) {
    applyContainerLayout(nodes[0], L);
    applyChildLayout(nodes[0], { sizing: p.sizing }, warnings);
    return { frame: describe(nodes[0], 1), warnings: warnings };
  }

  var parent = nodes[0].parent;
  for (var k = 1; k < nodes.length; k++) if (nodes[k].parent !== parent) throw new Error("All layers must share the same parent");
  var mode = L.mode !== undefined ? alKey(AL_MODE, L.mode, "layout mode") : null;
  if (!mode) { // guess direction from arrangement, like Figma does
    var xs = nodes.map(function (n) { return n.x; }), ys = nodes.map(function (n) { return n.y; });
    mode = (Math.max.apply(null, xs) - Math.min.apply(null, xs)) >= (Math.max.apply(null, ys) - Math.min.apply(null, ys)) ? "HORIZONTAL" : "VERTICAL";
  }
  nodes.sort(function (a, b) { return mode === "HORIZONTAL" ? a.x - b.x : a.y - b.y; });
  var minX = Math.min.apply(null, nodes.map(function (n) { return n.x; }));
  var minY = Math.min.apply(null, nodes.map(function (n) { return n.y; }));
  var index = Math.min.apply(null, nodes.map(function (n) { return parent.children.indexOf(n); }));

  var frame = figma.createFrame();
  frame.name = p.name || "Auto layout";
  frame.fills = [];
  frame.clipsContent = false;
  parent.insertChild(index, frame);
  frame.x = minX; frame.y = minY;
  if (L.gap === undefined && nodes.length > 1) { // keep the existing spacing
    var gaps = [];
    for (var g = 1; g < nodes.length; g++) gaps.push(mode === "HORIZONTAL" ? nodes[g].x - (nodes[g - 1].x + nodes[g - 1].width) : nodes[g].y - (nodes[g - 1].y + nodes[g - 1].height));
    L = Object.assign({}, L, { gap: Math.max(0, Math.round(gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length)) });
  }
  applyContainerLayout(frame, Object.assign({}, L, { mode: mode }));
  frame.layoutSizingHorizontal = "HUG";
  frame.layoutSizingVertical = "HUG";
  for (var m = 0; m < nodes.length; m++) frame.appendChild(nodes[m]);
  applyChildLayout(frame, { sizing: p.sizing }, warnings);
  return { frame: describe(frame, 1), warnings: warnings };
}


// ===== components.js =====
// Local components: list, insert, create, instance properties, swap, copy overrides.

function compProps(n) {
  var out = {};
  try {
    var defs = n.componentPropertyDefinitions;
    for (var k in defs) {
      var d = defs[k];
      out[k] = d.type === "VARIANT" ? { type: "VARIANT", options: d.variantOptions, default: d.defaultValue } : { type: d.type, default: d.defaultValue };
    }
  } catch (e) {}
  return out;
}

async function listComponents(p) {
  if (p.allPages !== false) await figma.loadAllPagesAsync();
  var pages = p.allPages === false ? [figma.currentPage] : figma.root.children;
  var q = p.name ? String(p.name).toLowerCase() : null;
  var out = [];
  for (var i = 0; i < pages.length; i++) {
    var found = pages[i].findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] });
    for (var j = 0; j < found.length; j++) {
      var n = found[j];
      if (n.type === "COMPONENT" && n.parent && n.parent.type === "COMPONENT_SET") continue;
      if (q && n.name.toLowerCase().indexOf(q) === -1) continue;
      var item = { id: n.id, key: n.key, name: n.name, kind: n.type === "COMPONENT_SET" ? "componentSet" : "component", page: pages[i].name, width: Math.round(n.width), height: Math.round(n.height) };
      if (n.description) item.description = n.description;
      var props = compProps(n);
      if (Object.keys(props).length) item.properties = props;
      if (n.type === "COMPONENT_SET") item.variants = n.children.length;
      out.push(item);
      if (out.length >= (p.limit || 200)) return { total: out.length, components: out, truncated: true };
    }
  }
  return { total: out.length, components: out };
}

function pickVariant(set, variant) {
  if (!variant) return set.defaultVariant;
  var want = Object.keys(variant);
  var hit = set.children.find(function (c) {
    return c.type === "COMPONENT" && want.every(function (k) { return (c.variantProperties || {})[k] === variant[k]; });
  });
  if (!hit) throw new Error("No variant matches " + JSON.stringify(variant) + ". Options: " + set.children.slice(0, 30).map(function (c) { return c.name; }).join(" | "));
  return hit;
}

async function resolveComponent(p) {
  var n = null;
  if (p.componentId) n = await nodeOrThrow(p.componentId);
  else if (p.name) {
    await figma.loadAllPagesAsync();
    var q = String(p.name).toLowerCase();
    var all = figma.root.findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] });
    n = all.find(function (c) { return c.name.toLowerCase() === q && !(c.type === "COMPONENT" && c.parent && c.parent.type === "COMPONENT_SET"); })
      || all.find(function (c) { return c.name.toLowerCase().indexOf(q) !== -1 && !(c.type === "COMPONENT" && c.parent && c.parent.type === "COMPONENT_SET"); });
    if (!n) throw new Error("No local component named " + p.name);
  } else throw new Error("Give componentId or name");
  if (n.type === "COMPONENT_SET") return pickVariant(n, p.variant);
  if (n.type === "COMPONENT") return n;
  if (n.type === "INSTANCE") return n.getMainComponentAsync();
  throw new Error(n.name + " is a " + n.type + ", not a component");
}

async function createInstance(p) {
  var comp = await resolveComponent(p);
  var inst = comp.createInstance();
  var parent = p.parentId ? await nodeOrThrow(p.parentId) : figma.currentPage;
  if (p.index !== undefined) parent.insertChild(p.index, inst); else parent.appendChild(inst);
  if (p.x !== undefined) inst.x = p.x;
  if (p.y !== undefined) inst.y = p.y;
  if (p.layerName) inst.name = p.layerName;
  if (p.properties) await setInstanceProps({ ids: [inst.id], properties: p.properties });
  var warnings = [];
  if (p.sizing) applyChildLayout(inst, { sizing: p.sizing }, warnings);
  var out = describe(inst, 0);
  if (warnings.length) out.warnings = warnings;
  return out;
}

// Turn frames into components; optionally combine them into one variant set
async function createComponents(p) {
  var made = [];
  for (var i = 0; i < (p.ids || []).length; i++) {
    var n = await nodeOrThrow(p.ids[i]);
    made.push(n.type === "COMPONENT" ? n : figma.createComponentFromNode(n));
  }
  if (p.combineAsVariants) {
    if (made.length < 2) throw new Error("Need at least 2 layers to make variants");
    var parent = made[0].parent;
    var set = figma.combineAsVariants(made, parent);
    if (p.name) set.name = p.name;
    return { set: { id: set.id, name: set.name, variants: set.children.map(function (c) { return { id: c.id, name: c.name }; }) } };
  }
  return { components: made.map(function (c) { return { id: c.id, key: c.key, name: c.name }; }) };
}

// Set component properties (variant, text, boolean, instance swap) on one or many instances.
// Property names can be given without Figma's "#123:4" suffix.
async function setInstanceProps(p) {
  var results = [];
  for (var i = 0; i < (p.ids || []).length; i++) {
    var inst = await nodeOrThrow(p.ids[i]);
    if (inst.type !== "INSTANCE") { results.push({ id: inst.id, error: "not an instance" }); continue; }
    try {
      if (p.swapTo) {
        var target = await resolveComponent(Object.assign({}, p.swapTo));
        inst.swapComponent(target);
      }
      if (p.properties) {
        var current = inst.componentProperties;
        var mapped = {};
        for (var k in p.properties) {
          var full = k in current ? k : Object.keys(current).find(function (c) { return c.split("#")[0] === k; });
          if (!full) throw new Error("No property " + k + ". Has: " + Object.keys(current).map(function (c) { return c.split("#")[0]; }).join(", "));
          if (current[full].type === "TEXT") await loadFontsUnder(inst);
          mapped[full] = p.properties[k];
        }
        inst.setProperties(mapped);
      }
      results.push({ id: inst.id, name: inst.name, ok: true });
    } catch (e) { results.push({ id: inst.id, error: e.message }); }
  }
  return { results: results };
}

async function loadFontsUnder(node) {
  var texts = "findAllWithCriteria" in node ? node.findAllWithCriteria({ types: ["TEXT"] }) : [];
  if (node.type === "TEXT") texts.push(node);
  var seen = {};
  for (var i = 0; i < texts.length; i++) {
    var t = texts[i];
    var fonts = t.characters.length ? t.getRangeAllFontNames(0, t.characters.length) : (t.fontName === figma.mixed ? [] : [t.fontName]);
    for (var j = 0; j < fonts.length; j++) {
      var key = fonts[j].family + "::" + fonts[j].style;
      if (!seen[key]) { seen[key] = 1; await figma.loadFontAsync(fonts[j]); }
    }
  }
}

async function getInstanceInfo(p) {
  var inst = await nodeOrThrow(p.id);
  if (inst.type !== "INSTANCE") throw new Error("Not an instance");
  var main = await inst.getMainComponentAsync();
  var props = {};
  var cp = inst.componentProperties;
  for (var k in cp) props[k.split("#")[0]] = { type: cp[k].type, value: cp[k].value };
  return {
    id: inst.id, name: inst.name,
    component: main ? { id: main.id, name: main.name, set: main.parent && main.parent.type === "COMPONENT_SET" ? main.parent.name : null } : null,
    properties: props,
    overrides: inst.overrides.map(function (o) { return { layer: o.id === inst.id ? "(instance)" : o.id.slice(instPrefix(inst.id).length + 1), fields: o.overriddenFields }; }),
  };
}

// Copy what was changed on one instance onto others: properties first, then layer overrides.
// Layers inside an instance have ids "I<instance id>;<layer id>"; nested instances already start with "I"
function instPrefix(id) { return id.charAt(0) === "I" ? id : "I" + id; }

var COPYABLE = ["characters", "fills", "strokes", "strokeWeight", "effects", "opacity", "visible", "cornerRadius", "fontSize", "fontName", "letterSpacing", "lineHeight", "textCase", "textDecoration"];

async function copyOverrides(p) {
  var src = await nodeOrThrow(p.sourceId);
  if (src.type !== "INSTANCE") throw new Error("Source is not an instance");
  var srcProps = {};
  var cp = src.componentProperties;
  for (var k in cp) srcProps[k] = cp[k].value;
  var results = [];
  for (var i = 0; i < (p.targetIds || []).length; i++) {
    var tgt = await nodeOrThrow(p.targetIds[i]);
    if (tgt.type !== "INSTANCE") { results.push({ id: tgt.id, error: "not an instance" }); continue; }
    var copied = 0, skipped = [];
    try {
      if (p.swap !== false) {
        var srcMain = await src.getMainComponentAsync();
        var tgtMain = await tgt.getMainComponentAsync();
        if (srcMain && tgtMain && srcMain.id !== tgtMain.id) tgt.swapComponent(srcMain);
      }
      var tp = tgt.componentProperties, apply = {};
      for (var key in srcProps) if (key in tp && tp[key].type !== "INSTANCE_SWAP") apply[key] = srcProps[key];
      await loadFontsUnder(src); await loadFontsUnder(tgt);
      if (Object.keys(apply).length) tgt.setProperties(apply);
      var ovs = src.overrides;
      for (var o = 0; o < ovs.length; o++) {
        var suffix = ovs[o].id === src.id ? null : ovs[o].id.slice(instPrefix(src.id).length + 1);
        var targetLayer = suffix === null ? tgt : await figma.getNodeByIdAsync(instPrefix(tgt.id) + ";" + suffix);
        var srcLayer = await figma.getNodeByIdAsync(ovs[o].id);
        if (!targetLayer || !srcLayer) { skipped.push(suffix || "(instance)"); continue; }
        var fields = ovs[o].overriddenFields;
        for (var f = 0; f < fields.length; f++) {
          var field = fields[f];
          if (COPYABLE.indexOf(field) === -1 || !(field in srcLayer)) continue;
          var val = srcLayer[field];
          if (val === figma.mixed) { skipped.push(field + " (mixed)"); continue; }
          try { targetLayer[field] = val; copied++; } catch (e) { skipped.push(field); }
        }
      }
      results.push({ id: tgt.id, name: tgt.name, propertiesSet: Object.keys(apply).length, fieldsCopied: copied, skipped: skipped.length ? skipped : undefined });
    } catch (e) { results.push({ id: tgt.id, error: e.message }); }
  }
  return { results: results };
}


// ===== batch.js =====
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


// ===== styles.js =====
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


// ===== organize.js =====
// Sections, Dev Mode annotations, prototype links.

// ---------- sections ----------
// Wrap layers in a section (keeps them where they are on the canvas).
async function createSection(p) {
  var nodes = [];
  for (var i = 0; i < (p.ids || []).length; i++) nodes.push(await nodeOrThrow(p.ids[i]));
  var pad = p.padding === undefined ? 80 : p.padding;
  var parent = nodes.length ? nodes[0].parent : figma.currentPage;
  if (parent.type !== "PAGE" && parent.type !== "SECTION") throw new Error("Sections can only sit on a page or inside another section");
  var sec = figma.createSection();
  sec.name = p.name || "Section";
  parent.appendChild(sec);
  if (!nodes.length) {
    sec.x = p.x || 0; sec.y = p.y || 0;
    sec.resizeWithoutConstraints(p.width || 1000, p.height || 1000);
  } else {
    var boxes = nodes.map(function (n) { return n.absoluteBoundingBox || { x: n.x, y: n.y, width: n.width, height: n.height }; });
    var minX = Math.min.apply(null, boxes.map(function (b) { return b.x; })) - pad;
    var minY = Math.min.apply(null, boxes.map(function (b) { return b.y; })) - pad;
    var maxX = Math.max.apply(null, boxes.map(function (b) { return b.x + b.width; })) + pad;
    var maxY = Math.max.apply(null, boxes.map(function (b) { return b.y + b.height; })) + pad;
    var base = parent.type === "SECTION" ? (parent.absoluteBoundingBox || { x: parent.x, y: parent.y }) : { x: 0, y: 0 };
    sec.x = minX - base.x; sec.y = minY - base.y;
    sec.resizeWithoutConstraints(maxX - minX, maxY - minY);
    for (var j = 0; j < nodes.length; j++) {
      sec.appendChild(nodes[j]);
      nodes[j].x = boxes[j].x - minX;
      nodes[j].y = boxes[j].y - minY;
    }
  }
  if (p.fills) sec.fills = tbPaints(p.fills, {});
  return describe(sec, 1);
}

// ---------- annotations ----------
async function categoryMap() {
  try {
    var cats = await figma.annotations.getAnnotationCategoriesAsync();
    var m = {};
    cats.forEach(function (c) { m[c.label.toLowerCase()] = c.id; m[c.id] = c.label; });
    return m;
  } catch (e) { return {}; }
}

async function getAnnotations(p) {
  var scope = p.within ? await nodeOrThrow(p.within) : figma.currentPage;
  var cats = await categoryMap();
  var nodes = (scope.annotations ? [scope] : []).concat("findAll" in scope ? scope.findAll(function (n) { return n.annotations && n.annotations.length > 0; }) : []);
  return nodes.filter(function (n) { return n.annotations && n.annotations.length; }).slice(0, 300).map(function (n) {
    return { id: n.id, name: n.name, annotations: n.annotations.map(function (a) {
      return { label: a.labelMarkdown || a.label, properties: (a.properties || []).map(function (x) { return x.type; }), category: a.categoryId ? cats[a.categoryId] || a.categoryId : undefined };
    }) };
  });
}

// items: [{nodeId, label (markdown), properties: ["width","fills",…], category: "Development"}], mode: replace | append
async function setAnnotations(p) {
  var cats = await categoryMap();
  var results = [];
  for (var i = 0; i < (p.items || []).length; i++) {
    var it = p.items[i];
    try {
      var n = await nodeOrThrow(it.nodeId);
      if (!("annotations" in n)) throw new Error(n.type + " can't hold annotations");
      var a = {};
      if (it.label) a.labelMarkdown = it.label;
      if (it.properties && it.properties.length) a.properties = it.properties.map(function (t) { return { type: t }; });
      if (it.category) {
        var cid = cats[String(it.category).toLowerCase()];
        if (!cid) throw new Error("No annotation category " + it.category);
        a.categoryId = cid;
      }
      n.annotations = (p.mode === "replace" || it.clear) ? (it.label || a.properties ? [a] : []) : n.annotations.concat([a]);
      results.push({ id: n.id, count: n.annotations.length });
    } catch (e) { results.push({ id: it.nodeId, error: e.message }); }
  }
  return { results: results };
}

// ---------- prototype ----------
var PT_TRIGGER = { click: "ON_CLICK", tap: "ON_CLICK", hover: "ON_HOVER", press: "ON_PRESS", drag: "ON_DRAG", after_delay: "AFTER_TIMEOUT", delay: "AFTER_TIMEOUT", mouse_enter: "MOUSE_ENTER", mouse_leave: "MOUSE_LEAVE" };
var PT_EASE = { linear: "LINEAR", ease_in: "EASE_IN", ease_out: "EASE_OUT", ease_in_out: "EASE_IN_AND_OUT", gentle: "GENTLE", quick: "QUICK", bouncy: "BOUNCY", slow: "SLOW" };

function ptTransition(t, duration, easing) {
  if (!t || t === "instant") return null;
  var e = { type: PT_EASE[String(easing || "ease_out").toLowerCase()] || "EASE_OUT" };
  var d = duration === undefined ? 0.3 : duration;
  var k = String(t).toLowerCase();
  if (k === "dissolve") return { type: "DISSOLVE", easing: e, duration: d };
  if (k === "smart_animate") return { type: "SMART_ANIMATE", easing: e, duration: d };
  var m = k.match(/^(move_in|move_out|push|slide_in|slide_out)_(left|right|top|bottom)$/);
  if (m) {
    var type = { move_in: "MOVE_IN", move_out: "MOVE_OUT", push: "PUSH", slide_in: "SLIDE_IN", slide_out: "SLIDE_OUT" }[m[1]];
    return { type: type, direction: m[2].toUpperCase(), matchLayers: false, easing: e, duration: d };
  }
  throw new Error("Unknown transition " + t + " (instant, dissolve, smart_animate, push_left, slide_in_right, move_in_top, …)");
}

async function getPrototype(p) {
  var scope = p.within ? await nodeOrThrow(p.within) : figma.currentPage;
  var nodes = ("reactions" in scope && scope.reactions.length ? [scope] : []).concat("findAll" in scope ? scope.findAll(function (n) { return "reactions" in n && n.reactions.length > 0; }) : []);
  var out = [];
  for (var i = 0; i < nodes.length && out.length < 300; i++) {
    var n = nodes[i];
    var links = [];
    for (var r = 0; r < n.reactions.length; r++) {
      var re = n.reactions[r];
      var acts = re.actions || (re.action ? [re.action] : []);
      for (var a = 0; a < acts.length; a++) {
        var act = acts[a];
        var link = { trigger: re.trigger ? re.trigger.type : null, action: act.type === "NODE" ? act.navigation : act.type };
        if (act.destinationId) { var dest = await figma.getNodeByIdAsync(act.destinationId); link.to = { id: act.destinationId, name: dest ? dest.name : null }; }
        if (act.transition) link.transition = act.transition.type;
        if (act.url) link.url = act.url;
        links.push(link);
      }
    }
    out.push({ id: n.id, name: n.name, links: links });
  }
  var flows = figma.currentPage.flowStartingPoints || [];
  return { flows: flows.map(function (f) { return { name: f.name, startId: f.nodeId }; }), nodes: out };
}

// links: [{fromId, toId | url | back: true, trigger, delay, transition, duration, easing, navigation: navigate|overlay|swap|scroll_to}]
async function linkPrototype(p) {
  var results = [];
  for (var i = 0; i < (p.links || []).length; i++) {
    var L = p.links[i];
    try {
      var n = await nodeOrThrow(L.fromId);
      if (!("setReactionsAsync" in n)) throw new Error(n.type + " can't have prototype links");
      var trig = { type: PT_TRIGGER[String(L.trigger || "click").toLowerCase()] || "ON_CLICK" };
      if (trig.type === "AFTER_TIMEOUT") trig.timeout = L.delay === undefined ? 1 : L.delay;
      var action;
      if (L.back) action = { type: "BACK" };
      else if (L.url) action = { type: "URL", url: L.url };
      else {
        await nodeOrThrow(L.toId);
        var nav = { navigate: "NAVIGATE", overlay: "OVERLAY", swap: "SWAP", scroll_to: "SCROLL_TO", change_to: "CHANGE_TO" }[String(L.navigation || "navigate").toLowerCase()] || "NAVIGATE";
        action = { type: "NODE", destinationId: L.toId, navigation: nav, transition: ptTransition(L.transition, L.duration, L.easing), preserveScrollPosition: false };
      }
      var existing = L.replace ? [] : n.reactions.slice();
      await n.setReactionsAsync(existing.concat([{ trigger: trig, actions: [action] }]));
      results.push({ from: n.id, ok: true, links: n.reactions.length });
    } catch (e) { results.push({ from: L.fromId, error: e.message }); }
  }
  if (p.flowStart) {
    var start = await nodeOrThrow(p.flowStart.nodeId);
    var flows = (figma.currentPage.flowStartingPoints || []).filter(function (f) { return f.nodeId !== start.id; });
    figma.currentPage.flowStartingPoints = flows.concat([{ nodeId: start.id, name: p.flowStart.name || start.name }]);
  }
  return { results: results };
}


// ===== context.js =====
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


// ===== figjam.js =====
// FigJam: stickies, shapes with text, connectors, and a one-call board builder.

var FJ_COLORS = {
  gray: "#E6E6E6", yellow: "#FFE299", orange: "#FFC7A8", red: "#FFAFA3", pink: "#FFBDF2", violet: "#D9B8FF",
  blue: "#A8DAFF", teal: "#A8F0E6", green: "#B3EFBD", white: "#FFFFFF", black: "#1E1E1E",
};
// Stronger versions of the named colours for lines and text (FigJam's own stroke palette)
var FJ_STRONG = {
  gray: "#757575", yellow: "#FFC943", orange: "#FF9E42", red: "#F24822", pink: "#FF7EE2", violet: "#9747FF",
  blue: "#0D99FF", teal: "#00C2A8", green: "#14AE5C", white: "#FFFFFF", black: "#1E1E1E",
};
var FJ_SHAPES = ["SQUARE", "ELLIPSE", "ROUNDED_RECTANGLE", "DIAMOND", "TRIANGLE_UP", "TRIANGLE_DOWN", "PARALLELOGRAM_RIGHT", "PARALLELOGRAM_LEFT", "ENG_DATABASE", "ENG_QUEUE", "ENG_FILE", "ENG_FOLDER", "STAR", "PLUS", "ARROW_LEFT", "ARROW_RIGHT", "CHEVRON", "PENTAGON", "HEXAGON", "OCTAGON", "SPEECH_BUBBLE", "INTERNAL_STORAGE", "MANUAL_INPUT", "PREDEFINED_PROCESS", "DOCUMENT_SINGLE", "DOCUMENT_MULTIPLE", "SUMMING_JUNCTION", "OR"];

function fjNeedFigJam(what) {
  if (figma.editorType !== "figjam") throw new Error(what + " only work in FigJam files");
}

async function fjSetText(sub, text) {
  if (text === undefined || text === null) return;
  var fn = sub.fontName;
  // New connectors (and some empty shapes) report an empty or mixed font: give them Inter Medium
  if (fn === figma.mixed || !fn || !fn.family) {
    fn = { family: "Inter", style: "Medium" };
    await figma.loadFontAsync(fn);
    sub.fontName = fn;
  } else await figma.loadFontAsync(fn);
  sub.characters = String(text);
}

var fjWarnings = [];
function fjFill(color, strong) {
  var key = String(color).toLowerCase();
  var hex = (strong ? FJ_STRONG[key] : FJ_COLORS[key]) || color;
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(String(hex))) {
    fjWarnings.push("Unknown colour \"" + color + "\" (use " + Object.keys(FJ_COLORS).join(", ") + " or hex); left default");
    return null;
  }
  return [{ type: "SOLID", color: tbColor(hex) }];
}
function fjApplyFill(n, prop, color, strong) { var f = fjFill(color, strong); if (f) n[prop] = f; }

async function fjCreateItem(spec) {
  var type = String(spec.type).toUpperCase();
  fjNeedFigJam(type === "STICKY" ? "Stickies" : "Shapes with text");
  var n;
  if (type === "STICKY") {
    n = figma.createSticky();
    await fjSetText(n.text, spec.text);
    if (spec.wide) n.isWideWidth = true;
    // Claude made it, so don't stamp the user's name on it unless asked
    n.authorVisible = spec.author === true;
  } else {
    n = figma.createShapeWithText();
    var shape = String(spec.shape || "ROUNDED_RECTANGLE").toUpperCase();
    if (FJ_SHAPES.indexOf(shape) === -1) throw new Error("Unknown shape " + spec.shape + " (" + FJ_SHAPES.join(", ") + ")");
    n.shapeType = shape;
    if (spec.width && spec.height) n.resize(spec.width, spec.height);
    await fjSetText(n.text, spec.text);
  }
  if (spec.color) fjApplyFill(n, "fills", spec.color);
  return n;
}

var FJ_LINE = { straight: "STRAIGHT", elbowed: "ELBOWED", curved: "CURVED" };

async function fjConnect(fromNode, toNode, c) {
  var con = figma.createConnector();
  con.connectorStart = { endpointNodeId: fromNode.id, magnet: "AUTO" };
  con.connectorEnd = { endpointNodeId: toNode.id, magnet: "AUTO" };
  con.connectorLineType = FJ_LINE[String(c.line || "elbowed").toLowerCase()] || "ELBOWED";
  con.connectorEndStrokeCap = c.arrow === false ? "NONE" : "ARROW_LINES";
  if (c.both) con.connectorStartStrokeCap = "ARROW_LINES";
  if (c.dashed) con.dashPattern = [10, 6];
  if (c.color) fjApplyFill(con, "strokes", c.color, true);
  if (c.label) await fjSetText(con.text, c.label);
  return con;
}

// items: [{ref, type: sticky|shape|text|section, text, color, shape, x, y, width, height, wide}]
// connections: [{from, to (refs or layer ids), label, line: elbowed|straight|curved, arrow, both, dashed, color}]
// Items without x/y are laid out in a grid (columns, gap).
async function figjamBoard(p) {
  fjNeedFigJam("FigJam boards");
  fjWarnings = [];
  var refs = {};
  var made = [];
  var cols = p.columns || 4, gap = p.gap || 80, cell = p.cell || 240;
  var ox = p.x || 0, oy = p.y || 0;
  var items = p.items || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var t = String(it.type || "sticky").toLowerCase();
    var n;
    if (t === "sticky" || t === "shape") n = await fjCreateItem(Object.assign({}, it, { type: t }));
    else if (t === "text") {
      n = figma.createText();
      n.fontName = await tbLoadFont(it.fontFamily || "Inter", tbStyleName(it.fontWeight || 400));
      n.characters = String(it.text || "");
      if (it.fontSize) n.fontSize = it.fontSize;
      if (it.color) fjApplyFill(n, "fills", it.color, true);
    } else if (t === "section") {
      n = figma.createSection();
      n.resizeWithoutConstraints(it.width || 1200, it.height || 800);
      if (it.color) fjApplyFill(n, "fills", it.color);
    } else throw new Error("Unknown item type " + it.type);
    if (it.text && t === "section") n.name = it.text;
    if (it.name) n.name = it.name;
    figma.currentPage.appendChild(n);
    n.x = it.x !== undefined ? it.x : ox + (i % cols) * (cell + gap);
    n.y = it.y !== undefined ? it.y : oy + Math.floor(i / cols) * (cell + gap);
    if (it.ref) refs[it.ref] = n;
    made.push({ ref: it.ref, id: n.id, type: n.type });
  }
  // Put items that sit on a section made in this call inside it
  var secs = [];
  for (var s2 = 0; s2 < made.length; s2++) if (made[s2].type === "SECTION") secs.push(await figma.getNodeByIdAsync(made[s2].id));
  if (secs.length) {
    for (var m = 0; m < made.length; m++) {
      if (made[m].type === "SECTION") continue;
      var node = await figma.getNodeByIdAsync(made[m].id);
      var cx = node.x + node.width / 2, cy = node.y + node.height / 2;
      for (var q = secs.length - 1; q >= 0; q--) {
        var sc = secs[q];
        if (cx >= sc.x && cx <= sc.x + sc.width && cy >= sc.y && cy <= sc.y + sc.height) {
          var ax = node.x, ay = node.y;
          sc.appendChild(node); node.x = ax - sc.x; node.y = ay - sc.y;
          made[m].section = sc.name;
          break;
        }
      }
    }
  }
  var links = [];
  for (var c = 0; c < (p.connections || []).length; c++) {
    var cn = p.connections[c];
    var a = refs[cn.from] || await figma.getNodeByIdAsync(cn.from);
    var b = refs[cn.to] || await figma.getNodeByIdAsync(cn.to);
    if (!a || !b) { links.push({ from: cn.from, to: cn.to, error: "unknown ref" }); continue; }
    links.push({ id: (await fjConnect(a, b, cn)).id, from: cn.from, to: cn.to });
  }
  if (p.focus !== false && made.length) {
    var nodes = [];
    for (var k = 0; k < made.length; k++) nodes.push(await figma.getNodeByIdAsync(made[k].id));
    figma.viewport.scrollAndZoomIntoView(nodes);
  }
  var out = { items: made, connectors: links };
  if (fjWarnings.length) out.warnings = fjWarnings;
  return out;
}


// ===== motion.js =====
// Figma Motion: read and write timeline animation (manual keyframes and animation styles).
// The Motion Plugin API is in beta; every entry point checks it is there first.

function mtRequire() {
  if (!figma.motion || typeof figma.motion.figmaAnimationStyles !== "function") {
    throw new Error("Figma Motion isn't available here. It needs a Figma design file and an account with Motion enabled (the Plugin API for it is in beta).");
  }
}

async function mtNode(id) {
  var n = await figma.getNodeByIdAsync(id);
  if (!n) throw new Error("Node not found: " + id);
  if (!("manualKeyframeTracks" in n)) throw new Error(n.name + " (" + n.type + ") can't be animated");
  return n;
}

// ---------- values and easing ----------
function mtHexToColor(hex) {
  var h = String(hex).replace("#", "");
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  var n = parseInt(h.slice(0, 6), 16);
  var a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: a };
}

// Plain JS value → Motion KeyframeValue. Already-tagged values pass through.
function mtValue(v) {
  if (v && typeof v === "object" && typeof v.type === "string" && "value" in v) return v;
  if (typeof v === "number") return { type: "FLOAT", value: v };
  if (typeof v === "boolean") return { type: "BOOL", value: v };
  if (typeof v === "string") return { type: "COLOR", value: mtHexToColor(v) };
  if (v && typeof v === "object" && "r" in v) return { type: "COLOR", value: { r: v.r, g: v.g, b: v.b, a: v.a === undefined ? 1 : v.a } };
  if (v && typeof v === "object" && "x" in v) return { type: "VECTOR", value: { x: v.x, y: v.y } };
  throw new Error("Can't use " + JSON.stringify(v) + " as a keyframe value (use a number, {x,y}, \"#hex\", {r,g,b,a} or true/false)");
}

var MT_EASE_ALIASES = { EASE_IN_OUT: "EASE_IN_AND_OUT", EASE_IN_OUT_BACK: "EASE_IN_AND_OUT_BACK", IN_OUT: "EASE_IN_AND_OUT", IN: "EASE_IN", OUT: "EASE_OUT" };

// "EASE_OUT" | "spring:0.3" | {spring:{mass,stiffness,damping}} | {spring:0.3} | {bezier:[x1,y1,x2,y2]} | public easing object
function mtEase(e) {
  if (e === undefined || e === null) return undefined;
  if (typeof e === "string") {
    var s = e.trim();
    var m = /^spring\s*:\s*([\d.]+)$/i.exec(s);
    if (m) return { type: "CUSTOM_SPRING", easingFunctionSpring: { bounce: Math.max(0, Math.min(1, Number(m[1]))) } };
    s = s.toUpperCase().replace(/[\s-]+/g, "_");
    return { type: MT_EASE_ALIASES[s] || s };
  }
  if (e.spring !== undefined) {
    var b = typeof e.spring === "number" ? e.spring : figma.motion.physicalSpringToNormalized(e.spring);
    return { type: "CUSTOM_SPRING", easingFunctionSpring: { bounce: b } };
  }
  if (e.bezier) {
    var c = e.bezier;
    return { type: "CUSTOM_CUBIC_BEZIER", easingFunctionCubicBezier: { x1: c[0], y1: c[1], x2: c[2], y2: c[3] } };
  }
  if (e.type) return Object.assign({}, e, { type: MT_EASE_ALIASES[e.type] || e.type });
  return e;
}

// Ease values nested in style props ({easing: "EASE_OUT"}) get the same shorthand.
function mtProps(props) {
  if (!props) return props;
  var o = {};
  for (var k in props) o[k] = /easing$/i.test(k) ? mtEase(props[k]) : props[k];
  return o;
}

// ---------- fields ----------
// "OPACITY" | "fills.0" | "strokes.1" | "effects.0.RADIUS"
function mtField(name) {
  var parts = String(name).split(".");
  if (parts.length === 1) return { kind: "property", name: parts[0].toUpperCase() };
  var col = parts[0].toLowerCase();
  var idx = Number(parts[1]);
  if (!(col === "fills" || col === "strokes" || col === "effects") || !(idx >= 0)) throw new Error("Unknown track \"" + name + "\". Use a field like OPACITY, TRANSLATION_Y, fills.0, strokes.0 or effects.0.RADIUS");
  if (col === "effects") {
    if (!parts[2]) throw new Error("Effect tracks need a field, e.g. effects.0.RADIUS");
    return { kind: "effect", index: idx, field: parts[2].toUpperCase() };
  }
  return { kind: "paint", collection: col, index: idx };
}

function mtKeyframes(list, delay) {
  if (!Array.isArray(list) || !list.length) throw new Error("A track needs a list of keyframes like [{t:0, v:0}, {t:0.5, v:1}]");
  return list.map(function (k) {
    var t = k.t !== undefined ? k.t : k.time !== undefined ? k.time : k.timelinePosition;
    if (typeof t !== "number" || t < 0) throw new Error("Each keyframe needs a time t in seconds (0 or more)");
    var kf = { timelinePosition: Math.round((delay + t) * 1000) / 1000, value: mtValue(k.v !== undefined ? k.v : k.value) };
    var e = mtEase(k.ease !== undefined ? k.ease : k.easing);
    if (e) kf.easing = e;
    return kf;
  });
}

function mtWriteTrack(node, fieldName, keyframes) {
  var f = mtField(fieldName);
  var track = { keyframes: keyframes };
  if (f.kind === "property") {
    node.applyManualKeyframeTrack({ type: "PROPERTY", name: f.name }, track);
  } else if (f.kind === "effect") {
    if (!node.effects || !node.effects[f.index]) throw new Error(node.name + " has no effect at index " + f.index);
    node.applyManualKeyframeTrack({ type: "INDEXED_ITEM", collection: "effects", index: f.index, field: f.field }, track);
  } else {
    var paints = node[f.collection];
    if (!paints || paints === figma.mixed || !paints[f.index] || paints[f.index].type !== "SOLID") {
      throw new Error(node.name + ": " + f.collection + "[" + f.index + "] must be a solid paint to animate its colour");
    }
    node.applyManualKeyframeTrack({ type: "INDEXED_ITEM", collection: f.collection, index: f.index }, track);
  }
}

// ---------- presets ----------
// Each returns { FIELD: [{t, v, ease}] } relative to the item's start.
function mtPreset(name, node, o) {
  var d = o.duration, dist = o.distance, ease = o.ease || "EASE_OUT";
  var op = typeof node.opacity === "number" ? node.opacity : 1;
  var fade = [{ t: 0, v: 0 }, { t: d, v: op, ease: ease }];
  var key = String(name).replace(/[\s_-]+/g, "").toLowerCase();
  switch (key) {
    case "fadein": return { OPACITY: fade };
    case "fadeout": return { OPACITY: [{ t: 0, v: op }, { t: d, v: 0, ease: o.ease || "EASE_IN" }] };
    case "slideup": return { OPACITY: fade, TRANSLATION_Y: [{ t: 0, v: dist }, { t: d, v: 0, ease: ease }] };
    case "slidedown": return { OPACITY: fade, TRANSLATION_Y: [{ t: 0, v: -dist }, { t: d, v: 0, ease: ease }] };
    case "slideleft": return { OPACITY: fade, TRANSLATION_X: [{ t: 0, v: dist }, { t: d, v: 0, ease: ease }] };
    case "slideright": return { OPACITY: fade, TRANSLATION_X: [{ t: 0, v: -dist }, { t: d, v: 0, ease: ease }] };
    case "scalein": return { OPACITY: fade, SCALE_XY: [{ t: 0, v: { x: 0.9, y: 0.9 } }, { t: d, v: { x: 1, y: 1 }, ease: ease }] };
    case "pop": return { OPACITY: [{ t: 0, v: 0 }, { t: d * 0.5, v: op, ease: "EASE_OUT" }], SCALE_XY: [{ t: 0, v: { x: 0.6, y: 0.6 } }, { t: d, v: { x: 1, y: 1 }, ease: o.ease || "spring:0.45" }] };
    case "spin": return { ROTATION: [{ t: 0, v: 0 }, { t: d, v: -360, ease: o.ease || "EASE_IN_AND_OUT" }] };
    case "pulse": return { SCALE_XY: [{ t: 0, v: { x: 1, y: 1 } }, { t: d / 2, v: { x: 1.06, y: 1.06 }, ease: "EASE_OUT" }, { t: d, v: { x: 1, y: 1 }, ease: "EASE_IN" }] };
    default: throw new Error("Unknown preset \"" + name + "\". Presets: " + MT_PRESETS.join(", "));
  }
}
var MT_PRESETS = ["fadeIn", "fadeOut", "slideUp", "slideDown", "slideLeft", "slideRight", "scaleIn", "pop", "spin", "pulse"];

// ---------- styles ----------
function mtFindStyle(ref) {
  var styles = figma.motion.figmaAnimationStyles();
  var want = String(ref).toLowerCase().replace(/[\s_-]+/g, "");
  for (var i = 0; i < styles.length; i++) {
    var s = styles[i];
    var short = String(s.name).split(".").pop().replace(/[\s_-]+/g, "").toLowerCase();
    if (s.styleId.toLowerCase() === want || short === want) return s;
  }
  throw new Error("No animation style \"" + ref + "\". Styles: " + styles.map(function (s) { return s.styleId; }).join(", "));
}

// ---------- tools ----------
function mtSummary(node) {
  var tracks = node.manualKeyframeTracks || {};
  var fields = [];
  for (var k in tracks) {
    if (k === "fills" || k === "strokes") { for (var i in tracks[k]) fields.push(k + "." + i); }
    else if (k === "effects") { for (var j in tracks[k]) for (var f in tracks[k][j]) fields.push("effects." + j + "." + f); }
    else fields.push(k);
  }
  var styles = (node.animationStyles || []).map(mtReadStyle);
  return { fields: fields, styles: styles };
}

// manualKeyframeTracks and animationStyles are read-only, so every change goes through the node methods.
function mtKeyframeField(f) {
  if (f.kind === "property") return { type: "PROPERTY", name: f.name };
  if (f.kind === "effect") return { type: "INDEXED_ITEM", collection: "effects", index: f.index, field: f.field };
  return { type: "INDEXED_ITEM", collection: f.collection, index: f.index };
}
function mtRemoveTrack(node, name) { node.removeManualKeyframeTrack(mtKeyframeField(mtField(name))); }
function mtRemoveStyles(node) { (node.animationStyles || []).forEach(function (s) { node.removeAnimationStyle(s.id); }); }
function mtClear(node) {
  mtSummary(node).fields.forEach(function (name) { mtRemoveTrack(node, name); });
  mtRemoveStyles(node);
}


// ---------- reading tracks back ----------
function mtR(n) { return Math.round(n * 1000) / 1000; }
function mtHex(c) {
  var h = "#" + [c.r, c.g, c.b].map(function (v) { return Math.round(v * 255).toString(16).padStart(2, "0"); }).join("").toUpperCase();
  return c.a !== undefined && c.a < 1 ? h + Math.round(c.a * 255).toString(16).padStart(2, "0").toUpperCase() : h;
}
function mtReadValue(v) {
  if (!v) return v;
  if (v.type === "FLOAT") return mtR(v.value);
  if (v.type === "COLOR") return mtHex(v.value);
  if (v.type === "VECTOR") return { x: mtR(v.value.x), y: mtR(v.value.y) };
  if (v.type === "BOOL") return v.value;
  return v;
}
function mtReadEase(e) {
  if (!e) return undefined;
  if (e.type === "CUSTOM_SPRING" && e.easingFunctionSpring) return "spring:" + mtR(e.easingFunctionSpring.bounce);
  if (e.type === "CUSTOM_CUBIC_BEZIER" && e.easingFunctionCubicBezier) { var b = e.easingFunctionCubicBezier; return { bezier: [b.x1, b.y1, b.x2, b.y2] }; }
  return e.type;
}
function mtReadable(binding) {
  return (binding.keyframes || []).map(function (k, i) {
    var o = { t: mtR(k.timelinePosition), v: mtReadValue(k.value) };
    // The first keyframe's easing is never used (nothing comes before it), so leave it out
    var e = i === 0 ? null : mtReadEase(k.easing);
    if (e && e !== "LINEAR") o.ease = e;
    return o;
  });
}
function mtBinding(node, f) {
  var all = node.manualKeyframeTracks || {};
  if (f.kind === "property") return all[f.name] || null;
  if (f.kind === "effect") return (all.effects && all.effects[f.index] && all.effects[f.index][f.field]) || null;
  return (all[f.collection] && all[f.collection][f.index]) || null;
}
// Applied styles carry delay/duration inside props too, and those win over timelineOffset/duration.
// Drop them when reusing props so the top-level values apply.
function mtBaseProps(props) { var o = Object.assign({}, props || {}); delete o.delay; delete o.duration; return o; }
function mtStyleShort(s) { return String(s.name || "").split(".").pop(); }
function mtReadStyle(s) {
  var o = { id: s.id, style: mtStyleShort(s), type: s.type };
  if (s.duration !== undefined) o.duration = mtR(s.duration);
  if (s.timelineOffset !== undefined) o.delay = mtR(s.timelineOffset);
  return o;
}
function mtTimelineEnd(node, end) {
  try {
    var t = (node.timelines || [])[0];
    if (t && end > t.duration) { node.setTimelineDuration(t.id, Math.ceil(end * 10) / 10); }
    t = (node.timelines || [])[0];
    return t ? { id: t.id, duration: mtR(t.duration) } : null;
  } catch (e) { return null; }
}
function mtStyleDefFor(applied) {
  var short = mtStyleShort(applied).replace(/[\s_-]+/g, "").toLowerCase();
  var styles = figma.motion.figmaAnimationStyles();
  for (var i = 0; i < styles.length; i++) {
    if (mtStyleShort(styles[i]).replace(/[\s_-]+/g, "").toLowerCase() === short || styles[i].styleId.toLowerCase() === short) return styles[i];
  }
  return null;
}

// ---------- editing keyframes in place ----------
function mtAt(kfs, at, what) {
  if (at && typeof at === "object" && at.index !== undefined) {
    var i = at.index < 0 ? kfs.length + at.index : at.index;
    if (!kfs[i]) throw new Error(what + ": no keyframe #" + at.index);
    return i;
  }
  for (var j = 0; j < kfs.length; j++) if (Math.abs(kfs[j].timelinePosition - at) < 0.002) return j;
  throw new Error(what + ": no keyframe at " + at + "s. Keyframes are at " + kfs.map(function (k) { return mtR(k.timelinePosition) + "s"; }).join(", "));
}

async function editKeyframes(p) {
  mtRequire();
  var out = [];
  var edits = p.edits || [];
  if (!edits.length) throw new Error("edit_keyframes needs edits: [{nodeId, field, add|remove|move|set|ease|shift|scale}]");
  for (var i = 0; i < edits.length; i++) {
    var ed = edits[i];
    var node = await mtNode(ed.nodeId);
    var f = mtField(ed.field);
    var binding = mtBinding(node, f);
    if (!binding && !ed.add) throw new Error(node.name + " has no " + ed.field + " keyframes yet. Use add (or animate) to create them.");
    var kfs = binding ? binding.keyframes.map(function (k) { return { id: k.id, timelinePosition: k.timelinePosition, easing: k.easing, value: k.value }; }) : [];
    var what = node.name + " " + ed.field;
    // remove → move → set → ease → shift → scale → add
    if (ed.remove) {
      var idx = ed.remove.map(function (at) { return mtAt(kfs, at, what); }).sort(function (a, b) { return b - a; });
      idx.forEach(function (k) { kfs.splice(k, 1); });
    }
    (ed.move || []).forEach(function (m) { kfs[mtAt(kfs, m.at, what)].timelinePosition = mtR(m.to); });
    (ed.set || []).forEach(function (m) { kfs[mtAt(kfs, m.at, what)].value = mtValue(m.v !== undefined ? m.v : m.value); });
    (ed.ease || []).forEach(function (m) { kfs[mtAt(kfs, m.at, what)].easing = mtEase(m.ease); });
    if (ed.shift) kfs.forEach(function (k) { k.timelinePosition = mtR(Math.max(0, k.timelinePosition + ed.shift)); });
    if (ed.scale) {
      var t0 = kfs.length ? Math.min.apply(null, kfs.map(function (k) { return k.timelinePosition; })) : 0;
      kfs.forEach(function (k) { k.timelinePosition = mtR(t0 + (k.timelinePosition - t0) * ed.scale); });
    }
    (ed.add || []).forEach(function (a) {
      var kf = mtKeyframes([a], 0)[0];
      for (var j = 0; j < kfs.length; j++) if (Math.abs(kfs[j].timelinePosition - kf.timelinePosition) < 0.002) { kf.id = kfs[j].id; kfs.splice(j, 1); break; }
      kfs.push(kf);
    });
    kfs.sort(function (a, b) { return a.timelinePosition - b.timelinePosition; });
    var seen = {};
    kfs.forEach(function (k) { var key = k.timelinePosition.toFixed(3); if (seen[key]) throw new Error(what + ": two keyframes at " + key + "s"); seen[key] = 1; });
    var entry = { id: node.id, name: node.name, field: ed.field };
    if (!kfs.length) {
      node.removeManualKeyframeTrack(mtKeyframeField(f));
      entry.removedTrack = true;
    } else {
      var track = { keyframes: kfs.map(function (k) { var o = { timelinePosition: k.timelinePosition, value: k.value }; if (k.id) o.id = k.id; if (k.easing) o.easing = k.easing; return o; }) };
      if (binding) { track.id = binding.id; if (binding.baseValue) track.baseValue = binding.baseValue; }
      node.applyManualKeyframeTrack(mtKeyframeField(f), track);
      entry.keyframes = mtReadable(mtBinding(node, f));
      if (p.extendTimeline !== false) entry.timeline = mtTimelineEnd(node, kfs[kfs.length - 1].timelinePosition);
    }
    out.push(entry);
  }
  return out;
}

// ---------- copying motion between layers ----------
async function copyMotion(p) {
  mtRequire();
  var src = await mtNode(p.sourceId);
  var fields = p.fields || mtSummary(src).fields;
  var stagger = p.stagger || 0, base = p.delay || 0, out = [], warnings = [];
  for (var i = 0; i < (p.targetIds || []).length; i++) {
    var node = await mtNode(p.targetIds[i]);
    if (node.parent && node.parent.type === "PAGE") throw new Error(node.name + " is a top-level frame; copy motion onto the layers inside it.");
    var off = base + i * stagger, end = 0, copied = [], styles = [];
    if (p.replace) mtClear(node);
    fields.forEach(function (name) {
      var f = mtField(name), b = mtBinding(src, f);
      if (!b) { warnings.push(src.name + " has no " + name + " track"); return; }
      try {
        var kfs = b.keyframes.map(function (k) { var o = { timelinePosition: mtR(Math.max(0, k.timelinePosition + off)), value: k.value }; if (k.easing) o.easing = k.easing; return o; });
        if (f.kind === "paint") {
          var pt = node[f.collection];
          if (!pt || pt === figma.mixed || !pt[f.index] || pt[f.index].type !== "SOLID") throw new Error("needs a solid " + f.collection + "[" + f.index + "]");
        }
        if (f.kind === "effect" && (!node.effects || !node.effects[f.index])) throw new Error("needs effects[" + f.index + "]");
        node.applyManualKeyframeTrack(mtKeyframeField(f), { keyframes: kfs });
        copied.push(name);
        kfs.forEach(function (k) { if (k.timelinePosition > end) end = k.timelinePosition; });
      } catch (e) { warnings.push(node.name + " " + name + ": " + ((e && e.message) || e)); }
    });
    if (p.styles !== false) {
      (src.animationStyles || []).forEach(function (s) {
        var def = s.type === "FIGMA" ? mtStyleDefFor(s) : null;
        if (!def) { warnings.push(src.name + ": style " + mtStyleShort(s) + " can't be copied (custom styles aren't supported yet)"); return; }
        var cfg = { timelineOffset: mtR((s.timelineOffset || 0) + off), props: mtBaseProps(s.props) };
        if (s.duration !== undefined) cfg.duration = s.duration;
        try {
          styles.push(node.applyAnimationStyle(def.styleId, cfg));
          var e2 = cfg.timelineOffset + (cfg.duration || 0);
          if (e2 > end) end = e2;
        } catch (e) { warnings.push(node.name + " style " + def.styleId + ": " + ((e && e.message) || e)); }
      });
    }
    out.push({ id: node.id, name: node.name, tracks: copied, styles: styles, offset: mtR(off), timeline: p.extendTimeline === false ? undefined : mtTimelineEnd(node, end) });
  }
  var res = { copied: out };
  if (warnings.length) res.warnings = warnings;
  return res;
}

// ---------- editing an applied animation style ----------
async function editMotionStyle(p) {
  mtRequire();
  var node = await mtNode(p.nodeId);
  var list = node.animationStyles || [];
  var cur = null;
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (s.id === p.id || (p.style && mtStyleShort(s).replace(/[\s_-]+/g, "").toLowerCase() === String(p.style).replace(/[\s_-]+/g, "").toLowerCase())) { cur = s; break; }
  }
  if (!cur) throw new Error(node.name + " has no such animation style. Applied: " + list.map(function (s) { return s.id + " (" + mtStyleShort(s) + ")"; }).join(", "));
  if (cur.type !== "FIGMA") throw new Error("Only Figma's built-in styles can be edited here");
  var def = mtStyleDefFor(cur);
  if (!def) throw new Error("Can't find the definition for " + mtStyleShort(cur));
  var cfg = {
    duration: p.duration !== undefined ? p.duration : cur.duration,
    timelineOffset: p.delay !== undefined ? p.delay : Math.max(0, (cur.timelineOffset || 0) + (p.shift || 0)),
    props: Object.assign(mtBaseProps(cur.props), mtProps(p.props) || {}),
  };
  node.removeAnimationStyle(cur.id);
  var id = node.applyAnimationStyle(def.styleId, cfg);
  return { id: node.id, name: node.name, style: id, settings: mtReadStyle((node.animationStyles || []).filter(function (s) { return s.id === id; })[0] || { id: id }), timeline: mtTimelineEnd(node, cfg.timelineOffset + (cfg.duration || 0)) };
}

async function setTimeline(p) {
  mtRequire();
  var node = await mtNode(p.nodeId);
  var t = (node.timelines || [])[0];
  if (!t) throw new Error(node.name + " isn't inside a frame with a timeline");
  if (!(p.duration > 0)) throw new Error("duration must be more than 0 seconds");
  node.setTimelineDuration(t.id, p.duration);
  return { timeline: { id: t.id, duration: mtR(node.timelines[0].duration) } };
}

async function motionContext(p) {
  mtRequire();
  var roots = p.nodeId ? [await figma.getNodeByIdAsync(p.nodeId)] : figma.currentPage.selection.slice();
  if (!roots.length || !roots[0]) throw new Error(p.nodeId ? "Node not found: " + p.nodeId : "Pass nodeId, or select a layer first");
  var detail = !!p.keyframes, max = p.limit || 200, animated = [], timelines = {};
  var stack = roots.slice();
  while (stack.length && animated.length < max) {
    var n = stack.shift();
    if ("timelines" in n) { try { (n.timelines || []).forEach(function (t) { timelines[t.id] = t.duration; }); } catch (e) {} }
    if ("manualKeyframeTracks" in n) {
      var s = mtSummary(n);
      if (s.fields.length || s.styles.length) {
        var entry = { id: n.id, name: n.name, type: n.type, tracks: s.fields, styles: s.styles };
        if (detail) {
          entry.keyframes = {};
          s.fields.forEach(function (name) { var b = mtBinding(n, mtField(name)); if (b) entry.keyframes[name] = mtReadable(b); });
          entry.styles = (n.animationStyles || []).map(function (st) { var o = mtReadStyle(st); o.props = st.props; return o; });
        }
        animated.push(entry);
      }
    }
    if ("children" in n) for (var i = 0; i < n.children.length; i++) stack.push(n.children[i]);
  }
  var out = {
    timelines: Object.keys(timelines).map(function (id) { return { id: id, duration: timelines[id] }; }),
    animated: animated,
    playhead: figma.motion.playheadPosition === undefined ? null : figma.motion.playheadPosition,
  };
  if (p.styles) {
    out.availableStyles = figma.motion.figmaAnimationStyles().map(function (s) { return { styleId: s.styleId, props: s.props }; });
  }
  return out;
}

async function animate(p) {
  mtRequire();
  var items = p.items || [];
  if (!items.length) throw new Error("animate needs items: [{nodeId, preset | tracks | style}]");
  var stagger = p.stagger || 0, results = [], ends = {}, warnings = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var node = await mtNode(it.nodeId);
    if (node.parent && node.parent.type === "PAGE") {
      throw new Error(node.name + " is a top-level frame. Its timeline belongs to it, so animate the layers inside it instead.");
    }
    var delay = (it.delay || 0) + i * stagger;
    var duration = it.duration || p.duration || 0.5;
    if (it.replace) mtClear(node);
    var tracks = {};
    if (it.preset) Object.assign(tracks, mtPreset(it.preset, node, { duration: duration, distance: it.distance || p.distance || 24, ease: it.ease || p.ease }));
    if (it.tracks) Object.assign(tracks, it.tracks);
    var end = 0, written = [];
    for (var field in tracks) {
      var kfs = mtKeyframes(tracks[field], delay);
      mtWriteTrack(node, field, kfs);
      written.push(field);
      kfs.forEach(function (k) { if (k.timelinePosition > end) end = k.timelinePosition; });
    }
    var applied = [];
    var styleList = it.style ? (Array.isArray(it.style) ? it.style : [it.style]) : [];
    for (var s = 0; s < styleList.length; s++) {
      var st = typeof styleList[s] === "string" ? { name: styleList[s] } : styleList[s];
      var def = mtFindStyle(st.name || st.styleId);
      var sd = st.duration || duration, so = (st.delay || 0) + delay;
      var id = node.applyAnimationStyle(def.styleId, { duration: sd, timelineOffset: so, props: mtProps(st.props) || {} });
      applied.push({ id: id, styleId: def.styleId });
      if (so + sd > end) end = so + sd;
    }
    if (!written.length && !applied.length) warnings.push(node.name + ": nothing to animate (give preset, tracks or style)");
    try {
      (node.timelines || []).forEach(function (t) {
        if (!ends[t.id] || ends[t.id].end < end) ends[t.id] = { node: node, end: end, duration: t.duration };
      });
    } catch (e) {}
    results.push({ id: node.id, name: node.name, tracks: written, styles: applied, start: delay, end: Math.round(end * 1000) / 1000 });
  }
  var timelines = [];
  for (var tid in ends) {
    var e = ends[tid];
    if (p.extendTimeline !== false && e.end > e.duration) { e.node.setTimelineDuration(tid, Math.ceil(e.end * 10) / 10); }
    timelines.push({ id: tid, duration: (e.node.timelines.filter(function (t) { return t.id === tid; })[0] || {}).duration });
  }
  var out = { animated: results, timelines: timelines };
  if (warnings.length) out.warnings = warnings;
  return out;
}

async function removeMotion(p) {
  mtRequire();
  var out = [];
  for (var i = 0; i < (p.ids || []).length; i++) {
    var node = await mtNode(p.ids[i]);
    var removed = [];
    if (!p.tracks && !p.styles) {
      mtClear(node);
      removed.push("all");
    } else {
      (p.tracks || []).forEach(function (name) { mtRemoveTrack(node, name); removed.push(name); });
      if (p.styles === true) { mtRemoveStyles(node); removed.push("styles"); }
      else (p.styles || []).forEach(function (sid) { node.removeAnimationStyle(sid); removed.push(sid); });
    }
    out.push({ id: node.id, name: node.name, removed: removed, left: mtSummary(node) });
  }
  return out;
}


// ===== code-runner.js =====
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




// ===== library.js =====
// ---------- Library catalog ----------
// Run in a LIBRARY file: collects keys of every component, component set, style and variable.
async function catalogLibrary(params) {
  await figma.loadAllPagesAsync();
  const components = [];
  for (const page of figma.root.children) {
    const nodes = page.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] });
    for (const n of nodes) {
      if (n.type === "COMPONENT" && n.parent && n.parent.type === "COMPONENT_SET") continue; // variants listed under their set
      const item = {
        kind: n.type === "COMPONENT_SET" ? "componentSet" : "component",
        key: n.key, name: n.name, page: page.name,
        description: n.description || "",
        width: Math.round(n.width), height: Math.round(n.height),
      };
      if (n.type === "COMPONENT_SET") {
        try {
          const defs = n.componentPropertyDefinitions;
          item.properties = {};
          for (const k in defs) item.properties[k] = defs[k].type === "VARIANT" ? defs[k].variantOptions : defs[k].type;
        } catch (e) {}
        item.variants = n.children.filter(c => c.type === "COMPONENT").slice(0, 200).map(c => ({ key: c.key, name: c.name }));
      }
      components.push(item);
    }
  }
  const styles = [];
  const groups = [
    ["paint", await figma.getLocalPaintStylesAsync()],
    ["text", await figma.getLocalTextStylesAsync()],
    ["effect", await figma.getLocalEffectStylesAsync()],
    ["grid", await figma.getLocalGridStylesAsync()],
  ];
  for (const [kind, list] of groups) {
    for (const st of list) {
      const item = { kind, key: st.key, name: st.name, description: st.description || "" };
      if (kind === "text") { item.fontName = st.fontName; item.fontSize = st.fontSize; }
      if (kind === "paint" && st.paints && st.paints[0] && st.paints[0].type === "SOLID") {
        const c = st.paints[0].color;
        item.hex = "#" + [c.r, c.g, c.b].map(v => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
      }
      styles.push(item);
    }
  }
  const variables = [];
  try {
    const cols = await figma.variables.getLocalVariableCollectionsAsync();
    for (const col of cols) {
      for (const id of col.variableIds) {
        const v = await figma.variables.getVariableByIdAsync(id);
        if (v) variables.push({ key: v.key, name: v.name, collection: col.name, type: v.resolvedType });
      }
    }
  } catch (e) {}
  return { library: figma.root.name, fileKey: figma.fileKey || null, catalogedAt: new Date().toISOString(), components, styles, variables };
}

// Insert an instance of a library component (or a variant of a component set) by key
async function insertLibraryComponent(params) {
  try { return await insertLibraryComponentInner(params); }
  catch (e) {
    var m = (e && e.message) || String(e);
    if (/import/i.test(m)) m += ". The component has to be in a published library that's enabled in this file (Assets → Libraries). Publishing needs a paid Figma plan; local components work with create_instance instead.";
    throw new Error(m);
  }
}

async function insertLibraryComponentInner(params) {
  const { key, kind, variant, parentId, x, y, name } = params || {};
  if (!key) throw new Error("Missing key");
  let comp;
  if (kind === "componentSet") {
    const set = await figma.importComponentSetByKeyAsync(key);
    comp = set.defaultVariant;
    if (variant && typeof variant === "object") {
      const want = Object.entries(variant);
      const hit = set.children.find(c => c.type === "COMPONENT" && want.every(([k, v]) => (c.variantProperties || {})[k] === v));
      if (!hit) throw new Error("No variant matches " + JSON.stringify(variant) + ". Options: " + set.children.slice(0, 30).map(c => c.name).join(" | "));
      comp = hit;
    }
  } else {
    comp = await figma.importComponentByKeyAsync(key);
  }
  const inst = comp.createInstance();
  if (parentId) {
    const parent = await figma.getNodeByIdAsync(parentId);
    if (!parent || !("appendChild" in parent)) throw new Error("Parent not found or can't hold children: " + parentId);
    parent.appendChild(inst);
  } else {
    figma.currentPage.appendChild(inst);
  }
  if (typeof x === "number") inst.x = x;
  if (typeof y === "number") inst.y = y;
  if (name) inst.name = name;
  return { id: inst.id, name: inst.name, componentName: comp.name, width: inst.width, height: inst.height };
}

// Import a library style by key and apply it to a node
async function applyLibraryStyle(params) {
  const { key, nodeId, target } = params || {};
  let style;
  try { style = await figma.importStyleByKeyAsync(key); }
  catch (e) {
    throw new Error(((e && e.message) || String(e)) + ". The style has to be in a published library that's enabled in this file (Assets → Libraries). Publishing needs a paid Figma plan; local styles work with apply_style instead.");
  }
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node) throw new Error("Node not found: " + nodeId);
  const t = target || (style.type === "TEXT" ? "text" : style.type === "EFFECT" ? "effect" : style.type === "GRID" ? "grid" : "fill");
  if (t === "fill") await node.setFillStyleIdAsync(style.id);
  else if (t === "stroke") await node.setStrokeStyleIdAsync(style.id);
  else if (t === "text") await node.setTextStyleIdAsync(style.id);
  else if (t === "effect") await node.setEffectStyleIdAsync(style.id);
  else if (t === "grid") await node.setGridStyleIdAsync(style.id);
  return { nodeId, style: style.name, applied: t };
}

// Live list of variables from libraries enabled in the current file (no catalog needed)
async function listEnabledLibraryVariables() {
  const out = [];
  const cols = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync();
  for (const col of cols) {
    const vars = await figma.teamLibrary.getVariablesInLibraryCollectionAsync(col.key);
    for (const v of vars) out.push({ library: col.libraryName, collection: col.name, name: v.name, key: v.key, type: v.resolvedType });
  }
  return { count: out.length, variables: out };
}

