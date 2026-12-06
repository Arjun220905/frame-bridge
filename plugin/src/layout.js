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
