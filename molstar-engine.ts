// Headless Mol* 3D engine wrapper: no external CDN, no Mol* React UI or inline CSS injection.
// Runs directly under Pi Roam's strict CSP (`style-src 'self'`).
// Supports structure loading, color/style switching, residue highlights, 3D annotations, and camera focus.

import { Vec3 as MolVec3 } from "molstar/lib/mol-math/linear-algebra/3d/vec3.js";
import { StructureSelection } from "molstar/lib/mol-model/structure/query/selection.js";
import { StructureElement, Unit } from "molstar/lib/mol-model/structure.js";
import { PluginContext } from "molstar/lib/mol-plugin/context.js";
import { DefaultPluginSpec } from "molstar/lib/mol-plugin/spec.js";
import type { StructureComponentRef } from "molstar/lib/mol-plugin-state/manager/structure/hierarchy-state.js";
import { MolScriptBuilder } from "molstar/lib/mol-script/language/builder.js";
import { Script } from "molstar/lib/mol-script/script.js";
import type { ColorTheme } from "molstar/lib/mol-theme/color.js";
import { Color } from "molstar/lib/mol-util/color/color.js";
import type { HighlightRegion, ResidueAnnotation, ResidueFocus } from "./contract.ts";
import type { MolstarFormat } from "./formats.ts";

export type ColorMode =
	| "chain-id"
	| "element-symbol"
	| "residue-name"
	| "secondary-structure"
	| "sequence-id"
	| "uncertainty";

export type StyleMode = "cartoon" | "ball-and-stick" | "spacefill";

/** Narrow interface for the 3D molecular renderer (also mocked in page tests). */
export type MolstarEngine = {
	loadStructure(text: string, format: MolstarFormat, label: string): Promise<void>;
	setColorMode(mode: ColorMode): Promise<void>;
	setStyleMode(style: StyleMode, surface: boolean, colorMode: ColorMode): Promise<void>;
	setWaterVisible(visible: boolean): void;
	setOutline(enabled: boolean): void;
	setSpin(enabled: boolean): void;
	setHighlights(highlights: readonly HighlightRegion[]): Promise<void>;
	setAnnotations(annotations: readonly ResidueAnnotation[]): Promise<void>;
	focusResidues(focus: ResidueFocus | null): void;
	resetCamera(): void;
	resize(): void;
	dispose(): void;
};

export type MolstarEngineFactory = (canvas: HTMLCanvasElement, container: HTMLDivElement) => Promise<MolstarEngine>;

const HIGHLIGHT_KEY_PREFIX = "nabbo-hl-";
const PLDDT_THEME_NAME = "nabbo-plddt";

const PLDDT_VERY_HIGH = Color(0x0053d6);
const PLDDT_CONFIDENT = Color(0x65cbf3);
const PLDDT_LOW = Color(0xffdb13);
const PLDDT_VERY_LOW = Color(0xff7d45);
const PLDDT_DEFAULT = Color(0xaaaaaa);

function plddtColorForScore(score: number): Color {
	// Support both 0..100 (AlphaFold/ColabFold) and 0..1 (some ESMFold outputs).
	const s = score > 0 && score <= 1 ? score * 100 : score;
	if (s >= 90) return PLDDT_VERY_HIGH;
	if (s >= 70) return PLDDT_CONFIDENT;
	if (s >= 50) return PLDDT_LOW;
	return PLDDT_VERY_LOW;
}

function registerPlddtColorTheme(plugin: PluginContext): void {
	const registry = plugin.representation.structure.themes.colorThemeRegistry;
	if (registry.types.some(([name]) => name === PLDDT_THEME_NAME)) return;
	registry.add({
		name: PLDDT_THEME_NAME,
		label: "pLDDT Confidence",
		category: "Validation",
		factory: () => ({
			factory: () => ({}) as never,
			granularity: "group",
			color: (location) => {
				if (StructureElement.Location.is(location) && Unit.isAtomic(location.unit)) {
					const b = location.unit.model.atomicConformation.B_iso_or_equiv.value(location.element);
					if (typeof b === "number" && !Number.isNaN(b)) return plddtColorForScore(b);
				}
				return PLDDT_DEFAULT;
			},
			props: {},
			description: "AlphaFold/ESMFold pLDDT confidence bands from B-factor.",
		}),
		getParams: () => ({}),
		defaultValues: {},
		isApplicable: (ctx) => !!ctx.structure,
	});
}

