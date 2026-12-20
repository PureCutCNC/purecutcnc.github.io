// Landing page copy, kept as data so cards are edited in one place.
// Card bodies are trusted, hand-written HTML (inline <code> and links only).

export interface Card {
	icon: string;
	title: string;
	html: string;
}

export const STRATEGIES: Card[] = [
	{
		icon: "🌀",
		title: "Helix & Ramp Entries",
		html: "Stop plunging straight down. Pocket, Surface Clean, and 3D Surface Rough can ease into each level along a helix or a zig-zag ramp, placed automatically where the tool actually fits and falling back safely when it doesn't. Entries start one clearance above the previous floor instead of from global safe Z, so deep pockets waste far less time in the air."
	},
	{
		icon: "🎯",
		title: "Seeded Circle Clearing",
		html: "Choose Offset, Parallel, or Seeded circles for pockets and 3D roughing. Seeded circles clear the largest open areas first, then hand off cleanly to offset rings — a fully covered path that is not tied to one arbitrary spiral centre."
	},
	{
		icon: "〰️",
		title: "Smoother Offset Links",
		html: "When offset rings can be joined safely, PureCutCNC uses a tangent arc-line-arc link instead of a sharp dogleg. Where that curve does not fit, it keeps the proven straight transition, so the toolpath stays predictable."
	},
	{
		icon: "📶",
		title: "Engagement-Aware Feeds",
		html: "Feed reduction can slow full-width slots or follow actual cutter engagement on the emitted path. The planner only lowers feed where the cutter is working harder, and the same scale appears in preview, simulation, export, and the setup booklet."
	},
	{
		icon: "🔄",
		title: "Trochoidal Roughing",
		html: "Rough an edge route with overlapping loops instead of one heavy full-width cut. Radial load and heat drop sharply, small cutters survive material that would otherwise snap them, and every span is entered with a helix — no fragment ever re-enters material with a vertical plunge."
	},
	{
		icon: "🪚",
		title: "Trochoidal Slotting",
		html: "Engrave gains a slot strategy that cuts a channel wider than the cutter — for T-track, inlay, dado, and wire routing. A live channel-width readout tells you exactly how wide the groove will be before you cut it."
	},
	{
		icon: "⭕",
		title: "Helical Boring",
		html: "Bore a hole larger than any drill you own. A flat endmill spirals down a centre-locked bore with no core left in the middle and a finishing revolution at the bottom. Unsupported tools fall back with a warning rather than doing something surprising."
	},
	{
		icon: "🦴",
		title: "Corner Relief",
		html: "Dogbone, T-bone, or T-bone on the longest edge — cut as its own stepped pass after the main path so square-cornered parts actually seat in a milled pocket. Excursions end where the cutter touches the corner, not where its centre reaches it, so they take the least material the geometry allows."
	},
	{
		icon: "✅",
		title: "G-code Controllers Accept",
		html: "Arc output is validated against the controller's own arithmetic on the formatted numbers actually written to the file, and exports are checked by feeding them to GRBL 1.1 and LinuxCNC's real parsers — not to a re-implementation of what those controllers are believed to do."
	}
];

