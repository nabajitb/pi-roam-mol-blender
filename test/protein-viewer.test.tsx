import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import type { ViewedFile, ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { waitFor } from "@testing-library/dom";
import type { ColorMode, MolstarEngine, StyleMode } from "../molstar-engine.ts";
import { ProteinViewer } from "../protein-viewer.tsx";
import proteinWeb from "../web.tsx";

const pi = ids.workspace("pi");

const SAMPLE_AF_PDB = [
	"TITLE     AlphaFold Monomer v2",
	"ATOM      1  CA  ALA A   1       1.000   2.000   3.000  1.00 95.00           C",
	"ATOM      2  CA  GLY A   2       4.800   2.000   3.000  1.00 88.00           C",
	"HETATM    3  O   HOH A 101      10.000  10.000  10.000  1.00 20.00           O",
	"END",
].join("\n");

type FakeCalls = {
	loaded: Array<{ format: string; label: string }>;
	colors: ColorMode[];
	styles: Array<{ style: StyleMode; surface: boolean; colorMode: ColorMode }>;
	water: boolean[];
	outline: boolean[];
	spin: boolean[];
	resets: number;
	disposed: number;
};

function makeFakeEngine(): { calls: FakeCalls; factory: () => Promise<MolstarEngine> } {
	const calls: FakeCalls = {
		loaded: [],
		colors: [],
		styles: [],
		water: [],
		outline: [],
		spin: [],
		resets: 0,
		disposed: 0,
	};
	return {
		calls,
		factory: async () => ({
			async loadStructure(_text, format, label) {
				calls.loaded.push({ format, label });
			},
			async setColorMode(mode) {
				calls.colors.push(mode);
			},
			async setStyleMode(style, surface, colorMode) {
				calls.styles.push({ style, surface, colorMode });
			},
			setWaterVisible(visible) {
				calls.water.push(visible);
			},
			setOutline(enabled) {
				calls.outline.push(enabled);
			},
			setSpin(enabled) {
				calls.spin.push(enabled);
			},
			async setHighlights() {},
			async setAnnotations() {},
			focusResidues() {},
			resetCamera() {
				calls.resets++;
			},
			resize() {},
			dispose() {
				calls.disposed++;
			},
		}),
	};
}

function fakeFile(name: string, content: string): ViewedFile {
	return {
		name,
		path: `/tmp/${name}`,
		size: content.length,
		text: async () => content,
		url: async () => `data:text/plain,${encodeURIComponent(content)}`,
		page: async () => "",
	};
}

let page: PageStandIns;
beforeEach(async () => {
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [],
			},
			builtIns: ["things", "files", "transcript", "mentions", "preferences"],
			facets: [{ name: "nabajitb.mol-blender", facet: proteinWeb }],
			address: `/w/${pi}`,
		},
		context,
	);
});
afterEach(() => page.close(context));

it("loads a PDB file, auto-detects pLDDT, wires toolbar controls, and disposes on unmount", async () => {
	const statuses: ViewerStatus[] = [];
	const { calls, factory } = makeFakeEngine();

	page.render(
		<ProteinViewer
			file={fakeFile("model.pdb", SAMPLE_AF_PDB)}
			onStatus={(s) => statuses.push(s)}
			engineFactory={factory}
		/>,
	);

	await waitFor(() => {
		assert.ok(
			statuses.some((s) => s.kind === "shown"),
			"expected viewer to report shown",
		);
	});

	assert.deepEqual(calls.loaded, [{ format: "pdb", label: "model.pdb" }]);
	assert.deepEqual(calls.colors, ["uncertainty"]);
	assert.ok(document.querySelector("[data-protein-plddt-legend]") !== null);

	// Change color scheme to chain-id
	const colorSelect = document.querySelector("[data-protein-color]") as HTMLSelectElement;
	await page.user.selectOptions(colorSelect, "chain-id");
	assert.equal(calls.colors.at(-1), "chain-id");
	assert.equal(document.querySelector("[data-protein-plddt-legend]"), null);

	// Toggle surface, water, outline, spin, and reset camera
	await page.user.click(await page.screen.findByRole("button", { name: "Surface" }));
	assert.deepEqual(calls.styles.at(-1), { style: "cartoon", surface: true, colorMode: "chain-id" });

	await page.user.click(await page.screen.findByRole("button", { name: "Water" }));
	assert.equal(calls.water.at(-1), false);

	await page.user.click(await page.screen.findByRole("button", { name: "Outline" }));
	assert.equal(calls.outline.at(-1), true);

	await page.user.click(await page.screen.findByRole("button", { name: "Spin" }));
	assert.equal(calls.spin.at(-1), true);

	await page.user.click(await page.screen.findByRole("button", { name: "Reset" }));
	assert.equal(calls.resets, 1);

	page.render(null);
	await waitFor(() => {
		assert.equal(calls.disposed, 1);
	});
	assert.deepEqual(page.errors, []);
});

it("reports failure when the structure file is empty", async () => {
	const statuses: ViewerStatus[] = [];
	const { factory } = makeFakeEngine();

	page.render(
		<ProteinViewer
			file={fakeFile("empty.pdb", "   \n  ")}
			onStatus={(s) => statuses.push(s)}
			engineFactory={factory}
		/>,
	);

	await waitFor(() => {
		assert.ok(statuses.some((s) => s.kind === "failed"));
	});
});
