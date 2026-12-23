// Molecular structure formats, MIME types, and lightweight text inspection (PDB and mmCIF).

import type { FileType } from "@earendil-works/pi-roam/v1/files";

/** Mol* built-in trajectory format names supported by this plugin. */
export type MolstarFormat = "pdb" | "mmcif" | "pdbqt" | "pqr" | "gro" | "xyz" | "mol" | "mol2" | "sdf";

/** File extensions handled by the 3D structure viewer (lower case, without leading dot). */
export const STRUCTURE_EXTENSIONS = [
	"pdb",
	"cif",
	"mmcif",
	"pdbqt",
	"pqr",
	"gro",
	"xyz",
	"mol",
	"mol2",
	"sdf",
] as const;

export type StructureExtension = (typeof STRUCTURE_EXTENSIONS)[number];

/** MIME types registered with Pi Roam's files plugin (for downloads and file metadata). */
export const STRUCTURE_FILE_TYPES: readonly FileType[] = [
	{ extension: "pdb", type: "chemical/x-pdb" },
	{ extension: "cif", type: "chemical/x-mmcif" },
	{ extension: "mmcif", type: "chemical/x-mmcif" },
	{ extension: "pdbqt", type: "chemical/x-pdbqt" },
	{ extension: "pqr", type: "chemical/x-pqr" },
	{ extension: "gro", type: "chemical/x-gromacs-gro" },
	{ extension: "xyz", type: "chemical/x-xyz" },
	{ extension: "mol", type: "chemical/x-mdl-molfile" },
	{ extension: "mol2", type: "chemical/x-mol2" },
	{ extension: "sdf", type: "chemical/x-mdl-sdfile" },
];

const EXTENSION_TO_FORMAT: Readonly<Record<string, MolstarFormat>> = {
	pdb: "pdb",
	cif: "mmcif",
	mmcif: "mmcif",
	pdbqt: "pdbqt",
	pqr: "pqr",
	gro: "gro",
	xyz: "xyz",
	mol: "mol",
	mol2: "mol2",
	sdf: "sdf",
};

/** Maps a filename (or extension) to its Mol* trajectory format, or `undefined` if unsupported. */
export function molstarFormatFor(name: string): MolstarFormat | undefined {
	const dot = name.lastIndexOf(".");
	const ext = (dot >= 0 ? name.slice(dot + 1) : name).toLowerCase();
	return EXTENSION_TO_FORMAT[ext];
}

/** Lightweight summary extracted from raw structure text for the toolbar badge and defaults. */
export type StructureSummary = {
	readonly format: MolstarFormat;
	readonly chains: readonly string[];
	readonly residueCount: number;
	readonly atomCount: number;
	readonly hasWater: boolean;
	readonly looksLikePlddt: boolean;
};

const WATER_NAMES = new Set(["HOH", "WAT", "SOL", "DOD", "TIP3", "SPC"]);

/**
 * Inspects PDB or mmCIF text for chain IDs, residue/atom counts, water presence, and whether
 * B-factors look like AlphaFold / ESMFold pLDDT confidence scores (in [0, 100] with typical spread).
 */
export function inspectStructureText(text: string, format: MolstarFormat): StructureSummary {
	if (format === "pdb" || format === "pdbqt" || format === "pqr") {
		return inspectPdb(text, format);
	}
	if (format === "mmcif") {
		return inspectMmcif(text);
	}
	return {
		format,
		chains: [],
		residueCount: 0,
		atomCount: 0,
		hasWater: false,
		looksLikePlddt: false,
	};
}

function inspectPdb(text: string, format: MolstarFormat): StructureSummary {
	const chains = new Set<string>();
	const residues = new Set<string>();
	let atomCount = 0;
	let hasWater = false;
	let hasAlphaFoldHint = false;
	let bCount = 0;
	let bInRange = 0;
	let bMin = Number.POSITIVE_INFINITY;
	let bMax = Number.NEGATIVE_INFINITY;

	const lines = text.split(/\r?\n/);
	for (const line of lines) {
		if (line.startsWith("ENDMDL")) break;
		if (
			!hasAlphaFoldHint &&
			(line.startsWith("HEADER") ||
				line.startsWith("TITLE") ||
				line.startsWith("COMPND") ||
				line.startsWith("REMARK"))
		) {
			if (/alphafold|esmfold|colabfold|boltz|chai-1|plddt/i.test(line)) {
				hasAlphaFoldHint = true;
			}
		}
		if (!line.startsWith("ATOM  ") && !line.startsWith("HETATM")) continue;
		atomCount++;
		const resName = line.slice(17, 20).trim().toUpperCase();
		if (WATER_NAMES.has(resName)) {
			hasWater = true;
			continue;
		}
		const chain = line.slice(21, 22).trim() || "A";
		const resSeq = line.slice(22, 27).trim();
		chains.add(chain);
		if (line.startsWith("ATOM  ")) {
			residues.add(`${chain}:${resSeq}`);
		}
		if (format === "pdb" && line.length >= 66) {
			const b = Number.parseFloat(line.slice(60, 66));
			if (!Number.isNaN(b)) {
				bCount++;
				if (b >= 0 && b <= 100) bInRange++;
				if (b < bMin) bMin = b;
				if (b > bMax) bMax = b;
			}
		}
	}

	const looksLikePlddt =
		hasAlphaFoldHint ||
		(bCount >= 20 && bInRange === bCount && bMax > 50 && bMax <= 100 && bMin >= 0 && bMax - bMin > 5);

	return {
		format,
		chains: [...chains].sort(),
		residueCount: residues.size,
		atomCount,
		hasWater,
		looksLikePlddt,
	};
}

