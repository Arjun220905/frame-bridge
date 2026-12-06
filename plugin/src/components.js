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
