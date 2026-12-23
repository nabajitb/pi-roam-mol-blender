// Deterministic structural analysis for PDB and mmCIF files:
//   - Heavy-atom parsing (PDB + mmCIF)
//   - Per-chain & ligand inventory
//   - pLDDT confidence breakdown and low-confidence stretches
//   - Binding interface & non-covalent contact detection (H-bond, salt bridge, hydrophobic, vdW)

import { inspectStructureText, type MolstarFormat, tokenizeCifRow } from "./formats.ts";

export type AtomRecord = {
	readonly chain: string;
	readonly resSeq: number;
	readonly resName: string;
	readonly atomName: string;
	readonly element: string;
	readonly isHet: boolean;
	readonly isWater: boolean;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly bFactor: number | undefined;
};

export type ChainInfo = {
	readonly chain: string;
	readonly residueCount: number;
	readonly startResSeq: number;
	readonly endResSeq: number;
	readonly meanPlddt: number | undefined;
};

export type LigandInfo = {
	readonly chain: string;
	readonly resSeq: number;
	readonly resName: string;
	readonly atomCount: number;
};

export type LowConfidenceRegion = {
	readonly chain: string;
	readonly startResSeq: number;
	readonly endResSeq: number;
	readonly meanPlddt: number;
};

export type PlddtStats = {
	readonly mean: number;
	readonly median: number;
	readonly min: number;
	readonly max: number;
	readonly pctVeryHigh: number;
	readonly pctConfident: number;
	readonly pctLow: number;
	readonly pctVeryLow: number;
	readonly lowConfidenceRegions: readonly LowConfidenceRegion[];
};

export type StructureAnalysis = {
	readonly format: MolstarFormat;
	readonly chains: readonly ChainInfo[];
	readonly ligands: readonly LigandInfo[];
	readonly atomCount: number;
	readonly waterCount: number;
	readonly looksLikePlddt: boolean;
	readonly plddt: PlddtStats | undefined;
};

export type InteractionType = "salt-bridge" | "h-bond" | "hydrophobic" | "vdw";

export type InterfaceResidue = {
	readonly chain: string;
	readonly resSeq: number;
	readonly resName: string;
	readonly minDistance: number;
	readonly interactions: readonly InteractionType[];
};

export type ResidueContact = {
	readonly chainA: string;
	readonly resSeqA: number;
	readonly resNameA: string;
	readonly atomA: string;
	readonly chainB: string;
	readonly resSeqB: number;
	readonly resNameB: string;
	readonly atomB: string;
	readonly distance: number;
	readonly type: InteractionType;
};

export type InterfaceOptions = {
	readonly format?: MolstarFormat;
	readonly chainA?: string;
	readonly chainB?: string;
	readonly ligand?: string;
	readonly cutoff?: number;
	readonly maxContacts?: number;
};

export type InterfaceResult =
	| {
			readonly ok: true;
			readonly selectionA: string;
			readonly selectionB: string;
			readonly cutoff: number;
			readonly residuesA: readonly InterfaceResidue[];
			readonly residuesB: readonly InterfaceResidue[];
			readonly contacts: readonly ResidueContact[];
	  }
	| {
			readonly ok: false;
			readonly error: string;
	  };

const WATER_NAMES = new Set(["HOH", "WAT", "SOL", "DOD", "TIP3", "SPC"]);

function detectCoordFormat(text: string, hint?: MolstarFormat): "pdb" | "mmcif" {
	if (hint === "mmcif") return "mmcif";
	if (hint === "pdb" || hint === "pdbqt" || hint === "pqr") return "pdb";
	return /^\s*(data_|_atom_site\.)/m.test(text) ? "mmcif" : "pdb";
}

