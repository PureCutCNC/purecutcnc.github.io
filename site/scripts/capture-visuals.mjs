// Capture manual screenshots from a running PureCutCNC dev server.
//
//   npm run capture                 # every recipe
//   npm run capture -- --list       # show what is defined
//   npm run capture -- --only feature-tree-sections,stock-properties
//   PURECUT_APP_URL=http://localhost:5173/ npm run capture
//
// Each recipe reproduces one visual from planning/manual-visual-inventory.json:
// the same fixture project, viewport, panel sizes, interaction, and crop. Re-running
// a recipe should therefore reproduce the asset, which is what makes a re-shoot after
// an app change a one-line command rather than a manual session.
//
// The dev server must already be running; this script never starts or modifies it.
// Nothing here writes media.json — the prose fields there are hand-written, so the
// summary prints the mechanical fields instead and you copy across what changed.
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const here = dirname(fileURLToPath(import.meta.url))
const siteRoot = join(here, '..')
const repoRoot = join(siteRoot, '..')
const assetRoot = join(siteRoot, 'src/assets/manual')
const inventoryPath = join(repoRoot, 'planning/manual-visual-inventory.json')

const APP_URL = process.env.PURECUT_APP_URL ?? 'http://localhost:1420/'

/**
 * The app commit a capture records. It is read here rather than typed into media.json,
 * because a hand-copied SHA goes stale silently: the app moves on, the screenshots are
 * re-shot, and the recorded commit still names the old one.
 *
 * The running app cannot be asked — in dev its version.json is just { version: 'dev' } —
 * so this reads the app repository's HEAD. Set PURECUT_APP_REPO if it is not beside the
 * docs checkout.
 */
function appCheckout() {
	const git = (dir, args) =>
		execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
	const candidates = []
	if (process.env.PURECUT_APP_REPO) candidates.push(process.env.PURECUT_APP_REPO)
	try {
		// From a worktree, the main checkout is what sits beside the app repository.
		const main = git(repoRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
		candidates.push(join(main, '../../purecutcnc'))
	} catch {}
	candidates.push(join(repoRoot, '../purecutcnc'), join(repoRoot, '../../purecutcnc'))
	for (const dir of candidates) {
		try {
			// Confirm it is the app and not some other repository that happens to be there.
			const remote = git(dir, ['remote', 'get-url', 'origin'])
			if (!/PureCutCNC\/purecutcnc(\.git)?$/i.test(remote.replace(/\/$/, ''))) continue
			return { dir, commit: git(dir, ['rev-parse', 'HEAD']) }
		} catch {}
	}
	return null
}

const APP_CHECKOUT = appCheckout()
const APP_COMMIT = APP_CHECKOUT?.commit ?? null

/** Where a project fixture lives: committed here, or `app:` for one kept in the app
    checkout's untracked work folder because it is too large to commit twice. */
function projectFixturePath(fixture) {
	if (!fixture.startsWith('app:')) return join(repoRoot, fixture)
	if (!APP_CHECKOUT) throw new Error(`${fixture} needs the app checkout; set PURECUT_APP_REPO`)
	return join(APP_CHECKOUT.dir, fixture.slice(4))
}

// The bundled example projects, by the name shown on their card in "Start your part".
const FIXTURES = {
	'PureCutCNC': /PureCutCNC\s+Pocket and V-Carving/s,
	'T Style guitar body': /T Style guitar body/s,
	'Badge': /Badge/s,
}

// Panel sizes are fractions of the window, stored the same way the app stores them
// when you drag a divider. 0.25 for the left column stops the tree truncating its
// own row labels ("Feat…", and Tabs/Clamps lose their label entirely at the default).
const WIDE_TREE = { 'panel-split:left-center': '0.25', 'panel-split:project-tree': '0.78' }
const SPLIT_TREE = { 'panel-split:left-center': '0.25', 'panel-split:project-tree': '0.5' }
// Shorter still: the backdrop's properties run to Angle plus five buttons, and the
// default split cuts them off.
const SHORT_TREE = { 'panel-split:left-center': '0.25', 'panel-split:project-tree': '0.34' }

// The CAM panel is narrow by default, which makes a panel-only crop a tall, thin
// strip that the page then has to shrink. A wider panel, and a list that is only as
// tall as its contents need, gives a shot that reads at its natural size.
const CAM_TOOLS = { 'panel-split:center-right': '0.34', 'panel-split:tools': '0.30' }
const CAM_OPS = { 'panel-split:center-right': '0.34', 'panel-split:operations': '0.52' }

/** The CAM panel from its top down to the last row named, so a short list is not
    padded out with the empty space the panel reserves below it. */
const clipCamList = (lastRow) => (page) =>
	page.evaluate((t) => {
		const panel = document.querySelector('.panel-right').getBoundingClientRect()
		const rows = [...document.querySelectorAll('.panel-right *')].filter(
			(e) => e.children.length === 0 && e.textContent.trim() === t,
		)
		const last = rows[rows.length - 1]
		const bottom = last ? last.getBoundingClientRect().bottom + 22 : panel.bottom
		return {
			x: Math.round(panel.x),
			y: Math.round(panel.y),
			width: Math.round(Math.min(panel.width, window.innerWidth - panel.x)),
			height: Math.round(Math.min(bottom, window.innerHeight) - panel.y),
		}
	}, lastRow)

/** Canvas and CAM panel together, for shots where an operation's warning explains
    what the canvas is showing. */
const clipCanvasAndCam = (page) =>
	page.evaluate(() => {
		const canvas = (
			document.querySelector('.sketch-canvas') ?? document.querySelector('canvas')
		).getBoundingClientRect()
		const cam = document.querySelector('.panel-right')?.getBoundingClientRect()
		const right = cam ? Math.min(cam.right, window.innerWidth) : window.innerWidth
		return {
			x: Math.round(canvas.x),
			y: Math.round(canvas.y),
			width: Math.round(right - canvas.x),
			height: Math.round(Math.min(canvas.bottom, window.innerHeight) - canvas.y),
		}
	})

/** Everything left of the CAM panel: tree, properties, and the canvas beside them. */
const clipWorkspaceLeft = (page) =>
	page.evaluate(() => {
		const panel = document.querySelector('.panel-left').getBoundingClientRect()
		// Bound by the CAM panel itself: there is also a divider between the left panel
		// and the canvas, so picking a divider by document order crops the canvas away.
		const cam = document.querySelector('.panel-right')?.getBoundingClientRect()
		const right = cam ? cam.x : window.innerWidth
		return {
			x: Math.round(panel.x),
			y: Math.round(panel.y),
			width: Math.round(right - panel.x),
			height: Math.round(Math.min(panel.bottom, window.innerHeight) - panel.y),
		}
	})

/** A rotary panel dragged to the canvas's left margin, with the bar beside it.
    Cropped to the panel's own height: the bar is centred in the canvas, so this
    keeps the whole bar and drops the empty canvas above and below it. */
const clipPanelAndBar = (page) =>
	page.evaluate(() => {
		const panel = document.querySelector('.canvas-workflow-panel--rotary').getBoundingClientRect()
		const canvas = document.querySelector('.sketch-canvas').getBoundingClientRect()
		const cam = document.querySelector('.panel-right')?.getBoundingClientRect()
		const right = Math.min(canvas.right, cam?.x ?? window.innerWidth)
		return {
			x: Math.round(panel.x),
			y: Math.round(panel.y),
			width: Math.round(right - panel.x),
			height: Math.round(panel.height),
		}
	})

/** A modal plus a margin of the dimmed workspace behind it. */
const clipDialog = (selector, margin = 60) => (page) =>
	page.locator(selector).evaluate((el, m) => {
		const r = el.getBoundingClientRect()
		return {
			x: Math.round(Math.max(r.x - m, 0)),
			y: Math.round(Math.max(r.y - m, 0)),
			width: Math.round(Math.min(r.width + m * 2, window.innerWidth)),
			height: Math.round(Math.min(r.height + m * 2, window.innerHeight)),
		}
	}, margin)


/** The CAM panel on the right: the operations or tools list and the properties below it. */
const clipCamPanel = (page) =>
	page.locator('.panel-right').evaluate((el) => {
		const r = el.getBoundingClientRect()
		return {
			x: Math.round(r.x),
			y: Math.round(r.y),
			width: Math.round(Math.min(r.width, window.innerWidth - r.x)),
			height: Math.round(Math.min(r.bottom, window.innerHeight) - r.y),
		}
	})

/** The right panel's Properties section, from its header down to the field row
    whose label is `last`, so a tall viewport does not leave empty panel below. */
const clipPropertiesTo = (last) => (page) =>
	page.locator('.panel-right').evaluate((panel, want) => {
		const leaf = (text) => [...panel.querySelectorAll('*')].find(
			(e) => e.children.length === 0 && e.textContent.trim().toLowerCase() === text.toLowerCase() && e.getClientRects().length,
		)
		const head = leaf('Properties')
		const label = leaf(want)
		if (!head || !label) throw new Error(`no Properties header or "${want}" label`)
		const p = panel.getBoundingClientRect()
		const top = head.getBoundingClientRect().top - 16
		const bottom = label.parentElement.getBoundingClientRect().bottom + 14
		return { x: Math.round(p.x), y: Math.round(top), width: Math.round(Math.min(p.width, window.innerWidth - p.x)), height: Math.round(bottom - top) }
	}, last)

/** A file the app itself serves, so the fixture is the app's own copy at this commit. */
async function appFile(name, url) {
	const res = await fetch(new URL(url, APP_URL))
	if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
	return { name, mimeType: 'application/octet-stream', buffer: Buffer.from(await res.arrayBuffer()) }
}

/** The Source units dropdown, which has no test id of its own. */
const sourceUnits = (page) =>
	page.locator('.import-dialog__info-row', { hasText: 'Source units' }).locator('select')

/** Zoom the sketch in on a point, given as fractions of the canvas. The default view
    fits the whole stock, which leaves an operation's toolpath a few pixels wide. */
async function zoomTo(page, fx, fy, steps = 5) {
	const box = await canvasRect(page)
	const x = box.x + box.w * fx
	const y = box.y + box.h * fy
	await page.mouse.move(x, y)
	await page.waitForTimeout(300)
	for (let i = 0; i < steps; i++) {
		await page.mouse.wheel(0, -240)
		await page.waitForTimeout(220)
	}
	await page.waitForTimeout(900)
}

/** Pick a value in one of the properties panel's custom dropdowns, found by the value it
    currently shows. These are not <select> elements, so selectOption does not reach them. */
async function setUiSelect(page, current, value, scope = '.panel-right') {
	await page.evaluate(([cur, sel]) => {
		const label = [...document.querySelectorAll(`${sel} .ui-select__label`)].find(
			(e) => e.textContent.trim() === cur,
		)
		const trigger = label?.closest('.ui-select')?.querySelector('.ui-select__trigger')
		if (!trigger) throw new Error(`no dropdown currently showing "${cur}"`)
		trigger.click()
	}, [current, scope])
	await page.waitForTimeout(900)
	// A synthetic click on the option does not commit the choice — the control listens
	// for real pointer input — so this goes through Playwright. Labels carry qualifiers
	// the caller should not have to spell out: "Trochoidal" is shown as "Trochoidal
	// (slot)", so the match is a substring.
	await page
		.locator('.ui-select--open .ui-select__option', { hasText: value })
		.first()
		.click()
	await page.waitForTimeout(2500)
	await page.waitForFunction(
		() =>
			[...document.querySelectorAll('button')].some((b) =>
				/Toolpaths up to date/.test(b.getAttribute('aria-label') ?? ''),
			),
		null,
		{ timeout: 300000 },
	)
	await page.waitForTimeout(2000)
	const now = await page.evaluate(
		([cur, sel]) =>
			[...document.querySelectorAll(`${sel} .ui-select__label`)].some(
				(e) => e.textContent.trim() === cur,
			),
		[current, scope],
	)
	if (now) throw new Error(`the dropdown still shows "${current}"; the choice did not take`)
}

/** Drag an open workflow panel against the right edge of the centre view, clear of a
    model that sits at the stock's left end. */
async function parkPanelRight(page) {
	const panel = page.locator('.canvas-workflow-panel').first()
	const box = await panel.boundingBox()
	const view = await page.locator('.centre-view--active').boundingBox()
	await page.mouse.move(box.x + 14, box.y + 22)
	await page.mouse.down()
	await page.mouse.move(view.x + view.width - box.width - 110 + 14, view.y + 40, { steps: 12 })
	await page.mouse.up()
	await page.waitForTimeout(900)
}

/** Give the selected operation a tool, whichever one it starts with. */
async function assignTool(page, name) {
	await openPropertiesGroup(page, 'Tool')
	const field = page.locator('.panel-right .properties-field').filter({ has: page.getByText('Tool', { exact: true }) }).first()
	await field.locator('.ui-select__trigger').click()
	await page.locator('.ui-select--open .ui-select__option').filter({ hasText: name }).first().click()
	await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
	await page.waitForTimeout(2500)
}

/** The CAM panel's Properties half, without the tool or operation list above it. */
const clipCamProperties = (page) =>
	page.evaluate(() => {
		const panel = document.querySelector('.panel-right').getBoundingClientRect()
		const header = [...document.querySelectorAll('.panel-right *')].find(
			(e) => e.children.length === 0 && e.textContent.trim() === 'Properties',
		)
		const y = Math.round(header.getBoundingClientRect().y - 14)
		return { x: Math.round(panel.x), y, width: Math.round(panel.width), height: Math.round(panel.bottom - y) }
	})

/** Make a drawn outline a 1/4 in deep pocket. The project needs a solid first: the app
    does not offer Subtract for the only feature. */
async function pocketIn(page, name) {
	await page.locator('.tree-row--feature').filter({ hasText: name }).first().click()
	await expandLeftProperties(page)
	if (!(await page.locator('.panel-left .ui-select__label').allInnerTexts()).includes('Subtract')) {
		await chooseProperty(page, '.panel-left', 'Operation', 'Subtract')
	}
	await setNumberField(page, '.panel-left .z-range-slider__field--bot', '0.5')
}

/** An imported model in the default stock, with its Model placement panel open over 3D. */
async function placeImportedModel(page) {
	await importFile(page, 'rapid.obj')
	await sourceUnits(page).selectOption('mm')
	await page.waitForTimeout(500)
	await page.getByRole('button', { name: /^Import$/ }).click()
	await page.waitForTimeout(8000)
	await page.getByRole('tab', { name: /3D view/i }).click()
	await page.waitForTimeout(2500)
	await page.getByText('rapid', { exact: false }).first().click()
	await page.waitForTimeout(1200)
	await page.locator('.panel-left').getByRole('button', { name: /Edit model placement/ }).first().click()
	await page.waitForTimeout(2000)
}

/** Create an operation the way a reader would: select geometry, open Add, pick the
    entry and its pass. `feature` is one tree row's text, or an array to target several
    features in one operation, which the tree takes with Ctrl/Cmd-click. Returns the new
    operation's name, which the app derives from the kind and pass, so callers do not
    have to guess it. The bundled examples cover only five of the eleven operation
    kinds; the rest have to be made. */
async function addOperation(page, feature, entry, pass = 'Add') {
	const names = () =>
		page.evaluate(() =>
			[...document.querySelectorAll('.panel-right button')]
				.map((b) => (b.getAttribute('aria-label') ?? '').match(/^(?:Show|Hide) toolpath for (.+)$/)?.[1])
				.filter(Boolean),
		)
	const before = new Set(await names())
	// Match the tree row by substring: the panel truncates longer names, so an exact
	// text match misses intermittently and the menu then opens on no selection.
	for (const [index, name] of (Array.isArray(feature) ? feature : [feature]).entries()) {
		if (index > 0) {
			// A second target joins the selection instead of replacing it. The synthetic
			// click the single-feature path uses cannot carry the modifier, so this one
			// goes through Playwright.
			const row = page.locator('.tree-row--feature').filter({ hasText: name }).first()
			if (!(await row.count())) throw new Error(`no feature row for "${name}"`)
			await row.click({ modifiers: ['ControlOrMeta'] })
			await page.waitForTimeout(1500)
			continue
		}
		await page.evaluate((name) => {
			const row = [...document.querySelectorAll('.tree-row--feature')].find((r) =>
				r.textContent.includes(name),
			)
			if (!row) {
				const seen = [...document.querySelectorAll('.tree-row--feature')]
					.map((r) => r.textContent.trim())
					.join(' | ')
				throw new Error(`no feature row for "${name}"; the tree shows: ${seen}`)
			}
			row.click()
		}, name)
		await page.waitForTimeout(1500)
	}
	// With more than one setup the button names its face: "Add to Around".
	await page.getByRole('button', { name: /^Add(?: to \w+)?$/ }).first().click()
	await page.waitForSelector('.cam-add-menu')
	await page.waitForTimeout(800)
	await page.evaluate(
		([op, btn]) => {
			// Scope to the row. Walking up from the label reaches the whole menu, where the
			// first button matching the pass belongs to some other operation entirely.
			const item = [...document.querySelectorAll('.cam-add-menu .cam-operation-item')].find((el) =>
				el.textContent.trim().startsWith(op),
			)
			if (!item) throw new Error(`no "${op}" entry in the add menu`)
			const buttons = [...item.querySelectorAll('button')]
			const b = buttons.find((x) => x.textContent.trim() === btn)
			if (!b) {
				const offered = buttons.map((x) => x.textContent.trim()).join(', ')
				throw new Error(`"${op}" has no "${btn}" button; it offers: ${offered}`)
			}
			b.click()
		},
		[entry, pass],
	)
	await page.waitForTimeout(2500)
	await page.waitForFunction(
		() =>
			[...document.querySelectorAll('button')].some((b) =>
				/Toolpaths up to date/.test(b.getAttribute('aria-label') ?? ''),
			),
		null,
		{ timeout: 300000 },
	)
	await page.waitForTimeout(2000)
	const added = (await names()).filter((n) => !before.has(n))
	if (!added.length) throw new Error(`adding ${entry} created no operation`)
	return added[0]
}

/** The centre view on its own: the 3D or simulation viewport without the panels. */
const clipCentreView = (page) =>
	page.locator('.centre-view--active').evaluate((el) => {
		const r = el.getBoundingClientRect()
		return {
			x: Math.round(r.x),
			y: Math.round(r.y),
			width: Math.round(r.width),
			height: Math.round(r.height),
		}
	})

/** The simulation's scope buttons show icons, so they are found by mode: selected,
    through, or visible. A missing button is an error, not a silently wrong picture. */
async function simulationScope(page, mode) {
	const button = page.locator(`.simulation-mode-toggle [data-simulation-mode="${mode}"]`)
	if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click()
	await page.waitForTimeout(1500)
}

/** What one operation leaves in the stock. The Simulation view already sits at the last
    toolpath level, so nothing has to be played; the scope is set to Selected so the cut
    shown belongs to this operation alone, and Detail is raised because the default
    resolution renders pocket walls as coarse steps. */
async function simulateResult(
	page,
	opName,
	{ detail = 1200, zoom = 0, at = [0.5, 0.5], through = null } = {},
) {
	// Some operations only make sense on top of what came before — a V-carve runs in a
	// pocket that has already been cleared. Passing `through` shows those operations
	// too and switches the simulation to the Visible scope, so the cut is cumulative.
	if (through) {
		await page.evaluate(() => {
			const el = [...document.querySelectorAll('button')].find(
				(b) => (b.getAttribute('aria-label') ?? '') === 'Hide all toolpaths',
			)
			el?.click()
		})
		await page.waitForTimeout(1200)
		for (const name of through) {
			await page.evaluate((n) => {
				const el = [...document.querySelectorAll('button')].find(
					(b) => (b.getAttribute('aria-label') ?? '') === `Show toolpath for ${n}`,
				)
				if (!el) throw new Error(`no operation named ${n}`)
				el.click()
			}, name)
			await page.waitForTimeout(700)
		}
		await page.waitForTimeout(1500)
	}
	await selectOperation(page, opName)
	await page.getByRole('tab', { name: /Simulation/i }).click()
	await page.waitForTimeout(5000)
	await simulationScope(page, through ? 'visible' : 'selected')
	await page.waitForTimeout(1500)
	await page.evaluate((value) => {
		const slider = [...document.querySelectorAll('input[type=range]')].find(
			(i) => Number(i.max) >= 1000 && Number(i.min) >= 100,
		)
		if (!slider) throw new Error('no detail slider')
		const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
		setter.call(slider, String(value))
		slider.dispatchEvent(new Event('input', { bubbles: true }))
		slider.dispatchEvent(new Event('change', { bubbles: true }))
	}, detail)
	// Re-meshing at a higher resolution takes a moment.
	await page.waitForTimeout(9000)
	if (zoom) {
		// The simulation opens framed on the whole stock, which leaves small features —
		// drilled holes, carved lettering — a few pixels across.
		const view = await page.locator('.centre-view--active').boundingBox()
		await page.mouse.move(view.x + view.width * at[0], view.y + view.height * at[1])
		await page.waitForTimeout(300)
		for (let i = 0; i < zoom; i++) {
			await page.mouse.wheel(0, -240)
			await page.waitForTimeout(260)
		}
		await page.waitForTimeout(1500)
	}
}

/** Raise the simulation camera so a relief inside stock is visible above its front wall. */
async function orbitSimulationTowardTop(page) {
	const view = await page.locator('.centre-view--active').boundingBox()
	const x = view.x + view.width * 0.5
	const y = view.y + view.height * 0.45
	await page.mouse.move(x, y)
	await page.mouse.down()
	await page.mouse.move(x, y + 220, { steps: 20 })
	await page.mouse.up()
	await page.waitForTimeout(1800)
}

/** Show only the named move types in the viewport legend. The legend reports its state
    through aria-pressed; there is no "off" class, so testing the class name silently
    leaves every toggle alone. Each toggle builds the next state from the last render,
    so the clicks have to wait for one another: clicked in one synchronous loop, only the
    last of them survives. */
async function showMoveTypes(page, keep) {
	const items = page.locator('.viewport-toolpath-vis__item')
	const count = await items.count()
	for (let i = 0; i < count; i += 1) {
		const item = items.nth(i)
		const name = (await item.textContent()).trim()
		if (name === 'GPU' || name === 'Feed colours') continue
		const on = (await item.getAttribute('aria-pressed')) === 'true'
		if (keep.includes(name) === on) continue
		await item.click()
		await page.waitForFunction(
			([index, wanted]) =>
				document.querySelectorAll('.viewport-toolpath-vis__item')[index]?.getAttribute('aria-pressed') ===
				String(wanted),
			[i, !on],
		)
	}
	// The legend narrows as items turn off, which leaves the pointer hovering whichever
	// item slid under it. Park it in the window corner, outside every crop.
	await page.mouse.move(1, 1)
	await page.waitForTimeout(2000)
}

/** Draw only the named operation's toolpath, so its shape is legible. */
async function onlyToolpath(page, opName) {
	const click = (name) =>
		page.evaluate((n) => {
			const el = [...document.querySelectorAll('button')].find(
				(b) => (b.getAttribute('aria-label') ?? '') === n,
			)
			if (!el) throw new Error(`no button labelled ${n}`)
			el.click()
		}, name)
	await click('Hide all toolpaths')
	await page.waitForTimeout(1200)
	await click(`Show toolpath for ${opName}`)
	await page.waitForTimeout(2500)
}

/** Set a number field the way a user would, so the app sees the change, and check it
    took. Fields are matched by class: the labels in this panel are not tied to their
    inputs, so matching on label text silently writes to the wrong box. */
async function setNumberField(page, selector, value) {
	// Type into the field and press Enter: these fields commit on Enter or blur,
	// so setting the value from script without focus is silently dropped.
	const input = page.locator(selector).first()
	if (!(await input.count())) throw new Error(`no field at ${selector}`)
	await input.fill(value)
	await input.press('Enter')
	await page.waitForTimeout(800)
	const got = await input.inputValue()
	if (got !== value) throw new Error(`${selector} is ${got}, expected ${value}`)
}

// The app's own Vectric test file, loaded under the name the 0.7.0 release video gave it.
const VECTRIC_SAMPLE = 'app:src/import/vectric/__fixtures__/torture_test.crv3d'
const VECTRIC_SAMPLE_NAME = 'star-panel.crv3d'

/** Import the Vectric project the fixture loaded into the dialog, and wait for the report. */
async function importVectricProject(page) {
	await page.locator('.dialog--import-project .dialog-footer .btn-primary').click()
	await page.waitForSelector('.vectric-report', { timeout: 240000 })
	await page.waitForTimeout(1500)
}

/** Open Import geometry and choose a file. The dialog builds its file input when it opens. */
async function importFile(page, source) {
	await page.getByRole('button', { name: 'Import geometry' }).click()
	await page.waitForSelector('.dialog-backdrop')
	const files = typeof source === 'string' ? join(siteRoot, 'fixtures', source) : source
	await page.locator('input[type=file]').first().setInputFiles(files)
	// Settings and the summary only appear once the dialog has parsed the file, and a
	// STEP file has to load the OCCT importer first, so wait on the content, not a delay.
	await page.waitForFunction(
		() => /Format|Folders/.test(document.querySelector('.dialog-backdrop')?.innerText ?? ''),
		null,
		{ timeout: 60000 },
	)
	await page.waitForTimeout(900)
}

/** The sketch canvas, where every Design capture happens. Its content is drawn, not DOM. */
const canvasRect = (page) =>
	page.evaluate(() => {
		const c = document.querySelector('.sketch-canvas') ?? document.querySelector('canvas')
		const r = c.getBoundingClientRect()
		return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
	})

const clipCanvas = async (page) => {
	const { x, y, w, h } = await canvasRect(page)
	return { x, y, width: w, height: h }
}

/** Keep the cut glyphs and tab crossings large enough to read on the manual page. */
const clipTextContours = async (page) => {
	const { x, y, w, h } = await canvasRect(page)
	return {
		x: x + Math.round(w * 0.14),
		y: y + Math.round(h * 0.24),
		width: Math.round(w * 0.72),
		height: Math.round(h * 0.57),
	}
}

/** Points are fractions of the canvas, so a recipe survives a canvas that changes size. */
async function moveTo(page, fx, fy) {
	const { x, y, w, h } = await canvasRect(page)
	const px = x + Math.round(w * fx)
	const py = y + Math.round(h * fy)
	await page.mouse.move(px, py, { steps: 8 })
	await page.waitForTimeout(180)
	return { x: px, y: py }
}

async function clickTo(page, fx, fy) {
	const point = await moveTo(page, fx, fy)
	await page.mouse.click(point.x, point.y)
	// The canvas silently drops points that arrive too close together, so space them.
	await page.waitForTimeout(500)
	return point
}

/** Click, and keep clicking, until the workflow panel actually moves on. */
async function clickUntil(page, fx, fy, tries = 4) {
	const read = () => page.evaluate(() => document.querySelector('.canvas-workflow-panel')?.textContent?.trim() ?? '')
	const before = await read()
	for (let i = 0; i < tries; i++) {
		await clickTo(page, fx, fy)
		if ((await read()) !== before) return
		await page.waitForTimeout(300)
	}
	throw new Error(`canvas click at ${fx},${fy} never registered`)
}

/** Place a text feature. The canvas drops taps, so keep trying until it lands. */
async function placeText(page, { words, height, fx, fy, outline = false, operation = 'Subtract' }) {
	await pickShape(page, 'Add feature text')
	await page.waitForTimeout(1300)
	const dialog = page.locator('.dialog--import')
	await dialog.locator('textarea').first().fill(words)
	if (outline) {
		// Custom dropdown, not a <select>: click to open, then pick.
		await dialog.getByRole('button', { name: 'Skeleton' }).click()
		await page.waitForTimeout(700)
		await page.getByText('Outline', { exact: true }).first().click()
		await page.waitForTimeout(900)
	}
	if (operation !== 'Subtract') {
		await dialog.getByRole('button', { name: 'Subtract' }).click()
		await page.getByText(operation, { exact: true }).last().click()
	}
	if (height) await dialog.locator('input[type=number]').first().fill(String(height))
	await page.waitForTimeout(400)
	await page.getByRole('button', { name: 'Place text' }).click()
	await page.waitForTimeout(900)
	const placed = () =>
		page.evaluate(
			(w) =>
				[...document.querySelectorAll('.tree-row--feature')].some((row) =>
					row.innerText.split('\n').some((part) => part.trim() === w),
				),
			words,
		)
	for (let i = 0; i < 5 && !(await placed()); i++) {
		await clickTo(page, fx, fy)
		await page.waitForTimeout(1400)
	}
	if (!(await placed())) throw new Error(`text "${words}" never placed`)
	await page.keyboard.press('Escape')
	await page.waitForTimeout(700)
}

/** Target the resolved shapes of editable outline text without expanding it. */
async function createTextRoute(page, { words, kind, fx = 0.25 }) {
	await page.locator('[title="Hide feature labels"]').first().click()
	await placeText(page, { words, height: 1.2, fx, fy: 0.35, outline: true, operation: 'Add' })
	await page.locator('.tree-row--feature').filter({ hasText: words }).first().click()
	await page.getByRole('button', { name: /^Add$/ }).first().click()
	await page.locator('.cam-operation-item', { hasText: kind }).getByRole('button', { name: 'Finish' }).click()
	await page.waitForTimeout(3000)
}

/** Open the toolbar's Add dimension menu and choose one of its six types. */
async function addDimension(page, type) {
	await page.getByRole('button', { name: 'Add dimension' }).first().click()
	await page.waitForTimeout(800)
	await page.locator(`[class*=popover] button[aria-label="${type}"]`).first().click()
	await page.waitForTimeout(800)
}

/** Open the tool rail's Distribute menu and choose one of its modes. */
async function distribute(page, mode) {
	await page.getByRole('button', { name: 'Distribute selected features' }).first().click()
	await page.waitForTimeout(800)
	// Scope to the popover: a bare "Grid" also matches the status bar's grid toggle.
	await page.locator(`[class*=popover] button[aria-label="${mode}"]`).first().click()
	await page.waitForTimeout(1500)
}

/** Place the alphabet fixture's 26 letter parts and leave the result panel open. */
async function runAlphabetNest(page) {
	for (const [index, letter] of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].entries()) {
		await page.locator('.tree-row--feature').filter({ hasText: 'Letter ' + letter }).first().click(
			index === 0 ? {} : { modifiers: ['ControlOrMeta'] },
		)
	}
	await page.getByRole('button', { name: 'Distribute selected features', exact: true }).first().click()
	await page.getByRole('menu').getByRole('button', { name: 'Nest on stock', exact: true }).click()
	const panel = page.locator('.canvas-workflow-panel--nest')
	await panel.getByRole('button', { name: 'Parts (26)', exact: true }).waitFor()
	await panel.getByLabel('All parts').fill('4')
	await panel.getByRole('button', { name: 'Nest', exact: true }).click()
	await panel.getByRole('status').filter({ hasText: /parts fit|did not/ }).waitFor({ timeout: 60_000 })
	return panel
}

