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
