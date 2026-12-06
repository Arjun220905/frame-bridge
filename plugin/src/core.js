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