/** Draw one rectangle, select it, and open its sketch edit session. */
async function editRectangle(page) {
	await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
	await page.waitForTimeout(450)
	await clickUntil(page, 0.3, 0.36)
	await clickUntil(page, 0.62, 0.62)
	await page.waitForTimeout(1000)
	await page.keyboard.press('Escape')
	await page.waitForTimeout(600)
	await clickTo(page, 0.46, 0.49)
	await page.waitForTimeout(800)
	await openSketchEdit(page)
}

/** Edit sketch on the selected feature. Since 0.6.0 a drawn feature's Edit sketch is in
    its context menu (and Properties), not on the tree row (purecutcnc#1112). */
async function openSketchEdit(page) {
	await page.locator('.tree-row--selected').first().click({ button: 'right' })
	await page.waitForTimeout(500)
	await page.getByText('Edit sketch', { exact: true }).first().click()
	await page.waitForTimeout(1300)
}

/** Choose a shape from the tool rail's shape drawer. */
async function pickShape(page, name) {
	// A rotary Create leaves the drawer open and its opener hidden.
	if (!(await page.locator('.toolbar-creation-picker__drawer').isVisible().catch(() => false))) {
		await page.getByRole('button', { name: 'Choose feature shape' }).click()
		await page.waitForTimeout(450)
	}
	// Scoped to the drawer: the rail repeats the armed shape (e.g. rectangle) as its own button.
	await page.locator('.toolbar-creation-picker__drawer').getByRole('button', { name, exact: true }).click()
	await page.waitForTimeout(500)
}

/** The centre view together with the simulation's transport bar, which floats a little
    wider than the view and would otherwise be clipped at its left edge. */
const clipCentreViewWithBar = (page) =>
	page.evaluate(() => {
		const view = document.querySelector('.centre-view--active').getBoundingClientRect()
		const bar = document.querySelector('.simulation-playback-bar')?.getBoundingClientRect()
		const left = Math.min(view.x, bar?.x ?? view.x)
		const right = Math.max(view.right, bar?.right ?? view.right)
		const bottom = Math.max(view.bottom, bar?.bottom ?? view.bottom)
		return {
			x: Math.round(Math.max(left, 0)),
			y: Math.round(view.y),
			width: Math.round(Math.min(right, window.innerWidth) - Math.max(left, 0)),
			height: Math.round(Math.min(bottom, window.innerHeight) - view.y),
		}
	})

/** The centre view together with the tab row above it, so the workspace's face
    control stays in frame: a Bottom simulation only reads as one when the header says
    which face it belongs to. */
const clipCentreViewWithFaceControl = (page) =>
	page.evaluate(() => {
		const view = document.querySelector('.centre-view--active').getBoundingClientRect()
		const face = document.querySelector('.face-switch__trigger')?.getBoundingClientRect()
		const top = Math.max(0, Math.floor(Math.min(view.top, face ? face.top - 6 : view.top)))
		return {
			x: Math.round(view.x),
			y: top,
			width: Math.round(Math.min(view.right, window.innerWidth) - view.x),
			height: Math.round(Math.min(view.bottom, window.innerHeight) - top),
		}
	})

/** The centre area from the top of its tab row: the view tabs, the workspace face
    control and its open menu, and `depth` pixels of the view below the row — or the
    whole canvas when `depth` is 'canvas'. The open menu is portalled to the body and
    left-aligned to the control, so it can reach past the centre panel into the CAM one:
    the crop follows it there rather than cutting off its check marks. */
const clipCentreTop = (depth) => (page) =>
	page.evaluate((want) => {
		const panel = document.querySelector('.centre-workspace').getBoundingClientRect()
		const header = document.querySelector('.centre-workspace .panel-tabs-header').getBoundingClientRect()
		const menu = document.querySelector('.face-switch__menu')?.getBoundingClientRect()
		const canvas = document.querySelector('.sketch-canvas')?.getBoundingClientRect()
		const wanted = want === 'canvas' ? (canvas?.bottom ?? header.bottom) : header.bottom + want
		const y = Math.max(0, Math.floor(header.top - 4))
		const bottom = Math.min(window.innerHeight, Math.max(wanted, menu ? menu.bottom + 8 : 0))
		const right = Math.max(panel.right, menu ? menu.right + 8 : 0)
		return {
			x: Math.round(panel.x),
			y,
			width: Math.round(Math.min(right, window.innerWidth) - panel.x),
			height: Math.ceil(bottom - y),
		}
	}, depth)

/** The CAM panel from its top down through the properties section's header, which is
    where the per-operation export actions live. */
const clipCamThroughPropertiesHeader = (page) =>
	page.evaluate(() => {
		const panel = document.querySelector('.panel-right').getBoundingClientRect()
		const header = document
			.querySelector('.cam-section--properties .cam-section-header')
			?.getBoundingClientRect()
		const bottom = header ? header.bottom + 72 : panel.bottom
		return {
			x: Math.round(panel.x),
			y: Math.round(panel.y),
			width: Math.round(Math.min(panel.width, window.innerWidth - panel.x)),
			height: Math.round(Math.min(bottom, window.innerHeight) - panel.y),
		}
	})

/** Select an operation in the CAM panel, which is what puts its properties on screen. */
async function selectOperation(page, name) {
	// Scoped to the CAM panel: the feature tree lists the operations too, and clicking
	// a name there leaves the properties panel on "Select an operation".
	// Clicking the selected operation again deselects it, and adding one selects it.
	const none = page.locator('.panel-right').getByText('Select an operation to edit its parameters.')
	const row = page.locator('.panel-right').getByText(name, { exact: true }).first()
	await row.click()
	await page.waitForTimeout(1600)
	if (await none.isVisible().catch(() => false)) {
		await row.click()
		await page.waitForTimeout(1600)
	}
}

/** Open the sketch viewport's toolpath legend. It remembers its state, so this only
    clicks when it is actually closed — clicking regardless closes an open one. */
async function expandLegend(page) {
	const button = page.locator('.sketch-toolpath-vis .viewport-toolpath-vis__label')
	if ((await button.getAttribute('aria-expanded')) !== 'true') {
		await button.click()
		await page.waitForTimeout(1500)
	}
}

/** Expand the legend and turn on Feed colours, so reduced-feed moves show their key. */
async function feedColoursLegend(page) {
	// The fixtures carry an older machine copy, which raises an update notice over the canvas.
	const keep = page.getByRole('button', { name: 'Keep project copy', exact: true })
	if (await keep.isVisible().catch(() => false)) await keep.click()
	// Selected, the path draws at full strength with its direction arrows and feed key.
	await selectOperation(page, 'Pocket Rough')
	await expandLegend(page)
	const feed = page.locator('.sketch-toolpath-vis .viewport-toolpath-vis__item').filter({ hasText: 'Feed colours' })
	if ((await feed.getAttribute('aria-pressed')) !== 'true') await feed.click()
	await page.mouse.move(1, 1)
	await page.waitForTimeout(2000)
}

/** Isolate one planar Z level on the legend's level rail, counting from the deepest.
    The rail only exists for planar toolpaths, and it starts on All. */
async function setLevelRail(page, fromDeepest = 1) {
	const value = await page.evaluate((n) => {
		const input = document.querySelector('.toolpath-level-rail__input')
		if (!input) throw new Error('no level rail; is the selected operation planar?')
		const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
		setter.call(input, String(n))
		input.dispatchEvent(new Event('input', { bubbles: true }))
		input.dispatchEvent(new Event('change', { bubbles: true }))
		return document.querySelector('.toolpath-level-rail__value')?.textContent?.trim()
	}, fromDeepest)
	await page.waitForTimeout(1500)
	const shown = await page.evaluate(
		() => document.querySelector('.toolpath-level-rail__value')?.textContent?.trim(),
	)
	if (!shown || shown === 'All') throw new Error(`the level rail still shows ${shown ?? 'nothing'}`)
	return value
}

/** The top-left corner of the sketch viewport, where the legend and level rail sit. */
const clipCanvasCorner = (width, height) => async (page) => {
	const { x, y, w, h } = await canvasRect(page)
	return { x, y, width: Math.min(width, w), height: Math.min(height, h) }
}

/** Name a machine on the project, which G-code export needs and no bundled example sets. */
async function chooseMachine(page, name) {
	await page.evaluate(() => document.querySelector('.tree-row--project')?.click())
	await page.waitForTimeout(1500)
	await setUiSelect(page, 'None', name, '.panel-left')
}

/** Open the CAM panel's Export G-code dialog and wait for it to prepare a program. */
async function openExportDialog(page) {
	await page.getByRole('button', { name: /^Export$/ }).first().click()
	await page.waitForSelector('.dialog-body--gcode-export', { timeout: 60000 })
	await page.waitForTimeout(4000)
}

/** The operations the CAM panel currently lists, by the name it puts in its own
    show/hide labels — the only place the panel spells each one out in full. */
const operationNames = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('.panel-right button')]
			.map((b) => (b.getAttribute('aria-label') ?? '').match(/^(?:Show|Hide) toolpath for (.+)$/)?.[1])
			.filter(Boolean),
	)

/** Open one of the operation properties' collapsible groups. It reports its state
    through aria-expanded, so a group that is already open is left alone. */
async function openPropertiesGroup(page, title) {
	await page.evaluate((want) => {
		const header = [...document.querySelectorAll('.panel-right .disclosure-section__header')].find(
			(b) => b.querySelector('.disclosure-section__title')?.textContent.trim().toLowerCase() === want,
		)
		if (!header) {
			const seen = [...document.querySelectorAll('.panel-right .disclosure-section__title')]
				.map((e) => e.textContent.trim())
				.join(', ')
			throw new Error(`no properties group "${want}"; the panel offers: ${seen}`)
		}
		if (header.getAttribute('aria-expanded') !== 'true') header.click()
	}, title.toLowerCase())
	await page.waitForTimeout(1500)
}

/** Turn one legend toggle on or off. Like the move types, it reports through
    aria-pressed, so its class says nothing about whether it is on. */
async function toggleLegendItem(page, name, on = true) {
	await expandLegend(page)
	await page.evaluate(
		([label, want]) => {
			const button = [...document.querySelectorAll('.sketch-toolpath-vis .viewport-toolpath-vis__item')].find(
				(e) => e.textContent.trim() === label,
			)
			if (!button) throw new Error(`no legend item "${label}"`)
			if ((button.getAttribute('aria-pressed') === 'true') !== want) button.click()
		},
		[name, on],
	)
	await page.waitForTimeout(2500)
}

/** The Appearance or Language menu, which both use the same popover. */
async function openShellMenu(page, trigger, item) {
	await page.locator(trigger).click()
	await page.waitForSelector('.appearance-menu')
	await page.waitForTimeout(700)
	if (item) {
		await page.getByRole('menuitem', { name: item }).click()
		await page.waitForTimeout(1200)
	}
}

// --- 0.6.0 UI-authored projects ---------------------------------------------
// No store injection: these helpers follow the same New project and drawing
// controls as the manual. Each recipe gets a fresh browser context.
async function blankProjectDialog(page, type = 'Milling / routing', template = 'Blank imperial') {
	await page.getByRole('button', { name: 'New project', exact: true }).click()
	const dialog = page.locator('.dialog--new-project')
	await dialog.getByRole('button', { name: new RegExp(`^${template}`) }).click()
	await dialog.getByRole('radio', { name: type, exact: true }).click()
	return dialog
}

async function createBlankProject(page, type = 'Milling / routing', template = 'Blank imperial') {
	const dialog = await blankProjectDialog(page, type, template)
	if (type === 'Rotary') {
		// Round bar is the default; set the dimensions explicitly, in metric units.
		await dialog.getByLabel('Diameter', { exact: true }).fill('30')
		await dialog.getByLabel('Length', { exact: true }).fill('120')
	}
	await dialog.getByRole('button', { name: 'Create project', exact: true }).click()
	await dialog.waitFor({ state: 'hidden' })
	await page.waitForTimeout(1200)
}

/** Points on an untouched rectangular stock view. Mirrors viewTransform.ts's
    base fit (42 canvas pixels of padding), using the canvas backing dimensions
    so this also works at the harness's 2x device scale. No zoom/pan before use. */
async function stockPoint(page, x, y, width = 4, height = 3) {
	return page.locator('.sketch-canvas').evaluate((canvas, values) => {
		const [px, py, w, h] = values
		const r = canvas.getBoundingClientRect()
		const scale = Math.min((canvas.width - 84) / w, (canvas.height - 84) / h)
		return {
			x: r.x + ((canvas.width - w * scale) / 2 + px * scale) * r.width / canvas.width,
			y: r.y + ((canvas.height - h * scale) / 2 + (h - py) * scale) * r.height / canvas.height,
		}
	}, [x, y, width, height])
}

async function clickStock(page, x, y, width = 4, height = 3) {
	const p = await stockPoint(page, x, y, width, height)
	const c = await canvasRect(page)
	await clickUntil(page, (p.x - c.x) / c.w, (p.y - c.y) / c.h)
}

/** One stock click that need not change the workflow panel's text, such as a
    spline control point: clickStock's retry would place the same point twice. */
async function clickStockOnce(page, x, y, width = 4, height = 3) {
	const p = await stockPoint(page, x, y, width, height)
	await page.mouse.click(p.x, p.y)
	await page.waitForTimeout(500)
}

async function drawStockRectangle(page, x1, y1, x2, y2) {
	await pickShape(page, 'Add feature rectangle')
	await clickStock(page, x1, y1)
	await clickStock(page, x2, y2)
	await page.keyboard.press('Escape')
	await page.waitForTimeout(600)
}

async function switchFace(page, face) {
	await page.getByRole('button', { name: /^Current face:/ }).click()
	await page.getByRole('menuitemradio', { name: face, exact: true }).click()
	await page.waitForTimeout(1000)
}

async function showOtherSide(page) {
	await page.getByRole('button', { name: /^Current face:/ }).click()
	const eye = page.getByRole('menuitemcheckbox', { name: 'Show other side', exact: true })
	if ((await eye.getAttribute('aria-checked')) !== 'true') await eye.click()
	else await page.keyboard.press('Escape')
}

async function expandLeftProperties(page) {
	for (const header of await page.locator('.panel-left .disclosure-section__header').all()) {
		if ((await header.getAttribute('aria-expanded')) === 'false') await header.click()
	}
}

/** Select a property by its visible field title without relying on a label/input
    association (custom Select renders a button). Unlike setUiSelect this also
    works before a project has any toolpaths to wait for. */
async function chooseProperty(page, scope, title, option) {
	const field = page.locator(scope).getByText(title, { exact: true }).locator('..')
	await field.locator('.ui-select__trigger').click()
	await page.locator('.ui-select--open .ui-select__option').filter({ hasText: option }).first().click()
	await page.waitForTimeout(600)
	if (!(await field.locator('.ui-select__label').innerText()).includes(option)) {
		throw new Error(`${title} did not change to ${option}`)
	}
}

/** Library rows are checkbox labels; qualify by their exact name child so a
    1/4 inch endmill cannot accidentally pick the ball endmill beside it. */
async function importLibraryTool(page, name) {
	await page.getByRole('tab', { name: 'Tools', exact: true }).click()
	await page.getByRole('button', { name: /Import from library/ }).click()
	const dialog = page.locator('.dialog--tool-library')
	await dialog.getByRole('searchbox').fill(name)
	const row = dialog.locator('.tl-row').filter({ has: page.getByText(name, { exact: true }) })
	await row.getByRole('checkbox').check()
	await dialog.getByRole('button', { name: 'Import tool', exact: true }).click()
	await dialog.waitFor({ state: 'hidden' })
	await page.waitForTimeout(700)
}

/** The tutorial's exact part, shared by the context-menu, preview and export shots. */
async function quickStartPart(page, { operation = false } = {}) {
	await createBlankProject(page)
	await pickShape(page, 'Add feature rectangle')
	await clickStock(page, 0.5, 2.5)
	const opposite = await stockPoint(page, 3.5, 0.5)
	await page.mouse.move(opposite.x, opposite.y)
	await page.keyboard.press('Tab')
	const panel = page.locator('.canvas-workflow-panel--creation')
	await panel.getByLabel('Width', { exact: true }).fill('3')
	await panel.getByLabel('Height', { exact: true }).fill('2')
	await panel.getByRole('button', { name: 'Confirm', exact: true }).click()
	await page.keyboard.press('Escape')
	await pickShape(page, 'Add feature circle')
	await clickStock(page, 2, 1.5)
	await page.keyboard.press('Tab')
	await panel.getByLabel('Radius', { exact: true }).fill('0.75')
	await panel.getByRole('button', { name: 'Confirm', exact: true }).click()
	await page.keyboard.press('Escape')
	await page.locator('.tree-row--feature').filter({ hasText: 'Circle' }).first().click()
	await expandLeftProperties(page)
	await setNumberField(page, '.panel-left .z-range-slider__field--bot', '0.5')
	await importLibraryTool(page, '1/4" Endmill')
	await page.getByRole('tab', { name: 'Operations', exact: true }).click()
	if (operation) await addOperation(page, 'Circle', 'Pocket', 'Rough')
}

/** A two-sided block with an asymmetric Top blind pocket, a through hole, and
    a Bottom blind pocket. The through circle keeps its default full stock span. */
async function twoSidedPart(page, { operations = false } = {}) {
	await createBlankProject(page)
	await drawStockRectangle(page, 0.25, 2.75, 3.75, 0.25)
	await drawStockRectangle(page, 0.5, 2.5, 1.5, 1.75)
	await page.locator('.tree-row--feature').filter({ hasText: 'Rect 2' }).first().click()
	await expandLeftProperties(page)
	await setNumberField(page, '.panel-left .z-range-slider__field--bot', '0.5')
	await pickShape(page, 'Add feature circle')
	await clickStock(page, 3, 2.25)
	await page.keyboard.press('Tab')
	await page.locator('.canvas-workflow-panel--creation').getByLabel('Radius', { exact: true }).fill('0.2')
	await page.locator('.canvas-workflow-panel--creation').getByRole('button', { name: 'Confirm', exact: true }).click()
	await page.keyboard.press('Escape')
	if (operations) {
		await importLibraryTool(page, '1/4" Endmill')
		await page.getByRole('tab', { name: 'Operations', exact: true }).click()
		await addOperation(page, 'Rect 2', 'Pocket', 'Rough')
	}
	await switchFace(page, 'Bottom')
	await drawStockRectangle(page, 1.75, 1.5, 2.75, 0.75)
	await page.locator('.tree-row--feature').filter({ hasText: 'Rect 4' }).first().click()
	await expandLeftProperties(page)
	// Top's blind outlines are ghosts, so the first Bottom outline can infer Add.
	// This fixture specifically wants a blind cavity on that face.
	await chooseProperty(page, '.panel-left', 'Operation', 'Subtract')
	await setNumberField(page, '.panel-left .z-range-slider__field--bot', '0.5')
	if (operations) {
		// Add's caption is now Add to Bottom; addOperation's old /^Add$/ opener
		// intentionally stays unchanged for its existing single-setup recipes.
		await page.getByRole('button', { name: 'Add to Bottom', exact: true }).click()
		await page.locator('.cam-operation-item').filter({ hasText: /^Pocket/ }).getByRole('button', { name: 'Rough', exact: true }).click()
		await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
	}
	await showOtherSide(page)
}

async function duplicateMachine(page, name) {
	await page.locator('.tree-row--project').click()
	await page.getByText(/Manage machines/).first().click()
	const manager = page.locator('.dialog--machine-manager')
	await manager.getByRole('button', { name: new RegExp(`^${name}`) }).first().click()
	await manager.getByRole('button', { name: 'Duplicate to edit', exact: true }).click()
	await page.locator('.dialog--machine-editor').waitFor()
}

/** A machine-editor select by its field title. The label wraps the select, so its
    accessible name includes the option texts and an exact getByLabel never matches. */
const editorSelect = (editor, title) =>
	editor.locator('label.machine-editor-field').filter({
		has: editor.page().locator('.machine-editor-label').getByText(title, { exact: true }),
	}).locator('select')

/** Crop one complete editor group after scrolling it into view. */
const clipMachineGroup = (field) => async (page) => {
	const group = page.locator('.dialog--machine-editor .dialog-section-group').filter({
		has: page.getByText(field, { exact: true }),
	})
	await group.scrollIntoViewIfNeeded()
	return group.evaluate((el) => {
		const r = el.getBoundingClientRect()
		const body = el.closest('.dialog-body').getBoundingClientRect()
		const x = Math.max(0, Math.floor(r.left - 8))
		const y = Math.max(Math.floor(body.top), Math.floor(r.top - 8))
		const bottom = Math.min(r.bottom + 8, body.bottom, window.innerHeight)
		if (r.top < body.top - 1 || r.bottom > body.bottom + 1) throw new Error('machine group does not fit; do not capture clipped fields')
		return { x, y, width: Math.ceil(Math.min(r.right + 8, window.innerWidth) - x), height: Math.floor(bottom - y) }
	})
}

async function rotaryTurn(page) {
	await createBlankProject(page, 'Rotary', 'Blank metric')
	await switchFace(page, 'Around')
	await pickShape(page, 'Turn')
	await page.getByLabel('Start from chuck end (mm)', { exact: true }).fill('20')
	await page.getByLabel('Length (mm)', { exact: true }).fill('80')
	await page.getByLabel('Diameter (mm)', { exact: true }).fill('24')
	await page.locator('.rotary-solid-panel').getByRole('button', { name: 'Create', exact: true }).click()
	await page.locator('.rotary-solid-panel').waitFor({ state: 'hidden' })
	await page.locator('.tree-row--feature').filter({ hasText: 'Turn' }).first().waitFor()
}

