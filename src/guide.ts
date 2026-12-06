// Short, tested guidance served by the `guide` tool. Keep each topic practical.

export const GUIDE: Record<string, string> = {
  overview: `# Frame Bridge: how to work
- Read first: get_document (pages + top layers), get_selection, find_nodes. Look with export_image.
- Build big things in ONE call: build_tree (or build_from_file for specs on disk). Edit with update_node / update_nodes.
- Anything else: execute_code with the Plugin API. Read guide("plugin_api") first.
- Check your work: export_image the result, and read warnings/missingFonts in replies.
- Several files: list_files, use_file. Clicking into a plugin window makes that file active.
Extra tools (groups edit, components, styles, organise, figjam, motion, library) are reached through tools: tools({describe:"figjam"}) shows arguments, tools({call:"figjam_board", args:{...}}) runs one.
Topics: build_tree, auto_layout, text, components, styles, plugin_api, figjam, design_to_code, prototype.`,

  build_tree: `# build_tree
Node types: FRAME, RECT, ELLIPSE, LINE, TEXT, SVG, CLONE, SECTION (+ STICKY/SHAPE in FigJam).
SVG (and create_svg) use Figma's SVG importer, which turns every shape into a vector. For icons, logos and paths only. Build rectangles, ellipses and frames with build_tree, which makes real shapes.
Common: name, x, y, width, height, rotation (degrees, counter-clockwise), opacity, visible, locked, blendMode,
fills/strokes [paint], strokeWeight, strokeSides [t,r,b,l], strokeAlign INSIDE|OUTSIDE|CENTER, dashPattern [dash,gap],
cornerRadius or radii [tl,tr,br,bl], clipsContent, effects [{type: DROP_SHADOW|INNER_SHADOW|LAYER_BLUR|BACKGROUND_BLUR, radius, color, offset:[x,y], spread}].
Paints: {type:"SOLID", color:"#RRGGBB" or "#RRGGBBAA"}, {type:"GRADIENT_LINEAR", stops:[{position:0,color:"#.."}], transform:[[a,b,c],[d,e,f]]},
{type:"IMAGE", image:"<key in images>", scaleMode: FILL|FIT|CROP|TILE}.
TEXT: characters, fontFamily, fontWeight 100-900, italic, fontSize, lineHeight (px), letterSpacing (px), textAlign LEFT|CENTER|RIGHT|JUSTIFIED,
textCase, width (fixed width wraps), ranges [{start,end,fontWeight,fontSize,fills,letterSpacing}] for mixed styles.
lines ["..",".."] forces exact line breaks; singleLine: true makes auto-width text anchored by textAlign within x/width.
minWidth/maxWidth/minHeight/maxHeight, counterGap, padding n|[v,h]|[t,r,b,l], align start|center|end|between, crossAlign start|center|end|baseline.
CLONE: sourceId of an existing layer (full quality), recolor "#hex" (vectors), fit "contain"|"cover" (+ focus [x,y] 0-1).
Children of a FRAME are positioned relative to it. Positions are ignored inside auto layout unless absolute: true.
Example:
{"type":"FRAME","name":"Card","width":360,"height":10,"fills":[{"type":"SOLID","color":"#FFFFFF"}],"cornerRadius":16,
 "layout":{"mode":"column","gap":12,"padding":24},"sizing":{"w":"fixed","h":"hug"},
 "children":[{"type":"TEXT","characters":"Northwind","fontFamily":"Plus Jakarta Sans","fontWeight":700,"fontSize":32,"sizing":{"w":"fill"}},
             {"type":"TEXT","characters":"Coffee for slow mornings.","fontSize":16,"fills":[{"type":"SOLID","color":"#555555"}],"sizing":{"w":"fill"}}]}
The reply lists missingFonts (they fall back to Inter) and warnings. Fix those before moving on.`,

  auto_layout: `# Auto layout
Container (FRAME): layout {mode: row|column|none, gap, counterGap (wrap rows), wrap, padding: n | [v,h] | [t,r,b,l], align: start|center|end|between, crossAlign: start|center|end|baseline}.
Child: sizing {w,h: fixed|hug|fill} or "fill"/"hug"; absolute: true to pin with x/y; minWidth/maxWidth/minHeight/maxHeight.
Rules (Figma's): fill needs an auto layout parent; hug needs auto layout on the frame itself (or text); text set to fill wraps.
Recipes:
- Page column: {mode:"column", gap:64, padding:[96,120]}, sizing {w:"fixed", h:"hug"}, children sizing {w:"fill"}.
- Button: {mode:"row", gap:8, padding:[12,20], align:"center", crossAlign:"center"}, sizing "hug".
- Navbar: {mode:"row", align:"between", crossAlign:"center", padding:[20,40]} with a fixed width.
- Tag cloud: {mode:"row", wrap:true, gap:8, counterGap:8}, sizing {w:"fill", h:"hug"}.
Existing layers: auto_layout(ids) works like Shift+A and keeps order and spacing. update_node {layout:{...}} to change it.`,

  text: `# Text and fonts
- Fonts must be installed for the user. list_fonts("jakarta") shows exact family and style names.
- build_tree / update_node load fonts for you. In execute_code, always await figma.loadFontAsync(font) for every font in the text before changing characters or styles. For mixed text use getRangeAllFontNames(0, len).
- fontWeight maps to style names (700 → Bold, 600 → SemiBold). If a family names styles differently, pass fontStyle exactly.
- Keep text live: never flatten or outline text.
- replace_text keeps mixed styling. Use dryRun first on big pages.`,

  components: `# Components
Local: list_components → create_instance (componentId or name, variant {"Size":"Large"}, properties {"Label":"Buy"}).
create_components(ids, combineAsVariants) makes components or a variant set. Name layers "Prop=Value, Prop2=Value" first.
set_instance_props on many instances (names without the #id suffix), swapTo another component.
copy_overrides(sourceId, targetIds) copies properties and layer overrides (text, fills, visibility…).
Libraries: catalog_library (run in the library file) → search_library → insert_library_component / apply_library_style.
The library must be published and enabled in the target file.`,

  styles: `# Styles and variables
list_styles, create_style (paint/text/effect), apply_style (by id or exact name).
list_variables shows collections, modes and values. create_variables({collection, modes:["Light","Dark"], variables:[{name:"color/brand", type:"COLOR", values:{Light:"#FF8A00", Dark:"#FFB04D"}}]}).
Use "→ color/brand" as a value to alias another variable.
bind_variable(variable, nodeIds, field): fill / stroke for colours; itemSpacing, paddingLeft…, cornerRadius, width, height, opacity, fontSize for numbers.`,

  plugin_api: `# execute_code: Plugin API rules
The code is an async function body. You have figma, console.log/log and params. Return a value to get it back.
This plugin uses dynamic page loading, so use the Async APIs:
- figma.getNodeByIdAsync(id), not getNodeById
- await instance.getMainComponentAsync(), not .mainComponent
- figma.getStyleByIdAsync, getLocalPaintStylesAsync / Text / Effect / Grid
- figma.variables.getVariableByIdAsync, getLocalVariablesAsync, getLocalVariableCollectionsAsync
- await figma.setCurrentPageAsync(page), not figma.currentPage = page
- Before searching other pages: await figma.loadAllPagesAsync() (or page.loadAsync())
Other rules:
- Load fonts before any text edit (see guide("text")).
- Colours are 0-1 floats: {r:1, g:0.54, b:0}. fills/strokes/effects arrays are read-only: copy, change, reassign.
- Don't call figma.closePlugin or touch figma.ui: that breaks the link (the tool blocks it).
- Return small results: ids and names, not whole nodes. Layers in results come back as {id,name,type,x,y,width,height}.
- Long loops: work in batches and return counts.
Snippet: const n = await figma.getNodeByIdAsync(params.id); const f = JSON.parse(JSON.stringify(n.fills)); f[0].color = {r:0,g:0,b:0}; n.fills = f; return n;`,

  figjam: `# FigJam
figjam_board (via tools({call:"figjam_board", args})) builds stickies, shapes with text, text and sections, plus connectors, in one call. Only in FigJam files.
items: [{ref:"a", type:"sticky", text:"Idea", color:"yellow"}, {ref:"db", type:"shape", shape:"ENG_DATABASE", text:"Orders"}]
connections: [{from:"a", to:"db", label:"writes", line:"elbowed"}]. Items without x/y are laid out in a grid (columns, gap, cell).
Sticky colours: gray, yellow, orange, red, pink, violet, blue, teal, green, white, black (or hex).`,

  design_to_code: `# Design to code
1. design_context(nodeId) → screenshot + tree with Figma's Dev Mode CSS per layer, auto layout, text segments, style and variable names, component names, image fills, vectors.
2. Map variables and styles to the project's tokens. Use auto layout data for flex (row/column, gap, padding, align).
3. export_assets(folder, items) saves image fills (original quality, by imageHash) and vectors (SVG) or layers (PNG).
4. Treat the CSS as a reference: rebuild with the project's components and units, not absolute positions.
For Framer: map auto layout stacks to Stacks, text styles to Framer text styles, variables to Framer tokens.`,

  motion: `# Motion (Figma Motion timelines)
Tools (group "motion"): motion_context, animate, edit_keyframes, copy_motion, edit_motion_style, set_timeline, remove_motion. Needs Figma Motion on the account (Plugin API beta).
- Animate layers INSIDE a top-level frame; the frame owns the timeline. animate extends its duration to fit.
- Build and animate together: give any layer below the top frame a motion prop in build_tree, e.g. {type:"TEXT", …, motion:{preset:"slideUp", delay:0.2}}; build_tree's motionStagger spaces them out.
- Or one call choreographs an existing screen: animate({stagger:0.08, items:[{nodeId:title, preset:"slideUp"}, {nodeId:body, preset:"fadeIn"}, {nodeId:cta, preset:"pop", delay:0.2}]}).
- Custom tracks: {nodeId, tracks:{TRANSLATION_Y:[{t:0, v:40}, {t:0.6, v:0, ease:"EASE_OUT"}], OPACITY:[{t:0, v:0}, {t:0.4, v:1}]}}. Times are seconds from the item's start (delay + stagger).
- Transform fields add to the resting state: TRANSLATION 0 = in place, SCALE 1 = normal size, ROTATION degrees (negative = clockwise). OPACITY, WIDTH, CORNER_RADIUS etc. replace the value.
- Colours: tracks:{"fills.0":[{t:0, v:"#C8743A"}, {t:1, v:"#2A1A12"}]} (solid paints only). Effects: "effects.0.RADIUS".
- The first keyframe holds back to 0s and the last holds to the end, so no padding keyframes are needed.
- Easing is how the move INTO a keyframe feels: EASE_OUT for entrances, EASE_IN for exits, "spring:0.3" for bounce, HOLD to jump.
- Text reveals: style:{name:"TextStagger", props:{textDelayGrouping:"WORD", opacityEnabled:true}} on a text layer keeps the text editable.
- animate writes whole tracks (it replaces that field's track); replace:true clears the layer first. To tweak, use edit_keyframes:
  edit_keyframes({edits:[{nodeId, field:"TRANSLATION_Y", move:[{at:0.6, to:0.9}], ease:[{at:0.9, ease:"spring:0.4"}], add:[{t:1.2, v:-8}]}]}). Find times with motion_context({keyframes:true}).
- Same motion on many layers: animate one, then copy_motion({sourceId, targetIds, stagger:0.08}).
- Retime a style (e.g. TextStagger): edit_motion_style({nodeId, style:"TextStagger", duration:1.2, props:{textDelayGrouping:"LINE"}}). Timeline length: set_timeline.
- remove_motion takes motion off (all, some tracks, or styles).
- Keep UI motion subtle: 0.25–0.7s, stagger related items, EASE_OUT. export_image shows the resting state only; check with motion_context.`,

  prototype: `# Prototype
get_prototype lists links and flows. link_prototype adds links:
{fromId, toId, trigger: click|hover|press|drag|after_delay (delay s), navigation: navigate|overlay|swap|scroll_to, transition: instant|dissolve|smart_animate|push_left|slide_in_right|move_in_top…, duration (s), easing: ease_out|ease_in_out|linear|gentle|quick|bouncy}
Also {fromId, back:true} and {fromId, url}. flowStart {nodeId, name} adds a flow starting point.`,
};