function inferElement(atomName: string, rawElement: string): string {
	const cleaned = rawElement
		.trim()
		.toUpperCase()
		.replace(/[^A-Z]/g, "");
	if (cleaned) return cleaned;
	const a = atomName
		.trim()
		.toUpperCase()
		.replace(/^[0-9]+/, "");
	if (a.startsWith("CL")) return "CL";
	if (a.startsWith("BR")) return "BR";
	if (a.startsWith("FE")) return "FE";
	if (a.startsWith("ZN")) return "ZN";
	if (a.startsWith("MG")) return "MG";
	if (a.startsWith("CA") && atomName.trim() !== "CA") return "CA";
	return a.slice(0, 1) || "C";
}

/** Parses all heavy atoms (excluding hydrogens) from the first model of a PDB or mmCIF string. */
export function parseHeavyAtoms(text: string, format?: MolstarFormat): AtomRecord[] {
	return detectCoordFormat(text, format) === "mmcif" ? parseMmcifAtoms(text) : parsePdbAtoms(text);
}

function parsePdbAtoms(pdbText: string): AtomRecord[] {
	const out: AtomRecord[] = [];
	const lines = pdbText.split(/\r?\n/);
	for (const line of lines) {
		if (line.startsWith("ENDMDL")) break;
		const isHet = line.startsWith("HETATM");
		if (!isHet && !line.startsWith("ATOM  ")) continue;
		const altLoc = line.slice(16, 17).trim();
		if (altLoc && altLoc !== "A") continue;
		const atomName = line.slice(12, 16).trim();
		const rawElem = line.length >= 78 ? line.slice(76, 78) : "";
		const element = inferElement(atomName, rawElem);
		if (element === "H" || element === "D") continue;
		const resName = line.slice(17, 20).trim().toUpperCase();
		const chain = line.slice(21, 22).trim() || "A";
		const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10);
		const x = Number.parseFloat(line.slice(30, 38));
		const y = Number.parseFloat(line.slice(38, 46));
		const z = Number.parseFloat(line.slice(46, 54));
		if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) continue;
		const rawB = line.length >= 66 ? Number.parseFloat(line.slice(60, 66)) : Number.NaN;
		out.push({
			chain,
			resSeq: Number.isNaN(resSeq) ? 0 : resSeq,
			resName,
			atomName,
			element,
			isHet,
			isWater: WATER_NAMES.has(resName),
			x,
			y,
			z,
			bFactor: Number.isNaN(rawB) ? undefined : rawB,
		});
	}
	return out;
}