async function threadOnTurn(page) {
	await pickShape(page, 'Thread')
	await page.getByLabel('Start from chuck end (mm)', { exact: true }).fill('30')
	await page.getByLabel('Length (mm)', { exact: true }).fill('50')
	await page.getByLabel('Pitch (mm)', { exact: true }).fill('3')
	await page.getByLabel('Starts', { exact: true }).fill('1')
	await page.getByLabel('Depth (mm)', { exact: true }).fill('1')
	await page.locator('.rotary-panel__surface-note').filter({ hasText: /Ø24/ }).waitFor()
}

async function plasmaPart(page) {
	const dialog = await blankProjectDialog(page, 'Plasma', 'Blank metric')
	await dialog.getByLabel('Width', { exact: true }).fill('100')
	await dialog.getByLabel('Height', { exact: true }).fill('75')
	await dialog.getByLabel('Thickness', { exact: true }).fill('2')
	await dialog.getByRole('button', { name: 'Create project', exact: true }).click()
	await dialog.waitFor({ state: 'hidden' })
	await page.waitForTimeout(1200)
	await importLibraryTool(page, '45 A Plasma — 2 mm mild steel (example)')
	await pickShape(page, 'Add feature rectangle')
	await clickStock(page, 15, 60, 100, 75)
	await clickStock(page, 85, 15, 100, 75)
	await page.keyboard.press('Escape')
	for (const x of [35, 65]) {
		await pickShape(page, 'Add feature circle')
		await clickStock(page, x, 37.5, 100, 75)
		await page.keyboard.press('Tab')
		const panel = page.locator('.canvas-workflow-panel--creation')
		// Large enough that the default arc lead-in pierces with safe clearance (no warning).
		await panel.getByLabel('Radius', { exact: true }).fill('12')
		await panel.getByRole('button', { name: 'Confirm', exact: true }).click()
		await page.keyboard.press('Escape')
	}
	await page.getByRole('tab', { name: 'Operations', exact: true }).click()
	const rows = page.locator('.tree-row--feature')
	await rows.nth(0).click()
	for (let i = 1; i < 3; i++) await rows.nth(i).click({ modifiers: ['ControlOrMeta'] })
	await page.getByRole('button', { name: 'Add', exact: true }).first().click()
	await page.locator('.cam-operation-item').filter({ hasText: /^Plasma through-cut/ }).getByRole('button', { name: 'Add', exact: true }).click()
	await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
	await page.waitForTimeout(1500)
}

/** Add a rotary rough or finish to the selected rotary model and wait for its path. */
async function addRotaryOp(page, feature, kind = 'Rotary rough') {
	const before = new Set(await operationNames(page))
	await page.getByRole('tab', { name: 'Operations', exact: true }).click()
	await page.locator('.tree-row--feature').filter({ hasText: feature }).first().click()
	await page.getByRole('button', { name: /^Add(?: to Around)?$/, exact: true }).first().click()
	await page.locator('.cam-operation-item').filter({ hasText: new RegExp(`^${kind}`) }).getByRole('button', { name: 'Add', exact: true }).click()
	await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
	await page.waitForTimeout(1500)
	const added = (await operationNames(page)).filter((n) => !before.has(n))
	if (!added.length) throw new Error(`adding ${kind} to ${feature} created no operation`)
	return added[0]
}

/** Open the 3D view and give the scene time to build. */
async function show3D(page) {
	await page.getByRole('tab', { name: /3D view/i }).click()
	await page.waitForTimeout(3500)
}

/** Orbit the centre view by dragging; positive dy lowers the camera toward the bar's side. */
async function orbitView(page, dx, dy) {
	const view = await page.locator('.centre-view--active').boundingBox()
	const x = view.x + view.width * 0.5
	const y = view.y + view.height * 0.5
	await page.mouse.move(x, y)
	await page.mouse.down()
	await page.mouse.move(x + dx, y + dy, { steps: 20 })
	await page.mouse.up()
	await page.mouse.move(1, 1)
	await page.waitForTimeout(1800)
}

/** Zoom the centre view in about a point, given as fractions of the view. */
async function zoomView(page, steps, fx = 0.5, fy = 0.5) {
	const view = await page.locator('.centre-view--active').boundingBox()
	await page.mouse.move(view.x + view.width * fx, view.y + view.height * fy)
	for (let i = 0; i < steps; i++) {
		await page.mouse.wheel(0, -240)
		await page.waitForTimeout(240)
	}
	await page.mouse.move(1, 1)
	await page.waitForTimeout(1500)
}

/** Zoom the centre view out about a point, given as fractions of the view. The
    simulation frames the cut, and a fit that ignores the clamps leaves them clipped. */
async function zoomOutView(page, steps, fx = 0.5, fy = 0.5) {
	const view = await page.locator('.centre-view--active').boundingBox()
	await page.mouse.move(view.x + view.width * fx, view.y + view.height * fy)
	for (let i = 0; i < steps; i++) {
		await page.mouse.wheel(0, 240)
		await page.waitForTimeout(240)
	}
	await page.mouse.move(1, 1)
	await page.waitForTimeout(1500)
}

/** Fill one field of the open rotary panel (Turn, Polygon, Thread or Flutes). */
async function rotaryField(page, label, value) {
	await page.locator('.canvas-workflow-panel').getByLabel(label, { exact: true }).fill(String(value))
}

/** Create the rotary panel's model or pattern and wait for its tree row. */
async function createRotary(page, row) {
	await page.locator('.canvas-workflow-panel').getByRole('button', { name: 'Create', exact: true }).click()
	await page.locator('.canvas-workflow-panel').waitFor({ state: 'hidden' })
	await page.locator('.tree-row--feature').filter({ hasText: row }).first().waitFor()
	await page.waitForTimeout(1200)
}

/** Press the selected feature's Start at turn surface, so its first pass is not in air. */
async function startAtTurnSurface(page) {
	await page.locator('.panel-left').getByRole('button', { name: 'Start at turn surface', exact: true }).click()
	await page.waitForTimeout(1200)
}

/** A rotary Create leaves the shape drawer open over the tree; close it for the shot. */
async function closeShapeDrawer(page) {
	await page.addStyleTag({ content: '.toolbar-creation-picker__drawer { display: none !important; }' })
	await page.waitForTimeout(300)
}

/** Collapse the project panel with the « handle at the left of the view tabs, so the
    canvas reaches the window's left edge. A rotary workflow panel's background is
    translucent: parked over the tree its labels ("Construction", "Delete feature",
    the feature count) show through it, over plain canvas only the grid does. */
async function collapseProjectPanel(page) {
	await page.locator('#panel-handle-left').click()
	await page.waitForTimeout(900)
	const width = await page.locator('.panel-left').evaluate((el) => el.getBoundingClientRect().width)
	if (width > 0) throw new Error(`the project panel did not collapse: ${Math.round(width)}px wide`)
}

/** Drag a rotary panel by its handle to the canvas's left margin, centred on it,
    the way a user gets it off the sketch. The drag is a real pointer drag on the
    panel's own handle; nothing about the panel is hidden or restyled. */
async function parkRotaryPanelOnCanvas(page) {
	const target = await page.evaluate(() => {
		const panel = document.querySelector('.canvas-workflow-panel--rotary').getBoundingClientRect()
		const handle = document.querySelector('.canvas-workflow-panel__handle').getBoundingClientRect()
		const canvas = document.querySelector('.sketch-canvas').getBoundingClientRect()
		return {
			grabX: handle.x + 40,
			grabY: handle.y + handle.height / 2,
			wantX: Math.round(canvas.x) + 12,
			wantY: Math.round(canvas.y + canvas.height / 2 - panel.height / 2),
			panelX: panel.x,
			panelY: panel.y,
		}
	})
	await page.mouse.move(target.grabX, target.grabY)
	await page.mouse.down()
	await page.mouse.move(
		target.grabX + target.wantX - target.panelX,
		target.grabY + target.wantY - target.panelY,
		{ steps: 18 },
	)
	await page.mouse.up()
	await page.waitForTimeout(700)
	const landed = await page.locator('.canvas-workflow-panel--rotary').evaluate(
		(el) => el.getBoundingClientRect().x,
	)
	if (Math.abs(landed - target.wantX) > 2) {
		throw new Error(`the rotary panel did not park on the canvas margin: x=${Math.round(landed)}`)
	}
}

/** Measured on this app build at a 2x device scale: one 120 px wheel notch out
    scales the sketch view by 0.9128, so the drawn bar shrinks by that per notch. */
const SKETCH_ZOOM_NOTCH = 0.9128

/** Fit the bar, shrink it to `barWidth` CSS px and shift it right until its left
    edge clears the parked rotary panel. The whole bar then sits on plain canvas
    beside the panel, with the 120 mm and Ø30 mm labels, which are drawn just
    outside it, still inside the canvas. */
async function frameBarBesidePanel(page, barWidth = 490) {
	await page.getByRole('button', { name: 'Zoom to model', exact: true }).click()
	await page.waitForTimeout(700)
	const box = await page.evaluate(() => {
		const canvas = document.querySelector('.sketch-canvas').getBoundingClientRect()
		const panel = document.querySelector('.canvas-workflow-panel--rotary').getBoundingClientRect()
		return { x: canvas.x, y: canvas.y, w: canvas.width, h: canvas.height, panelRight: panel.right }
	})
	const fitWidth = box.w - 84
	const notches = Math.max(0, Math.round(Math.log(barWidth / fitWidth) / Math.log(SKETCH_ZOOM_NOTCH)))
	const canvasCentre = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
	// Zooming about the canvas centre keeps the bar where the fit put it: centred.
	await page.mouse.move(canvasCentre.x, canvasCentre.y)
	for (let i = 0; i < notches; i++) {
		await page.mouse.wheel(0, 120)
		await page.waitForTimeout(240)
	}
	await page.mouse.move(1, 1)
	await page.waitForTimeout(900)
	const zoomedWidth = fitWidth * SKETCH_ZOOM_NOTCH ** notches
	const dx = box.panelRight + 24 - (canvasCentre.x - zoomedWidth / 2)
	// Shift+drag on empty canvas below the panel pans the view; the drawing follows
	// the pointer one CSS pixel for one.
	const from = { x: canvasCentre.x, y: box.y + box.h - 40 }
	await page.mouse.move(from.x, from.y)
	await page.keyboard.down('Shift')
	await page.mouse.down()
	await page.mouse.move(from.x + dx, from.y, { steps: 20 })
	await page.mouse.up()
	await page.keyboard.up('Shift')
	await page.waitForTimeout(900)
	await page.mouse.move(1, 1)
	await page.waitForTimeout(600)
}

/** A plain 30 mm round bar with Around work: a pocket, engraved text and V-carved text. */
async function aroundExamplePart(page) {
	await createBlankProject(page, 'Rotary', 'Blank metric')
	await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
	await importLibraryTool(page, '6 mm Endmill')
	await importLibraryTool(page, '12 mm 60° V-Bit')
	await page.getByRole('tab', { name: 'Operations', exact: true }).click()
	await switchFace(page, 'Around')
	await pickShape(page, 'Add feature rectangle')
	await clickUntil(page, 0.38, 0.36)
	await clickUntil(page, 0.5, 0.64)
	await page.keyboard.press('Escape')
	await placeText(page, { words: 'OAK', height: 12, fx: 0.56, fy: 0.42 })
	await placeText(page, { words: 'CNC', height: 14, fx: 0.56, fy: 0.62, outline: true })
	// Text starts through the whole bar; give it an ordinary carving depth.
	for (const words of ['OAK', 'CNC']) {
		await page.locator('.tree-row--feature').filter({ hasText: words }).first().click()
		await expandLeftProperties(page)
		await setNumberField(page, '.panel-left .z-range-slider__field--bot', '29')
	}
	const ops = []
	ops.push(await addOperation(page, 'Rect', 'Pocket', 'Rough'))
	ops.push(await addOperation(page, 'OAK', 'Engrave'))
	// Medial: the offset V-carve's wrapped path is too heavy for a software-GL 3D view.
	ops.push(await addOperation(page, 'CNC', 'V-carve medial'))
	return ops
}

/** Lay several screenshots side by side on a blank page, for a paired figure. */
async function pairShots(page, shots) {
	const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
	await page.setContent(
		`<body style="margin:0;background:${background}"><div id="pair" style="display:inline-flex;gap:16px;padding:16px;align-items:flex-start">` +
			shots.map((s) => `<img style="width:${s.width}px" src="data:image/png;base64,${s.png}">`).join('') +
			'</div></body>',
	)
	await page.waitForTimeout(300)
}