export const TOPICS = Object.keys(GUIDE);

// ---------- pre-checks for execute_code ----------
type Check = { re: RegExp; msg: string; block: boolean };
const CHECKS: Check[] = [
  { re: /figma\.closePlugin\s*\(/, msg: "figma.closePlugin() would close the plugin and break the link", block: true },
  { re: /figma\.(ui\.|showUI\s*\()/, msg: "figma.ui / showUI is used by the bridge; changing it breaks the link", block: true },
  { re: /figma\.getNodeById\s*\(/, msg: "use await figma.getNodeByIdAsync(id)", block: true },
  { re: /\.mainComponent\b(?!\s*=)/, msg: "use await instance.getMainComponentAsync()", block: true },
  { re: /figma\.getStyleById\s*\(/, msg: "use await figma.getStyleByIdAsync(id)", block: true },
  { re: /figma\.getLocal(Paint|Text|Effect|Grid)Styles\s*\(/, msg: "use await figma.getLocal…StylesAsync()", block: true },
  { re: /figma\.variables\.(getVariableById|getLocalVariables|getLocalVariableCollections|getVariableCollectionById)\s*\(/, msg: "use the …Async variable APIs", block: true },
  { re: /figma\.currentPage\s*=(?!=)/, msg: "use await figma.setCurrentPageAsync(page)", block: true },
  { re: /\.characters\s*=(?!=)|\.(insertCharacters|deleteCharacters|setRange\w+)\s*\(/, msg: "text edit without figma.loadFontAsync: load every font in the text first", block: false },
];

export function precheck(code: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    new AsyncFunction("figma", "console", "log", "params", code); // compiles only, never runs here
  } catch (e) {
    errors.push(`Syntax error: ${e instanceof Error ? e.message : String(e)}`);
  }
  const stripped = code.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const c of CHECKS) {
    if (!c.re.test(stripped)) continue;
    if (!c.block && /loadFontAsync/.test(stripped)) continue;
    (c.block ? errors : warnings).push(c.msg);
  }
  return { errors, warnings };
}
