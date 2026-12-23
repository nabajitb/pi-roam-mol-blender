// Public contract for `nabajitb.mol-blender`:
// 1. Seeded MolBlender renderer (`nabajitb.mol-blender.renderer`) for local Blender + Molecular Nodes renders.
// 2. Live agent-controllable 3D Protein Scene (`nabajitb.mol-blender.scene`) with Mol* visualization,
//    deterministic structural analysis, binding-interface detection, and structural alignment.

import {
	arr,
	bool,
	editor,
	type IdOf,
	int,
	lit,
	method,
	nullable,
	num,
	obj,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { molBlenderPlugin } from "./plugin.ts";

export {
	type AlignOptions,
	type AlignResult,
	alignStructures,
	applyRigidTransform,
	applyTransformToPdb,
	blosum62Score,
	type CAAtom,
	kabschHorn,
	type Mat3,
	type NeedlemanWunschOptions,
	needlemanWunsch,
	type Point3,
	parseCAAtoms,
	parseCAAtomsByChain,
	type SuperpositionFit,
	type Vec3,
} from "./align.ts";
export {
	type AtomRecord,
	analyzeStructure,
	type ChainInfo,
	findBindingInterface,
	type InteractionType,
	type InterfaceOptions,
	type InterfaceResidue,
	type InterfaceResult,
	type LigandInfo,
	type LowConfidenceRegion,
	type PlddtStats,
	parseHeavyAtoms,
	type ResidueContact,
	type StructureAnalysis,
} from "./analyze.ts";
export {
	inspectStructureText,
	type MolstarFormat,
	molstarFormatFor,
	STRUCTURE_EXTENSIONS,
	STRUCTURE_FILE_TYPES,
	type StructureExtension,
	type StructureSummary,
} from "./formats.ts";
export { molBlenderPlugin } from "./plugin.ts";

// ---------------------------------------------------------------------------
// 1. MolBlender Renderer (`nabajitb.mol-blender.renderer`)
// ---------------------------------------------------------------------------

/** The renderer's configuration view (`nabajitb.mol-blender.renderer`). */
export const RendererView = molBlenderPlugin.view("renderer");

/** Configuration fields editable on the seeded MolBlender renderer. */
export const RendererConfigInput = obj({
	cliPath: opt(str({ min: 1, max: 500 })),
	molBlenderHome: opt(str({ max: 500 })),
	defaultPreset: opt(str({ max: 120 })),
	defaultTimeoutSeconds: opt(int({ min: 10, max: 7200 })),
});

/** The local MolBlender renderer: one in Pi, seeded when the kind registers. */
export const RendererKind = molBlenderPlugin.thing("renderer", {
	version: 1,
	state: {
		cliPath: str(),
		molBlenderHome: str(),
		defaultPreset: str(),
		defaultTimeoutSeconds: int(),
	},
	methods: {
		/** Updates local `mol-blender` CLI path, runtime home, default preset, or timeout. */
		configure: method(RendererConfigInput),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			gives: ["cliPath", "molBlenderHome", "defaultPreset", "defaultTimeoutSeconds"],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["use", "configure"],
			atLeast: editor,
		},
	},
	seed: { name: "MolBlender", input: {} },
});

/** Identifier for a MolBlender renderer thing. */
export type RendererId = IdOf<typeof RendererKind>;
export const RendererId = str<RendererId>();

// ---------------------------------------------------------------------------
// 2. Interactive 3D Protein Scene (`nabajitb.mol-blender.scene`)
// ---------------------------------------------------------------------------

export const MolstarFormatSchema = union([
	lit("pdb"),
	lit("mmcif"),
	lit("pdbqt"),
	lit("pqr"),
	lit("gro"),
	lit("xyz"),
	lit("mol"),
	lit("mol2"),
	lit("sdf"),
]);

export const ColorModeSchema = union([
	lit("chain-id"),
	lit("element-symbol"),
	lit("residue-name"),
	lit("secondary-structure"),
	lit("sequence-id"),
	lit("uncertainty"),
]);