const RECIPES = [
	// M6 additions.
	{
		id: 'quickstart-outer-rectangle',
		asset: 'quickstart/new-rect.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await createBlankProject(page)
			await pickShape(page, 'Add feature rectangle')
			await clickStock(page, 0.5, 2.5)
			const opposite = await stockPoint(page, 3.5, 0.5)
			await page.mouse.move(opposite.x, opposite.y, { steps: 8 })
			await page.waitForTimeout(800)
		},
		clip: clipCanvas,
	},
	{
		id: 'quickstart-inner-circle',
		asset: 'quickstart/new-circle.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// The tutorial's rectangle, confirmed, then the circle still being drawn.
			await createBlankProject(page)
			await pickShape(page, 'Add feature rectangle')
			await clickStock(page, 0.5, 2.5)
			const opposite = await stockPoint(page, 3.5, 0.5)
			await page.mouse.move(opposite.x, opposite.y)
			await page.keyboard.press('Tab')
			const panel = page.locator('.canvas-workflow-panel--creation')
			await panel.getByLabel('Width', { exact: true }).fill('3')
			await panel.getByLabel('Height', { exact: true }).fill('2')
			await panel.getByRole('button', { name: 'Confirm', exact: true }).click()
			await page.keyboard.press('Escape')
			await pickShape(page, 'Add feature circle')
			await clickStock(page, 2, 1.5)
			const edge = await stockPoint(page, 2.75, 1.5)
			await page.mouse.move(edge.x, edge.y, { steps: 8 })
			await page.waitForTimeout(800)
		},
		clip: clipCanvas,
	},
	{
		id: 'quickstart-import-tool',
		asset: 'quickstart/import-tool.png',
		viewport: { width: 1440, height: 1000 },
		async steps(page) {
			await createBlankProject(page)
			await page.getByRole('tab', { name: 'Tools', exact: true }).click()
			await page.getByRole('button', { name: /Import from library/ }).click()
			const dialog = page.locator('.dialog--tool-library')
			const row = dialog.locator('.tl-row').filter({ has: page.getByText('1/4" Endmill', { exact: true }) })
			await row.getByRole('checkbox').check()
			await page.mouse.move(1, 1)
			await page.waitForTimeout(600)
		},
		clip: clipDialog('.dialog--tool-library', 0),
	},
	{
		id: 'quickstart-preview-3d',
		asset: 'quickstart/preview-3dview.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await quickStartPart(page, { operation: true })
			await show3D(page)
			await page.mouse.move(1, 1)
		},
		clip: clipCentreView,
	},
	{
		id: 'quickstart-preview-simulation',
		asset: 'quickstart/preview-simulation.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await quickStartPart(page, { operation: true })
			const [op] = await operationNames(page)
			await simulateResult(page, op, { detail: 1200, through: [op] })
			await page.mouse.move(1, 1)
		},
		clip: clipCentreView,
	},
	{
		id: 'workspace-layout',
		asset: 'fundamentals/workspace/workspace-layout.png',
		fixture: 'T Style guitar body',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.waitForTimeout(3000)
			await page.mouse.move(1, 1)
			// Number the six regions the guide refers to.
			await page.evaluate(() => {
				const left = document.querySelector('.panel-left').getBoundingClientRect()
				const right = document.querySelector('.panel-right').getBoundingClientRect()
				const centre = document.querySelector('.centre-view--active, .sketch-canvas').getBoundingClientRect()
				const marks = [
					[left.right + 260, left.top / 2],
					[left.left / 2, left.top + 300],
					[left.left + 150, left.top + 30],
					[centre.left + 60, centre.top + 60],
					[right.right - 40, right.top + 30],
					[left.right + 260, (Math.max(left.bottom, right.bottom) + window.innerHeight) / 2],
				]
				marks.forEach(([x, y], i) => {
					const el = document.createElement('div')
					el.textContent = String(i + 1)
					el.style.cssText = `position:fixed;left:${x - 13}px;top:${y - 13}px;width:26px;height:26px;border-radius:50%;background:#fff;color:#111;font:700 16px/26px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 3px #111;z-index:99999;pointer-events:none`
					document.body.appendChild(el)
				})
			})
			await page.waitForTimeout(300)
		},
		clip: null,
	},
	{
		id: 'workspace-views',
		asset: 'fundamentals/workspace/workspace-views.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// The tutorial part in Sketch, 3D view and Simulation, side by side.
			await quickStartPart(page, { operation: true })
			const [op] = await operationNames(page)
			const shots = []
			const shoot = async () => {
				await page.mouse.move(1, 1)
				await page.waitForTimeout(1500)
				const clip = await clipCentreView(page)
				shots.push({ width: Math.round(clip.width * 0.6), png: (await page.screenshot({ clip })).toString('base64') })
			}
			await shoot()
			await show3D(page)
			await shoot()
			await simulateResult(page, op, { detail: 1200, through: [op] })
			await shoot()
			await pairShots(page, shots)
		},
		clip: clipDialog('#pair', 0),
	},
	{
		id: 'quickstart-new-project-dialog',
		asset: 'quickstart/new-project.png',
		viewport: { width: 1440, height: 1000 },
		async steps(page) {
			await blankProjectDialog(page)
			await page.mouse.move(1, 1)
			await page.waitForTimeout(600)
		},
		clip: clipDialog('.dialog--new-project', 8),
	},
	{
		id: 'quickstart-new-project',
		asset: 'quickstart/empty-workspace.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => createBlankProject(page),
		clip: null,
	},
	{
		id: 'quickstart-add-pocket',
		asset: 'quickstart/add-pocket-rough.png',
		// Wide enough that the Create operation submenu opens beside the menu.
		viewport: { width: 1800, height: 1000 },
		async steps(page) {
			await quickStartPart(page)
			// Open on the canvas, as in the original, so the circle is behind the menu.
			const point = await stockPoint(page, 2.3, 1.9)
			await page.mouse.click(point.x, point.y, { button: 'right' })
			await page.getByRole('button', { name: 'Create operation', exact: false }).hover()
			await page.getByRole('button', { name: 'Create pocket', exact: true }).hover()
		},
		// The menu and its submenu, with the circle and rectangle to their left.
		clip: (page) =>
			page.evaluate(() => {
				const leaf = (t) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(t) && b.getClientRects().length)
				const menu = leaf('Create operation').parentElement.getBoundingClientRect()
				const sub = leaf('Create drilling').parentElement.getBoundingClientRect()
				const canvas = document.querySelector('.sketch-canvas').getBoundingClientRect()
				const x = Math.max(canvas.x, menu.x - 420)
				const y = Math.max(canvas.y, menu.y - 70)
				const right = Math.min(window.innerWidth, sub.right + 16)
				const bottom = Math.min(canvas.bottom, menu.y + 470)
				return { x: Math.round(x), y: Math.round(y), width: Math.round(right - x), height: Math.round(bottom - y) }
			}),
	},
	{
		id: 'quickstart-preview-sketch',
		asset: 'quickstart/preview-sketch.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await quickStartPart(page, { operation: true })
			await expandLegend(page)
		},
		clip: clipCanvas,
	},
	{
		id: 'quickstart-machine-export',
		asset: 'quickstart/machine-and-export.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await quickStartPart(page, { operation: true })
			await chooseMachine(page, 'GRBL 1.1')
			await openExportDialog(page)
			await page.getByRole('checkbox', { name: /Emit tool changes/ }).check()
			await page.waitForTimeout(1500)
		},
		clip: clipDialog('.dialog-backdrop .dialog', 8),
	},
	{
		id: 'workspace-workflow-panel',
		asset: 'fundamentals/workspace/workflow-panel.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await createBlankProject(page)
			await pickShape(page, 'Add feature rectangle')
			await clickStock(page, 0.5, 2.5)
			const point = await stockPoint(page, 3, 1)
			await page.mouse.move(point.x, point.y, { steps: 8 })
		},
		clip: clipCanvas,
	},
	{
		id: 'workspace-face-control',
		asset: 'fundamentals/workspace/face-control.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// Leaves the workspace on Bottom, flipped about X, with the Top features
			// shown as ghosts behind the editable Bottom ones.
			await twoSidedPart(page)
			await page.getByRole('button', { name: /^Current face: Bottom/ }).click()
			await page.waitForTimeout(900)
		},
		// The tab row and its open menu, plus a strip of canvas below where the ghosts sit.
		clip: clipCentreTop(210),
	},
	{
		id: 'workspace-around-view',
		asset: 'fundamentals/workspace/around-view.png',
		// The CAM panel is folded away for this shot: the open menu is portalled to the body
		// and reaches past the centre panel, and a wider centre keeps the crop off it.
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await aroundExamplePart(page)
			await page.keyboard.press('Escape')
			// The sheet itself is the subject, and the same paths are already shown plain on
			// the rotary-features page: hide them so this shot is about choosing Around.
			await page.evaluate(() => {
				const el = [...document.querySelectorAll('button')].find(
					(b) => (b.getAttribute('aria-label') ?? '') === 'Hide all toolpaths',
				)
				if (el) el.click()
			})
			await page.waitForTimeout(2000)
			// Clear the selection so the selected operation does not outline a feature.
			await clickTo(page, 0.97, 0.97)
			await page.waitForTimeout(1200)
			await page.getByRole('button', { name: 'Hide CAM panel', exact: true }).click()
			await page.waitForTimeout(1200)
			// The canvas keeps the old fit until it is asked to frame the project again, so
			// without this the sheet sits off-centre and the crop clips a canvas overlay.
			await page.getByRole('button', { name: 'Zoom to model', exact: true }).click()
			await page.waitForTimeout(1500)
			await page.getByRole('button', { name: /^Current face: Around/ }).click()
			await page.waitForTimeout(700)
			// The Around entry explains itself through a native title tooltip, which no
			// screenshot can hold: hover the entry so the menu is shot from its real use.
			await page.getByRole('menuitemradio', { name: 'Around', exact: true }).hover()
			await page.waitForTimeout(1200)
		},
		clip: clipCentreTop('canvas'),
	},
	{
		id: 'workspace-sketch-overlays',
		asset: 'fundamentals/workspace/sketch-overlays.png',
		fixture: 'T Style guitar body',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByRole('button', { name: 'Hide all toolpaths', exact: true }).click()
			await page.getByRole('button', { name: 'Expand feature color legend', exact: true }).click()
		},
		clip: clipCanvas,
	},
	{
		id: 'features-first-solid-warning',
		asset: 'fundamentals/features-and-roles/first-solid-warning.png',
		// Tall enough for the warning, both rectangles and the Z fields at once.
		viewport: { width: 1440, height: 1150 },
		storage: { 'panel-split:left-center': '0.25', 'panel-split:project-tree': '0.6' },
		async steps(page) {
			await createBlankProject(page)
			await drawStockRectangle(page, 0.5, 2.5, 3.5, 0.5)
			await drawStockRectangle(page, 1, 2, 3, 1)
			const rows = page.locator('.tree-row--feature')
			await rows.filter({ hasText: 'Rect 2' }).dragTo(rows.filter({ hasText: 'Rect 1' }), { targetPosition: { x: 60, y: 2 } })
			await page.getByText(/First 2.5D feature must be/).waitFor()
			await rows.filter({ hasText: 'Rect 2' }).click()
			await expandLeftProperties(page)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'm2-project-type',
		asset: 'fundamentals/projects-and-files/project-type-tiles.png',
		viewport: { width: 1440, height: 1000 },
		steps: (page) => blankProjectDialog(page),
		clip: clipDialog('.dialog--new-project', 8),
	},
	{
		id: 'm2-face-menu',
		asset: 'fundamentals/setups-and-faces/face-menu.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await twoSidedPart(page)
			await page.getByRole('button', { name: /^Current face: Bottom/ }).click()
		},
		// Menu plus trigger: the trigger sits 6px above the menu.
		clip: (page) => page.evaluate(() => {
			const menu = document.querySelector('.face-switch__menu').getBoundingClientRect()
			const trigger = document.querySelector('.face-switch__trigger').getBoundingClientRect()
			const x = Math.floor(Math.min(menu.left, trigger.left) - 8)
			const y = Math.floor(trigger.top - 8)
			return { x, y, width: Math.ceil(Math.max(menu.right, trigger.right) + 8 - x), height: Math.ceil(menu.bottom + 8 - y) }
		}),
	},
	{
		id: 'm2-bottom-ghosts',
		asset: 'fundamentals/setups-and-faces/bottom-ghosts.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => twoSidedPart(page),
		clip: clipCanvas,
	},
	{
		id: 'm2-tree-faces',
		asset: 'fundamentals/feature-tree/face-sections.png',
		viewport: { width: 1440, height: 900 },
		storage: WIDE_TREE,
		steps: (page) => twoSidedPart(page),
		clip: clipDialog('.panel-tree', 0),
	},
	{
		id: 'm2-construction-reference',
		asset: 'fundamentals/construction-geometry/cross-face-reference.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await twoSidedPart(page)
			await switchFace(page, 'Top')
			await page.getByRole('button', { name: 'Create construction geometry', exact: true }).click()
			await page.getByRole('button', { name: 'Add construction rectangle', exact: true }).first().click()
			await clickStock(page, 0.75, 1.25)
			await clickStock(page, 1.25, 0.75)
			await page.keyboard.press('Escape')
			await switchFace(page, 'Bottom')
			await showOtherSide(page)
			await page.getByRole('button', { name: 'Create features', exact: true }).click()
			await pickShape(page, 'Add feature rectangle')
			await clickStock(page, 2.75, 2.5)
			// Top (1.25, 0.75) appears at (1.25, 2.25) after the X flip.
			// Leave this point hovered, not clicked, so the snap and workflow remain.
			const point = await stockPoint(page, 1.25, 2.25)
			await page.mouse.move(point.x + 30, point.y + 20)
			await page.mouse.move(point.x, point.y, { steps: 8 })
			await page.waitForTimeout(900)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'm2-setup-properties',
		asset: 'fundamentals/setups-and-faces/setup-properties.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await twoSidedPart(page, { operations: true })
			await page.getByRole('button', { name: 'Setup properties: Bottom', exact: true }).click()
			const dialog = page.getByRole('dialog', { name: 'Setup properties: Bottom', exact: true })
			// The default reference is a dowel on the first feature (Rect 1, the outline).
			await dialog.getByRole('button', { name: 'Add reference', exact: true }).click()
			await dialog.getByLabel('Operator notes', { exact: true }).fill('Flip about X. Locate on the same dowel and fence; touch off again before P02.')
			await dialog.getByRole('button', { name: 'Save setup', exact: true }).click()
			await page.getByRole('button', { name: 'Setup properties: Bottom', exact: true }).click()
		},
		clip: clipDialog('.dialog--setup', 8),
	},
	{
		id: 'm2-cam-setups',
		asset: 'cam-setup/working-with-operations/setup-cards.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		steps: (page) => twoSidedPart(page, { operations: true }),
		clip: clipCamThroughPropertiesHeader,
	},
	{
		id: 'm3-new-project',
		asset: 'rotary/overview/new-project-rotary.png',
		viewport: { width: 1440, height: 1000 },
		async steps(page) {
			const dialog = await blankProjectDialog(page, 'Rotary', 'Blank metric')
			await dialog.getByLabel('Diameter', { exact: true }).fill('30')
			await dialog.getByLabel('Length', { exact: true }).fill('120')
		},
		clip: clipDialog('.dialog--new-project', 8),
	},
	{
		id: 'm3-around-sheet',
		asset: 'rotary/overview/around-sheet.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await rotaryTurn(page)
			await importLibraryTool(page, '12 mm 60° V-Bit')
			await threadOnTurn(page)
			await page.locator('.canvas-workflow-panel--rotary').getByRole('button', { name: 'Create', exact: true }).click()
			await page.locator('.canvas-workflow-panel--rotary').waitFor({ state: 'hidden' })
			await page.locator('.tree-row--feature').filter({ hasText: 'Thread' }).first().waitFor()
			// The model band comes from the Turn's generated STL. The thread is
			// the separate canned feature; paths would obscure the A0/seam lines.
			// No operation exists yet, so there may be no toolpath toggle to press.
			const hide = page.getByRole('button', { name: 'Hide all toolpaths', exact: true })
			if (await hide.isVisible().catch(() => false)) await hide.click()
			await clickTo(page, 0.95, 0.95)
		},
		clip: clipCanvas,
	},
	{
		id: 'm3-rough-properties',
		asset: 'rotary/rotary-operations/rough-properties.png',
		// Tall enough for Cuts through Passes without scrolling the panel.
		viewport: { width: 1440, height: 1500 },
		storage: { ...CAM_OPS, 'panel-split:operations': '0.12' },
		async steps(page) {
			await rotaryTurn(page)
			await importLibraryTool(page, '6 mm Endmill')
			await page.getByRole('button', { name: 'Create regions', exact: true }).click()
			await page.getByRole('button', { name: 'Add region rectangle', exact: true }).first().click()
			await clickUntil(page, 0.30, 0.20)
			await clickUntil(page, 0.70, 0.80)
			await page.keyboard.press('Escape')
			await page.getByRole('button', { name: 'Create features', exact: true }).click()
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			await page.locator('.tree-row--feature').filter({ hasText: 'Turn' }).first().click()
			await page.locator('.tree-row--region').first().click({ modifiers: ['ControlOrMeta'] })
			await page.getByRole('button', { name: /^Add(?: to Around)?$/, exact: true }).first().click()
			await page.locator('.cam-operation-item').filter({ hasText: /^Rotary rough/ }).getByRole('button', { name: 'Add', exact: true }).click()
			await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
			// Keep the target, tool, depth/supports and Passes in one panel.
			for (const title of ['Identity', 'Speeds & feeds']) {
				const header = page.locator('.panel-right .disclosure-section__header').filter({ hasText: title })
				if (await header.count() && (await header.getAttribute('aria-expanded')) === 'true') await header.click()
			}
			await openPropertiesGroup(page, 'Strategy')
			await page.locator('.cam-cuts__chip[data-cut-filter="true"]').waitFor()
			await page.getByText('Chuck-end support', { exact: true }).waitFor()
			await page.getByText('Tail-end support', { exact: true }).waitFor()
			// Opening Strategy scrolls the panel; bring the Cuts chips back into view.
			await page.evaluate(() => {
				for (const el of document.querySelectorAll('.panel-right *')) if (el.scrollTop > 0) el.scrollTop = 0
			})
			await page.waitForTimeout(400)
		},
		clip: clipPropertiesTo('Stepover ratio'),
	},
	{
		id: 'm3-turn-panel',
		asset: 'rotary/rotary-features/turn-panel.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await createBlankProject(page, 'Rotary', 'Blank metric')
			// The default chuck extends outside the stock and participates in
			// Top's fit. Hide it and refit before using stockPoint coordinates.
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await page.getByRole('button', { name: 'Zoom to model', exact: true }).click()
			await page.waitForTimeout(600)
			// A plain diameter: Profile stays at None, and the three fields alone
			// make one Ø22 section from the chuck end.
			await pickShape(page, 'Turn')
			await rotaryField(page, 'Start from chuck end (mm)', 20)
			await rotaryField(page, 'Length (mm)', 70)
			await rotaryField(page, 'Diameter (mm)', 22)
			await closeShapeDrawer(page)
			await createRotary(page, 'Turn')
			// Creation has no live preview (the app needs a stored row to draw one),
			// so reopen the Turn it just made: the edit panel is the same form and
			// shows the section on the bar while its fields stay visible.
			await page.locator('.tree-row--feature').filter({ hasText: 'Turn' }).first().click()
			await page.waitForTimeout(500)
			await expandLeftProperties(page)
			await page.getByRole('button', { name: /^Edit turn/ }).click()
			await page.locator('.canvas-workflow-panel--rotary').waitFor()
			await page.waitForTimeout(1400)
			// The panel's own background is translucent, so it has to sit on bare
			// canvas: collapse the project tree, park the panel on the canvas's left
			// margin, then shrink the view until the whole bar clears the panel.
			await collapseProjectPanel(page)
			await parkRotaryPanelOnCanvas(page)
			await frameBarBesidePanel(page)
			await page.waitForTimeout(1200)
		},
		clip: clipPanelAndBar,
	},
	{
		id: 'm3-turn-profile-spline',
		asset: 'rotary/rotary-features/turn-profile-spline.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await createBlankProject(page, 'Rotary', 'Blank metric')
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await page.getByRole('button', { name: 'Zoom to model', exact: true }).click()
			await page.waitForTimeout(600)
			// A candle-holder half profile on Top, drawn as one closed outline: a
			// spline top edge from the chuck end to the far end, then a straight
			// bottom edge back along the axis (y = 15 on the 120 x 30 mm blank). The
			// bottom edge sits just above the axis; switching to Line before the
			// final drop keeps the spline from overshooting below it. Foot, waist and
			// bulb are followed by a long low neck to x 82, and only then does the top
			// edge climb: ~9.5 mm of height in ~7 mm of length, into a wide, gently
			// domed rim held from x 89 to x 93 before the short outer wall drops at
			// 97.2. The steep climb and the broad rim together make the far end read
			// as a cup lip rather than a long slant or a spike.
			await pickShape(page, 'Add feature composite')
			await clickStockOnce(page, 16, 15.4, 120, 30)
			await page.getByRole('button', { name: /^Spline \(S\)$/ }).click()
			await page.waitForTimeout(400)
			for (const [x, y] of [
				[18, 20], [23, 24.5], [33, 24.5], [40, 16.5], [46, 16.5],
				[53, 22.5], [61, 22.5], [67, 16.6], [74, 16.7],
				[80, 16.7], [82.5, 17.2], [84.5, 19.6], [86.5, 24],
				[88.5, 26.3], [91, 26.9], [93.5, 26.6],
			]) {
				await clickStockOnce(page, x, y, 120, 30)
			}
			// Line mode draws the drop to the far end and the closing click on the
			// start point adds the bottom edge back along the axis.
			await page.getByRole('button', { name: /^Line \(L\)$/ }).click()
			await page.waitForTimeout(400)
			await clickStockOnce(page, 97.2, 15.4, 120, 30)
			await clickStockOnce(page, 16, 15.4, 120, 30)
			await page.locator('.tree-row--feature').filter({ hasText: 'Composite' }).first().waitFor()
			await page.waitForTimeout(900)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(500)
			// The drawn outline is the profile: copy it and let the panel report the
			// start, length and diameter it stands for.
			await pickShape(page, 'Turn')
			await chooseProperty(page, '.rotary-panel__profile', 'Profile: pick a shape', 'Composite 1')
			await page.locator('.rotary-panel__profile-summary').waitFor()
			await closeShapeDrawer(page)
			// The feature label would sit on the drawn outline; hide labels for the shot.
			await page.getByRole('button', { name: 'Feature labels', exact: true }).click()
			await collapseProjectPanel(page)
			await parkRotaryPanelOnCanvas(page)
			await frameBarBesidePanel(page)
			await page.waitForTimeout(1400)
		},
		clip: clipPanelAndBar,
	},
	{
		id: 'm3-thread-panel',
		asset: 'rotary/rotary-features/thread-panel.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await rotaryTurn(page)
			await threadOnTurn(page)
		},
		clip: clipDialog('.canvas-workflow-panel--rotary', 12),
	},
	{
		id: 'm3-machine-axis',
		asset: 'cam-setup/machines/rotary-axis.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await createBlankProject(page, 'Rotary', 'Blank metric')
			await duplicateMachine(page, 'GRBL 1.1')
			const editor = page.locator('.dialog--machine-editor')
			await editorSelect(editor, 'Rotary axis').selectOption({ label: 'Bar along X' })
			await editorSelect(editor, 'Driven by').selectOption({ label: 'The Y motor' })
		},
		clip: clipMachineGroup('Rotary axis'),
	},
	{
		id: 'm4-plasma-properties',
		asset: 'operations/plasma-through-cut/operation-properties.png',
		// Plasma settings, Cuts, Tool and Feed in one unscrolled panel.
		viewport: { width: 1440, height: 2400 },
		storage: { ...CAM_OPS, 'panel-split:operations': '0.12' },
		steps: (page) => plasmaPart(page),
		clip: clipPropertiesTo('Feed'),
	},
	{
		id: 'm4-plasma-start',
		asset: 'operations/plasma-through-cut/pick-start.png',
		viewport: { width: 1440, height: 900 },
		storage: { ...CAM_OPS, 'panel-split:operations': '0.12' },
		async steps(page) {
			await plasmaPart(page)
			await page.getByRole('button', { name: 'Pick start point', exact: true }).click()
			const point = await stockPoint(page, 50, 60, 100, 75)
			await page.mouse.click(point.x, point.y)
			await page.getByTestId('plasma-start-dot').waitFor()
			await page.getByRole('button', { name: 'Use automatic start', exact: true }).waitFor()
			// A successful pick closes its panel; arm again to show the compact picker.
			await page.getByRole('button', { name: 'Pick start point', exact: true }).click()
			await page.locator('.canvas-workflow-panel--plasma-start').waitFor()
			await page.getByRole('button', { name: 'Reset all starts', exact: true }).scrollIntoViewIfNeeded()
		},
		clip: clipCanvasAndCam,
	},
	{
		id: 'm4-torch-fields',
		asset: 'cam-setup/tool-library/plasma-torch.png',
		// Every torch field, down to the QtPlasmaC material number, without scrolling.
		viewport: { width: 1440, height: 1500 },
		storage: { ...CAM_TOOLS, 'panel-split:tools': '0.12' },
		async steps(page) {
			await createBlankProject(page, 'Plasma', 'Blank metric')
			await importLibraryTool(page, '45 A Plasma — 2 mm mild steel (example)')
		},
		clip: clipPropertiesTo('QtPlasmaC material number (optional)'),
	},
	{
		id: 'm4-plasma-machine',
		asset: 'cam-setup/machines/plasma-pierce-mode.png',
		// The plasma group (kind, pierce, THC, heights) is taller than a 900px editor.
		viewport: { width: 1440, height: 1300 },
		async steps(page) {
			await createBlankProject(page, 'Plasma', 'Blank metric')
			await duplicateMachine(page, 'Grbl plasma')
			await editorSelect(page.locator('.dialog--machine-editor'), 'Pierce mode').selectOption({ label: 'G-code owns piercing (touch-off before each cut)' })
		},
		clip: clipMachineGroup('Machine kind'),
	},
	{
		id: 'm4-shopbot-export',
		asset: 'verify-export/gcode-export/shopbot-export.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await quickStartPart(page, { operation: true })
			await chooseMachine(page, 'ShopBot (SBP)')
			await openExportDialog(page)
			await page.getByRole('checkbox', { name: 'Emit tool changes (C9)', exact: true }).check()
			await page.getByRole('button', { name: 'Export .sbp', exact: true }).waitFor()
			await page.waitForTimeout(1500)
		},
		clip: clipDialog('.dialog-backdrop .dialog', 8),
	},
	{
		id: 'm3-stock-chuck',
		asset: 'rotary/overview/stock-chuck.png',
		viewport: { width: 1440, height: 1300 },
		storage: { 'panel-split:project-tree': '0.30', 'panel-split:left-center': '0.27' },
		async steps(page) {
			await createBlankProject(page, 'Rotary', 'Blank metric')
			// The brief pairs Stock and Chuck properties. The app shows one at a
			// time, so shoot each Properties panel and lay the two side by side.
			const props = page.locator('.panel-left section.panel').last()
			const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
			const shots = []
			for (const row of ['Stock', 'Chuck']) {
				await page.locator('.panel-tree').getByText(row, { exact: true }).first().click()
				await expandLeftProperties(page)
				await page.waitForTimeout(600)
				// Crop to the panel's content so the empty lower panel is left out.
				const clip = await props.evaluate((el) => {
					const r = el.getBoundingClientRect()
					const last = [...el.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.getClientRects().length)
						.reduce((b, e) => Math.max(b, e.getBoundingClientRect().bottom), r.top)
					return { x: r.x, y: r.y, width: r.width, height: Math.min(last + 20, r.bottom) - r.y }
				})
				shots.push({ width: Math.round(clip.width), png: (await page.screenshot({ clip })).toString('base64') })
			}
			await page.setContent(
				`<body style="margin:0;background:${background}"><div id="pair" style="display:inline-flex;gap:16px;padding:16px;align-items:flex-start">` +
					shots.map((s) => `<img style="width:${s.width}px" src="data:image/png;base64,${s.png}">`).join('') +
					'</div></body>',
			)
			await page.waitForTimeout(300)
		},
		clip: clipDialog('#pair', 0),
	},
	{
		id: 'm8-around-drawing',
		asset: 'rotary/rotary-features/around-drawing.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			await aroundExamplePart(page)
			await page.keyboard.press('Escape')
			await clickTo(page, 0.97, 0.97)
			await page.mouse.move(1, 1)
			await page.waitForTimeout(1500)
		},
		clip: clipCanvas,
	},
	{
		id: 'm8-around-3d',
		asset: 'rotary/rotary-features/around-3d.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			await aroundExamplePart(page)
			await show3D(page)
			// The wrapped V-carve path takes a while to build in 3D.
			await page.waitForTimeout(15000)
			await zoomView(page, 2, 0.5, 0.5)
		},
		clip: clipCentreView,
	},
	{
		id: 'm8-around-simulation',
		asset: 'rotary/rotary-features/around-simulation.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			await aroundExamplePart(page)
			// All three operations, so Visible scope; no op needs selecting.
			await page.getByRole('tab', { name: /Simulation/i }).click()
			await page.waitForTimeout(8000)
			await page.getByRole('button', { name: 'Visible', exact: true }).click()
			await page.waitForTimeout(3000)
			await page.evaluate(() => {
				const slider = [...document.querySelectorAll('input[type=range]')].find((i) => Number(i.max) >= 1000 && Number(i.min) >= 100)
				if (!slider) throw new Error('no detail slider')
				const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
				setter.call(slider, '1600')
				slider.dispatchEvent(new Event('input', { bubbles: true }))
				slider.dispatchEvent(new Event('change', { bubbles: true }))
			})
			await page.waitForTimeout(5000)
			await page.waitForFunction(() => !document.querySelector('.centre-view--active [role=progressbar], .centre-view--active .spinner, .centre-view--active [class*=spinner]'), null, { timeout: 300000 })
			await page.waitForTimeout(3000)
			await zoomView(page, 2, 0.5, 0.5)
		},
		clip: clipCentreViewWithBar,
	},
	{
		id: 'm8-chuck-tailstock-3d',
		asset: 'rotary/overview/chuck-tailstock-3d.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await rotaryTurn(page)
			await switchFace(page, 'Top')
			// A tailstock is a clamp of type Tailstock at the far end of the bar.
			await page.getByRole('button', { name: 'Add clamp', exact: true }).first().click()
			await page.waitForTimeout(800)
			// Drawn like a rectangle, over the tail end of the bar.
			await clickTo(page, 0.93, 0.45)
			await clickTo(page, 0.99, 0.62)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			// The new clamp is left selected, with its properties open.
			await expandLeftProperties(page)
			await chooseProperty(page, '.panel-left', 'Type', 'Tailstock')
			await show3D(page)
			await page.mouse.move(1, 1)
		},
		clip: clipCentreView,
	},
	{
		id: 'm8-machine-list',
		asset: 'cam-setup/machines/machine-list.png',
		// Tall enough for the whole built-in list and the legend without scrolling.
		viewport: { width: 1440, height: 1500 },
		async steps(page) {
			await createBlankProject(page, 'Rotary', 'Blank metric')
			await page.evaluate(() => document.querySelector('.tree-row--project')?.click())
			await page.waitForTimeout(1200)
			await page.getByText(/Manage machines/).first().click()
			await page.locator('.dialog--machine-manager .machine-manager-legend').waitFor()
			// A rotary machine selected, so the detail shows that it follows the bar.
			await page.locator('.dialog--machine-manager').getByRole('button', { name: /^grblHAL \+ rotary A/ }).first().click()
			await page.getByText(/Follows the bar \(now along X\)/).first().waitFor()
			await page.mouse.move(1, 1)
			await page.waitForTimeout(800)
		},
		clip: clipDialog('.dialog--machine-manager', 6),
	},
	{
		id: 'm8-surface-start',
		asset: 'rotary/rotary-features/surface-start.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			// Text drawn at the bar's surface over a smaller Turn starts in air.
			await rotaryTurn(page)
			await placeText(page, { words: 'OAK', height: 10, fx: 0.42, fy: 0.5 })
			await page.locator('.tree-row--feature').filter({ hasText: 'OAK' }).first().click()
			await page.locator('.panel-left').getByRole('button', { name: 'Start at turn surface', exact: true }).waitFor()
			await page.mouse.move(1, 1)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'm8-polygon-panel',
		asset: 'rotary/rotary-features/polygon-panel.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await createBlankProject(page, 'Rotary', 'Blank metric')
			await switchFace(page, 'Around')
			await pickShape(page, 'Polygon / hex')
			await rotaryField(page, 'Start from chuck end (mm)', 20)
			await rotaryField(page, 'Length (mm)', 40)
			await rotaryField(page, 'Sides', 6)
			await rotaryField(page, 'Across flats (mm)', 22)
			await closeShapeDrawer(page)
			await page.mouse.move(1, 1)
			await page.waitForTimeout(1500)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'm8-flutes-panel',
		asset: 'rotary/rotary-features/flutes-panel.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await rotaryTurn(page)
			await pickShape(page, 'Flutes')
			await rotaryField(page, 'Start from chuck end (mm)', 30)
			await rotaryField(page, 'Length (mm)', 50)
			await rotaryField(page, 'Flutes', 6)
			await rotaryField(page, 'Depth (mm)', 1.5)
			await page.locator('.rotary-panel__surface-note').filter({ hasText: /Ø24/ }).waitFor()
			await closeShapeDrawer(page)
			await page.mouse.move(1, 1)
			await page.waitForTimeout(1500)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'm8-turn-profile',
		asset: 'rotary/rotary-features/turn-profile.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			// A Turn with a Thread following it, both listed in the tree, in 3D.
			await rotaryTurn(page)
			await importLibraryTool(page, '12 mm 60° V-Bit')
			await threadOnTurn(page)
			await createRotary(page, 'Thread')
			await closeShapeDrawer(page)
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await page.locator('.tree-row--feature').filter({ hasText: 'Thread' }).first().click()
			await show3D(page)
			// Hiding the clamps scrolls the tree to them; bring Turn and Thread back.
			await page.locator('.tree-row--feature').filter({ hasText: 'Turn' }).first().scrollIntoViewIfNeeded()
			await zoomView(page, 1, 0.55, 0.55)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'm8-work-on-turn',
		asset: 'rotary/rotary-features/work-on-turn.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			await rotaryTurn(page)
			await importLibraryTool(page, '12 mm 60° V-Bit')
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			// V-carve needs outline text; skeleton text only offers Engrave.
			await placeText(page, { words: 'OAK', height: 10, fx: 0.42, fy: 0.5, outline: true })
			await page.locator('.tree-row--feature').filter({ hasText: 'OAK' }).first().click()
			await startAtTurnSurface(page)
			const op = await addOperation(page, 'OAK', 'V-carve')
			await show3D(page)
			await onlyToolpath(page, op)
			await zoomView(page, 2, 0.4, 0.45)
		},
		clip: clipCentreView,
	},
	{
		id: 'm8-square-sheet',
		asset: 'rotary/rotary-features/square-sheet.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			const dialog = await blankProjectDialog(page, 'Rotary', 'Blank metric')
			await chooseProperty(page, '.dialog--new-project', 'Shape', 'Square blank')
			await dialog.getByRole('button', { name: 'Create project', exact: true }).click()
			await dialog.waitFor({ state: 'hidden' })
			await page.waitForTimeout(1200)
			await switchFace(page, 'Around')
			await pickShape(page, 'Turn')
			await rotaryField(page, 'Start from chuck end (mm)', 20)
			await rotaryField(page, 'Length (mm)', 160)
			await rotaryField(page, 'Diameter (mm)', 36)
			await createRotary(page, 'Turn')
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await importLibraryTool(page, '6 mm Endmill')
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			await page.keyboard.press('Escape')
			await pickShape(page, 'Add feature rectangle')
			await clickUntil(page, 0.5, 0.42)
			await clickUntil(page, 0.62, 0.58)
			await page.keyboard.press('Escape')
			await page.locator('.tree-row--feature').filter({ hasText: 'Rect' }).first().click()
			await startAtTurnSurface(page)
			await addOperation(page, 'Rect', 'Pocket', 'Rough')
			await show3D(page)
			await zoomView(page, 2)
		},
		clip: clipCentreView,
	},
	{
		id: 'm8-pass-directions',
		asset: 'rotary/rotary-operations/pass-directions.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			await rotaryTurn(page)
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await importLibraryTool(page, '6 mm Ball Endmill')
			const op = await addRotaryOp(page, 'Turn', 'Rotary finish')
			await show3D(page)
			await onlyToolpath(page, op)
			const shots = []
			const clip = await clipCentreView(page)
			const half = { ...clip, width: Math.round(clip.width * 0.82), x: clip.x + Math.round(clip.width * 0.09) }
			shots.push({ width: half.width, png: (await page.screenshot({ clip: half })).toString('base64') })
			// The new operation is already selected; clicking its row again would clear that.
			await openPropertiesGroup(page, 'Strategy')
			await setUiSelect(page, 'Along the bar', 'Around the bar')
			await page.mouse.move(1, 1)
			await page.waitForTimeout(2000)
			shots.push({ width: half.width, png: (await page.screenshot({ clip: half })).toString('base64') })
			await pairShots(page, shots)
		},
		clip: clipDialog('#pair', 0),
	},
	{
		id: 'm8-helix-rings',
		// A coarse stepover so the helix turns and the end rings read as lines.
		asset: 'rotary/rotary-operations/helix-rings.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			await rotaryTurn(page)
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await importLibraryTool(page, '6 mm Ball Endmill')
			const op = await addRotaryOp(page, 'Turn', 'Rotary finish')
			// The new operation is already selected; clicking its row again would clear that.
			await openPropertiesGroup(page, 'Strategy')
			await setUiSelect(page, 'Along the bar', 'Around the bar')
			await page.evaluate(() => {
				const label = [...document.querySelectorAll('.panel-right *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Stepover ratio')
				const input = label?.closest('label, .properties-field, div')?.querySelector('input:not([type=checkbox])')
				if (!input) throw new Error('no Stepover ratio input')
				input.setAttribute('data-capture', 'stepover')
			})
			await page.locator('.panel-right').getByRole('checkbox', { name: 'Continuous helix' }).check()
			await page.locator('[data-capture=stepover]').fill('0.6')
			await page.locator('[data-capture=stepover]').press('Enter')
			await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
			await page.waitForTimeout(1500)
			await show3D(page)
			await onlyToolpath(page, op)
			await zoomView(page, 1, 0.3, 0.45)
		},
		clip: clipCentreView,
	},
	{
		id: 'm8-other-models',
		asset: 'rotary/rotary-operations/other-models.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			// A bolt: a hex head beside a Turn that overlaps it. The Turn's
			// rough cuts the shank and leaves the head standing.
			await createBlankProject(page, 'Rotary', 'Blank metric')
			await switchFace(page, 'Around')
			await pickShape(page, 'Polygon / hex')
			await rotaryField(page, 'Start from chuck end (mm)', 20)
			await rotaryField(page, 'Length (mm)', 20)
			await rotaryField(page, 'Across flats (mm)', 25)
			await createRotary(page, 'Hex')
			await pickShape(page, 'Turn')
			await rotaryField(page, 'Start from chuck end (mm)', 38)
			await rotaryField(page, 'Length (mm)', 62)
			await rotaryField(page, 'Diameter (mm)', 16)
			await createRotary(page, 'Turn')
			await closeShapeDrawer(page)
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await importLibraryTool(page, '6 mm Endmill')
			const op = await addRotaryOp(page, 'Turn', 'Rotary rough')
			// Visible scope: the new operation is already selected, and the helper's
			// click on its name would clear that and leave Selected showing nothing.
			await simulateResult(page, op, { detail: 1200, through: [op] })
		},
		clip: clipCentreViewWithBar,
	},
	{
		id: 'm3-finish-simulation',
		asset: 'rotary/rotary-operations/finish-simulation.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			// A square blank turned over its middle: the machined round band sits
			// between the square material the chuck and tailstock still hold.
			const dialog = await blankProjectDialog(page, 'Rotary', 'Blank metric')
			await chooseProperty(page, '.dialog--new-project', 'Shape', 'Square blank')
			await dialog.getByLabel('Side', { exact: true }).fill('40')
			await dialog.getByLabel('Length', { exact: true }).fill('120')
			await dialog.getByRole('button', { name: 'Create project', exact: true }).click()
			await dialog.waitFor({ state: 'hidden' })
			await page.waitForTimeout(1200)
			// A tailstock is a clamp of type Tailstock at the far end of the bar. The
			// new project opens on Top, which is the face the clamp is drawn on.
			await page.getByRole('button', { name: 'Add clamp', exact: true }).first().click()
			await page.waitForTimeout(800)
			await clickTo(page, 0.93, 0.45)
			await clickTo(page, 0.99, 0.62)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await expandLeftProperties(page)
			await chooseProperty(page, '.panel-left', 'Type', 'Tailstock')
			await switchFace(page, 'Around')
			await pickShape(page, 'Turn')
			await rotaryField(page, 'Start from chuck end (mm)', 30)
			await rotaryField(page, 'Length (mm)', 60)
			await rotaryField(page, 'Diameter (mm)', 24)
			await createRotary(page, 'Turn')
			await closeShapeDrawer(page)
			// Clamps stay visible: the shot is about what holds the square ends.
			await importLibraryTool(page, '6 mm Ball Endmill')
			const rough = await addRotaryOp(page, 'Turn', 'Rotary rough')
			const finish = await addRotaryOp(page, 'Turn', 'Rotary finish')
			// Visible scope: the new operation is already selected, and the helper's
			// click on its name would clear that and leave Selected showing nothing.
			await simulateResult(page, finish, { detail: 1200, through: [rough, finish] })
			// The simulation frames the cut, which leaves the square ends and both
			// clamps outside the view. Start from a known camera, swing round to look
			// across the bar rather than down it, then pull back until both clamps fit.
			await page.getByRole('button', { name: 'Camera view', exact: true }).click()
			await page.getByRole('menuitemradio', { name: 'Isometric view', exact: true }).click()
			await page.waitForTimeout(1500)
			await orbitView(page, 44, 9)
			await zoomOutView(page, 3, 0.5, 0.55)
			await page.mouse.move(1, 1)
			await page.waitForTimeout(2000)
		},
		clip: clipCentreViewWithBar,
	},	{
		id: 'm8-bust-finish-simulation',
		asset: 'rotary/rotary-operations/bust-finish-simulation.png',
		fixture: 'app:work/busto-rect-stock.camj',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			await switchFace(page, 'Around')
			await simulateResult(page, 'Rotary finish', { detail: 1480, through: ['Rotary rough', 'Rotary finish'] })
			await page.waitForFunction(() => !document.querySelector('.centre-view--active [role=progressbar], .centre-view--active [class*=spinner]'), null, { timeout: 300000 })
			await page.waitForTimeout(3000)
			// Nearer side-on than the default view, where the square end hides the face.
			await orbitView(page, 110, 0)
			await zoomOutView(page, 1)
		},
		clip: clipCentreViewWithBar,
	},

	{
		id: 'm3-bar-3d',
		asset: 'verify-export/3d-view/bar-3d.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			// A 30 mm round bar held by the chuck and a tailstock, turned down to Ø24
			// over its middle so plain bar stays visible at both ends.
			await createBlankProject(page, 'Rotary', 'Blank metric')
			// A tailstock is a clamp of type Tailstock at the far end of the bar. The
			// new project opens on Top, which is the face the clamp is drawn on.
			await page.getByRole('button', { name: 'Add clamp', exact: true }).first().click()
			await page.waitForTimeout(800)
			await clickTo(page, 0.93, 0.45)
			await clickTo(page, 0.99, 0.62)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await expandLeftProperties(page)
			await chooseProperty(page, '.panel-left', 'Type', 'Tailstock')
			await switchFace(page, 'Around')
			await pickShape(page, 'Turn')
			await rotaryField(page, 'Start from chuck end (mm)', 60)
			await rotaryField(page, 'Length (mm)', 40)
			await rotaryField(page, 'Diameter (mm)', 24)
			await createRotary(page, 'Turn')
			// One Around cut on the plain bar between the chuck and the Turn. Text on
			// Around starts through the whole bar, so give it a carving depth.
			await placeText(page, { words: 'OAK', height: 11, fx: 0.42, fy: 0.42 })
			await page.locator('.tree-row--feature').filter({ hasText: 'OAK' }).first().click()
			await expandLeftProperties(page)
			await setNumberField(page, '.panel-left .z-range-slider__field--bot', '28')
			await importLibraryTool(page, '6 mm Endmill')
			const rough = await addRotaryOp(page, 'Turn', 'Rotary rough')
			// A stock rough is a dense helix that reads as a solid skin. Fewer radial
			// layers and wider wraps leave the path legible as lines round the bar.
			await setNumberField(page, '.panel-right label.properties-field:has-text("Stepdown") input', '1.5')
			await openPropertiesGroup(page, 'Strategy')
			await page.evaluate(() => {
				const label = [...document.querySelectorAll('.panel-right *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Stepover ratio')
				const input = label?.closest('label, .properties-field, div')?.querySelector('input:not([type=checkbox])')
				if (!input) throw new Error('no Stepover ratio input')
				input.setAttribute('data-capture', 'stepover')
			})
			await page.locator('[data-capture=stepover]').fill('0.8')
			await page.locator('[data-capture=stepover]').press('Enter')
			await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
			await page.waitForTimeout(1500)
			await addOperation(page, 'OAK', 'Engrave')
			await show3D(page)
			await onlyToolpath(page, rough)
			// A side view with a little elevation and azimuth, so the wrapped rough path
			// reads round the bar and the Around cut shows on its top surface, with the
			// whole bar between its clamps in frame. The chuck body is much wider than the
			// bar, so pull the camera back until both workholders are wholly inside the
			// viewport instead of letting the chuck run off the left edge.
			await page.getByRole('button', { name: 'Camera view', exact: true }).click()
			await page.getByRole('menuitemradio', { name: 'Front view', exact: true }).click()
			await page.waitForTimeout(1500)
			await orbitView(page, 0, -100)
			await orbitView(page, 20, 0)
			await zoomOutView(page, 1, 0.5, 0.5)
			await page.mouse.move(1, 1)
			await page.waitForTimeout(2000)
		},
		// The bar and its workholding are a wide band across the tall viewport; crop the
		// empty grid above and below them instead of shrinking the figure on the page.
		// Trim the left edge too: the workspace splitter shows there as a 1 px sliver.
		clip: (page) =>
			page.locator('.centre-view--active').evaluate((el) => {
				const r = el.getBoundingClientRect()
				const left = Math.round(r.x) + 2
				return {
					x: left,
					y: Math.round(r.y + r.height * 0.223),
					width: Math.round(r.right) - left,
					height: Math.round(r.height * 0.513),
				}
			}),
	},
	{
		id: 'm8-export-zero-a',
		asset: 'rotary/rotary-operations/export-zero-a.png',
		viewport: { width: 1440, height: 1000 },
		async steps(page) {
			await rotaryTurn(page)
			await importLibraryTool(page, '6 mm Endmill')
			await addRotaryOp(page, 'Turn', 'Rotary rough')
			await chooseMachine(page, 'grblHAL + rotary A')
			await openExportDialog(page)
			await page.getByText(/Start with A zeroed at 0 up/).first().waitFor()
			await page.mouse.move(1, 1)
		},
		clip: clipDialog('.dialog-backdrop .dialog', 8),
	},
	{
		id: 'm8-top-bottom',
		asset: 'rotary/overview/top-bottom.png',
		viewport: { width: 1440, height: 900 },
		storage: { ...CAM_OPS, 'panel-split:operations': '0.12' },
		async steps(page) {
			const dialog = await blankProjectDialog(page, 'Rotary', 'Blank metric')
			await chooseProperty(page, '.dialog--new-project', 'Shape', 'Square blank')
			await dialog.getByRole('button', { name: 'Create project', exact: true }).click()
			await dialog.waitFor({ state: 'hidden' })
			await page.waitForTimeout(1200)
			await page.getByRole('button', { name: 'Hide all clamps', exact: true }).click()
			await importLibraryTool(page, '6 mm Endmill')
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			await pickShape(page, 'Add feature rectangle')
			await clickUntil(page, 0.4, 0.4)
			await clickUntil(page, 0.6, 0.6)
			await page.keyboard.press('Escape')
			await addOperation(page, 'Rect', 'Pocket', 'Rough')
			await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
			await show3D(page)
		},
		clip: clipCentreView,
	},
	{
		id: 'm4-plasma-kerf',
		asset: 'operations/plasma-through-cut/kerf-pierces.png',
		viewport: { width: 1440, height: 900 },
		storage: { ...CAM_OPS, 'panel-split:operations': '0.12' },
		// Sketch half of the brief; the low-angle 3D view is a hand shot.
		steps: (page) => plasmaPart(page),
		clip: clipCanvas,
	},
	{
		id: 'feature-tree-sections',
		asset: 'fundamentals/feature-tree/tree-sections.png',
		fixture: 'PureCutCNC',
		// The tree needs ~940px of panel to show every section without scrolling, which
		// is taller than a 1050px screen allows. A virtual viewport has no such limit.
		viewport: { width: 1440, height: 2000 },
		storage: WIDE_TREE,
		clip: (page) =>
			page.evaluate(() => {
				const panel = document.querySelector('.panel-tree').getBoundingClientRect()
				const rows = [...document.querySelector('.panel-content').children]
				const last = rows[rows.length - 1].getBoundingClientRect()
				return {
					x: Math.round(panel.x),
					y: Math.round(panel.y),
					width: Math.round(panel.width),
					height: Math.round(last.bottom - panel.y + 12),
				}
			}),
	},
	{
		id: 'feature-tree-properties',
		asset: 'fundamentals/feature-tree/properties.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: WIDE_TREE,
		async steps(page) {
			await page.getByText('Rect 2', { exact: true }).first().click()
			await page.getByRole('button', { name: 'Expand properties panel' }).first().click()
			await page.waitForSelector('.dialog--panel-expand')
			// Both sections start collapsed, so the dialog would otherwise show no fields.
			const headers = page.locator('.dialog--panel-expand .disclosure-section__header')
			for (let i = 0; i < (await headers.count()); i++) {
				const header = headers.nth(i)
				if ((await header.getAttribute('aria-expanded')) === 'false') await header.click()
			}
		},
		clip: clipDialog('.dialog--panel-expand'),
	},
	{
		id: 'feature-tree-context-menu',
		asset: 'fundamentals/feature-tree/context-menu.png',
		fixture: 'PureCutCNC',
		// Taller than the documented viewport so the menu is not pinned against the
		// bottom edge, which would crop its last entries.
		viewport: { width: 1440, height: 1000 },
		storage: WIDE_TREE,
		steps: (page) => page.getByText('Rect 1', { exact: true }).first().click({ button: 'right' }),
		clip: (page) =>
			page.evaluate(() => {
				const menu = [...document.querySelectorAll('div,ul')]
					.filter((el) => {
						const text = el.textContent ?? ''
						return text.includes('Create operation') && text.includes('Delete') && el.children.length > 3
					})
					.pop()
				const panel = document.querySelector('.panel-tree').getBoundingClientRect()
				return {
					x: Math.round(panel.x),
					y: Math.round(panel.y),
					width: Math.round(panel.width),
					height: Math.round(menu.getBoundingClientRect().bottom + 10 - panel.y),
				}
			}),
	},
	{
		id: 'stock-properties',
		asset: 'fundamentals/stock-origin-units/stock-properties.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		steps: (page) => page.getByText('Stock', { exact: true }).first().click(),
		clip: clipWorkspaceLeft,
	},
	{
		id: 'origin-placement',
		asset: 'fundamentals/stock-origin-units/origin-placement.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		steps: (page) => page.getByText('Origin', { exact: true }).first().click(),
		clip: clipWorkspaceLeft,
	},
	{
		id: 'projects-new-project',
		asset: 'fundamentals/projects-and-files/new-project-dialog.png',
		viewport: { width: 1440, height: 1000 },
		async steps(page) {
			await page.getByRole('button', { name: 'New project' }).first().click()
			const dialog = page.locator('.dialog--new-project')
			await dialog.waitFor()
			// Blank imperial matches the tutorial's 4 x 3 x 0.75 in stock. Its Stock row is
			// three editable fields, which is what the page needs to show.
			await dialog.getByRole('button', { name: /^Blank imperial/ }).click()
			await dialog.locator('#new-project-stock-width').waitFor()
			await page.mouse.move(1, 1)
			await page.waitForTimeout(600)
		},
		clip: clipDialog('.dialog--new-project', 8),
	},
	{
		id: 'units-conversion',
		asset: 'fundamentals/stock-origin-units/unit-conversion.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await page.getByRole('button', { name: /Change project units/ }).first().click()
			await page.waitForSelector('.dialog--unit-conversion')
		},
		clip: clipDialog('.dialog--unit-conversion'),
	},
	{
		id: 'construction-geometry',
		asset: 'fundamentals/construction-geometry/construction-geometry.png',
		// The only bundled example that actually contains construction geometry.
		fixture: 'T Style guitar body',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		steps: (page) =>
			page.evaluate(() => {
				const row = [...document.querySelectorAll('.panel-content *')].find(
					(el) => el.children.length === 0 && el.textContent?.trim() === 'Construction',
				)
				row?.scrollIntoView({ block: 'center' })
			}),
		clip: clipWorkspaceLeft,
	},
	{
		id: 'tablet-workspace',
		asset: 'fundamentals/tablet-and-touch/tablet-workspace.png',
		fixture: 'PureCutCNC',
		// A touch screen with no hover is what switches the app to the tablet layout;
		// the size is an iPad-class landscape viewport.
		viewport: { width: 1180, height: 820 },
		context: { hasTouch: true },
		// Lock and Multi sit on top of the feature-colour legend at this viewport, so
		// collapse the legend rather than photograph two controls overlapping.
		// 0.6.0 starts the legend collapsed already (purecutcnc#1105).
		collapseLegend: true,
		clip: null, // the whole layout is the subject
	},

	// --- Design: drawing tools -------------------------------------------------
	// These draw on the empty Untitled project rather than a bundled example: a tool
	// shot wants nothing else on the canvas, and empty is default state, so there is
	// no fixture file to keep in step with the app. Every shape is left PENDING and
	// never committed, so the project stays empty and the recipe repeats cleanly.
	{
		id: 'drawing-shape-drawer',
		asset: 'design/drawing-tools/shape-drawer.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => page.getByRole('button', { name: 'Choose feature shape' }).click(),
		// The rail as well as the drawer: the point of the shot is where the drawer opens from.
		clip: (page) =>
			page.evaluate(() => {
				const drawer = document.querySelector('.toolbar-creation-picker__drawer').getBoundingClientRect()
				const rail = [...document.querySelectorAll('button')]
					.map((b) => b.getBoundingClientRect())
					.filter((r) => r.width > 0 && r.x < 60 && r.y > 40 && r.y < 500)
				const top = Math.min(drawer.top, ...rail.map((r) => r.top))
				const bottom = Math.max(drawer.bottom, ...rail.map((r) => r.bottom))
				const m = 10
				return {
					x: 0,
					y: Math.round(top - m),
					width: Math.round(drawer.right + m),
					height: Math.round(bottom - top + m * 2),
				}
			}),
	},
	{
		id: 'drawing-creation-target',
		asset: 'design/drawing-tools/creation-target.png',
		viewport: { width: 1440, height: 900 },
		clip: (page) =>
			page.evaluate(() => {
				const names = ['Create features', 'Create lines', 'Create regions', 'Create construction geometry']
				const rects = names
					.map((n) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.getAttribute('title')) === n))
					.filter(Boolean)
					.map((el) => el.getBoundingClientRect())
				const x = Math.min(...rects.map((r) => r.x))
				const y = Math.min(...rects.map((r) => r.y))
				const right = Math.max(...rects.map((r) => r.right))
				const bottom = Math.max(...rects.map((r) => r.bottom))
				// 6px only: a wider margin catches a sliver of the shape drawer below.
				const m = 6
				return {
					x: Math.max(0, Math.round(x - m)),
					y: Math.round(y - m),
					width: Math.round(right - x + m * 2),
					height: Math.round(bottom - y + m * 2),
				}
			}),
	},
	{
		id: 'drawing-typed-dimensions',
		asset: 'design/drawing-tools/typed-dimensions.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickTo(page, 0.26, 0.30)
			// Tab is what swaps the panel for the typed-entry form.
			await page.keyboard.press('Tab')
			await page.waitForTimeout(700)
			// Real values rather than the 0 the form opens with, so the shot also shows the
			// pending rectangle tracking what is typed.
			const fields = page.locator('.canvas-workflow-panel input')
			await fields.nth(0).fill('2.5')
			await page.waitForTimeout(350)
			await fields.nth(1).fill('1.5')
			await page.waitForTimeout(700)
		},
		clip: clipCanvas,
	},
	{
		id: 'drawing-rectangle',
		asset: 'design/drawing-tools/rectangle.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			// Rectangle is the rail's default shape, so it needs no drawer visit.
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickTo(page, 0.22, 0.32)
			// Held on hover: the second corner is never clicked, so the rectangle stays pending.
			await moveTo(page, 0.70, 0.72)
		},
		clip: clipCanvas,
	},
	{
		id: 'drawing-circle',
		asset: 'design/drawing-tools/circle.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature circle')
			await clickTo(page, 0.48, 0.55)
			// Level with the centre, so grid snapping yields a round radius rather than 1.0753.
			await moveTo(page, 0.72, 0.55)
		},
		clip: clipCanvas,
	},
	{
		id: 'drawing-ellipse',
		asset: 'design/drawing-tools/ellipse.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature ellipse')
			await clickTo(page, 0.48, 0.56)
			await moveTo(page, 0.74, 0.34)
		},
		clip: clipCanvas,
	},
	{
		id: 'drawing-polygon',
		asset: 'design/drawing-tools/polygon.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature polygon')
			for (const [fx, fy] of [[0.24, 0.72], [0.32, 0.34], [0.64, 0.30], [0.76, 0.62]]) {
				await clickTo(page, fx, fy)
			}
			// Left open on purpose: an unfinished chain is what shows Finish/Undo/Cancel.
			await moveTo(page, 0.48, 0.80)
		},
		clip: clipCanvas,
	},
	{
		id: 'drawing-spline',
		asset: 'design/drawing-tools/spline.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature spline')
			// A single hump: a zig-zag makes the closed profile self-intersect and the panel
			// then carries a warning that has nothing to do with the spline tool.
			for (const [fx, fy] of [[0.20, 0.66], [0.34, 0.40], [0.54, 0.34], [0.70, 0.44]]) {
				await clickTo(page, fx, fy)
			}
			await moveTo(page, 0.80, 0.66)
		},
		clip: clipCanvas,
	},
	{
		id: 'drawing-composite',
		asset: 'design/drawing-tools/composite.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature composite')
			await clickTo(page, 0.22, 0.66)
			await clickTo(page, 0.36, 0.66)
			await page.getByRole('button', { name: /^Arc \(A\)$/ }).click()
			await page.waitForTimeout(450)
			await clickTo(page, 0.52, 0.36)
			await page.getByRole('button', { name: /^Spline \(S\)$/ }).click()
			await page.waitForTimeout(450)
			await clickTo(page, 0.68, 0.56)
			await moveTo(page, 0.80, 0.36)
		},
		clip: clipCanvas,
	},

	{
		id: 'arranging-nest-before',
		asset: 'design/arranging/alphabet-before-nesting.png',
		fixture: 'site/fixtures/nest-alphabet.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.waitForTimeout(700)
		},
		clip: clipCanvas,
	},
	{
		id: 'arranging-nest-on-stock',
		asset: 'design/arranging/nest-on-stock.png',
		fixture: 'site/fixtures/nest-alphabet.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			const panel = await runAlphabetNest(page)
			await panel.getByRole('button', { name: 'Parts (26)', exact: true }).click()
			await page.waitForTimeout(700)
		},
		clip: clipDialog('.canvas-workflow-panel--nest', 16),
	},
	{
		id: 'arranging-nest-result',
		asset: 'design/arranging/nest-result.png',
		fixture: 'site/fixtures/nest-alphabet.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			const panel = await runAlphabetNest(page)
			await panel.getByRole('button', { name: 'Accept nest', exact: true }).click({ noWaitAfter: true })
			await page.waitForTimeout(1200)
		},
		clip: clipCanvas,
	},
	{
		id: 'arranging-scale-taper',
		asset: 'design/arranging/scale-taper.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			// Twelve per-copy labels would cover the ring, and the taper is the subject here.
			await page.locator('[title="Hide feature labels"]').first().click()
			await page.waitForTimeout(600)
			await pickShape(page, 'Add feature circle')
			// A small circle: twelve of them have to fit round the ring without overlapping.
			await clickTo(page, 0.46, 0.26)
			await clickTo(page, 0.495, 0.26)
			await page.waitForTimeout(1100)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(700)
			await clickTo(page, 0.46, 0.26)
			await page.waitForTimeout(900)
			await distribute(page, 'Radial')
			await page.getByRole('button', { name: /Pick center/i }).first().click()
			await page.waitForTimeout(700)
			await clickTo(page, 0.46, 0.46)
			await page.waitForTimeout(1300)
			const field = (i) => page.locator('.canvas-workflow-panel input[type=number]').nth(i)
			await field(0).fill('12')
			await page.waitForTimeout(700)
			await field(2).fill('100')
			await page.waitForTimeout(500)
			await field(3).fill('10')
			await page.waitForTimeout(2200)
			// Committed rather than previewed, deliberately: every previewed copy carries a
			// "Feature distribution preview" label that the Feature labels toggle does not
			// control, and twelve of them overlap into mush. The taper itself is the subject,
			// so the real copies read better. The preview is correct since #813 was fixed.
			await page.getByRole('button', { name: 'Create copies' }).first().click()
			await page.waitForTimeout(2500)
		},
		clip: clipCanvas,
	},

	// --- Design: backdrop images -----------------------------------------------
	{
		id: 'backdrop-alignment',
		asset: 'design/backdrop-images/backdrop-alignment.png',
		viewport: { width: 1440, height: 900 },
		storage: SHORT_TREE,
		collapseLegend: true,
		async steps(page) {
			await page.locator('[title="Hide feature labels"]').first().click()
			await page.waitForTimeout(500)
			await page.getByText('Backdrop', { exact: true }).first().click()
			await page.waitForTimeout(900)
			// The picker is a hidden file input, so the image goes straight in.
			await page.locator('input[type=file]').first().setInputFiles(join(siteRoot, 'fixtures/backdrop-bracket.png'))
			await page.waitForTimeout(2500)
			// Dim it, or traced geometry does not read over the image.
			await page.locator('.panel-left input[type=range]').first().fill('35')
			await page.waitForTimeout(800)
			// Trace the upper bolt hole. Its centre lands on 1.125, 1.875 in, which is a grid
			// point, so snapping puts the circle concentric instead of dragging it off.
			await pickShape(page, 'Add feature circle')
			await clickUntil(page, 0.293, 0.407)
			await clickUntil(page, 0.326, 0.407)
			await page.waitForTimeout(1200)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			// Loading renames the tree row to the file, so "Backdrop" would now match the
			// status bar's visibility toggle and hide the image.
			await page.getByText('backdrop-bracket', { exact: true }).first().click()
			await page.waitForTimeout(1200)
		},
		clip: clipWorkspaceLeft,
	},

	// --- Design: text ----------------------------------------------------------
	{
		id: 'text-add-dialog',
		asset: 'design/text/add-text-dialog.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await pickShape(page, 'Add feature text')
			await page.waitForTimeout(1300)
			const dialog = page.locator('.dialog--import')
			await dialog.locator('textarea').first().fill('PURECUT')
			// These are custom dropdowns, not <select>: click to open, then pick the option.
			// (The Text layout panel, confusingly, does use real <select> elements.)
			await dialog.getByRole('button', { name: 'Skeleton' }).click()
			await page.waitForTimeout(700)
			await page.getByText('Outline', { exact: true }).first().click()
			await page.waitForTimeout(1000)
		},
		clip: clipDialog('.dialog--import', 20),
	},
	{
		id: 'text-layout',
		asset: 'design/text/text-layout.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			// Small source text: with Fit set to fill the span the run is sized by the guide,
			// so a short original stays tucked behind the panel instead of overrunning the shot.
			await placeText(page, { words: 'PURECUT', height: 0.15, fx: 0.28, fy: 0.3 })
			await pickShape(page, 'Add feature spline')
			for (const [fx, fy] of [[0.22, 0.62], [0.4, 0.5], [0.58, 0.64], [0.76, 0.52]]) {
				await clickTo(page, fx, fy)
				await page.waitForTimeout(800)
			}
			await page.getByRole('button', { name: 'Finish' }).first().click()
			await page.waitForTimeout(1500)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(700)
			await page.getByText('PURECUT', { exact: true }).first().click()
			await page.waitForTimeout(1000)
			await distribute(page, 'Text layout')
			await page.locator('.canvas-workflow-panel select').first().selectOption({ label: 'Along a path' })
			await page.waitForTimeout(1300)
			await page.getByRole('button', { name: /Pick guide/i }).first().click()
			await page.waitForTimeout(800)
			// Away from the ends: a click near the spline's middle misses it.
			await clickTo(page, 0.58, 0.64)
			await page.waitForTimeout(1400)
			const fit = page.locator('.canvas-workflow-panel select').filter({ hasText: 'Keep text size' }).first()
			await fit.selectOption({ label: 'Fill the span' })
			await page.waitForTimeout(1500)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'text-expanded-glyphs',
		asset: 'design/text/expanded-glyphs.png',
		viewport: { width: 1440, height: 900 },
		storage: WIDE_TREE,
		collapseLegend: true,
		async steps(page) {
			// One label per glyph feature piles up on the canvas, and the tree carries the
			// structure that this visual is about.
			await page.locator('[title="Hide feature labels"]').first().click()
			await page.waitForTimeout(600)
			// Outline text, and letters that all have counters: the page's point is that a
			// glyph such as O yields an outer and an inner outline, which skeleton text
			// cannot show at all.
			await placeText(page, { words: 'PRO', height: 0.8, fx: 0.34, fy: 0.4, outline: true })
			await page.getByText('PRO', { exact: true }).first().click()
			await page.waitForTimeout(1000)
			// Expand text to features sits inside SHAPE, which opens collapsed.
			for (const header of await page.locator('.disclosure-section__header').all()) {
				if ((await header.getAttribute('aria-expanded')) === 'false') {
					await header.click()
					await page.waitForTimeout(400)
				}
			}
			await page.getByRole('button', { name: 'Expand text to features' }).first().click()
			await page.waitForTimeout(3000)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'text-counter-route',
		asset: 'design/text/counter-route.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await createTextRoute(page, { words: 'O', kind: 'Edge in', fx: 0.27 })
			await clickTo(page, 0.84, 0.84)
			await page.waitForTimeout(1200)
		},
		clip: clipTextContours,
	},

	// --- Design: dimensions and constraints ------------------------------------
	{
		id: 'dimensions-on-part',
		asset: 'design/dimensions-and-constraints/dimensions-on-part.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.24, 0.34)
			await clickUntil(page, 0.52, 0.56)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			// A circle as well, so a radius dimension has something to measure.
			await pickShape(page, 'Add feature circle')
			await clickUntil(page, 0.7, 0.45)
			await clickUntil(page, 0.78, 0.45)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(700)
			await addDimension(page, 'Horizontal dimension')
			await clickTo(page, 0.24, 0.34)
			await clickTo(page, 0.52, 0.34)
			await clickTo(page, 0.38, 0.27)
			await page.waitForTimeout(900)
			await addDimension(page, 'Vertical dimension')
			await clickTo(page, 0.24, 0.34)
			await clickTo(page, 0.24, 0.56)
			await clickTo(page, 0.17, 0.45)
			await page.waitForTimeout(900)
			await addDimension(page, 'Radius dimension')
			// Centre first, then a point on the edge.
			await clickTo(page, 0.7, 0.45)
			await page.waitForTimeout(800)
			await clickTo(page, 0.8, 0.34)
			await page.waitForTimeout(1000)
			// Select one of them, so the shot also shows a dimension being edited.
			await clickTo(page, 0.38, 0.27)
			await page.waitForTimeout(1000)
		},
		clip: clipCanvas,
	},
	{
		id: 'constraints-panel',
		asset: 'design/dimensions-and-constraints/constraint-panel.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.22, 0.32)
			await clickUntil(page, 0.36, 0.46)
			await page.waitForTimeout(900)
			await clickUntil(page, 0.56, 0.5)
			await clickUntil(page, 0.7, 0.64)
			await page.waitForTimeout(1200)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.29, 0.39)
			await page.waitForTimeout(800)
			await page.getByRole('button', { name: 'Add constraint' }).first().click()
			await page.waitForTimeout(900)
			await clickTo(page, 0.36, 0.46)
			await page.waitForTimeout(1000)
			await clickTo(page, 0.56, 0.5)
			await page.waitForTimeout(1200)
		},
		clip: clipCanvas,
	},

	// --- Design: arranging -----------------------------------------------------
	{
		id: 'arranging-distribute-grid',
		asset: 'design/arranging/distribute-grid.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			// Each previewed copy carries a "Feature distribution preview" label, and six of
			// them overlap into mush.
			await page.locator('[title="Hide feature labels"]').first().click()
			await page.waitForTimeout(600)
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.2, 0.46)
			await clickUntil(page, 0.27, 0.53)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.235, 0.495)
			await page.waitForTimeout(800)
			await distribute(page, 'Grid')
			const field = (i) => page.locator('.canvas-workflow-panel input[type=number]').nth(i)
			await field(0).click()
			await page.keyboard.press('ArrowUp')
			await page.waitForTimeout(600)
			await field(1).click()
			await page.keyboard.press('ArrowUp')
			await page.waitForTimeout(600)
			await field(2).fill('0.6')
			await page.keyboard.press('Tab')
			await field(3).fill('0.6')
			await page.keyboard.press('Tab')
			await page.waitForTimeout(1800)
		},
		clip: clipCanvas,
	},
	{
		id: 'arranging-distribute-radial',
		asset: 'design/arranging/distribute-radial.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.44, 0.22)
			await clickUntil(page, 0.52, 0.3)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.48, 0.26)
			await page.waitForTimeout(800)
			await distribute(page, 'Radial')
			await page.getByRole('button', { name: /Pick center/i }).first().click()
			await page.waitForTimeout(700)
			await clickTo(page, 0.48, 0.52)
			await page.waitForTimeout(1200)
			await page.locator('.canvas-workflow-panel input[type=number]').first().fill('8')
			await page.waitForTimeout(1600)
		},
		clip: clipCanvas,
	},
	{
		id: 'arranging-distribute-path',
		asset: 'design/arranging/distribute-path.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.2, 0.24)
			await clickUntil(page, 0.27, 0.31)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			// A separate outline for the copies to follow.
			await pickShape(page, 'Add feature spline')
			for (const [fx, fy] of [[0.24, 0.62], [0.4, 0.48], [0.58, 0.64], [0.76, 0.5]]) {
				await clickTo(page, fx, fy)
				await page.waitForTimeout(800)
			}
			await page.getByRole('button', { name: 'Finish' }).first().click()
			await page.waitForTimeout(1400)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.235, 0.275)
			await page.waitForTimeout(900)
			await distribute(page, 'Along path')
			await page.getByRole('button', { name: /Pick guide/i }).first().click()
			await page.waitForTimeout(700)
			// Away from the end points: a click near the spline's middle misses it.
			await clickTo(page, 0.58, 0.64)
			await page.waitForTimeout(1400)
			await page.locator('.canvas-workflow-panel input[type=number]').first().fill('6')
			await page.waitForTimeout(1600)
		},
		clip: clipCanvas,
	},

	// --- Design: sketch editing ------------------------------------------------
	// Shared opener: one rectangle, selected, with its sketch edit session running.
	{
		id: 'sketch-edit-session',
		asset: 'design/sketch-editing/edit-session.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await editRectangle(page)
			// Clicking a segment is what puts its Length and Angle in the panel.
			await clickTo(page, 0.46, 0.36)
			await page.waitForTimeout(1200)
		},
		clip: clipCanvas,
	},
	{
		id: 'sketch-edit-fillet',
		asset: 'design/sketch-editing/fillet.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await editRectangle(page)
			await page.getByRole('button', { name: 'Round corner / fillet' }).first().click()
			await page.waitForTimeout(700)
			await clickTo(page, 0.3, 0.36)
			await page.waitForTimeout(1000)
			// Held on hover: the radius follows the pointer until the second click.
			await moveTo(page, 0.36, 0.42)
			await page.waitForTimeout(1000)
		},
		clip: clipCanvas,
	},
	{
		id: 'sketch-edit-trim',
		asset: 'design/sketch-editing/trim.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			// Trim is unavailable on a closed profile, so this needs an open path, and one
			// that crosses itself so there is a cutting edge within the same sketch.
			await pickShape(page, 'Add feature polygon')
			for (const [fx, fy] of [[0.28, 0.36], [0.62, 0.6], [0.62, 0.36], [0.28, 0.6]]) {
				await clickTo(page, fx, fy)
				await page.waitForTimeout(800)
			}
			await page.getByRole('button', { name: 'Finish' }).first().click()
			await page.waitForTimeout(1400)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.45, 0.48)
			await page.waitForTimeout(900)
			await openSketchEdit(page)
			await page.getByRole('button', { name: 'Trim to cutting edge' }).first().click()
			await page.waitForTimeout(800)
			await clickTo(page, 0.58, 0.39)
			await page.waitForTimeout(1100)
		},
		clip: clipCanvas,
	},

	// --- Design: shape operations ----------------------------------------------
	{
		id: 'shape-offset-preview',
		asset: 'design/shape-operations/offset-preview.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.32, 0.38)
			await clickUntil(page, 0.6, 0.6)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.46, 0.49)
			await page.waitForTimeout(700)
			await page.getByRole('button', { name: 'Create offset feature' }).first().click()
			await page.waitForTimeout(800)
			// Outside the shape, so the preview reads as an outward offset.
			await moveTo(page, 0.66, 0.49)
			await page.waitForTimeout(900)
		},
		clip: clipCanvas,
	},
	{
		id: 'shape-cut-workflow',
		asset: 'design/shape-operations/cut-workflow.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.28, 0.34)
			await clickUntil(page, 0.66, 0.64)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			// An open path across the rectangle: the cutter that splits a closed target.
			await pickShape(page, 'Add feature polygon')
			// Plain clicks here: after the second point the panel stops changing, so there is
			// nothing for clickUntil to watch.
			for (const [fx, fy] of [[0.22, 0.46], [0.46, 0.56], [0.72, 0.44]]) {
				await clickTo(page, fx, fy)
				await page.waitForTimeout(800)
			}
			await page.getByRole('button', { name: 'Finish' }).first().click()
			await page.waitForTimeout(1400)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.46, 0.56)
			await page.waitForTimeout(900)
			await page.getByRole('button', { name: 'Cut features' }).first().click()
			await page.waitForTimeout(1000)
			await clickTo(page, 0.45, 0.39)
			await page.waitForTimeout(1400)
		},
		clip: clipCanvas,
	},

	{
		id: 'snapping-axis-lock',
		asset: 'design/snapping-and-grid/axis-lock.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature polygon')
			await clickUntil(page, 0.28, 0.45)
			// Alt cycles the lock: once for Lock X, twice for Lock Y.
			await page.keyboard.press('Alt')
			await page.waitForTimeout(600)
			// Well off the axis on purpose, so the shot shows the lock overriding the pointer
			// rather than the pointer happening to be on the line.
			await moveTo(page, 0.64, 0.24)
			await page.waitForTimeout(900)
		},
		// Whole canvas: the Lock X chip sits in its bottom-left corner.
		clip: clipCanvas,
	},

	// --- Machining operations ---
	{
		id: 'common-parameters-groups',
		asset: 'operations/common-parameters/property-groups.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByText('Pocket Rough', { exact: true }).first().click()
			await page.waitForTimeout(2000)
			await page.evaluate(() => {
				const el = [...document.querySelectorAll('button')].find((b) =>
					/Expand operation properties/.test(b.getAttribute('aria-label') ?? ''),
				)
				el?.click()
			})
			await page.waitForSelector('.dialog--panel-expand')
			await page.waitForTimeout(1500)
		},
		clip: clipDialog('.dialog--panel-expand', 0),
	},
	{
		id: 'pocket-offset-toolpath',
		asset: 'operations/pocket/offset-toolpath.png',
		// The PureCutCNC example's pocket is a thin border around lettering, which cannot
		// show nested rings. The guitar's pickup and neck cavities are real pockets.
		fixture: 'T Style guitar body',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await onlyToolpath(page, 'Pocket Rough')
			// At the default zoom the rings are hairlines.
			await zoomTo(page, 0.55, 0.5, 3)
		},
		clip: clipCanvas,
	},
	{
		id: 'pocket-target-highlight',
		asset: 'operations/pocket/target-highlight.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await onlyToolpath(page, 'Pocket Rough')
			// Selecting the operation is what highlights its targets on the canvas and tree.
			await page.getByText('Pocket Rough', { exact: true }).first().click()
			await page.waitForTimeout(2500)
			await zoomTo(page, 0.5, 0.5, 2)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'edge-outside-route',
		asset: 'operations/edge-route-outside/outside-route.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await onlyToolpath(page, 'Edge route outside Rough')
			// The route runs around the stock edge, so zooming into the middle loses it.
			await zoomTo(page, 0.5, 0.5, 1)
		},
		clip: clipCanvas,
	},
	{
		id: 'drill-hole-order',
		asset: 'operations/drill/hole-order.png',
		// Ten bridge holes show the order far better than the Badge example's four.
		fixture: 'T Style guitar body',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// Rapids between holes are what show the order they are drilled in.
			await showMoveTypes(page, ['Cuts', 'Lead-ins', 'Rapids', 'Plunges'])
			await onlyToolpath(page, 'Drill bridge holes')
			// A drilling toolpath is vertical moves, which a top view draws as points, so the
			// rapids carry the order. The cluster sits left of centre, not at the body centre.
			await zoomTo(page, 0.345, 0.5, 4)
		},
		clip: clipCanvas,
	},

	{
		id: 'pocket-result',
		asset: 'operations/pocket/result.png',
		fixture: 'T Style guitar body',
		viewport: { width: 1440, height: 900 },
		steps: (page) => simulateResult(page, 'Pocket Rough'),
		clip: clipCentreView,
	},
	{
		id: 'edge-outside-result',
		asset: 'operations/edge-route-outside/result.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		steps: (page) => simulateResult(page, 'Edge route outside Finish'),
		clip: clipCentreView,
	},
	{
		id: 'drill-result',
		asset: 'operations/drill/result.png',
		fixture: 'T Style guitar body',
		viewport: { width: 1440, height: 900 },
		steps: (page) => simulateResult(page, 'Drill bridge holes', { zoom: 9, at: [0.38, 0.42] }),
		clip: clipCentreView,
	},
	{
		id: 'vcarve-medial-result',
		asset: 'operations/v-carve-medial/result.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		// The carve runs in a pocket that has already been cleared, so the shot shows the
		// operations before it as well.
		steps: (page) =>
			simulateResult(page, 'V-Carve medial', {
				through: ['Pocket Rough', 'Pocket Finish', 'V-Carve medial'],
				zoom: 6,
				at: [0.5, 0.42],
			}),
		clip: clipCentreView,
	},
	{
		id: 'vcarve-offset-result',
		asset: 'operations/v-carve-offset/result.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		steps: (page) =>
			simulateResult(page, 'V-Carve offset', {
				through: ['Pocket Rough', 'Pocket Finish', 'V-Carve medial', 'V-Carve offset'],
				zoom: 6,
				at: [0.5, 0.58],
			}),
		clip: clipCentreView,
	},	// These six run on the committed CAM fixture: the bundled examples carry no model
	// and no open-line geometry, so engrave, edge route inside, surface clean and the
	// three 3D-surface operations have nothing to be shot against.
	{
		id: 'surface-clean-bands',
		asset: 'operations/surface-clean/toolpath-bands.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const op = 'Surface clean Rough'
			await onlyToolpath(page, op)
			await zoomTo(page, 0.5, 0.5, 1)
		},
		clip: clipCanvas,
	},
	{
		id: 'edge-inside-route',
		asset: 'operations/edge-route-inside/inside-route.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const op = 'Edge route inside Rough'
			await onlyToolpath(page, op)
			await zoomTo(page, 0.7, 0.51, 3)
		},
		clip: clipCanvas,
	},
	{
		id: 'engrave-direct',
		asset: 'operations/engrave/direct.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const op = await addOperation(page, 'Scroll upper 2', 'Engrave')
			await onlyToolpath(page, op)
			await zoomTo(page, 0.34, 0.27, 4)
		},
		clip: clipCanvas,
	},
	{
		id: 'engrave-trochoidal',
		asset: 'operations/engrave/trochoidal.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const op = await addOperation(page, 'Scroll upper 2', 'Engrave')
			await page.evaluate(() =>
				[...document.querySelectorAll('*')]
					.find((e) => e.children.length === 0 && /^strategy$/i.test(e.textContent.trim()))
					?.click(),
			)
			await page.waitForTimeout(1200)
			await setUiSelect(page, 'Direct', 'Trochoidal')
			await onlyToolpath(page, op)
			// Same framing as the Direct shot, so the two read as a pair.
			await zoomTo(page, 0.34, 0.27, 4)
		},
		clip: clipCanvas,
	},
	{
		id: 'surface-rough-levels',
		asset: 'operations/3d-surface-rough/rough-levels.png',
		fixture: 'site/fixtures/busto-w-ops-2.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			const op = '3D surface rough'
			await onlyToolpath(page, op)
			await showMoveTypes(page, ['Cuts'])
		},
		clip: clipCanvas,
	},
	{
		id: 'surface-finish-patterns',
		asset: 'operations/3d-surface-finish/finish-patterns.png',
		fixture: 'site/fixtures/busto-w-ops-2.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			const op = '3D surface finish'
			await onlyToolpath(page, op)
			await showMoveTypes(page, ['Cuts'])
		},
		clip: clipCanvas,
	},
	// The sketch-view toolpath for each operation whose page previously showed only the
	// simulated result, and the simulated result for each that showed only a toolpath.
	{
		id: 'vcarve-medial-toolpath',
		asset: 'operations/v-carve-medial/toolpath.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await onlyToolpath(page, 'V-Carve medial')
			// The path is one thin line down each stroke, so it needs to be close enough
			// that it reads against the letter it is carving. The lettering stays visible:
			// without it the picture is a path with nothing to explain it.
			await zoomTo(page, 0.42, 0.4, 7)
		},
		clip: clipCanvas,
	},
	{
		id: 'vcarve-offset-toolpath',
		asset: 'operations/v-carve-offset/toolpath.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await onlyToolpath(page, 'V-Carve offset')
			await zoomTo(page, 0.5, 0.58, 4)
		},
		clip: clipCanvas,
	},
	{
		id: 'edge-inside-result',
		asset: 'operations/edge-route-inside/result.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		steps: (page) => simulateResult(page, 'Edge route inside Rough', { zoom: 3, at: [0.68, 0.5] }),
		clip: clipCentreView,
	},
	{
		id: 'surface-clean-result',
		asset: 'operations/surface-clean/result.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		steps: (page) => simulateResult(page, 'Surface clean Rough', { zoom: 1 }),
		clip: clipCentreView,
	},
	{
		id: 'surface-rough-result',
		asset: 'operations/3d-surface-rough/result.png',
		fixture: 'site/fixtures/busto-w-ops-2.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await simulateResult(page, '3D surface rough', { detail: 700, zoom: 1, at: [0.5, 0.5] })
			await orbitSimulationTowardTop(page)
		},
		clip: clipCentreView,
	},
	{
		id: 'surface-finish-result',
		asset: 'operations/3d-surface-finish/result.png',
		fixture: 'site/fixtures/busto-w-ops-2.camj',
		viewport: { width: 1440, height: 900 },
		// After the rough, so the finish reads as the pass that smooths the steps away.
		async steps(page) {
			await simulateResult(page, '3D surface finish', {
				through: ['3D surface rough', '3D surface finish'],
				detail: 700,
				zoom: 1,
				at: [0.5, 0.5],
			})
			await orbitSimulationTowardTop(page)
		},
		clip: clipCentreView,
	},
	// --- M9: operation results for engrave and 3D surface cleanup ---------------
	{
		// The fixture carries no engrave operation, so make one across both scroll
		// curves: the result is the pair of grooves, and nothing else in the stock
		// competes with them.
		id: 'engrave-result',
		asset: 'operations/engrave/result.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const op = await addOperation(page, ['Scroll upper 2', 'Scroll lower 2'], 'Engrave')
			// Visible scope with every other toolpath hidden: only this operation's cut
			// is simulated, so the two shallow grooves are the whole result.
			await simulateResult(page, op, { through: [op], zoom: 2, at: [0.5, 0.5] })
		},
		clip: clipCentreView,
	},
	{
		// Cleanup only acts on the flat terraces and vertical walls a 3D rough leaves, so
		// the model is roughed first and cleaned up; the simulation shows the two runs
		// together, as the reader would see the finished stock.
		id: 'surface-cleanup-result',
		asset: 'operations/3d-surface-cleanup/result.png',
		fixture: 'site/fixtures/cam-terrain.obj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const rough = await addOperation(page, 'cam-terrain', '3D surface rough')
			const cleanup = await addOperation(page, 'cam-terrain', '3D surface cleanup')
			// Keep the simulation's own fit framing: it is the only camera that holds the
			// whole result, and a single zoom step in already runs the foreground terrace
			// and the right side of the stock out of the frame. The simulation still
			// opens tilted down on the stock, so the terraces read at this scale.
			await simulateResult(page, cleanup, { through: [rough, cleanup] })
		},
		clip: clipCentreView,
	},
	// --- CAM setup ---
	// Most shots here run on a bundled example, which supplies tools, operations,
	// and generated paths. CAM Plan starts with a fresh rectangle to show its picker.
	{
		id: 'operations-add-menu',
		asset: 'cam-setup/working-with-operations/add-menu.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// With nothing selected the menu is only the unavailable list; a subtract
			// feature is what makes it show the operations it can actually offer.
			await page.getByText('Rect 2', { exact: true }).first().click()
			await page.waitForTimeout(1200)
			await page.getByRole('button', { name: /^Add$/ }).first().click()
			await page.waitForSelector('.cam-add-menu')
			await page.waitForTimeout(800)
			// Each row collapses to its title; opening one shows the info card and key
			// points, which is the part of the menu worth documenting.
			await page.evaluate(() => {
				const row = [...document.querySelectorAll('.cam-add-menu *')].find(
					(e) => e.children.length === 0 && e.textContent.trim() === 'Pocket',
				)
				row?.closest('button, [role=button], div')?.click()
			})
			await page.waitForTimeout(1200)
		},
		clip: (page) => page.locator('.cam-add-menu').evaluate((el) => {
			const r = el.getBoundingClientRect()
			const status = document.querySelector('.app-statusbar')?.getBoundingClientRect()
			const x = Math.max(0, Math.floor(r.left - 24))
			const y = Math.max(0, Math.floor(r.top - 24))
			// No bottom margin: 0.6.0's taller menu reaches the status bar.
			const bottom = Math.floor(Math.min(r.bottom, status?.top ?? window.innerHeight))
			return { x, y, width: Math.ceil(Math.min(r.right + 24, window.innerWidth) - x), height: bottom - y }
		}),
	},
	{
		id: 'operations-list-status',
		asset: 'cam-setup/working-with-operations/operation-list.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		async steps(page) {
			// With nothing selected the properties half of the panel is an empty prompt.
			await page.getByText('Pocket Rough', { exact: true }).first().click()
			await page.waitForTimeout(2000)
		},
		clip: clipCamPanel,
	},
	{
		id: 'cam-plan-recommendations',
		asset: 'cam-setup/cam-plan/recommendations.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.23, 0.23)
			await clickUntil(page, 0.73, 0.73)
			await page.keyboard.press('Escape')
			await page.getByRole('button', { name: /^Plan$/ }).first().click()
			await page.waitForSelector('.dialog--cam-plan')
			// The plan is computed after the dialog opens.
			await page.getByText('fits the operation 0.250 inch cutter limit', { exact: false }).waitFor()
			await page.waitForTimeout(800)
		},
		clip: clipDialog('.dialog--cam-plan', 0),
	},
	{
		id: 'tool-library-management',
		asset: 'cam-setup/tool-library/tool-management.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: CAM_TOOLS,
		async steps(page) {
			await page.getByRole('tab', { name: /^Tools$/ }).click()
			await page.waitForTimeout(1800)
		},
		// The page only needs the list and its actions, and the panel reserves a lot of
		// empty height below three tools.
		clip: clipCamList('60° V-Bit'),
	},

	{
		id: 'machines-library-editor',
		asset: 'cam-setup/machines/machine-editor.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.evaluate(() => document.querySelector('.tree-row--project')?.click())
			await page.waitForTimeout(1200)
			await page.getByText(/Manage machines/).first().click()
			await page.waitForSelector('.dialog--machine-manager')
			await page.waitForTimeout(1200)
			// Built-in definitions are read-only, so the editor is only reachable through
			// a duplicate. Duplicating opens the editor on the copy.
			const clickIn = (starts) =>
				page.evaluate((t) => {
					const el = [...document.querySelectorAll('.dialog--machine-manager button')].find(
						(b) => b.textContent.trim().startsWith(t),
					)
					if (!el) throw new Error(`no machine-manager button starting ${t}`)
					el.click()
				}, starts)
			await clickIn('GRBL 1.1')
			await page.waitForTimeout(1000)
			await clickIn('Duplicate to edit')
			await page.waitForTimeout(2500)
		},
		clip: clipDialog('.dialog:has-text("Edit machine")', 0),
	},
	{
		id: 'tabs-crossing-shapes',
		asset: 'cam-setup/tabs/tab-crossings.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			// One tab of each shape, so the page can show what the toggle changes.
			const setShape = async (tab, shape) => {
				await page.getByText(tab, { exact: true }).first().click()
				await page.waitForTimeout(1200)
				await page.evaluate((s) => {
					const el = [...document.querySelectorAll('.panel-left button')].find(
						(b) => b.textContent.trim() === s,
					)
					el?.click()
				}, shape)
				await page.waitForTimeout(1200)
			}
			await setShape('Rect 1 Tab', 'Rectangular')
			await setShape('Rect 1 Tab 2', 'Smooth')
			// Only the route that carries the tabs, so the gaps they leave are legible.
			await page.evaluate(() => {
				const click = (name) => {
					const el = [...document.querySelectorAll('button')].find(
						(b) => (b.getAttribute('aria-label') ?? '') === name,
					)
					if (el) el.click()
				}
				click('Hide all toolpaths')
			})
			await page.waitForTimeout(1200)
			await page.evaluate(() => {
				const el = [...document.querySelectorAll('button')].find(
					(b) => (b.getAttribute('aria-label') ?? '') === 'Show toolpath for Edge route outside Rough',
				)
				el?.click()
			})
			await page.waitForTimeout(2500)
			// Selecting them all is what shows the bulk-edit fields.
			await page.evaluate(() => {
				const el = [...document.querySelectorAll('button')].find(
					(b) => (b.getAttribute('aria-label') ?? '') === 'Select all tabs',
				)
				el?.click()
			})
			await page.waitForTimeout(2000)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 'tabs-text-outside',
		asset: 'cam-setup/tabs/text-outside-tabs.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await createTextRoute(page, { words: 'Xo', kind: 'Edge out' })
			await page.getByRole('button', { name: 'Auto place tabs' }).first().click()
			await page.waitForFunction(() => document.querySelectorAll('.tree-row--tab').length === 8)
			await page.waitForTimeout(1600)
		},
		clip: clipTextContours,
	},
	{
		id: 'tabs-text-inside',
		asset: 'cam-setup/tabs/text-inside-tabs.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await createTextRoute(page, { words: 'O', kind: 'Edge in', fx: 0.27 })
			await page.getByRole('button', { name: 'Auto place tabs' }).first().click()
			// 0.5.x placed two tabs on this counter; 0.6.0 places four. Wait for placement, not a count.
			await page.waitForFunction(() => document.querySelectorAll('.tree-row--tab').length >= 2)
			await page.waitForTimeout(1600)
		},
		clip: clipTextContours,
	},
	{
		id: 'operations-generation-menu',
		asset: 'cam-setup/working-with-operations/generation-menu.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.evaluate(() => {
				const el = [...document.querySelectorAll('button')].find((b) =>
					/Toolpath generation settings/.test(b.getAttribute('aria-label') ?? ''),
				)
				el?.click()
			})
			await page.waitForSelector('.cam-generation-menu')
			await page.waitForTimeout(1000)
		},
		clip: clipDialog('.cam-generation-menu', 24),
	},
	{
		id: 'clamps-avoidance-warning',
		asset: 'cam-setup/clamps-and-clearances/clamp-avoidance.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// The example's own clamps sit clear of every toolpath, so the collision has to
			// be built: place a clamp straddling the outside route on the left edge.
			const box = await canvasRect(page)
			const panelText = () =>
				page.evaluate(() => document.querySelector('.canvas-workflow-panel')?.innerText ?? '')
			const cornerAt = async (fx, fy) => {
				const before = await panelText()
				for (let i = 0; i < 4; i++) {
					await page.mouse.move(box.x + box.w * fx, box.y + box.h * fy)
					await page.waitForTimeout(350)
					await page.mouse.click(box.x + box.w * fx, box.y + box.h * fy)
					await page.waitForTimeout(800)
					if ((await panelText()) !== before) return
				}
				throw new Error(`clamp corner at ${fx},${fy} never registered`)
			}
			await page.locator('.tree-row--clamps').first().hover()
			await page.waitForTimeout(500)
			await page.getByRole('button', { name: 'Add clamp' }).click()
			await page.waitForSelector('.canvas-workflow-panel')
			await page.waitForTimeout(600)
			await cornerAt(0.1, 0.4)
			await cornerAt(0.21, 0.58)
			// The tool stays armed for the next clamp; dismiss it so the panel is not in shot.
			await page.keyboard.press('Escape')
			await page.waitForTimeout(1500)
			// A new clamp defaults to Z top 0.315, which is inside the 0.75 stock, so it reads
			// as an obstruction in the material rather than workholding standing on it. The
			// example's own clamps use 1.
			await page.getByText('Clamp 3', { exact: true }).first().click()
			await page.waitForTimeout(1200)
			await setNumberField(page, '.panel-left .z-range-slider__field--top', '1')
			await page.waitForTimeout(2000)
			await page.waitForFunction(
				() =>
					[...document.querySelectorAll('button')].some((b) =>
						/Toolpaths up to date/.test(b.getAttribute('aria-label') ?? ''),
					),
				null,
				{ timeout: 300000 },
			)
			await page.waitForTimeout(2500)
			await page.evaluate(() => {
				const el = [...document.querySelectorAll('button')].find(
					(b) => (b.getAttribute('aria-label') ?? '') === 'Hide all toolpaths',
				)
				el?.click()
			})
			await page.waitForTimeout(1200)
			await page.evaluate(() => {
				const el = [...document.querySelectorAll('button')].find(
					(b) =>
						(b.getAttribute('aria-label') ?? '') ===
						'Show toolpath for Edge route outside Rough',
				)
				el?.click()
			})
			await page.waitForTimeout(2000)
			// Selecting the operation is what puts its warnings on screen.
			await page.getByText('Edge route outside Rough', { exact: true }).first().click()
			await page.waitForTimeout(2500)
		},
		clip: clipCanvasAndCam,
	},
	{
		id: 'tool-library-import',
		asset: 'cam-setup/tool-library/import-dialog.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByRole('tab', { name: /^Tools$/ }).click()
			await page.waitForTimeout(1500)
			await page.getByRole('button', { name: /Import from library/ }).click()
			await page.waitForSelector('.dialog--tool-library')
			await page.waitForTimeout(1500)
		},
		clip: clipDialog('.dialog--tool-library', 0),
	},
	// --- Design: importing ---
	// The 2D and 3D fixtures are authored here rather than downloaded, so the repository
	// carries no third-party model licence. import-rapid.obj is the exception: it is
	// public domain and earns its size by arriving offset from the origin, which is what
	// the Orientation controls are for.
	{
		id: 'import-2d-dialog',
		asset: 'design/importing-2d/import-dialog.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => importFile(page, 'bracket.svg'),
		clip: clipDialog('.dialog--import', 40),
	},
	{
		id: 'import-svg-summary',
		asset: 'design/importing-2d/svg-summary.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await importFile(page, 'bracket.svg')
			await page.getByTestId('import-geometry-mode').selectOption('solid-regions')
			await page.waitForTimeout(900)
		},
		clip: clipDialog('.dialog--import', 40),
	},
	{
		id: 'import-dxf-layers',
		asset: 'design/importing-2d/dxf-layers.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => importFile(page, 'bracket.dxf'),
		clip: clipDialog('.dialog--import', 40),
	},
	{
		id: 'import-project-folders',
		asset: 'design/importing-2d/project-folders.png',
		viewport: { width: 1440, height: 900 },
		steps: async (page) =>
			importFile(page, await appFile('t-style-body.camj', 'examples/t-style-body.camj')),
		clip: clipDialog('.dialog--import', 40),
	},
	{
		id: 'import-3d-multibody',
		asset: 'design/importing-3d-models/multi-body-import.png',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await importFile(page, 'three-bodies.obj')
			await sourceUnits(page).selectOption('inch')
			await page.waitForTimeout(500)
			await page.getByRole('button', { name: /^Import$/ }).click()
			// The three solids have to be built and drawn before the tree settles.
			await page.waitForTimeout(6000)
			await page.getByRole('tab', { name: /3D view/i }).click()
			await page.waitForTimeout(3000)
		},
		clip: null, // tree and 3D view together are the subject
	},
	// Vectric project import, from the app repository's own Aspire test file.
	{
		id: 'vectric-import-settings',
		asset: 'design/importing-vectric-projects/import-settings.png',
		fixture: VECTRIC_SAMPLE,
		uploadName: VECTRIC_SAMPLE_NAME,
		viewport: { width: 1440, height: 900 },
		clip: clipDialog('.dialog--import-project', 40),
	},
	{
		id: 'vectric-conversion-report',
		asset: 'design/importing-vectric-projects/conversion-report.png',
		fixture: VECTRIC_SAMPLE,
		uploadName: VECTRIC_SAMPLE_NAME,
		viewport: { width: 1440, height: 900 },
		steps: importVectricProject,
		clip: clipDialog('.dialog--import-project', 40),
	},
	{
		id: 'vectric-imported-project',
		asset: 'design/importing-vectric-projects/imported-project.png',
		fixture: VECTRIC_SAMPLE,
		uploadName: VECTRIC_SAMPLE_NAME,
		viewport: { width: 1440, height: 900 },
		storage: WIDE_TREE,
		async steps(page) {
			await importVectricProject(page)
			await page.locator('.dialog--import-project .dialog-footer').getByRole('button', { name: 'Close', exact: true }).click()
			await page.waitForTimeout(1200)
			await show3D(page)
			await page.waitForTimeout(4000)
		},
	},
	{
		id: 'import-step-settings',
		asset: 'design/importing-3d-models/step-settings.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => importFile(page, 'bracket.step'),
		clip: clipDialog('.dialog--import', 40),
	},
	{
		id: 'import-model-recognition',
		asset: 'design/importing-3d-models/model-recognition.png',
		fixture: 'site/fixtures/recognition-plate.stl',
		sourceUnits: 'mm',
		viewport: { width: 1440, height: 900 },
		storage: SPLIT_TREE,
		async steps(page) {
			await page.locator('.tree-row--feature').first().click()
			await page.getByTestId('find-cavities-open').click()
			const dialog = page.getByTestId('find-cavities-dialog')
			await dialog.getByTestId('find-cavities-row-s0').waitFor({ state: 'visible', timeout: 30000 })
			await dialog.getByTestId('find-cavities-row-c0').waitFor({ state: 'visible', timeout: 30000 })
			await dialog.locator('.face-chip--bottom').waitFor({ state: 'visible', timeout: 30000 })
			if (await dialog.locator('.find-cavities__row[data-kind="throughHole"]').count() !== 4) {
				throw new Error('Expected four through holes in the mounting plate')
			}
			await page.mouse.move(10, 10)
		},
		clip: clipDialog('[data-testid="find-cavities-dialog"]', 24),
	},
	{
		id: 'import-model-orientation',
		asset: 'design/importing-3d-models/model-orientation.png',
		viewport: { width: 1700, height: 900 },
		storage: SHORT_TREE,
		async steps(page) {
			await placeImportedModel(page)
			await page.locator('[data-placement-option="rotate"]').click()
			await page.waitForTimeout(3000)
			await parkPanelRight(page)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 's4-model-placement-panel',
		asset: 'design/importing-3d-models/model-placement-panel.png',
		viewport: { width: 1700, height: 900 },
		storage: SHORT_TREE,
		async steps(page) {
			await placeImportedModel(page)
			await parkPanelRight(page)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 's2-cutter-section',
		asset: 'cam-setup/tool-library/cutter-section.png',
		viewport: { width: 1440, height: 1100 },
		storage: { 'panel-split:center-right': '0.34', 'panel-split:tools': '0.16' },
		async steps(page) {
			await importLibraryTool(page, '3/4" Bowl / Tray Bit')
			await page.locator('.panel-right').getByText('3/4" Bowl / Tray Bit', { exact: true }).first().click()
			await page.waitForTimeout(1200)
			await page
				.locator('.panel-right')
				.getByText('Cutter section', { exact: true })
				.evaluate((el) => el.parentElement.scrollIntoView({ block: 'center' }))
			await page.waitForTimeout(600)
		},
		clip: clipCamProperties,
	},
	{
		id: 's2-roundover-edge',
		asset: 'operations/engrave/roundover-edge.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await createBlankProject(page)
			await drawStockRectangle(page, 0.6, 2.4, 3.4, 0.6)
			await importLibraryTool(page, '1/4" Endmill')
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			const route = await addOperation(page, 'Rect 1', 'Edge out', 'Rough')
			await importLibraryTool(page, '1/2" Point-cutting Roundover Bit')
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			const edge = await addOperation(page, 'Rect 1', 'Engrave')
			await selectOperation(page, edge)
			await assignTool(page, 'Roundover')
			await openPropertiesGroup(page, 'Depth')
			const depth = page.locator('.panel-right .properties-field').filter({ hasText: 'Carve depth' }).locator('input').first()
			await depth.fill('0.25')
			await depth.press('Enter')
			await page.getByRole('button', { name: /Toolpaths up to date/ }).waitFor({ timeout: 300000 })
			await page.waitForTimeout(2000)
			await simulateResult(page, edge, { through: [route, edge], zoom: 4, at: [0.5, 0.6] })
		},
		clip: clipCentreView,
	},
	{
		id: 's3-flat-bottom-result',
		asset: 'operations/flat-bottom-v-carve/result.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await createBlankProject(page)
			await drawStockRectangle(page, 0.1, 2.9, 3.9, 0.1)
			await drawStockRectangle(page, 0.4, 2.4, 3.6, 0.6)
			await pocketIn(page, 'Rect 2')
			await placeText(page, { words: 'OAK', height: 0.7, fx: 0.28, fy: 0.395, outline: true, operation: 'Add' })
			await importLibraryTool(page, '1/8" Endmill')
			await importLibraryTool(page, '60° V-Bit')
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			await addOperation(page, 'Rect 2', 'Flat-bottom V-carve')
			const names = await operationNames(page)
			await simulateResult(page, names[names.length - 1], { through: names, zoom: 1 })
			await orbitSimulationTowardTop(page)
		},
		clip: clipCentreView,
	},
	{
		id: 's3-rest-chain',
		asset: 'strategies/rest-machining/linked-passes.png',
		viewport: { width: 1440, height: 900 },
		storage: CAM_OPS,
		collapseLegend: true,
		async steps(page) {
			await createBlankProject(page)
			await drawStockRectangle(page, 0.1, 2.9, 3.9, 0.1)
			await drawStockRectangle(page, 0.5, 2.5, 3.5, 0.5)
			await pocketIn(page, 'Rect 2')
			await importLibraryTool(page, '1/2" Endmill')
			await importLibraryTool(page, '1/8" Endmill')
			await page.getByRole('tab', { name: 'Operations', exact: true }).click()
			const pocket = await addOperation(page, 'Rect 2', 'Pocket', 'Rough')
			await selectOperation(page, pocket)
			await assignTool(page, '1/2" Endmill')
			await page.getByRole('button', { name: 'Add rest pass' }).first().click()
			await page.waitForTimeout(3000)
			await assignTool(page, '1/8" Endmill')
			await openPropertiesGroup(page, 'Generated Regions')
			await page
				.locator('.panel-right .disclosure-section')
				.filter({ hasText: 'Generated Regions' })
				.last()
				.evaluate((el) => el.scrollIntoView({ block: 'end' }))
			await page.waitForTimeout(600)
		},
		clip: clipCanvasAndCam,
	},
	{
		id: 's1-shaped-stock-properties',
		asset: 'fundamentals/layered-and-shaped-stock/shaped-stock-properties.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await createBlankProject(page)
			await drawStockRectangle(page, 0.5, 2.6, 3.5, 1.6)
			await pickShape(page, 'Add feature polygon')
			for (const [x, y] of [[0.5, 1.2], [3.5, 1.2], [3.5, 0.5], [0.5, 0.9], [0.5, 1.2]]) await clickStockOnce(page, x, y)
			await page.waitForTimeout(900)
			await page.keyboard.press('Escape')
			await page.locator('.panel-left').getByText('Stock', { exact: true }).first().click()
			await page.waitForTimeout(800)
			await page.getByTestId('shaped-start').click()
			for (const [key, at] of [['top', 0], ['side', 1]]) {
				const field = page.getByTestId(`shaped-${key}`)
				await field.locator('.ui-select__trigger').click()
				await field.getByRole('option').filter({ hasText: at ? /Poly/ : 'Rect 1' }).first().click()
				await page.waitForTimeout(500)
			}
			await page.getByTestId('shaped-apply').click()
			await page.waitForTimeout(1500)
			await page.getByRole('button', { name: 'Expand properties panel' }).first().click()
			await page.waitForTimeout(1200)
		},
		clip: clipDialog('.dialog-backdrop .dialog, dialog[open]', 24),
	},
	{
		id: 's1-stock-layers-edit',
		asset: 'fundamentals/layered-and-shaped-stock/edit-layers.png',
		viewport: { width: 1440, height: 1100 },
		storage: SHORT_TREE,
		async steps(page) {
			await createBlankProject(page)
			await page.getByRole('tab', { name: /3D view/i }).click()
			await page.locator('.panel-left').getByText('Stock', { exact: true }).first().click()
			await page.waitForTimeout(800)
			await page.getByRole('button', { name: 'Split into layers' }).click()
			await page.waitForTimeout(2500)
			await page.locator('.panel-left .stock-layers').evaluate((el) => el.scrollIntoView({ block: 'end' }))
			await page.waitForTimeout(600)
		},
		clip: clipWorkspaceLeft,
	},
	{
		id: 's5-verify-findings',
		asset: 'verify-export/verify/findings.png',
		viewport: { width: 1600, height: 900 },
		async steps(page) {
			await quickStartPart(page, { operation: true })
			await chooseMachine(page, 'GRBL 1.1')
			const [pocket] = await operationNames(page)
			await selectOperation(page, pocket)
			await page.getByRole('tab', { name: /Simulation/i }).click()
			await page.waitForTimeout(4000)
			await page.locator('[data-simulation-mode="verify"]').click()
			const panel = page.locator('.canvas-workflow-panel--verify')
			await panel.locator('select').first().selectOption('modelExported')
			await panel.getByRole('button', { name: 'Run verification' }).click()
			await page.waitForSelector('.verify-panel__results', { timeout: 180000 })
			await page.locator('[data-verify-finding]').first().click()
			await page.waitForTimeout(2500)
		},
		clip: clipCentreView,
	},

	// --- Design: selecting and transforming ------------------------------------
	{
		id: 'selection-overlap-picker',
		asset: 'design/selecting-and-transforming/overlap-picker.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			// Two rectangles on the same corners. The picker appears where outlines lie on top
			// of one another; a shape merely enclosed by another selects directly instead.
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.3, 0.34)
			await clickUntil(page, 0.62, 0.62)
			await page.waitForTimeout(900)
			// The tool re-arms itself, so the second rectangle needs no trip to the rail.
			await clickUntil(page, 0.3, 0.34)
			await clickUntil(page, 0.62, 0.62)
			await page.waitForTimeout(1200)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.46, 0.34)
			await page.waitForTimeout(1000)
		},
		// The tree as well: the picker's entries are meant to be read against its rows.
		clip: clipWorkspaceLeft,
	},
	{
		id: 'selection-transform-panel',
		asset: 'design/selecting-and-transforming/transform-panel.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.3, 0.4)
			await clickUntil(page, 0.44, 0.54)
			await page.waitForTimeout(1000)
			await page.keyboard.press('Escape')
			await page.waitForTimeout(600)
			await clickTo(page, 0.37, 0.47)
			await page.waitForTimeout(700)
			await page.getByRole('button', { name: 'Rotate selected features' }).first().click()
			await page.waitForTimeout(700)
			await clickUntil(page, 0.5, 0.6)
			await clickUntil(page, 0.62, 0.6)
			// Tick the box rather than pressing K: the shortcut does not always land.
			await page.locator('.canvas-workflow-panel input[type=checkbox]').first().check()
			await page.waitForTimeout(500)
			await clickUntil(page, 0.62, 0.42)
			await page.waitForTimeout(1000)
			// Filled but not confirmed: Enter commits the rotation and the panel closes.
			await page.locator('.canvas-workflow-panel input:not([type=checkbox])').first().fill('5')
			await page.waitForTimeout(1200)
		},
		clip: clipWorkspaceLeft,
	},

	// --- Design: snapping ------------------------------------------------------
	{
		id: 'snapping-popover',
		asset: 'design/snapping-and-grid/snap-popover.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			// One committed rectangle to snap to. The bundled examples carry toolpaths, which
			// bury the snap label under contour lines.
			await page.getByRole('button', { name: 'Add feature rectangle' }).first().click()
			await page.waitForTimeout(450)
			await clickUntil(page, 0.24, 0.28)
			await clickUntil(page, 0.74, 0.60)
			await page.waitForTimeout(1200)
			await page.getByRole('button', { name: 'Collapse feature color legend' }).first().click().catch(() => {})
			await page.waitForTimeout(500)
			// The tool re-arms, so hovering the top edge's midpoint raises the snap label.
			// It has to be one clear move onto the point from somewhere else: nudging a few
			// pixels leaves the crosshair drawn but no label, which is how the first version
			// of this shot lost it.
			await moveTo(page, 0.35, 0.45)
			await page.waitForTimeout(400)
			await moveTo(page, 0.49, 0.28)
			await page.waitForTimeout(700)
		},
		// Toolbar through the canvas: the buttons and the label are the subject together.
		clip: (page) =>
			page.evaluate(() => {
				const c = document.querySelector('.sketch-canvas') ?? document.querySelector('canvas')
				const r = c.getBoundingClientRect()
				return { x: Math.round(r.x), y: 0, width: Math.round(r.width), height: Math.round(r.y + r.height * 0.72) }
			}),
	},

	// --- Design: parametric shapes ---------------------------------------------
	{
		id: 'parametric-slot',
		asset: 'design/parametric-shapes/slot.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature slot')
			await clickTo(page, 0.28, 0.52)
			await clickTo(page, 0.68, 0.52)
			// Both ends are set; the third step is width, which is the step the page documents.
			await moveTo(page, 0.68, 0.36)
		},
		clip: clipCanvas,
	},
	{
		id: 'parametric-regular-polygon',
		asset: 'design/parametric-shapes/regular-polygon.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature regular polygon')
			// Sides defaults to 6; the page talks about eight.
			const sides = page.locator('.canvas-workflow-panel input').first()
			await sides.fill('8')
			await sides.press('Enter')
			await page.waitForTimeout(400)
			await clickTo(page, 0.46, 0.56)
			await moveTo(page, 0.70, 0.56)
		},
		clip: clipCanvas,
	},
	{
		id: 'parametric-gear',
		asset: 'design/parametric-shapes/gear.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature gear')
			// Placed right of centre so the tall parameters panel does not sit over the gear.
			await clickTo(page, 0.58, 0.62)
			// Setting the radius is what opens the full parameter list.
			await clickTo(page, 0.78, 0.62)
			await page.waitForTimeout(1200)
		},
		clip: clipCanvas,
	},
	{
		id: 'parametric-rounded-rectangle',
		asset: 'design/parametric-shapes/rounded-rectangle.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature rounded rectangle')
			await clickTo(page, 0.24, 0.32)
			await moveTo(page, 0.72, 0.74)
		},
		clip: clipCanvas,
	},
	{
		id: 'parametric-chamfered-rectangle',
		asset: 'design/parametric-shapes/chamfered-rectangle.png',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await pickShape(page, 'Add feature chamfered rectangle')
			await clickTo(page, 0.24, 0.32)
			await moveTo(page, 0.72, 0.74)
		},
		clip: clipCanvas,
	},
	// --- Strategies ---
	// The teardrop pocket in the CAM fixture is a real area rather than a thin border, so
	// it is the one feature here that can actually show a clearing pattern.
	{
		id: 'trochoidal-clearing',
		asset: 'strategies/trochoidal-cutting/pocket-rings.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const op = await addOperation(page, 'Teardrop pocket', 'Pocket', 'Rough')
			await openPropertiesGroup(page, 'Strategy')
			await setUiSelect(page, 'Offset', 'Trochoidal')
			await onlyToolpath(page, op)
			// Closer than the seeded-circle shot: the point here is the shape of one orbit
			// and the link to the next, not the coverage of the whole pocket.
			await zoomTo(page, 0.68, 0.5, 4)
		},
		clip: clipCanvas,
	},
	{
		id: 'trochoidal-edge-route',
		asset: 'strategies/trochoidal-cutting/edge-route.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await selectOperation(page, 'Edge route inside Rough')
			await openPropertiesGroup(page, 'Strategy')
			// An edge route's own Strategy control, which starts on Contour.
			await setUiSelect(page, 'Contour', 'Trochoidal')
			await onlyToolpath(page, 'Edge route inside Rough')
			await zoomTo(page, 0.68, 0.5, 4)
		},
		clip: clipCanvas,
	},
	{
		id: 'finishing-pattern-parallel',
		asset: 'operations/3d-surface-finish/pattern-parallel.png',
		fixture: 'site/fixtures/busto-w-ops-2.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await selectOperation(page, '3D surface finish')
			await openPropertiesGroup(page, 'Strategy')
			await setUiSelect(page, 'Constant scallop', 'Parallel')
			await onlyToolpath(page, '3D surface finish')
			await showMoveTypes(page, ['Cuts'])
		},
		clip: clipCanvas,
	},
	{
		id: 'finishing-pattern-waterline',
		asset: 'operations/3d-surface-finish/pattern-waterline.png',
		fixture: 'site/fixtures/busto-w-ops-2.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await selectOperation(page, '3D surface finish')
			await openPropertiesGroup(page, 'Strategy')
			await setUiSelect(page, 'Constant scallop', 'Waterline')
			await onlyToolpath(page, '3D surface finish')
			await showMoveTypes(page, ['Cuts'])
		},
		clip: clipCanvas,
	},
	{
		id: 'finishing-slope-filter',
		asset: 'operations/3d-surface-finish/slope-filter.png',
		fixture: 'site/fixtures/busto-w-ops-2.camj',
		viewport: { width: 1440, height: 900 },
		collapseLegend: true,
		async steps(page) {
			await selectOperation(page, '3D surface finish')
			await openPropertiesGroup(page, 'Strategy')
			await page
				.locator('.panel-right .properties-check', { hasText: 'Filter by surface slope' })
				.locator('input[type=checkbox]')
				.check()
			await page.waitForFunction(
				() =>
					[...document.querySelectorAll('button')].some((b) =>
						/Toolpaths up to date/.test(b.getAttribute('aria-label') ?? ''),
					),
				null,
				{ timeout: 300000 },
			)
			await onlyToolpath(page, '3D surface finish')
			await showMoveTypes(page, ['Cuts'])
		},
		// Keep the min/max controls beside the limited path so the omission is explained.
		clip: clipCanvasAndCam,
	},

	// --- Verify and export ---
	// The toolpath preview, the 3D and simulation views, and the four export gates.
	{
		id: 'toolpath-preview-legend',
		asset: 'verify-export/toolpath-preview/toolpath-legend.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// A planar operation, so the legend carries the level rail as well as the
			// move-type buttons; the page calls both of them the legend.
			await onlyToolpath(page, 'Edge route outside Rough')
			await selectOperation(page, 'Edge route outside Rough')
			await expandLegend(page)
			// The outside route runs round the stock, so a step in puts toolpath under the
			// legend rather than empty canvas.
			await zoomTo(page, 0.3, 0.3, 1)
		},
		// The legend is a 36px strip, which on its own is a sliver. This takes the corner
		// of the viewport it sits in, so a reader can find it rather than only read it.
		clip: clipCanvasCorner(710, 320),
	},
	// Both were hand shots from 0.5 that showed the GPU toggle 0.6.0 removed from the legend.
	{
		id: 'feed-reduction-legend',
		asset: 'strategies/feed-reduction/feed-reduction-legend.png',
		fixture: 'site/fixtures/reduced-feed-demo.camj',
		viewport: { width: 1440, height: 900 },
		steps: (page) => feedColoursLegend(page),
		clip: clipCanvas,
	},
	{
		id: 'clearing-seeded-circles',
		asset: 'strategies/seeded-circles/seeded-circles.png',
		fixture: 'site/fixtures/big-pocket-test.camj',
		viewport: { width: 1440, height: 900 },
		steps: (page) => feedColoursLegend(page),
		clip: clipCanvas,
	},
	{
		id: 'toolpath-preview-controls',
		asset: 'verify-export/toolpath-preview/level-renderer-warning.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// Surface clean has no rail — its levels are not planar cut depths. The outside
			// route has several, and it runs right round the stock, so the one level the
			// rail leaves showing is large enough to read.
			await onlyToolpath(page, 'Edge route outside Rough')
			await selectOperation(page, 'Edge route outside Rough')
			await expandLegend(page)
			await setLevelRail(page, 1)
		},
		clip: clipCanvas,
	},
	{
		id: 'view-3d-model-toolpath',
		asset: 'verify-export/3d-view/view-3d.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// One operation's path, so the model underneath is still visible.
			await onlyToolpath(page, 'Edge route outside Rough')
			await page.getByRole('tab', { name: /3D view/i }).click()
			await page.waitForTimeout(6000)
		},
		clip: clipCentreView,
	},
	{
		id: 'view-3d-camera-menu',
		asset: 'verify-export/3d-view/camera-menu.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByRole('tab', { name: /3D view/i }).click()
			await page.waitForTimeout(6000)
			await page.getByRole('button', { name: 'Camera view' }).first().click()
			await page.waitForSelector('.view-preset-menu__panel')
			await page.waitForTimeout(900)
		},
		clip: clipDialog('.view-preset-menu__panel', 40),
	},
	{
		id: 'simulation-playback',
		asset: 'verify-export/simulation/view-simulation-play.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// Mid-run is the only state that shows the readouts with something in them, so
			// this plays the operation and captures while the tool is still cutting.
			await simulateResult(page, 'Edge route outside Rough', { detail: 900, zoom: 1 })
			// Tool playback is off until it is asked for; the transport bar only exists
			// once it is on. The transport buttons are glyphs, so they are found by title.
			await page.getByRole('button', { name: 'Play tool' }).click()
			await page.waitForTimeout(2500)
			await page.locator('[title="Play"]').first().click()
			await page.waitForTimeout(5000)
		},
		// The playback bar floats a little wider than the view it belongs to.
		clip: clipCentreViewWithBar,
	},
	{
		id: 'gcode-export-dialog',
		asset: 'verify-export/gcode-export/cam-export-dialog.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			// Neither bundled example names a machine, and without one the dialog is all
			// error and no preview — which is not what the page is teaching.
			await chooseMachine(page, 'GRBL 1.1')
			await openExportDialog(page)
		},
		clip: clipDialog('.dialog-backdrop .dialog', 44),
	},
	{
		id: 'model-export-stl',
		asset: 'verify-export/model-export-and-print/sketch-export-stl.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByRole('button', { name: 'Export model' }).first().click()
			await page.waitForSelector('.dialog-backdrop .dialog')
			await page.waitForTimeout(2500)
		},
		clip: clipDialog('.dialog-backdrop .dialog', 44),
	},
	{
		id: 'model-export-svg',
		asset: 'verify-export/model-export-and-print/sketch-export-svg.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByRole('button', { name: 'Export model' }).first().click()
			await page.waitForSelector('.dialog-backdrop .dialog')
			await page.waitForTimeout(2500)
			// The format dropdown is the dialog's first, and it listens for pointer input,
			// so this goes through Playwright rather than a synthetic click.
			await page.locator('.dialog-backdrop .dialog .ui-select__trigger').first().click()
			await page.waitForTimeout(800)
			await page.locator('.ui-select--open .ui-select__option', { hasText: 'SVG' }).first().click()
			await page.waitForTimeout(2500)
			const shown = await page.locator('.dialog-backdrop .dialog').innerText()
			if (!/SVG/.test(shown.split('\n')[2] ?? '')) throw new Error('the format is still not SVG')
		},
		clip: clipDialog('.dialog-backdrop .dialog', 44),
	},
	{
		id: 'model-print-dialog',
		asset: 'verify-export/model-export-and-print/sketch-print-dialog.png',
		fixture: 'PureCutCNC',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await page.getByRole('button', { name: 'Print design' }).first().click()
			await page.waitForSelector('.dialog--print-design')
			await page.waitForTimeout(3000)
		},
		clip: clipDialog('.dialog--print-design', 40),
	},

	{
		id: 'troubleshooting-webgl-unavailable',
		asset: 'reference/troubleshooting/webgl-unavailable.png',
		fixture: 'site/fixtures/cam-demo.camj',
		viewport: { width: 1440, height: 900 },
		// Refuse every WebGL context, which is what a machine without WebGL2 does. The 2D
		// canvas has to keep working: the point of the shot is that the rest of the app does.
		initScript: () => {
			const real = HTMLCanvasElement.prototype.getContext
			HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
				if (typeof type === 'string' && type.startsWith('webgl')) return null
				return real.call(this, type, ...rest)
			}
		},
		async steps(page) {
			await page.getByRole('tab', { name: /3D view/i }).click()
			await page.waitForTimeout(4000)
			const shown = await page.locator('.viewport-webgl-overlay').first().innerText()
			if (!/WebGL2/.test(shown)) throw new Error(`the overlay says: ${shown}`)
		},
		// The whole window: the message is only half the point, and the other half is the
		// tree, properties and CAM panel still working beside it.
		clip: undefined,
	},

	// --- Reference: themes and languages ---
	// Appearance and Language are shell controls, so these run on the project the app
	// opens with: the dialog is the subject and an empty workspace keeps it uncluttered.
	{
		id: 'themes-appearance-menu',
		asset: 'reference/themes/appearance-menu.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => openShellMenu(page, '.appearance-control__trigger'),
		// Enough margin to take in the whole toolbar the menu hangs from.
		clip: clipDialog('.appearance-menu', 60),
	},
	{
		id: 'themes-manager',
		asset: 'reference/themes/theme-manager.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => openShellMenu(page, '.appearance-control__trigger', /Manage themes/),
		clip: clipDialog('.dialog--theme-manager', 50),
	},
	{
		id: 'themes-editor',
		asset: 'reference/themes/theme-editor.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await openShellMenu(page, '.appearance-control__trigger', /Manage themes/)
			// Built-in themes are read-only, so the editor is only reachable through a copy.
			await page.getByRole('button', { name: 'Duplicate to edit' }).click()
			await page.waitForSelector('.dialog--theme-editor')
			await page.waitForTimeout(1500)
			await page.locator('.theme-editor-name__label').locator('..').locator('input').fill('Workshop dark')
			await page.waitForTimeout(600)
			// The previews column is 92px taller than the space it has; scrolling it to the
			// end brings the readability panel into the frame, which is the part the page
			// explains and the only part the colour rows cannot show on their own.
			await page.locator('.theme-editor-side').evaluate((el) => { el.scrollTop = el.scrollHeight })
			await page.waitForTimeout(500)
		},
		clip: clipDialog('.dialog--theme-editor', 24),
	},
	{
		id: 'languages-menu',
		asset: 'reference/languages/language-menu.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => openShellMenu(page, '.language-control__trigger'),
		clip: clipDialog('.appearance-menu', 60),
	},
	{
		id: 'languages-manager',
		asset: 'reference/languages/language-manager.png',
		viewport: { width: 1440, height: 900 },
		steps: (page) => openShellMenu(page, '.language-control__trigger', /Manage languages/),
		clip: clipDialog('.dialog--language-manager', 50),
	},
	{
		id: 'languages-editor',
		asset: 'reference/languages/language-editor.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await openShellMenu(page, '.language-control__trigger', /Manage languages/)
			// A copy of German rather than of English: duplicating another language starts
			// from its translations, so the rows carry a base text and the counter a real
			// number, which is what the page describes.
			// The list rows are options in a listbox, not buttons.
			await page.getByRole('option', { name: /^Deutsch/ }).click()
			await page.waitForTimeout(900)
			await page.getByRole('button', { name: 'Duplicate & edit' }).click()
			await page.waitForSelector('.dialog--language-editor')
			await page.waitForTimeout(1500)
			const dialog = page.locator('.dialog--language-editor')
			await dialog.locator('.language-editor-field__input').nth(0).fill('Deutsch (Werkstatt)')
			await dialog.locator('.language-editor-field__input').nth(1).fill('de')
			await page.waitForTimeout(500)
			// Searching opens the matching section, and this one holds a string with a
			// placeholder, so the parity check has something to catch.
			await dialog.locator('.language-editor-search').fill('appearance.')
			await page.waitForTimeout(1200)
			const row = dialog.locator('.language-editor-row', { hasText: 'appearance.current' })
			await row.locator('.language-editor-row__input').fill('Darstellung')
			await page.waitForTimeout(1200)
			const blocked = await dialog.innerText()
			if (!/placeholder mismatch/i.test(blocked)) throw new Error('the placeholder mismatch never appeared')
		},
		clip: clipDialog('.dialog--language-editor', 24),
	},

	// --- M9: the creation drawer's rotary group ---------------------------------
	{
		// Pair a 30 mm round bar, where all four rotary entries are live, with a square
		// blank that has no Turn yet: its sheet work stays listed, disabled, and the
		// hovered entry's tooltip is the reason (purecutcnc#1131).
		id: 'm3-creation-group',
		asset: 'rotary/rotary-features/creation-group.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			const openDrawer = async () => {
				await page.getByRole('button', { name: 'Choose feature shape' }).click()
				await page.waitForTimeout(600)
				await page.mouse.move(1, 1)
				await page.waitForTimeout(400)
			}
			// The rail column and the open drawer, with the reason tooltip that hangs
			// outside it: the drawer alone would crop the reason away.
			const groupClip = () =>
				page.evaluate(() => {
					const drawer = document.querySelector('.toolbar-creation-picker__drawer').getBoundingClientRect()
					const rail = [...document.querySelectorAll('button')]
						.map((b) => b.getBoundingClientRect())
						.filter((r) => r.width > 0 && r.x < 60 && r.y > 40 && r.y < 500)
					// Only an open tooltip has a box; the top bar's sit hidden at their trigger.
					const tooltip = [...document.querySelectorAll('.toolbar-tooltip')]
						.find((t) => t.getClientRects().length && getComputedStyle(t).visibility !== 'hidden')
						?.getBoundingClientRect()
					const top = Math.min(drawer.top, ...rail.map((r) => r.top))
					const bottom = Math.max(drawer.bottom, ...rail.map((r) => r.bottom), tooltip?.bottom ?? 0)
					const right = Math.max(drawer.right, tooltip?.right ?? 0)
					const m = 10
					return {
						x: 0,
						y: Math.round(top - m),
						width: Math.round(right + m),
						height: Math.round(bottom - top + m * 2),
					}
				})

			// Right: a square blank with no Turn. Every row that would cut the Around
			// sheet is refused, Thread and Flutes included, and says why on hover. The
			// tooltip opens below the hovered row, so hovering a drawing entry would
			// cover the drawer's second row; Thread is sheet work too, and it is the
			// entry this paragraph of the page names.
			const dialog = await blankProjectDialog(page, 'Rotary', 'Blank metric')
			await chooseProperty(page, '.dialog--new-project', 'Shape', 'Square blank')
			await dialog.getByRole('button', { name: 'Create project', exact: true }).click()
			await dialog.waitFor({ state: 'hidden' })
			await page.waitForTimeout(1200)
			await switchFace(page, 'Around')
			await openDrawer()
			await page.locator('.toolbar-creation-picker__drawer').getByRole('button', { name: 'Thread', exact: true }).hover()
			await page.waitForTimeout(900)
			const clip = await groupClip()
			const right = (await page.screenshot({ clip })).toString('base64')

			// Left: the 30 mm round bar, where nothing is refused.
			await createBlankProject(page, 'Rotary', 'Blank metric')
			await switchFace(page, 'Around')
			await openDrawer()
			await page.waitForTimeout(900)
			const left = (await page.screenshot({ clip })).toString('base64')

			await pairShots(page, [
				{ width: clip.width, png: left },
				{ width: clip.width, png: right },
			])
		},
		clip: clipDialog('#pair', 0),
	},

	// --- M9: a two-sided part's Bottom setup ------------------------------------
	{
		// The page explains that each setup is simulated on fresh stock, so the shot has
		// to be a multi-setup project: the Bottom face on the header, the Bottom pocket
		// cut into the flipped stock, and the toolbar's fresh-stock note opened.
		id: 'm2-simulation-face',
		asset: 'verify-export/simulation/setup-simulation.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await twoSidedPart(page, { operations: true })
			// Visible scope on this setup's one operation: a click on the operation's name
			// in the feature tree selects the feature it belongs to, which leaves Selected
			// scope with nothing to cut.
			await simulateResult(page, 'Pocket Rough 2', { detail: 1200, through: ['Pocket Rough 2'] })
			const info = page.locator('.simulation-setup-info__button')
			await info.waitFor({ timeout: 60000 })
			await info.click()
			await page.locator('.simulation-setup-info__text').waitFor()
			await page.mouse.move(1, 1)
			await page.waitForTimeout(800)
		},
		clip: clipCentreViewWithFaceControl,
	},
	{
		// Bottom active and the isometric preset: the preview looks up at the stock from
		// below, the Bottom pocket's pass runs under it and the Top pass stays faint at
		// its own place on the same stock (purecutcnc#947).
		id: 'm2-bottom-preview',
		asset: 'verify-export/3d-view/bottom-isometric.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await twoSidedPart(page, { operations: true })
			await show3D(page)
			// Choose the preset explicitly rather than trusting the view's initial one:
			// the camera menu applies Iso from the active face, which is Bottom here.
			await page.getByRole('button', { name: 'Camera view' }).first().click()
			await page.waitForSelector('.view-preset-menu__panel')
			await page.getByRole('menuitemradio', { name: 'Isometric view', exact: true }).click()
			await page.waitForTimeout(4000)
			await page.mouse.move(1, 1)
		},
		clip: clipCentreView,
	},

	// --- M9: plasma simulation --------------------------------------------------
	{
		// A plasma through-cut leaves a kerf-wide slot through the whole sheet, leads
		// and pierces included. Same part as the kerf preview, so the two shots are
		// read side by side: the plate's rectangle and two holes become slots.
		id: 'm4-plasma-simulation',
		asset: 'verify-export/simulation/plasma-result.png',
		viewport: { width: 1440, height: 900 },
		async steps(page) {
			await plasmaPart(page)
			const [op] = await operationNames(page)
			// Visible scope: the operation is already selected, so the helper's click
			// on its name would otherwise clear that and leave Selected showing nothing.
			await simulateResult(page, op, { detail: 1200, through: [op] })
			// The detail slider runs from 240 in steps of 40, so 1480 is its top step:
			// the finer mesh draws the kerf walls and the fixed-size pierce holes without
			// the coarse stair-stepping the default leaves on a thin slot.
			await page.evaluate(() => {
				const slider = [...document.querySelectorAll('input[type=range]')].find(
					(i) => Number(i.max) >= 1000 && Number(i.min) >= 100,
				)
				if (!slider) throw new Error('no detail slider')
				const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
				setter.call(slider, '1480')
				slider.dispatchEvent(new Event('input', { bubbles: true }))
				slider.dispatchEvent(new Event('change', { bubbles: true }))
			})
			// Re-meshing at 1480 takes a few seconds longer than the 1200 the helper waits.
			await page.waitForTimeout(14000)
			// A 3/4 view rather than a plan: the plate's front edges show the sheet's
			// thickness, so the slots read as cut through, not as a band on the surface.
			await page.getByRole('button', { name: 'Camera view', exact: true }).click()
			await page.getByRole('menuitemradio', { name: 'Isometric view', exact: true }).click()
			await page.waitForTimeout(1500)
			// One wheel event (radius * e^(deltaY * 0.0015)) closes in without cutting
			// off the part: the rectangle and both holes stay whole, and the leads and
			// pierces are large enough to read.
			const view = await page.locator('.centre-view--active').boundingBox()
			await page.mouse.move(view.x + view.width * 0.5, view.y + view.height * 0.5)
			await page.mouse.wheel(0, -320)
			await page.waitForTimeout(1500)
			await page.mouse.move(1, 1)
			await page.waitForTimeout(1500)
		},
		clip: clipCentreView,
	},
]