function parseHexColor(hex: string): Color {
	const cleaned = hex.trim().replace(/^#/, "");
	const parsed = Number.parseInt(cleaned, 16);
	if (Number.isNaN(parsed)) return Color(0xff5a36);
	return Color(parsed);
}

function residueSelectionExpr(chain: string, residues: readonly number[]) {
	return MolScriptBuilder.struct.generator.atomGroups({
		"chain-test": MolScriptBuilder.core.logic.or([
			MolScriptBuilder.core.rel.eq([MolScriptBuilder.struct.atomProperty.macromolecular.auth_asym_id(), chain]),
			MolScriptBuilder.core.rel.eq([MolScriptBuilder.struct.atomProperty.macromolecular.label_asym_id(), chain]),
		]),
		"residue-test": MolScriptBuilder.core.set.has([
			MolScriptBuilder.set(...residues),
			MolScriptBuilder.struct.atomProperty.macromolecular.auth_seq_id(),
		]),
	});
}

function isWaterComponent(component: StructureComponentRef): boolean {
	const key = (component.key ?? "").toLowerCase();
	const label = (component.cell.obj?.label ?? "").toLowerCase();
	return key.includes("water") || label.includes("water");
}

function isPolymerComponent(component: StructureComponentRef): boolean {
	const key = (component.key ?? "").toLowerCase();
	const label = (component.cell.obj?.label ?? "").toLowerCase();
	return key.includes("polymer") || label.includes("polymer");
}

function isHighlightComponent(component: StructureComponentRef): boolean {
	return (component.key ?? "").startsWith(HIGHLIGHT_KEY_PREFIX);
}

function resolveCanvasTheme(container: HTMLElement): { bg: Color; isDark: boolean } {
	const raw = typeof getComputedStyle === "function" ? getComputedStyle(container).backgroundColor : "";
	const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(raw);
	if (match) {
		const alpha = match[4] !== undefined ? Number.parseFloat(match[4]) : 1;
		if (alpha > 0.1) {
			const r = Number.parseInt(match[1]!, 10);
			const g = Number.parseInt(match[2]!, 10);
			const b = Number.parseInt(match[3]!, 10);
			const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
			return { bg: Color.fromRgb(r, g, b), isDark: luminance < 128 };
		}
	}
	return { bg: Color(0xffffff), isDark: false };
}

/** Creates and mounts a headless Mol* PluginContext onto `canvas` inside `container`. */
export const createMolstarEngine: MolstarEngineFactory = async (canvas, container) => {
	const plugin = new PluginContext(DefaultPluginSpec());
	await plugin.init();

	const ok = await plugin.initViewerAsync(canvas, container);
	if (!ok) {
		plugin.dispose();
		throw new Error("webgl");
	}

	const theme = resolveCanvasTheme(container);
	registerPlddtColorTheme(plugin);
	plugin.canvas3d?.setProps({
		renderer: { backgroundColor: theme.bg },
	});

	let highlightRefs: string[] = [];
	let annotationRefs: string[] = [];

	const getBaseComponents = (): StructureComponentRef[] => {
		const out: StructureComponentRef[] = [];
		for (const s of plugin.managers.structure.hierarchy.current.structures) {
			for (const c of s.components) {
				if (!isHighlightComponent(c)) out.push(c);
			}
		}
		return out;
	};

	const setColorMode = async (mode: ColorMode): Promise<void> => {
		const components = getBaseComponents();
		if (components.length === 0) return;
		const resolvedColor = (mode === "uncertainty" ? PLDDT_THEME_NAME : mode) as ColorTheme.BuiltIn;
		await plugin.managers.structure.component.updateRepresentationsTheme(components, {
			color: resolvedColor,
		});
	};

	const setStyleMode = async (style: StyleMode, surface: boolean, colorMode: ColorMode): Promise<void> => {
		const components = getBaseComponents();
		if (components.length === 0) return;

		const nonWater = components.filter((c) => !isWaterComponent(c));
		const polymerTargets = nonWater.filter(isPolymerComponent);
		const hasPolymer = polymerTargets.length > 0;
		const applyTo = hasPolymer ? polymerTargets : nonWater;
		// Small molecules (SDF/MOL2/XYZ) have no polymer backbone; avoid replacing them with an invisible cartoon.
		const effectiveStyle: StyleMode = !hasPolymer && style === "cartoon" ? "ball-and-stick" : style;

		const toDelete = applyTo.flatMap((c) => c.representations.map((r) => r.cell.transform.ref));
		if (toDelete.length > 0) {
			const update = plugin.state.data.build();
			for (const ref of toDelete) update.delete(ref);
			await update.commit();
		}

		const fresh = getBaseComponents().filter((c) => !isWaterComponent(c));
		const freshTargets = fresh.filter(isPolymerComponent);
		const freshApply = freshTargets.length > 0 ? freshTargets : fresh;

		await plugin.managers.structure.component.addRepresentation(freshApply, effectiveStyle);
		if (surface) {
			for (const comp of freshApply) {
				await plugin.builders.structure.representation.addRepresentation(comp.cell, {
					type: "molecular-surface",
					typeParams: { alpha: 0.45 },
				});
			}
		}
		await setColorMode(colorMode);
	};

	const setWaterVisible = (visible: boolean): void => {
		const waters = getBaseComponents().filter(isWaterComponent);
		if (waters.length === 0) return;
		plugin.managers.structure.hierarchy.toggleVisibility(waters, visible ? "show" : "hide");
	};

	const setOutline = (enabled: boolean): void => {
		plugin.canvas3d?.setProps({
			postprocessing: {
				enabled: true,
				outline: enabled
					? {
							name: "on",
							params: {
								scale: 1,
								threshold: 0.33,
								color: Color(0x000000),
								includeTransparent: true,
							},
						}
					: { name: "off", params: {} },
				occlusion: enabled
					? {
							name: "on",
							params: {
								multiScale: { name: "off", params: {} },
								radius: 5,
								bias: 0.8,
								blurKernelSize: 15,
								blurDepthBias: 0.5,
								samples: 32,
								resolutionScale: 1,
								color: Color(0x000000),
								transparentThreshold: 0.4,
							},
						}
					: { name: "off", params: {} },
			},
		});
	};

	const setSpin = (enabled: boolean): void => {
		plugin.canvas3d?.setProps({
			trackball: {
				animate: enabled
					? { name: "spin", params: { speed: 0.15, axis: MolVec3.create(0, -1, 0) } }
					: { name: "off", params: {} },
			},
		});
	};

	const deleteRefs = async (refs: readonly string[]): Promise<void> => {
		const existing = refs.filter((r) => plugin.state.data.cells.has(r));
		if (existing.length === 0) return;
		const update = plugin.state.data.build();
		for (const ref of existing) update.delete(ref);
		await update.commit();
	};

	const setHighlights = async (highlights: readonly HighlightRegion[]): Promise<void> => {
		await deleteRefs(highlightRefs);
		highlightRefs = [];

		const structureRef = plugin.managers.structure.hierarchy.current.structures[0]?.cell;
		if (!structureRef || highlights.length === 0) return;

		for (const region of highlights) {
			if (region.residues.length === 0) continue;
			const expr = residueSelectionExpr(region.chain, region.residues);
			const comp = await plugin.builders.structure.tryCreateComponentFromExpression(
				structureRef,
				expr,
				`${HIGHLIGHT_KEY_PREFIX}${region.id}`,
				{ label: region.label || region.id },
			);
			if (!comp) continue;
			highlightRefs.push(comp.ref);
			await plugin.builders.structure.representation.addRepresentation(comp, {
				type: region.representation,
				color: "uniform",
				colorParams: { value: parseHexColor(region.color) },
			});
		}
	};

	const setAnnotations = async (annotations: readonly ResidueAnnotation[]): Promise<void> => {
		await deleteRefs(annotationRefs);
		annotationRefs = [];

		const structureObj = plugin.managers.structure.hierarchy.current.structures[0]?.cell.obj?.data;
		if (!structureObj || annotations.length === 0) return;

		for (const note of annotations) {
			const expr = residueSelectionExpr(note.chain, [note.resSeq]);
			const sel = Script.getStructureSelection(expr, structureObj);
			const loci = StructureSelection.toLociWithSourceUnits(sel);
			if (loci.elements.length === 0) continue;
			const added = await plugin.managers.structure.measurement.addLabel(loci, {
				visualParams: {
					customText: note.label,
					textColor: theme.isDark ? Color(0xffffff) : Color(0x17191e),
					borderColor: theme.isDark ? Color(0x0f1115) : Color(0xd0d5dd),
					background: true,
					backgroundColor: theme.isDark ? Color(0x1b2230) : Color(0xffffff),
				},
			});
			if (added?.selection.ref) annotationRefs.push(added.selection.ref);
		}
	};

	const focusResidues = (focus: ResidueFocus | null): void => {
		if (!focus || focus.residues.length === 0) return;
		const structureObj = plugin.managers.structure.hierarchy.current.structures[0]?.cell.obj?.data;
		if (!structureObj) return;
		const expr = residueSelectionExpr(focus.chain, focus.residues);
		const sel = Script.getStructureSelection(expr, structureObj);
		const loci = StructureSelection.toLociWithSourceUnits(sel);
		if (loci.elements.length === 0) return;
		plugin.managers.camera.focusLoci(loci, { durationMs: 300 });
	};

	return {
		async loadStructure(text, format, label) {
			highlightRefs = [];
			annotationRefs = [];
			await plugin.clear();
			const data = await plugin.builders.data.rawData({ data: text, label });
			const trajectory = await plugin.builders.structure.parseTrajectory(data, format);
			await plugin.builders.structure.hierarchy.applyPreset(trajectory, "default");
			plugin.canvas3d?.requestCameraReset({ durationMs: 0 });
		},
		setColorMode,
		setStyleMode,
		setWaterVisible,
		setOutline,
		setSpin,
		setHighlights,
		setAnnotations,
		focusResidues,
		resetCamera() {
			plugin.canvas3d?.requestCameraReset({ durationMs: 250 });
		},
		resize() {
			plugin.canvas3d?.handleResize();
		},
		dispose() {
			plugin.dispose();
		},
	};
};