export const StyleModeSchema = union([lit("cartoon"), lit("ball-and-stick"), lit("spacefill")]);

export const HighlightReprSchema = union([
	lit("ball-and-stick"),
	lit("spacefill"),
	lit("cartoon"),
	lit("molecular-surface"),
]);

export const ResidueFocusSchema = obj({
	chain: str({ min: 1, max: 16 }),
	residues: arr(int()),
});

export const HighlightRegionSchema = obj({
	id: str({ min: 1, max: 64 }),
	label: str({ max: 120 }),
	chain: str({ min: 1, max: 16 }),
	residues: arr(int()),
	color: str({ min: 4, max: 16 }),
	representation: HighlightReprSchema,
});

export const ResidueAnnotationSchema = obj({
	id: str({ min: 1, max: 64 }),
	chain: str({ min: 1, max: 16 }),
	resSeq: int(),
	label: str({ min: 1, max: 120 }),
});

export const StructurePayloadSchema = obj({
	label: str(),
	format: MolstarFormatSchema,
	text: str(),
	sourcePath: nullable(str()),
});

export const SceneViewStateSchema = obj({
	colorMode: ColorModeSchema,
	styleMode: StyleModeSchema,
	surface: bool(),
	waterVisible: bool(),
	outline: bool(),
	spin: bool(),
	focus: nullable(ResidueFocusSchema),
	highlights: arr(HighlightRegionSchema),
	annotations: arr(ResidueAnnotationSchema),
});

export type StructurePayload = Static<typeof StructurePayloadSchema>;
export type SceneViewState = Static<typeof SceneViewStateSchema>;
export type HighlightRegion = Static<typeof HighlightRegionSchema>;
export type ResidueAnnotation = Static<typeof ResidueAnnotationSchema>;
export type ResidueFocus = Static<typeof ResidueFocusSchema>;

export const EMPTY_STRUCTURE: StructurePayload = {
	label: "",
	format: "pdb",
	text: "",
	sourcePath: null,
};

export const DEFAULT_SCENE_VIEW: SceneViewState = {
	colorMode: "chain-id",
	styleMode: "cartoon",
	surface: false,
	waterVisible: true,
	outline: false,
	spin: false,
	focus: null,
	highlights: [],
	annotations: [],
};

export const LoadInputSchema = obj({
	filePath: opt(str({ min: 1, max: 1000 })),
	accession: opt(str({ min: 3, max: 32 })),
	text: opt(str({ min: 1 })),
	format: opt(MolstarFormatSchema),
	label: opt(str({ min: 1, max: 200 })),
});

export const SetViewInputSchema = obj({
	colorMode: opt(ColorModeSchema),
	styleMode: opt(StyleModeSchema),
	surface: opt(bool()),
	waterVisible: opt(bool()),
	outline: opt(bool()),
	spin: opt(bool()),
	focus: opt(nullable(ResidueFocusSchema)),
});

export const HighlightInputSchema = obj({
	id: opt(str({ min: 1, max: 64 })),
	label: opt(str({ max: 120 })),
	chain: str({ min: 1, max: 16 }),
	residues: arr(int()),
	color: opt(str({ min: 4, max: 16 })),
	representation: opt(HighlightReprSchema),
	focus: opt(bool()),
});

export const AnnotateInputSchema = obj({
	id: opt(str({ min: 1, max: 64 })),
	chain: str({ min: 1, max: 16 }),
	resSeq: int(),
	label: str({ min: 1, max: 120 }),
});

export const InspectOutputSchema = obj({
	loaded: bool(),
	label: str(),
	format: MolstarFormatSchema,
	atomCount: int(),
	waterCount: int(),
	looksLikePlddt: bool(),
	chains: arr(
		obj({
			chain: str(),
			residueCount: int(),
			startResSeq: int(),
			endResSeq: int(),
			meanPlddt: nullable(num()),
		}),
	),
	ligands: arr(
		obj({
			chain: str(),
			resSeq: int(),
			resName: str(),
			atomCount: int(),
		}),
	),
	plddt: nullable(
		obj({
			mean: num(),
			median: num(),
			min: num(),
			max: num(),
			pctVeryHigh: num(),
			pctConfident: num(),
			pctLow: num(),
			pctVeryLow: num(),
			lowConfidenceRegions: arr(
				obj({
					chain: str(),
					startResSeq: int(),
					endResSeq: int(),
					meanPlddt: num(),
				}),
			),
		}),
	),
});