// Two recipes sharing an id, or writing the same asset, fight over one file and the
// loser's work vanishes silently. Checked up front rather than discovered in an image.
for (const [field, label] of [['id', 'id'], ['asset', 'asset']]) {
	const seen = new Map()
	for (const recipe of RECIPES) {
		const key = recipe[field]
		if (seen.has(key)) throw new Error(`two recipes share the ${label} "${key}"`)
		seen.set(key, recipe)
	}
}


function parseArgs(argv) {
	const args = { only: null, list: false }
	for (const arg of argv) {
		if (arg === '--list') args.list = true
		else if (arg.startsWith('--only=')) args.only = arg.slice(7).split(',').map((s) => s.trim())
		else if (arg === '--only') args.onlyNext = true
		else if (args.onlyNext) {
			args.only = arg.split(',').map((s) => s.trim())
			args.onlyNext = false
		} else throw new Error(`unknown argument: ${arg}`)
	}
	return args
}

function loadInventory() {
	const inventory = JSON.parse(readFileSync(inventoryPath, 'utf8'))
	return new Map(inventory.visuals.map((visual) => [visual.id, visual]))
}

/** A recipe that has drifted from the inventory would silently write the wrong file. */
function checkAgainstInventory(recipes, visuals) {
	const problems = []
	for (const recipe of recipes) {
		const visual = visuals.get(recipe.id)
		if (!visual) problems.push(`${recipe.id}: no such visual in the inventory`)
		else if (visual.kind !== 'screenshot') problems.push(`${recipe.id}: inventory kind is ${visual.kind}, not screenshot`)
		else if (visual.asset !== recipe.asset) problems.push(`${recipe.id}: inventory asset is ${visual.asset}, recipe writes ${recipe.asset}`)
	}
	if (problems.length) {
		console.error('Recipes disagree with the inventory:')
		for (const problem of problems) console.error(`  ${problem}`)
		process.exit(1)
	}
}

