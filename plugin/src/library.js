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