export const InteractionTypeSchema = union([lit("salt-bridge"), lit("h-bond"), lit("hydrophobic"), lit("vdw")]);

export const InterfaceResidueSchema = obj({
	chain: str(),
	resSeq: int(),
	resName: str(),
	minDistance: num(),
	interactions: arr(InteractionTypeSchema),
});

export const ResidueContactSchema = obj({
	chainA: str(),
	resSeqA: int(),
	resNameA: str(),
	atomA: str(),
	chainB: str(),
	resSeqB: int(),
	resNameB: str(),
	atomB: str(),
	distance: num(),
	type: InteractionTypeSchema,
});

export const FindInterfaceInputSchema = obj({
	chainA: opt(str({ min: 1, max: 16 })),
	chainB: opt(str({ min: 1, max: 16 })),
	ligand: opt(str({ min: 1, max: 16 })),
	cutoff: opt(num({ min: 1.5, max: 12 })),
	autoHighlight: opt(bool()),
});

export const FindInterfaceOutputSchema = obj({
	ok: bool(),
	error: opt(str()),
	selectionA: str(),
	selectionB: str(),
	cutoff: num(),
	residuesA: arr(InterfaceResidueSchema),
	residuesB: arr(InterfaceResidueSchema),
	contacts: arr(ResidueContactSchema),
});

export const AlignInputSchema = obj({
	mobileFilePath: opt(str({ min: 1, max: 1000 })),
	mobileText: opt(str({ min: 1 })),
	mobileFormat: opt(MolstarFormatSchema),
	mobileChain: opt(str({ min: 1, max: 16 })),
	refChain: opt(str({ min: 1, max: 16 })),
	pruneCutoff: opt(num({ min: 0.5, max: 20 })),
});

export const AlignOutputSchema = obj({
	ok: bool(),
	error: opt(str()),
	rmsd: opt(num()),
	rawRmsd: opt(num()),
	nAligned: opt(int()),
	nSeqMatched: opt(int()),
	seqIdentity: opt(num()),
	mobileChain: opt(str()),
	refChain: opt(str()),
});

/** The scene's main view token (`nabajitb.mol-blender.scene`). */
export const SceneView = molBlenderPlugin.view("scene");

/** A live, agent-controllable 3D protein scene (`nabajitb.mol-blender.scene`). */
export const SceneKind = molBlenderPlugin.thing("scene", {
	version: 1,
	make: { atLeast: editor },
	state: {
		structure: StructurePayloadSchema,
		view: SceneViewStateSchema,
	},
	methods: {
		load: method(LoadInputSchema, InspectOutputSchema),
		setView: method(SetViewInputSchema, SceneViewStateSchema),
		highlight: method(HighlightInputSchema, SceneViewStateSchema),
		clearHighlights: method(obj({ id: opt(str({ min: 1, max: 64 })) }), SceneViewStateSchema),
		annotate: method(AnnotateInputSchema, SceneViewStateSchema),
		clearAnnotations: method(obj({ id: opt(str({ min: 1, max: 64 })) }), SceneViewStateSchema),
		inspect: method(undefined, InspectOutputSchema),
		findInterface: method(FindInterfaceInputSchema, FindInterfaceOutputSchema),
		alignWith: method(AlignInputSchema, AlignOutputSchema),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["structure", "view", "inspect"], atLeast: viewer },
		write: {
			label: messages.message("tickWrite"),
			gives: [
				"read",
				"load",
				"setView",
				"highlight",
				"clearHighlights",
				"annotate",
				"clearAnnotations",
				"findInterface",
				"alignWith",
			],
			atLeast: participant,
		},
	},
	input: LoadInputSchema,
});

export type SceneId = IdOf<typeof SceneKind>;
export const SceneId = str<SceneId>();