async function capture(browser, recipe) {
	const context = await browser.newContext({
		viewport: recipe.viewport,
		deviceScaleFactor: 2,
		colorScheme: 'dark',
		...recipe.context,
	})
	try {
		if (recipe.storage) {
			await context.addInitScript((entries) => {
				for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
			}, recipe.storage)
		}
		// A recipe that has to change what the browser itself offers the app — the one
		// case so far is a machine with no WebGL2 — runs its own script before the page.
		if (recipe.initScript) await context.addInitScript(recipe.initScript)
		// The dev server adds a "Debug toolpath" checkbox to operation properties that released
		// builds do not have.
		await context.addInitScript(() => {
			document.addEventListener('DOMContentLoaded', () => {
				const style = document.createElement('style')
				style.textContent = '.cam-operation-dev-toggle { display: none !important; }'
				document.head.append(style)
			})
		})
		const page = await context.newPage()
		await page.goto(APP_URL, { waitUntil: 'networkidle' })

		if (/^site\/fixtures\/.+\.(obj|stl|step|stp|svg|dxf)$/i.test(recipe.fixture ?? '')) {
			// A geometry file rather than a project: start from the empty project the app
			// opens with, which is the same 4 x 3 x 0.75 in stock as Blank imperial, and
			// import it. The recorded fixture then names the file the reader would use.
			await page.getByRole('button', { name: /^close$/i }).first().click().catch(() => {})
			await page.waitForTimeout(700)
			await page.getByRole('button', { name: 'Import geometry' }).click()
			await page.waitForSelector('.dialog--import')
			await page.locator('input[type=file]').first().setInputFiles(join(repoRoot, recipe.fixture))
			await page.waitForFunction(
				() => /Format/.test(document.querySelector('.dialog--import')?.innerText ?? ''),
				null,
				{ timeout: 60000 },
			)
			await page.waitForTimeout(1200)
			await page
				.locator('.import-dialog__info-row', { hasText: 'Source units' })
				.locator('select')
				.selectOption(recipe.sourceUnits ?? 'inch')
				.catch((error) => { if (recipe.sourceUnits) throw error })
			await page.waitForTimeout(700)
			await page.getByRole('button', { name: /^Import$/ }).click()
			// A dense mesh takes longer than any fixed wait, and a recipe that starts
			// before the feature exists selects nothing and fails somewhere confusing.
			await page.waitForFunction(
				() => document.querySelectorAll('.tree-row--feature').length > 0,
				null,
				{ timeout: 180000 },
			)
			await page.waitForTimeout(4000)
		} else if (/^app:.+\.(crv|crv3d)$/i.test(recipe.fixture ?? '')) {
			// A Vectric project, which is imported rather than opened. The recipe starts with
			// the Import project dialog showing the file's settings, before anything is imported.
			await page.getByRole('button', { name: /^close$/i }).first().click().catch(() => {})
			await page.waitForTimeout(600)
			await page.getByRole('button', { name: 'Import project', exact: true }).click()
			await page.waitForSelector('.dialog--import-project')
			await page.locator('.dialog--import-project input[type=file]').setInputFiles(
				recipe.uploadName
					? { name: recipe.uploadName, mimeType: 'application/octet-stream', buffer: readFileSync(projectFixturePath(recipe.fixture)) }
					: projectFixturePath(recipe.fixture),
			)
			await page.waitForFunction(
				() => /Sheet to import/.test(document.querySelector('.dialog--import-project')?.innerText ?? ''),
				null,
				{ timeout: 120000 },
			)
			await page.waitForTimeout(1500)
		} else if (/^(site\/fixtures\/|app:)/.test(recipe.fixture ?? '')) {
			// A project file rather than one bundled with the app. Open project builds
			// a transient file input, so it is driven through the file chooser event.
			await page.getByRole('button', { name: /^close$/i }).first().click().catch(() => {})
			await page.waitForTimeout(600)
			const [chooser] = await Promise.all([
				page.waitForEvent('filechooser'),
				page.getByRole('button', { name: 'Open project' }).click(),
			])
			await chooser.setFiles(projectFixturePath(recipe.fixture))
			await page.waitForFunction(
				() => !/Start your part/.test(document.body.innerText),
				null,
				{ timeout: 120000 },
			)
			await page.waitForTimeout(6000)
		} else if (recipe.fixture) {
			await page.getByRole('button', { name: FIXTURES[recipe.fixture] }).click()
			// The example has to finish building its model before anything is worth capturing.
			await page.waitForTimeout(2500)
		} else {
			// Empty project: dismiss "Start your part" and draw on the bare 4x3 stock. Design
			// tool shots want nothing else on the canvas, and an empty project is default state,
			// so there is no fixture file to keep in step with the app.
			await page.getByRole('button', { name: /^close$/i }).first().click()
			await page.waitForTimeout(600)
		}

		if (recipe.collapseLegend) {
			// The feature-colour legend sits on the lower-right canvas, over the drawn shape.
			// Since 0.6.0 the legend starts collapsed (purecutcnc#1105); only older builds need the click.
			const collapse = page.getByRole('button', { name: 'Collapse feature color legend' }).first()
			if (await collapse.isVisible().catch(() => false)) {
				await collapse.click()
				await page.waitForTimeout(400)
			}
		}

		try {
			if (recipe.steps) await recipe.steps(page)
		} catch (error) {
			// CAPTURE_DEBUG=<dir> also saves the page as it was when a step failed.
			if (process.env.CAPTURE_DEBUG && process.env.CAPTURE_DEBUG !== '1') {
				await page.screenshot({ path: join(process.env.CAPTURE_DEBUG, `${recipe.id}-failed.png`) }).catch(() => {})
			}
			throw error
		}
		await page.waitForTimeout(800)

		const target = join(assetRoot, recipe.asset)
		mkdirSync(dirname(target), { recursive: true })
		const clip = recipe.clip ? await recipe.clip(page) : undefined
		await page.screenshot({ path: target, clip })

		const { width, height } = recipe.viewport
		const fixture = !recipe.fixture
		? 'Empty project'
		: /^(site\/fixtures\/|app:)/.test(recipe.fixture)
			? recipe.fixture
			: `Example: ${recipe.fixture}`
		return { ok: true, viewport: `${width}x${height}@2x`, fixture }
	} finally {
		await context.close()
	}
}