/** Splits an mmCIF data row while respecting single- and double-quoted tokens. */
export function tokenizeCifRow(line: string): string[] {
	const tokens: string[] = [];
	let i = 0;
	const n = line.length;
	while (i < n) {
		while (i < n && (line[i] === " " || line[i] === "\t")) i++;
		if (i >= n) break;
		const ch = line[i];
		if (ch === "#") break;
		if (ch === "'" || ch === '"') {
			const quote = ch;
			i++;
			const start = i;
			while (i < n && !(line[i] === quote && (i + 1 === n || line[i + 1] === " " || line[i + 1] === "\t"))) {
				i++;
			}
			tokens.push(line.slice(start, i));
			if (i < n) i++;
		} else {
			const start = i;
			while (i < n && line[i] !== " " && line[i] !== "\t") i++;
			tokens.push(line.slice(start, i));
		}
	}
	return tokens;
}

function inspectMmcif(text: string): StructureSummary {
	const chains = new Set<string>();
	const residues = new Set<string>();
	let atomCount = 0;
	let hasWater = false;
	let hasAlphaFoldHint = /alphafold|esmfold|colabfold|ma_qa_metric_local|plddt/i.test(text.slice(0, 4000));

	const lines = text.split(/\r?\n/);
	let inLoop = false;
	let cols: string[] = [];
	let readingAtoms = false;
	let idxGroup = -1;
	let idxComp = -1;
	let idxChain = -1;
	let idxSeq = -1;
	let idxModel = -1;
	let idxB = -1;
	let firstModel: string | undefined;
	let bCount = 0;
	let bInRange = 0;
	let bMin = Number.POSITIVE_INFINITY;
	let bMax = Number.NEGATIVE_INFINITY;

	for (const raw of lines) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		if (line === "loop_") {
			inLoop = true;
			cols = [];
			readingAtoms = false;
			continue;
		}
		if (inLoop && line.startsWith("_")) {
			cols.push(line);
			continue;
		}
		if (inLoop && cols.length > 0 && !readingAtoms) {
			if (cols[0]?.startsWith("_atom_site.")) {
				readingAtoms = true;
				idxGroup = cols.indexOf("_atom_site.group_PDB");
				idxComp = cols.indexOf("_atom_site.label_comp_id");
				if (idxComp < 0) idxComp = cols.indexOf("_atom_site.auth_comp_id");
				idxChain = cols.indexOf("_atom_site.auth_asym_id");
				if (idxChain < 0) idxChain = cols.indexOf("_atom_site.label_asym_id");
				idxSeq = cols.indexOf("_atom_site.auth_seq_id");
				if (idxSeq < 0) idxSeq = cols.indexOf("_atom_site.label_seq_id");
				idxModel = cols.indexOf("_atom_site.pdbx_PDB_model_num");
				idxB = cols.indexOf("_atom_site.B_iso_or_equiv");
			} else {
				inLoop = false;
				cols = [];
			}
		}
		if (readingAtoms) {
			if (line.startsWith("_") || line.startsWith("data_") || line === "loop_") {
				readingAtoms = false;
				inLoop = line === "loop_";
				cols = [];
				continue;
			}
			const tok = tokenizeCifRow(line);
			if (tok.length < cols.length) continue;
			if (idxModel >= 0) {
				const model = tok[idxModel];
				if (firstModel === undefined) firstModel = model;
				else if (model !== firstModel) break;
			}
			atomCount++;
			const comp = (idxComp >= 0 ? tok[idxComp] : "").toUpperCase();
			if (WATER_NAMES.has(comp)) {
				hasWater = true;
				continue;
			}
			const chain = idxChain >= 0 ? tok[idxChain] : "A";
			const seq = idxSeq >= 0 ? tok[idxSeq] : "";
			chains.add(chain);
			const grp = idxGroup >= 0 ? tok[idxGroup] : "ATOM";
			if (grp === "ATOM") {
				residues.add(`${chain}:${seq}`);
			}
			if (idxB >= 0) {
				const b = Number.parseFloat(tok[idxB]);
				if (!Number.isNaN(b)) {
					bCount++;
					if (b >= 0 && b <= 100) bInRange++;
					if (b < bMin) bMin = b;
					if (b > bMax) bMax = b;
				}
			}
		}
	}

	if (
		!hasAlphaFoldHint &&
		bCount >= 20 &&
		bInRange === bCount &&
		bMax > 50 &&
		bMax <= 100 &&
		bMin >= 0 &&
		bMax - bMin > 5
	) {
		hasAlphaFoldHint = true;
	}

	return {
		format: "mmcif",
		chains: [...chains].sort(),
		residueCount: residues.size,
		atomCount,
		hasWater,
		looksLikePlddt: hasAlphaFoldHint,
	};
}