function parseMmcifAtoms(cifText: string): AtomRecord[] {
	const out: AtomRecord[] = [];
	const lines = cifText.split(/\r?\n/);
	let inLoop = false;
	let cols: string[] = [];
	let reading = false;
	let idxGroup = -1;
	let idxAtom = -1;
	let idxAlt = -1;
	let idxComp = -1;
	let idxChain = -1;
	let idxSeq = -1;
	let idxElem = -1;
	let idxX = -1;
	let idxY = -1;
	let idxZ = -1;
	let idxB = -1;
	let idxModel = -1;
	let firstModel: string | undefined;

	for (const raw of lines) {
		const line = raw.trim();
		if (!line || line.startsWith("#")) continue;
		if (line === "loop_") {
			inLoop = true;
			cols = [];
			reading = false;
			continue;
		}
		if (inLoop && line.startsWith("_")) {
			cols.push(line);
			continue;
		}
		if (inLoop && cols.length > 0 && !reading) {
			if (cols[0]?.startsWith("_atom_site.")) {
				reading = true;
				idxGroup = cols.indexOf("_atom_site.group_PDB");
				idxAtom = cols.indexOf("_atom_site.label_atom_id");
				if (idxAtom < 0) idxAtom = cols.indexOf("_atom_site.auth_atom_id");
				idxAlt = cols.indexOf("_atom_site.label_alt_id");
				idxComp = cols.indexOf("_atom_site.label_comp_id");
				if (idxComp < 0) idxComp = cols.indexOf("_atom_site.auth_comp_id");
				idxChain = cols.indexOf("_atom_site.auth_asym_id");
				if (idxChain < 0) idxChain = cols.indexOf("_atom_site.label_asym_id");
				idxSeq = cols.indexOf("_atom_site.auth_seq_id");
				if (idxSeq < 0) idxSeq = cols.indexOf("_atom_site.label_seq_id");
				idxElem = cols.indexOf("_atom_site.type_symbol");
				idxX = cols.indexOf("_atom_site.Cartn_x");
				idxY = cols.indexOf("_atom_site.Cartn_y");
				idxZ = cols.indexOf("_atom_site.Cartn_z");
				idxB = cols.indexOf("_atom_site.B_iso_or_equiv");
				idxModel = cols.indexOf("_atom_site.pdbx_PDB_model_num");
			} else {
				inLoop = false;
				cols = [];
			}
		}
		if (reading) {
			if (line.startsWith("_") || line.startsWith("data_") || line === "loop_") {
				reading = false;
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
			if (idxAlt >= 0) {
				const alt = tok[idxAlt];
				if (alt && alt !== "." && alt !== "?" && alt !== "A") continue;
			}
			const atomName = idxAtom >= 0 ? tok[idxAtom]! : "";
			const element = inferElement(atomName, idxElem >= 0 ? tok[idxElem]! : "");
			if (element === "H" || element === "D") continue;
			const isHet = idxGroup >= 0 ? tok[idxGroup] === "HETATM" : false;
			const resName = (idxComp >= 0 ? tok[idxComp]! : "UNK").toUpperCase();
			const chain = idxChain >= 0 && tok[idxChain] && tok[idxChain] !== "." ? tok[idxChain]! : "A";
			const resSeq = idxSeq >= 0 ? Number.parseInt(tok[idxSeq]!, 10) : 0;
			const x = idxX >= 0 ? Number.parseFloat(tok[idxX]!) : Number.NaN;
			const y = idxY >= 0 ? Number.parseFloat(tok[idxY]!) : Number.NaN;
			const z = idxZ >= 0 ? Number.parseFloat(tok[idxZ]!) : Number.NaN;
			if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) continue;
			const rawB = idxB >= 0 ? Number.parseFloat(tok[idxB]!) : Number.NaN;
			out.push({
				chain,
				resSeq: Number.isNaN(resSeq) ? 0 : resSeq,
				resName,
				atomName,
				element,
				isHet,
				isWater: WATER_NAMES.has(resName),
				x,
				y,
				z,
				bFactor: Number.isNaN(rawB) ? undefined : rawB,
			});
		}
	}
	return out;
}

function round2(n: number): number {
	return Math.round(n * 100) / 100;
}

