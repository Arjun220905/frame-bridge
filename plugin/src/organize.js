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