export const FEATURES: Card[] = [
	{
		icon: "🔍",
		title: "Verify Before You Cut",
		html: "Check the G-code you are about to run against your model. Verify reads the exported program back and marks gouges, leftover material, missing cuts, and extra cuts right on the stock. Click a finding to go to it, and compare any two of the model, the generated toolpath, and the exported program."
	},
	{
		icon: "🪧",
		title: "Flat-Bottom V-Carve",
		html: "Cut raised or recessed lettering with a flat floor and sloped walls. An endmill clears the floor, then a V-bit finishes the walls, in one linked operation. You choose which walls to bevel."
	},
	{
		icon: "🥪",
		title: "Layers & Shaped Stock",
		html: "Make thick parts from thin boards: split the stock into layers, machine each one on both faces, and glue them up. Or start from a blank that isn't a plain block, such as an angled headstock, by drawing its outline and its side."
	},
	{
		icon: "🪵",
		title: "Rotary Machining",
		html: "Turn and carve bar stock on a rotary axis. Draw pockets, text, V-carving, and imported artwork on the unrolled <em>Around</em> sheet and they wrap onto a round bar or a turned section of a square blank. Canned Turn, Polygon / hex, Thread, and Flutes features describe the shape; Rotary rough and finish cut it along or around the bar, keep clear of other models, the chuck, and the tailstock, and keep A turning forward. Built-in rotary machines cover GRBL, grblHAL, Mach3, UCCNC, and LinuxCNC."
	},
	{
		icon: "🔃",
		title: "Top & Bottom Setups",
		html: "Machine both faces of a part. Draw on Top or Bottom, see the other side as reference, and give each face its own setup and program; construction features can reference geometry across faces."
	},
	{
		icon: "🔥",
		title: "Plasma Cutting",
		html: "Experimental. A Plasma project type for sheet cutting: through-cuts with kerf compensation, lead-ins and pierce points you can place, torch tools with cut and pierce settings, and plasma machine definitions."
	},
	{
		icon: "🧭",
		title: "Project Types",
		html: "Start a project as Milling / routing, Plasma, or Rotary. The type sets up the stock, machine, setups, and the operations that make sense for it."
	},
	{
		icon: "✏️",
		title: "Sketch Geometry",
		html: "Rectangles, circles, ellipses, polygons, splines, composite profiles, and text features — all editable directly on the canvas with snapping, measurements, and direct node editing."
	},
	{
		icon: "🔁",
		title: "Feature Distribution",
		html: "Turn selected sketch features into a deliberate grid, radial array, or path-following pattern. Keep or follow the source orientation, taper the scale, then create the result in one undoable step while every copy stays individually editable."
	},
	{
		icon: "📥",
		title: "SVG, DXF, 3D & Vectric Import",
		html: "Import 2D source geometry from SVG or DXF with Auto, Paths, and Solid-regions modes and nesting-aware Add/Subtract classification, or bring in 3D models from STL, OBJ, STEP, and Vectric .3dClip files. Import project opens Aspire, Vectric VCarve, and Cut2D projects, including their vectors, 3D reliefs, stock, and tabs. Multi-body meshes split into one feature per body automatically. Place a model from one panel: center, position, lift, rotate, align, or lay it flat. Find pockets and holes reads an imported model from the top and the underside and draws its vertical-walled pockets and holes as features, round ones as circles ready for Drill. Imported geometry can be transformed and machined like hand-drawn features."
	},
	{
		icon: "⚙️",
		title: "2.5D + 3D CAM",
		html: "Pocket, edge route inside/outside with optional rounded outside corners and corner relief, drill with V-bit countersinking, V-Carve offset, V-Carve medial, flat-bottom V-carve, surface clean, and engrave for 2.5D parts — plus 3D Surface rough, finish (parallel, waterline, or constant scallop), and cleanup for imported models. Rough and finish passes, helix and ramp entries, trochoidal roughing and slotting, helical boring, linked rest passes, tabs, clamps, and per-tool feeds and speeds throughout."
	},
	{
		icon: "🧊",
		title: "3D Preview & Export",
		html: "Live CSG evaluation builds a 3D solid from your feature tree. Inspect entry/exit points and toolpath direction before cutting, then export the assembled model as STL (binary or ASCII) with selectable curve quality."
	},
	{
		icon: "▶️",
		title: "GPU Simulation",
		html: "Replay toolpaths against stock in a fully GPU-rendered heightfield simulation, with smooth surface lighting on large stock and rotary bars. The cut state lives in a texture and is displaced in a vertex shader, with incremental per-frame updates — high-density grids (up to 1500 cells) stay interactive while you scrub. Play one operation with the earlier cuts already in the stock, and dock or center the draggable playback bar to keep stacked XYZ coordinates and the live feed percentage where you need them."
	},
	{
		icon: "💾",
		title: "G-code Export",
		html: "Export clean G-code for Grbl, GrblHAL, LinuxCNC, Mach3, and UCCNC, or native <code>.sbp</code> files for ShopBot (experimental). Rotary programs use inverse-time feed and A-axis motion. Post-processor support for custom machine configurations. Preview with syntax highlighting before you download — and arcs are validated against the controller's own arithmetic so a GRBL-family machine won't abort mid-job on an arc it can't accept."
	},
	{
		icon: "🔤",
		title: "Text as Features",
		html: "Text is an editable feature, not exploded letter geometry. Single-line text with skeleton and outline styles, built-in font selection, and full transform support."
	},
	{
		icon: "🗿",
		title: "3D Surface Operations",
		html: "Import an STL, OBJ, or STEP model and generate 3D rough, finish (parallel, waterline, or constant scallop), and targeted cleanup toolpaths directly from it. Roughing shares Offset, Seeded circle, and Parallel clearing with 2.5D pockets; overhang protection, region clipping, surrounding-feature avoidance, gouge protection, and adaptive waterline refinement keep every pass within its declared cutting domain."
	},
	{
		icon: "🔁",
		title: "Rest Machining",
		html: "Add smaller-tool passes after a Pocket or Edge Route, and PureCutCNC works out what the earlier passes left at each depth. Change the design or a tool, and the passes that follow are recalculated. For 3D surfaces, limit a follow-up operation with regions."
	},
	{
		icon: "🛠️",
		title: "Tool Library",
		html: "Define your endmills, ball mills, V-bits, drills, bowl / tray bits, and roundover bits once, and save feeds and speeds for each material. Assign tools to operations and override feeds and speeds per operation as needed. Or start from the bundled library of standard metric and imperial tools, and share your own as a library file."
	},
	{
		icon: "🔗",
		title: "Linked Features",
		html: "Duplicate a feature as a linked reference and they share one geometry definition — edit the shape once and every instance updates. Make any copy unique to break the link when it needs to differ."
	},
	{
		icon: "⚙️",
		title: "Parametric Gears",
		html: "Generate spur gears from a dedicated creation workflow — set the outside radius, tooth count, and tooth profile, then adjust the available flank and root settings. The result is an editable feature you can machine like any other profile."
	},
	{
		icon: "📐",
		title: "Construction Geometry",
		html: "Add sketch-only reference features — layout guides and helper geometry that stay out of the solid model and never generate toolpaths, so you can build accurate drawings without affecting the cut."
	},
	{
		icon: "🖨️",
		title: "Print & Vector Export",
		html: "Print the 2D design with CAD-style paper, scale, and margin controls, or export the design as SVG for documentation and downstream vector tools."
	},
	{
		icon: "⚙️",
		title: "Machine Library",
		html: "Save a machine once and it's there in every project — a persistent My Machines list separate from the single definition each project carries. Edit, duplicate, import, and export definitions in-app with a focused form, a raw-JSON escape hatch, and live validation. A project you share stays exportable on a machine the recipient has never seen."
	},
	{
		icon: "🌐",
		title: "Works in the Browser, Too",
		html: "No installation, no registration, and no cloud-stored project data. Open the app in a modern desktop browser when a quick session is faster than a download — or use one of the native desktop builds."
	},
	{
		icon: "📱",
		title: "Tablet & Touch",
		html: "Tablet shell layout activates automatically on touch devices with a vertical tool rail, drawer-based panels, snap popover, and pinch / two-finger pan / long-press gestures. Constraint creation, dimension entry, and feature placement all run from canvas workflow panels designed for touch."
	},
	{
		icon: "🖥️",
		title: "Desktop Builds",
		html: "Native desktop apps for Windows, macOS, and Linux, alongside the browser version. Same project files everywhere — work offline and keep everything local. Grab the latest from the <a href=\"/downloads/\">Downloads</a> page."
	},
	{
		icon: "🌍",
		title: "Multi-Language Interface",
		html: "Full UI localization with built-in English, German, French, Spanish, and Simplified Chinese translations. Switch languages anytime — it never touches your project, undo history, or saved <code>.camj</code> data. Build or import your own language pack with the in-app Language Manager."
	},
	{
		icon: "🎨",
		title: "Dark, Light & Custom Themes",
		html: "Choose Dark, Light, or Follow-System appearance, or design your own with the Theme Manager's guided editor. Canvas colors, the 3D viewport, simulation, and print output all follow the same theme tokens, so a custom theme is consistent everywhere."
	},
	{
		icon: "📉",
		title: "Toolpath Optimizer & Arc Fitting",
		html: "An always-on linear-move optimizer collapses redundant collinear moves on every export. Turn on export-stage arc fitting per operation to replace approximated circles with true G2/G3 arcs where the machine supports them. Inspect the G-code preview and verify the resulting program for your controller before cutting."
	}
];

