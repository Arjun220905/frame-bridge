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
    var all = Object.assign({}, node.manualKeyframeTracks || {});
    var group = Object.assign({}, all[f.collection] || {});
    group[f.index] = track;
    all[f.collection] = group;
    node.manualKeyframeTracks = all;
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
  var styles = (node.animationStyles || []).map(function (s) { return { id: s.id, styleId: s.styleId, duration: s.duration, timelineOffset: s.timelineOffset }; });
  return { fields: fields, styles: styles };
}

// Writing {} to manualKeyframeTracks doesn't drop property tracks, so remove each one.
function mtClear(node) {
  var fields = mtSummary(node).fields;
  for (var i = 0; i < fields.length; i++) {
    var f = mtField(fields[i]);
    if (f.kind === "property") node.removeManualKeyframeTrack({ type: "PROPERTY", name: f.name });
    else if (f.kind === "effect") node.removeManualKeyframeTrack({ type: "INDEXED_ITEM", collection: "effects", index: f.index, field: f.field });
  }
  var rest = Object.assign({}, node.manualKeyframeTracks || {});
  delete rest.fills; delete rest.strokes;
  node.manualKeyframeTracks = rest;
  node.animationStyles = [];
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
        if (detail) { entry.manualKeyframeTracks = n.manualKeyframeTracks; entry.animationStyles = n.animationStyles; }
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
      (p.tracks || []).forEach(function (name) {
        var f = mtField(name);
        if (f.kind === "property") node.removeManualKeyframeTrack({ type: "PROPERTY", name: f.name });
        else if (f.kind === "effect") node.removeManualKeyframeTrack({ type: "INDEXED_ITEM", collection: "effects", index: f.index, field: f.field });
        else {
          var all = Object.assign({}, node.manualKeyframeTracks || {});
          var group = Object.assign({}, all[f.collection] || {});
          delete group[f.index];
          all[f.collection] = group;
          node.manualKeyframeTracks = all;
        }
        removed.push(name);
      });
      if (p.styles === true) { node.animationStyles = []; removed.push("styles"); }
      else (p.styles || []).forEach(function (sid) { node.removeAnimationStyle(sid); removed.push(sid); });
    }
    out.push({ id: node.id, name: node.name, removed: removed, left: mtSummary(node) });
  }
  return out;
}
