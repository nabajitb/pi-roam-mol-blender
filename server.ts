// Server facet: registers molecular MIME types, serves the seeded MolBlender renderer
// (`nabajitb.mol-blender.renderer`), and serves live 3D Protein Scenes (`nabajitb.mol-blender.scene`).

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { defineFacet, int, invalid, str } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { alignStructures } from "./align.ts";
import { analyzeStructure, findBindingInterface } from "./analyze.ts";
import {
	DEFAULT_SCENE_VIEW,
	EMPTY_STRUCTURE,
	type HighlightRegion,
	RendererKind,
	type ResidueAnnotation,
	SceneKind,
	type SceneViewState,
	SceneViewStateSchema,
	type StructurePayload,
	StructurePayloadSchema,
} from "./contract.ts";
import { inspectStructureText, type MolstarFormat, molstarFormatFor, STRUCTURE_FILE_TYPES } from "./formats.ts";
import { molBlenderPlugin } from "./plugin.ts";

// ---------------------------------------------------------------------------
// MolBlender Renderer storage
// ---------------------------------------------------------------------------

const CliPath = molBlenderPlugin.thingValue(RendererKind, "cli-path", {
	version: 1,
	schema: str(),
	empty: "mol-blender",
});

const MolBlenderHome = molBlenderPlugin.thingValue(RendererKind, "mol-blender-home", {
	version: 1,
	schema: str(),
	empty: "",
});

const DefaultPreset = molBlenderPlugin.thingValue(RendererKind, "default-preset", {
	version: 1,
	schema: str(),
	empty: "",
});

const DefaultTimeoutSeconds = molBlenderPlugin.thingValue(RendererKind, "default-timeout-seconds", {
	version: 1,
	schema: int(),
	empty: 600,
});

// ---------------------------------------------------------------------------
// Protein Scene storage & helpers
// ---------------------------------------------------------------------------

const SceneStructure = molBlenderPlugin.thingValue(SceneKind, "structure", {
	version: 1,
	schema: StructurePayloadSchema,
	empty: EMPTY_STRUCTURE,
});

const SceneViewValue = molBlenderPlugin.thingValue(SceneKind, "view", {
	version: 1,
	schema: SceneViewStateSchema,
	empty: DEFAULT_SCENE_VIEW,
});

async function resolveStructureInput(input: {
	readonly filePath?: string;
	readonly accession?: string;
	readonly text?: string;
	readonly format?: MolstarFormat;
	readonly label?: string;
}): Promise<StructurePayload | undefined> {
	if (input.filePath) {
		const resolved = path.resolve(input.filePath);
		const text = await fs.readFile(resolved, "utf8");
		const base = path.basename(resolved);
		const format = input.format ?? molstarFormatFor(base) ?? "pdb";
		return { label: input.label ?? base, format, text, sourcePath: resolved };
	}
	if (input.accession) {
		const id = input.accession.trim().toUpperCase();
		const isPdbId = /^[0-9][A-Z0-9]{3}$/.test(id);
		const headers = {
			"User-Agent": "Mozilla/5.0 (compatible; pi-roam-mol-blender/0.2)",
			Accept: "*/*",
		};
		let url: string;
		if (isPdbId) {
			url = `https://files.rcsb.org/download/${id}.cif`;
		} else {
			const apiRes = await fetch(`https://alphafold.ebi.ac.uk/api/prediction/${id}`, { headers });
			if (apiRes.ok) {
				const entries = (await apiRes.json()) as Array<{ cifUrl?: string; pdbUrl?: string }>;
				const picked = entries[0]?.cifUrl ?? entries[0]?.pdbUrl;
				url = picked ?? `https://alphafold.ebi.ac.uk/files/AF-${id}-F1-model_v6.cif`;
			} else {
				url = `https://alphafold.ebi.ac.uk/files/AF-${id}-F1-model_v6.cif`;
			}
		}
		const res = await fetch(url, { headers });
		if (!res.ok) {
			throw invalid("args", `Could not fetch structure for accession "${id}" (HTTP ${res.status}).`);
		}
		const text = await res.text();
		const format: MolstarFormat = url.endsWith(".pdb") ? "pdb" : "mmcif";
		return { label: input.label ?? id, format, text, sourcePath: null };
	}
	if (input.text) {
		const format = input.format ?? (/^\s*(data_|_atom_site\.)/m.test(input.text) ? "mmcif" : "pdb");
		return { label: input.label ?? `structure.${format}`, format, text: input.text, sourcePath: null };
	}
	return undefined;
}