export const OPERATIONS: string[] = [
	"Pocket Rough",
	"Pocket Finish",
	"Surface Clean Rough",
	"Surface Clean Finish",
	"Edge Route Inside Rough",
	"Edge Route Inside Finish",
	"Edge Route Outside Rough",
	"Edge Route Outside Finish",
	"Edge Route — Trochoidal",
	"Corner Relief — Dogbone / T-bone",
	"Drill",
	"Drill — Helical Bore",
	"Drill — V-Bit Countersink",
	"Engrave",
	"Engrave — Trochoidal Slot",
	"V-Carve Offset",
	"V-Carve Medial",
	"Flat-Bottom V-Carve",
	"Linked Rest Passes",
	"3D Surface Rough",
	"3D Surface Finish — Parallel",
	"3D Surface Finish — Waterline",
	"3D Surface Finish — Constant Scallop",
	"3D Surface Cleanup",
	"Rotary Rough",
	"Rotary Finish",
	"Plasma Through-Cut"
];

export const WORKFLOW: { title: string; html: string }[] = [
	{
		title: "Define Stock",
		html: "Set your stock dimensions and origin: a flat block or sheet, or a round or square bar for rotary work. Use a rectangle or a sketch feature as a flat stock outline, split it into layers, or shape it from two sketches."
	},
	{
		title: "Draw or Import",
		html: "Draw geometry directly on canvas, import SVG, DXF, STL, OBJ, STEP, or a Vectric project, pull in folders from another .camj project, or trace from a backdrop image. 2D imports become editable sketch features; 3D imports become Model features for 3D operations."
	},
	{
		title: "Organize Features",
		html: "Reorder features in the feature tree. The CSG evaluation order determines what material gets removed or added — get it right visually before moving on."
	},
	{
		title: "Add CAM Operations",
		html: "Select geometry, pick an operation type, configure tool, stepdown, and stepover — then choose how it cuts: contour or trochoidal, plunge or helix entry, and whether the corners get relieved. Repeat for each operation."
	},
	{
		title: "Verify in 3D & Sim",
		html: "Preview in 3D. Run the simulation and watch material come off. Then run Verify to compare the exported program with your model."
	},
	{
		title: "Export G-code",
		html: "Choose your machine controller, preview the G-code output, and download the <code>.nc</code> file when it looks right."
	}
];

export const IN_PROGRESS: string[] = [
	"3D toolpath linking and adaptive waterline refinement",
	"Expanded post-processor coverage",
	"Deeper DXF entity coverage",
	"Additional font support and text workflows"
];
