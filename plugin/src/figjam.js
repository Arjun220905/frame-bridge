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