/** Computes chains, ligands, atom counts, and pLDDT statistics for a PDB or mmCIF structure. */
export function analyzeStructure(text: string, format?: MolstarFormat): StructureAnalysis {
	const fmt = format ?? detectCoordFormat(text);
	const summary = inspectStructureText(text, fmt);
	const atoms = parseHeavyAtoms(text, fmt);

	const chainResidues = new Map<string, Map<number, number[]>>();
	const ligandMap = new Map<string, { chain: string; resSeq: number; resName: string; atomCount: number }>();
	let waterCount = 0;

	for (const a of atoms) {
		if (a.isWater) {
			waterCount++;
			continue;
		}
		if (a.isHet) {
			const key = `${a.chain}:${a.resSeq}:${a.resName}`;
			const existing = ligandMap.get(key);
			if (existing) existing.atomCount++;
			else ligandMap.set(key, { chain: a.chain, resSeq: a.resSeq, resName: a.resName, atomCount: 1 });
			continue;
		}
		let resMap = chainResidues.get(a.chain);
		if (!resMap) {
			resMap = new Map<number, number[]>();
			chainResidues.set(a.chain, resMap);
		}
		let bList = resMap.get(a.resSeq);
		if (!bList) {
			bList = [];
			resMap.set(a.resSeq, bList);
		}
		if (a.bFactor !== undefined) bList.push(a.bFactor);
	}

	const allResPlddt: number[] = [];
	const lowRegions: LowConfidenceRegion[] = [];
	const chains: ChainInfo[] = [];

	for (const [chain, resMap] of [...chainResidues.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
		const seqs = [...resMap.keys()].sort((a, b) => a - b);
		const perRes: Array<{ resSeq: number; plddt: number }> = [];
		for (const resSeq of seqs) {
			const vals = resMap.get(resSeq)!;
			if (vals.length > 0) {
				const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
				perRes.push({ resSeq, plddt: mean });
				allResPlddt.push(mean);
			}
		}

		const chainMean =
			summary.looksLikePlddt && perRes.length > 0
				? round2(perRes.reduce((s, r) => s + r.plddt, 0) / perRes.length)
				: undefined;

		chains.push({
			chain,
			residueCount: seqs.length,
			startResSeq: seqs[0] ?? 0,
			endResSeq: seqs.at(-1) ?? 0,
			meanPlddt: chainMean,
		});

		if (summary.looksLikePlddt) {
			let runStart: number | undefined;
			let runEnd = 0;
			let runSum = 0;
			let runLen = 0;
			const flush = () => {
				if (runStart !== undefined && runLen >= 2) {
					lowRegions.push({
						chain,
						startResSeq: runStart,
						endResSeq: runEnd,
						meanPlddt: round2(runSum / runLen),
					});
				}
				runStart = undefined;
				runSum = 0;
				runLen = 0;
			};
			for (const r of perRes) {
				if (r.plddt < 70) {
					if (runStart === undefined || r.resSeq > runEnd + 1) {
						flush();
						runStart = r.resSeq;
					}
					runEnd = r.resSeq;
					runSum += r.plddt;
					runLen++;
				} else {
					flush();
				}
			}
			flush();
		}
	}

	let plddt: PlddtStats | undefined;
	if (summary.looksLikePlddt && allResPlddt.length > 0) {
		const sorted = [...allResPlddt].sort((a, b) => a - b);
		const n = sorted.length;
		const mean = sorted.reduce((s, v) => s + v, 0) / n;
		const median = n % 2 === 1 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
		let veryHigh = 0;
		let confident = 0;
		let low = 0;
		let veryLow = 0;
		for (const v of sorted) {
			if (v >= 90) veryHigh++;
			else if (v >= 70) confident++;
			else if (v >= 50) low++;
			else veryLow++;
		}
		plddt = {
			mean: round2(mean),
			median: round2(median),
			min: round2(sorted[0]!),
			max: round2(sorted[n - 1]!),
			pctVeryHigh: round2((veryHigh / n) * 100),
			pctConfident: round2((confident / n) * 100),
			pctLow: round2((low / n) * 100),
			pctVeryLow: round2((veryLow / n) * 100),
			lowConfidenceRegions: lowRegions,
		};
	}

	return {
		format: fmt,
		chains,
		ligands: [...ligandMap.values()],
		atomCount: atoms.length,
		waterCount,
		looksLikePlddt: summary.looksLikePlddt,
		plddt,
	};
}

function isAcidicSidechainAtom(a: AtomRecord): boolean {
	return (
		(a.resName === "ASP" && (a.atomName === "OD1" || a.atomName === "OD2")) ||
		(a.resName === "GLU" && (a.atomName === "OE1" || a.atomName === "OE2"))
	);
}

function isBasicSidechainAtom(a: AtomRecord): boolean {
	return (
		(a.resName === "LYS" && a.atomName === "NZ") ||
		(a.resName === "ARG" && (a.atomName === "NE" || a.atomName === "NH1" || a.atomName === "NH2")) ||
		(a.resName === "HIS" && (a.atomName === "ND1" || a.atomName === "NE2"))
	);
}

function classifyContact(a: AtomRecord, b: AtomRecord, dist: number): InteractionType {
	if (
		dist <= 4.0 &&
		((isAcidicSidechainAtom(a) && isBasicSidechainAtom(b)) || (isBasicSidechainAtom(a) && isAcidicSidechainAtom(b)))
	) {
		return "salt-bridge";
	}
	const polarA = a.element === "N" || a.element === "O";
	const polarB = b.element === "N" || b.element === "O";
	if (dist <= 3.5 && polarA && polarB) {
		return "h-bond";
	}
	if (dist <= 4.2 && a.element === "C" && b.element === "C") {
		return "hydrophobic";
	}
	return "vdw";
}

const INTERACTION_PRIORITY: Readonly<Record<InteractionType, number>> = {
	"salt-bridge": 0,
	"h-bond": 1,
	hydrophobic: 2,
	vdw: 3,
};

/**
 * Finds heavy-atom contacts and interface residues between two chains or between a polymer chain
 * and a ligand within `cutoff` Å (default 4.5 Å).
 */
export function findBindingInterface(text: string, opts: InterfaceOptions = {}): InterfaceResult {
	const cutoff = opts.cutoff ?? 4.5;
	const maxContacts = opts.maxContacts ?? 80;
	const atoms = parseHeavyAtoms(text, opts.format).filter((a) => !a.isWater);

	const polymerChains = [...new Set(atoms.filter((a) => !a.isHet).map((a) => a.chain))].sort();
	const ligandNames = [...new Set(atoms.filter((a) => a.isHet).map((a) => a.resName))].sort();

	let groupA: AtomRecord[];
	let groupB: AtomRecord[];
	let selectionA: string;
	let selectionB: string;

	if (opts.ligand) {
		const lig = opts.ligand.toUpperCase();
		groupB = atoms.filter((a) => a.isHet && a.resName === lig);
		groupA = opts.chainA ? atoms.filter((a) => !a.isHet && a.chain === opts.chainA) : atoms.filter((a) => !a.isHet);
		selectionA = opts.chainA ? `chain ${opts.chainA}` : "polymer";
		selectionB = `ligand ${lig}`;
	} else if (opts.chainA && opts.chainB) {
		groupA = atoms.filter((a) => !a.isHet && a.chain === opts.chainA);
		groupB = atoms.filter((a) => !a.isHet && a.chain === opts.chainB);
		selectionA = `chain ${opts.chainA}`;
		selectionB = `chain ${opts.chainB}`;
	} else if (ligandNames.length > 0 && !opts.chainB) {
		const lig = ligandNames[0]!;
		groupB = atoms.filter((a) => a.isHet && a.resName === lig);
		groupA = opts.chainA ? atoms.filter((a) => !a.isHet && a.chain === opts.chainA) : atoms.filter((a) => !a.isHet);
		selectionA = opts.chainA ? `chain ${opts.chainA}` : "polymer";
		selectionB = `ligand ${lig}`;
	} else if (polymerChains.length >= 2) {
		const cA = opts.chainA ?? polymerChains[0]!;
		const cB = polymerChains.find((c) => c !== cA)!;
		groupA = atoms.filter((a) => !a.isHet && a.chain === cA);
		groupB = atoms.filter((a) => !a.isHet && a.chain === cB);
		selectionA = `chain ${cA}`;
		selectionB = `chain ${cB}`;
	} else {
		return {
			ok: false,
			error: "Need at least two polymer chains or a ligand to compute a binding interface.",
		};
	}

	if (groupA.length === 0 || groupB.length === 0) {
		return {
			ok: false,
			error: `Empty selection: ${selectionA} (${groupA.length} atoms) vs ${selectionB} (${groupB.length} atoms).`,
		};
	}

	// Spatial hash grid on groupB with cell size = cutoff for fast O(N) contact lookup.
	const cellSize = Math.max(cutoff, 0.5);
	const grid = new Map<string, AtomRecord[]>();
	const keyOf = (ix: number, iy: number, iz: number) => `${ix},${iy},${iz}`;
	for (const b of groupB) {
		const k = keyOf(Math.floor(b.x / cellSize), Math.floor(b.y / cellSize), Math.floor(b.z / cellSize));
		const bucket = grid.get(k);
		if (bucket) bucket.push(b);
		else grid.set(k, [b]);
	}

	const cutoffSq = cutoff * cutoff;
	const pairBest = new Map<string, ResidueContact>();
	const resMapA = new Map<
		string,
		{ chain: string; resSeq: number; resName: string; min: number; types: Set<InteractionType> }
	>();
	const resMapB = new Map<
		string,
		{ chain: string; resSeq: number; resName: string; min: number; types: Set<InteractionType> }
	>();

	for (const a of groupA) {
		const ix = Math.floor(a.x / cellSize);
		const iy = Math.floor(a.y / cellSize);
		const iz = Math.floor(a.z / cellSize);
		for (let dx = -1; dx <= 1; dx++) {
			for (let dy = -1; dy <= 1; dy++) {
				for (let dz = -1; dz <= 1; dz++) {
					const bucket = grid.get(keyOf(ix + dx, iy + dy, iz + dz));
					if (!bucket) continue;
					for (const b of bucket) {
						const ddx = a.x - b.x;
						const ddy = a.y - b.y;
						const ddz = a.z - b.z;
						const dSq = ddx * ddx + ddy * ddy + ddz * ddz;
						if (dSq > cutoffSq) continue;
						const dist = Math.sqrt(dSq);
						const type = classifyContact(a, b, dist);

						const pairKey = `${a.chain}:${a.resSeq}|${b.chain}:${b.resSeq}`;
						const prev = pairBest.get(pairKey);
						if (
							!prev ||
							INTERACTION_PRIORITY[type] < INTERACTION_PRIORITY[prev.type] ||
							(INTERACTION_PRIORITY[type] === INTERACTION_PRIORITY[prev.type] && dist < prev.distance)
						) {
							pairBest.set(pairKey, {
								chainA: a.chain,
								resSeqA: a.resSeq,
								resNameA: a.resName,
								atomA: a.atomName,
								chainB: b.chain,
								resSeqB: b.resSeq,
								resNameB: b.resName,
								atomB: b.atomName,
								distance: round2(dist),
								type,
							});
						}

						const rKeyA = `${a.chain}:${a.resSeq}`;
						const rA = resMapA.get(rKeyA);
						if (rA) {
							if (dist < rA.min) rA.min = dist;
							rA.types.add(type);
						} else {
							resMapA.set(rKeyA, {
								chain: a.chain,
								resSeq: a.resSeq,
								resName: a.resName,
								min: dist,
								types: new Set([type]),
							});
						}

						const rKeyB = `${b.chain}:${b.resSeq}`;
						const rB = resMapB.get(rKeyB);
						if (rB) {
							if (dist < rB.min) rB.min = dist;
							rB.types.add(type);
						} else {
							resMapB.set(rKeyB, {
								chain: b.chain,
								resSeq: b.resSeq,
								resName: b.resName,
								min: dist,
								types: new Set([type]),
							});
						}
					}
				}
			}
		}
	}

	const toInterfaceList = (
		map: Map<string, { chain: string; resSeq: number; resName: string; min: number; types: Set<InteractionType> }>,
	): InterfaceResidue[] =>
		[...map.values()]
			.sort((x, y) => x.chain.localeCompare(y.chain) || x.resSeq - y.resSeq)
			.map((r) => ({
				chain: r.chain,
				resSeq: r.resSeq,
				resName: r.resName,
				minDistance: round2(r.min),
				interactions: [...r.types].sort((x, y) => INTERACTION_PRIORITY[x] - INTERACTION_PRIORITY[y]),
			}));

	const contacts = [...pairBest.values()]
		.sort((x, y) => INTERACTION_PRIORITY[x.type] - INTERACTION_PRIORITY[y.type] || x.distance - y.distance)
		.slice(0, maxContacts);

	return {
		ok: true,
		selectionA,
		selectionB,
		cutoff,
		residuesA: toInterfaceList(resMapA),
		residuesB: toInterfaceList(resMapB),
		contacts,
	};
}