function buildInspectOutput(payload: StructurePayload) {
	if (!payload.text.trim()) {
		return {
			loaded: false,
			label: payload.label,
			format: payload.format,
			atomCount: 0,
			waterCount: 0,
			looksLikePlddt: false,
			chains: [],
			ligands: [],
			plddt: null,
		};
	}
	const analysis = analyzeStructure(payload.text, payload.format);
	return {
		loaded: true,
		label: payload.label,
		format: analysis.format,
		atomCount: analysis.atomCount,
		waterCount: analysis.waterCount,
		looksLikePlddt: analysis.looksLikePlddt,
		chains: analysis.chains.map((c) => ({ ...c, meanPlddt: c.meanPlddt ?? null })),
		ligands: [...analysis.ligands],
		plddt: analysis.plddt
			? {
					...analysis.plddt,
					lowConfidenceRegions: [...analysis.plddt.lowConfidenceRegions],
				}
			: null,
	};
}

export default defineFacet((host, self) => {
	fileTypes(self, STRUCTURE_FILE_TYPES);

	thingServer(host, RendererKind, {
		values: [CliPath, MolBlenderHome, DefaultPreset, DefaultTimeoutSeconds],
		implement: ({ thing, self: thingSelf }) => {
			const cliPath = CliPath.at(thingSelf, thing);
			const molBlenderHome = MolBlenderHome.at(thingSelf, thing);
			const defaultPreset = DefaultPreset.at(thingSelf, thing);
			const defaultTimeoutSeconds = DefaultTimeoutSeconds.at(thingSelf, thing);
			return {
				cliPath: () => cliPath.value,
				molBlenderHome: () => molBlenderHome.value,
				defaultPreset: () => defaultPreset.value,
				defaultTimeoutSeconds: () => defaultTimeoutSeconds.value,
				configure: async (input, ctx) => {
					if (input.cliPath !== undefined) await cliPath.update(() => input.cliPath!, ctx);
					if (input.molBlenderHome !== undefined) await molBlenderHome.update(() => input.molBlenderHome!, ctx);
					if (input.defaultPreset !== undefined) await defaultPreset.update(() => input.defaultPreset!, ctx);
					if (input.defaultTimeoutSeconds !== undefined) {
						await defaultTimeoutSeconds.update(() => input.defaultTimeoutSeconds!, ctx);
					}
					return null;
				},
			};
		},
	});

	thingServer(host, SceneKind, {
		values: [SceneStructure, SceneViewValue],
		making: async ({ thing, input }, ctx) => {
			const payload = await resolveStructureInput(input);
			if (!payload) return;
			await SceneStructure.start(thing, payload, ctx);
			const summary = inspectStructureText(payload.text, payload.format);
			if (summary.looksLikePlddt) {
				await SceneViewValue.start(thing, { ...DEFAULT_SCENE_VIEW, colorMode: "uncertainty" }, ctx);
			}
		},
		implement: ({ thing, self: thingSelf }) => {
			const structure = SceneStructure.at(thingSelf, thing);
			const view = SceneViewValue.at(thingSelf, thing);

			const readPayload = async (ctx: Parameters<typeof structure.update>[1]): Promise<StructurePayload> => {
				let current: StructurePayload = EMPTY_STRUCTURE;
				await structure.update((s) => {
					current = {
						label: s.label,
						format: s.format,
						text: s.text,
						sourcePath: s.sourcePath,
					};
					return s;
				}, ctx);
				return current;
			};

			return {
				structure: () => structure.value,
				view: () => view.value,

				load: async (input, ctx) => {
					const payload = await resolveStructureInput(input);
					if (!payload) {
						throw invalid("args", "Provide `filePath`, `accession`, or `text` to load a structure.");
					}
					await structure.update(() => payload, ctx);
					const summary = inspectStructureText(payload.text, payload.format);
					await view.update(
						() => ({
							...DEFAULT_SCENE_VIEW,
							colorMode: summary.looksLikePlddt ? "uncertainty" : "chain-id",
						}),
						ctx,
					);
					return buildInspectOutput(payload);
				},

				setView: async (patch, ctx) => {
					let next: SceneViewState = DEFAULT_SCENE_VIEW;
					await view.update((cur) => {
						next = {
							...cur,
							...(patch.colorMode !== undefined ? { colorMode: patch.colorMode } : {}),
							...(patch.styleMode !== undefined ? { styleMode: patch.styleMode } : {}),
							...(patch.surface !== undefined ? { surface: patch.surface } : {}),
							...(patch.waterVisible !== undefined ? { waterVisible: patch.waterVisible } : {}),
							...(patch.outline !== undefined ? { outline: patch.outline } : {}),
							...(patch.spin !== undefined ? { spin: patch.spin } : {}),
							...(patch.focus !== undefined ? { focus: patch.focus } : {}),
						};
						return next;
					}, ctx);
					return next;
				},

				highlight: async (input, ctx) => {
					if (input.residues.length === 0) {
						throw invalid("args", "Provide at least one residue number to highlight.");
					}
					const id = input.id ?? `hl-${input.chain}-${input.residues[0]}-${input.residues.length}`;
					const region: HighlightRegion = {
						id,
						label: input.label ?? `Chain ${input.chain} (${input.residues.length} res)`,
						chain: input.chain,
						residues: [...new Set(input.residues)].sort((a, b) => a - b),
						color: input.color ?? "#ff5a36",
						representation: input.representation ?? "ball-and-stick",
					};
					let next: SceneViewState = DEFAULT_SCENE_VIEW;
					await view.update((cur) => {
						const filtered = cur.highlights.filter((h) => h.id !== id);
						next = {
							...cur,
							highlights: [...filtered, region],
							...(input.focus ? { focus: { chain: region.chain, residues: region.residues } } : {}),
						};
						return next;
					}, ctx);
					return next;
				},

				clearHighlights: async (input, ctx) => {
					let next: SceneViewState = DEFAULT_SCENE_VIEW;
					await view.update((cur) => {
						next = {
							...cur,
							highlights: input.id ? cur.highlights.filter((h) => h.id !== input.id) : [],
						};
						return next;
					}, ctx);
					return next;
				},

				annotate: async (input, ctx) => {
					const id = input.id ?? `ann-${input.chain}-${input.resSeq}`;
					const note: ResidueAnnotation = {
						id,
						chain: input.chain,
						resSeq: input.resSeq,
						label: input.label,
					};
					let next: SceneViewState = DEFAULT_SCENE_VIEW;
					await view.update((cur) => {
						const filtered = cur.annotations.filter((a) => a.id !== id);
						next = { ...cur, annotations: [...filtered, note] };
						return next;
					}, ctx);
					return next;
				},

				clearAnnotations: async (input, ctx) => {
					let next: SceneViewState = DEFAULT_SCENE_VIEW;
					await view.update((cur) => {
						next = {
							...cur,
							annotations: input.id ? cur.annotations.filter((a) => a.id !== input.id) : [],
						};
						return next;
					}, ctx);
					return next;
				},

				inspect: async (ctx) => {
					const payload = await readPayload(ctx);
					return buildInspectOutput(payload);
				},

				findInterface: async (input, ctx) => {
					const payload = await readPayload(ctx);
					if (!payload.text.trim()) {
						return {
							ok: false,
							error: "No structure is loaded in this scene.",
							selectionA: "",
							selectionB: "",
							cutoff: input.cutoff ?? 4.5,
							residuesA: [],
							residuesB: [],
							contacts: [],
						};
					}
					const result = findBindingInterface(payload.text, {
						format: payload.format,
						chainA: input.chainA,
						chainB: input.chainB,
						ligand: input.ligand,
						cutoff: input.cutoff,
					});
					if (!result.ok) {
						return {
							ok: false,
							error: result.error,
							selectionA: "",
							selectionB: "",
							cutoff: input.cutoff ?? 4.5,
							residuesA: [],
							residuesB: [],
							contacts: [],
						};
					}
					if (input.autoHighlight) {
						const byChainA = new Map<string, number[]>();
						for (const r of result.residuesA) {
							const list = byChainA.get(r.chain);
							if (list) list.push(r.resSeq);
							else byChainA.set(r.chain, [r.resSeq]);
						}
						const byChainB = new Map<string, number[]>();
						for (const r of result.residuesB) {
							const list = byChainB.get(r.chain);
							if (list) list.push(r.resSeq);
							else byChainB.set(r.chain, [r.resSeq]);
						}
						const newHighlights: HighlightRegion[] = [];
						for (const [chain, residues] of byChainA) {
							newHighlights.push({
								id: `interface-a-${chain}`,
								label: `Interface ${result.selectionA} (${chain})`,
								chain,
								residues,
								color: "#ff5a36",
								representation: "ball-and-stick",
							});
						}
						for (const [chain, residues] of byChainB) {
							newHighlights.push({
								id: `interface-b-${chain}`,
								label: `Interface ${result.selectionB} (${chain})`,
								chain,
								residues,
								color: "#2ec4b6",
								representation: "ball-and-stick",
							});
						}
						const firstHl = newHighlights[0];
						await view.update((cur) => {
							const kept = cur.highlights.filter((h) => !h.id.startsWith("interface-"));
							return {
								...cur,
								highlights: [...kept, ...newHighlights],
								...(firstHl ? { focus: { chain: firstHl.chain, residues: firstHl.residues } } : {}),
							};
						}, ctx);
					}
					return {
						ok: true,
						selectionA: result.selectionA,
						selectionB: result.selectionB,
						cutoff: result.cutoff,
						residuesA: result.residuesA.map((r) => ({ ...r, interactions: [...r.interactions] })),
						residuesB: result.residuesB.map((r) => ({ ...r, interactions: [...r.interactions] })),
						contacts: [...result.contacts],
					};
				},

				alignWith: async (input, ctx) => {
					const ref = await readPayload(ctx);
					if (!ref.text.trim()) {
						return { ok: false, error: "No reference structure is loaded in this scene." };
					}
					let mobileText = input.mobileText;
					let mobileFormat = input.mobileFormat;
					if (input.mobileFilePath) {
						const resolved = path.resolve(input.mobileFilePath);
						mobileText = await fs.readFile(resolved, "utf8");
						mobileFormat ??= molstarFormatFor(path.basename(resolved)) ?? "pdb";
					}
					if (!mobileText) {
						return { ok: false, error: "Provide `mobileFilePath` or `mobileText` to align." };
					}
					const res = alignStructures(mobileText, ref.text, {
						mobileFormat,
						refFormat: ref.format,
						mobileChain: input.mobileChain,
						refChain: input.refChain,
						pruneCutoff: input.pruneCutoff,
					});
					if (!res.ok) return { ok: false, error: res.error };
					return {
						ok: true,
						rmsd: Math.round(res.rmsd * 1000) / 1000,
						rawRmsd: Math.round(res.rawRmsd * 1000) / 1000,
						nAligned: res.nAligned,
						nSeqMatched: res.nSeqMatched,
						seqIdentity: Math.round(res.seqIdentity * 1000) / 1000,
						mobileChain: res.mobileChain,
						refChain: res.refChain,
					};
				},
			};
		},
	});
});