const args = parseArgs(process.argv.slice(2))
const visuals = loadInventory()

if (args.list) {
	for (const recipe of RECIPES) {
		console.log(`${recipe.id.padEnd(28)} ${recipe.viewport.width}x${recipe.viewport.height}  ${recipe.asset}`)
	}
	process.exit(0)
}

checkAgainstInventory(RECIPES, visuals)

const selected = args.only ? RECIPES.filter((r) => args.only.includes(r.id)) : RECIPES
if (args.only) {
	const missing = args.only.filter((id) => !RECIPES.some((r) => r.id === id))
	if (missing.length) {
		console.error(`No recipe for: ${missing.join(', ')}`)
		process.exit(1)
	}
}

const response = await fetch(APP_URL).catch(() => null)
if (!response?.ok) {
	console.error(`Cannot reach the app at ${APP_URL}.`)
	console.error('Start the dev server first, or set PURECUT_APP_URL.')
	process.exit(1)
}

const browser = await chromium.launch()
const results = []
try {
	for (const recipe of selected) {
		process.stdout.write(`${recipe.id} … `)
		try {
			const result = await capture(browser, recipe)
			results.push({ recipe, ...result })
			console.log('ok')
		} catch (error) {
			results.push({ recipe, ok: false, error })
			// CAPTURE_DEBUG=1 prints Playwright's call log, which names the locator.
			console.log(`FAILED — ${process.env.CAPTURE_DEBUG ? error.message : error.message.split('\n')[0]}`)
		}
	}
} finally {
	await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nCaptured ${results.length - failed.length} of ${results.length}.`)
console.log('\nmedia.json fields for the captures above:')
if (!APP_COMMIT) {
	console.log('  ! Could not read the app repository HEAD, so "appCommit" is not shown below.')
	console.log('    Set PURECUT_APP_REPO to the app checkout and re-run, or the records will be wrong.')
}
for (const result of results.filter((r) => r.ok)) {
	console.log(`  ${result.recipe.asset}`)
	const commit = APP_COMMIT ? `"appCommit": "${APP_COMMIT}", ` : ''
	console.log(`    ${commit}"fixture": ${JSON.stringify(result.fixture)}, "viewport": "${result.viewport}", "theme": "dark", "locale": "en"`)
}
if (failed.length) process.exit(1)
