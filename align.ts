// Self-contained structural superposition core (no external dependencies):
//   parseCAAtoms (PDB + mmCIF, per-chain) -> needlemanWunsch (BLOSUM62) -> kabschHorn -> alignStructures
//
// Ported and extended from nano-protein-viewer (Copyright (c) Steven Yu, MIT License).
// Fixes compared to the original:
//   - Supports both PDB and mmCIF (_atom_site) coordinate files
//   - Keeps chains separate instead of concatenating all chains into one sequence
//   - Uses BLOSUM62 substitution scoring by default instead of flat +1/-1

import { type MolstarFormat, tokenizeCifRow } from "./formats.ts";

export type CAAtom = {
	readonly chain: string;
	readonly resSeq: number;
	readonly resName: string;
	readonly one: string;
	readonly x: number;
	readonly y: number;
	readonly z: number;
};

export type Point3 = {
	readonly x: number;
	readonly y: number;
	readonly z: number;
};

/** 3x3 rotation matrix stored in row-major order. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];
export type Vec3 = readonly [number, number, number];

export type SuperpositionFit = {
	readonly R: Mat3;
	readonly t: Vec3;
	readonly rmsd: number;
};

export type AlignOptions = {
	readonly mobileFormat?: MolstarFormat;
	readonly refFormat?: MolstarFormat;
	readonly mobileChain?: string;
	readonly refChain?: string;
	readonly pruneCutoff?: number;
	readonly maxIter?: number;
	readonly gap?: number;
};

export type AlignResult =
	| {
			readonly ok: true;
			readonly R: Mat3;
			readonly t: Vec3;
			readonly rmsd: number;
			readonly rawRmsd: number;
			readonly nAligned: number;
			readonly nWithinCutoff: number;
			readonly pruneCutoff: number;
			readonly nSeqMatched: number;
			readonly nMobileCA: number;
			readonly nRefCA: number;
			readonly seqIdentity: number;
			readonly mobileChain: string;
			readonly refChain: string;
	  }
	| {
			readonly ok: false;
			readonly error: string;
			readonly nMobileCA?: number;
			readonly nRefCA?: number;
	  };

const THREE_TO_ONE: Readonly<Record<string, string>> = {
	ALA: "A",
	ARG: "R",
	ASN: "N",
	ASP: "D",
	CYS: "C",
	GLN: "Q",
	GLU: "E",
	GLY: "G",
	HIS: "H",
	ILE: "I",
	LEU: "L",
	LYS: "K",
	MET: "M",
	PHE: "F",
	PRO: "P",
	SER: "S",
	THR: "T",
	TRP: "W",
	TYR: "Y",
	VAL: "V",
	MSE: "M",
	SEC: "U",
	PYL: "O",
};

// Standard NCBI BLOSUM62 order: A R N D C Q E G H I L K M F P S T W Y V
const BLOSUM62_ALPHABET = "ARNDCQEGHILKMFPSTWYV";
const BLOSUM62_INDEX = new Map<string, number>(Array.from(BLOSUM62_ALPHABET, (c, i) => [c, i]));
const BLOSUM62_ROWS: readonly (readonly number[])[] = [
	[4, -1, -2, -2, 0, -1, -1, 0, -2, -1, -1, -1, -1, -2, -1, 1, 0, -3, -2, 0], // A
	[-1, 5, 0, -2, -3, 1, 0, -2, 0, -3, -2, 2, -1, -3, -2, -1, -1, -3, -2, -3], // R
	[-2, 0, 6, 1, -3, 0, 0, 0, 1, -3, -3, 0, -2, -3, -2, 1, 0, -4, -2, -3], // N
	[-2, -2, 1, 6, -3, 0, 2, -1, -1, -3, -4, -1, -3, -3, -1, 0, -1, -4, -3, -3], // D
	[0, -3, -3, -3, 9, -3, -4, -3, -3, -1, -1, -3, -1, -2, -3, -1, -1, -2, -2, -1], // C
	[-1, 1, 0, 0, -3, 5, 2, -2, 0, -3, -2, 1, 0, -3, -1, 0, -1, -2, -1, -2], // Q
	[-1, 0, 0, 2, -4, 2, 5, -2, 0, -3, -3, 1, -2, -3, -1, 0, -1, -3, -2, -2], // E
	[0, -2, 0, -1, -3, -2, -2, 6, -2, -4, -4, -2, -3, -3, -2, 0, -2, -2, -3, -3], // G
	[-2, 0, 1, -1, -3, 0, 0, -2, 8, -3, -3, -1, -2, -1, -2, -1, -2, -2, 2, -3], // H
	[-1, -3, -3, -3, -1, -3, -3, -4, -3, 4, 2, -3, 1, 0, -3, -2, -1, -3, -1, 3], // I
	[-1, -2, -3, -4, -1, -2, -3, -4, -3, 2, 4, -2, 2, 0, -3, -2, -1, -2, -1, 1], // L
	[-1, 2, 0, -1, -3, 1, 1, -2, -1, -3, -2, 5, -1, -3, -1, 0, -1, -3, -2, -2], // K
	[-1, -1, -2, -3, -1, 0, -2, -3, -2, 1, 2, -1, 5, 0, -2, -1, -1, -1, -1, 1], // M
	[-2, -3, -3, -3, -2, -3, -3, -3, -1, 0, 0, -3, 0, 6, -4, -2, -2, 1, 3, -1], // F
	[-1, -2, -2, -1, -3, -1, -1, -2, -2, -3, -3, -1, -2, -4, 7, -1, -1, -4, -3, -2], // P
	[1, -1, 1, 0, -1, 0, 0, 0, -1, -2, -2, 0, -1, -2, -1, 4, 1, -3, -2, -2], // S
	[0, -1, 0, -1, -1, -1, -1, -2, -2, -1, -1, -1, -1, -2, -1, 1, 5, -2, -2, 0], // T
	[-3, -3, -4, -4, -2, -2, -3, -2, -2, -3, -2, -3, -1, 1, -4, -3, -2, 11, 2, -3], // W
	[-2, -2, -2, -3, -2, -1, -2, -3, 2, -1, -1, -2, -1, 3, -3, -2, -2, 2, 7, -1], // Y
	[0, -3, -3, -3, -1, -2, -2, -3, -3, 3, 1, -2, 1, -1, -2, -2, 0, -3, -1, 4], // V
];

/** Returns the BLOSUM62 substitution score for two one-letter amino acid codes (`-1` for unknown `X`). */
export function blosum62Score(a: string, b: string): number {
	const ia = BLOSUM62_INDEX.get(a);
	const ib = BLOSUM62_INDEX.get(b);
	if (ia === undefined || ib === undefined) return -1;
	return BLOSUM62_ROWS[ia]![ib]!;
}

function detectFormat(text: string, hint?: MolstarFormat): "pdb" | "mmcif" {
	if (hint === "mmcif") return "mmcif";
	if (hint === "pdb" || hint === "pdbqt" || hint === "pqr") return "pdb";
	return /^\s*(data_|_atom_site\.)/m.test(text) ? "mmcif" : "pdb";
}

/** Extracts Cα atoms from the first model of a PDB or mmCIF text. */
export function parseCAAtoms(text: string, format?: MolstarFormat): CAAtom[] {
	return detectFormat(text, format) === "mmcif" ? parseMmcifCAAtoms(text) : parsePdbCAAtoms(text);
}

/** Groups Cα atoms by chain ID, preserving residue order within each chain. */
export function parseCAAtomsByChain(text: string, format?: MolstarFormat): Map<string, CAAtom[]> {
	const atoms = parseCAAtoms(text, format);
	const byChain = new Map<string, CAAtom[]>();
	for (const atom of atoms) {
		const list = byChain.get(atom.chain);
		if (list) list.push(atom);
		else byChain.set(atom.chain, [atom]);
	}
	return byChain;
}

function parsePdbCAAtoms(pdbText: string): CAAtom[] {
	const out: CAAtom[] = [];
	const lines = pdbText.split(/\r?\n/);
	for (const line of lines) {
		if (line.startsWith("ENDMDL")) break;
		if (!line.startsWith("ATOM") && !line.startsWith("HETATM")) continue;
		if (line.slice(12, 16).trim() !== "CA") continue;
		const altLoc = line.slice(16, 17).trim();
		if (altLoc && altLoc !== "A") continue;
		const resName = line.slice(17, 20).trim().toUpperCase();
		const one = THREE_TO_ONE[resName] ?? "X";
		const chain = line.slice(21, 22).trim() || "A";
		const resSeq = Number.parseInt(line.slice(22, 26).trim(), 10);
		const x = Number.parseFloat(line.slice(30, 38));
		const y = Number.parseFloat(line.slice(38, 46));
		const z = Number.parseFloat(line.slice(46, 54));
		if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) continue;
		out.push({ chain, resSeq: Number.isNaN(resSeq) ? out.length + 1 : resSeq, resName, one, x, y, z });
	}
	return out;
}

function parseMmcifCAAtoms(cifText: string): CAAtom[] {
	const out: CAAtom[] = [];
	const lines = cifText.split(/\r?\n/);
	let inLoop = false;
	let cols: string[] = [];
	let reading = false;
	let idxAtom = -1;
	let idxAlt = -1;
	let idxComp = -1;
	let idxChain = -1;
	let idxSeq = -1;
	let idxX = -1;
	let idxY = -1;
	let idxZ = -1;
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
				idxAtom = cols.indexOf("_atom_site.label_atom_id");
				if (idxAtom < 0) idxAtom = cols.indexOf("_atom_site.auth_atom_id");
				idxAlt = cols.indexOf("_atom_site.label_alt_id");
				idxComp = cols.indexOf("_atom_site.label_comp_id");
				if (idxComp < 0) idxComp = cols.indexOf("_atom_site.auth_comp_id");
				idxChain = cols.indexOf("_atom_site.auth_asym_id");
				if (idxChain < 0) idxChain = cols.indexOf("_atom_site.label_asym_id");
				idxSeq = cols.indexOf("_atom_site.auth_seq_id");
				if (idxSeq < 0) idxSeq = cols.indexOf("_atom_site.label_seq_id");
				idxX = cols.indexOf("_atom_site.Cartn_x");
				idxY = cols.indexOf("_atom_site.Cartn_y");
				idxZ = cols.indexOf("_atom_site.Cartn_z");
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
			if (idxAtom < 0 || tok[idxAtom] !== "CA") continue;
			if (idxAlt >= 0) {
				const alt = tok[idxAlt];
				if (alt && alt !== "." && alt !== "?" && alt !== "A") continue;
			}
			const resName = (idxComp >= 0 ? tok[idxComp] : "UNK").toUpperCase();
			const one = THREE_TO_ONE[resName] ?? "X";
			const chain = idxChain >= 0 && tok[idxChain] && tok[idxChain] !== "." ? tok[idxChain] : "A";
			const resSeq = idxSeq >= 0 ? Number.parseInt(tok[idxSeq], 10) : out.length + 1;
			const x = idxX >= 0 ? Number.parseFloat(tok[idxX]) : Number.NaN;
			const y = idxY >= 0 ? Number.parseFloat(tok[idxY]) : Number.NaN;
			const z = idxZ >= 0 ? Number.parseFloat(tok[idxZ]) : Number.NaN;
			if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) continue;
			out.push({ chain, resSeq: Number.isNaN(resSeq) ? out.length + 1 : resSeq, resName, one, x, y, z });
		}
	}
	return out;
}

export type NeedlemanWunschOptions = {
	readonly gap?: number;
	readonly scoreFn?: (a: string, b: string) => number;
};

/**
 * Global sequence alignment (Needleman–Wunsch) using BLOSUM62 by default.
 * Returns matched index pairs `[i, j]` and the optimal alignment score.
 */
export function needlemanWunsch(
	seqA: string,
	seqB: string,
	opts: NeedlemanWunschOptions = {},
): { readonly pairs: [number, number][]; readonly score: number } {
	const gap = opts.gap ?? -6;
	const scoreFn = opts.scoreFn ?? blosum62Score;
	const n = seqA.length;
	const m = seqB.length;
	const W = m + 1;
	const dp = new Float64Array((n + 1) * W);
	const tb = new Int8Array((n + 1) * W);

	for (let i = 0; i <= n; i++) {
		dp[i * W] = i * gap;
		tb[i * W] = 1;
	}
	for (let j = 0; j <= m; j++) {
		dp[j] = j * gap;
		tb[j] = 2;
	}
	tb[0] = 0;

	for (let i = 1; i <= n; i++) {
		const ca = seqA[i - 1]!;
		for (let j = 1; j <= m; j++) {
			const cb = seqB[j - 1]!;
			const diag = dp[(i - 1) * W + (j - 1)]! + scoreFn(ca, cb);
			const up = dp[(i - 1) * W + j]! + gap;
			const left = dp[i * W + (j - 1)]! + gap;
			let best = diag;
			let dir = 0;
			if (up > best) {
				best = up;
				dir = 1;
			}
			if (left > best) {
				best = left;
				dir = 2;
			}
			dp[i * W + j] = best;
			tb[i * W + j] = dir;
		}
	}

	const pairs: [number, number][] = [];
	let i = n;
	let j = m;
	while (i > 0 || j > 0) {
		const dir = tb[i * W + j];
		if (dir === 0) {
			pairs.push([i - 1, j - 1]);
			i--;
			j--;
		} else if (dir === 1) {
			i--;
		} else {
			j--;
		}
	}
	pairs.reverse();
	return { pairs, score: dp[n * W + m]! };
}

function largestEigenvector4(N: readonly (readonly number[])[]): [number, number, number, number] {
	const a = [N[0]!.slice(), N[1]!.slice(), N[2]!.slice(), N[3]!.slice()];
	const v = [
		[1, 0, 0, 0],
		[0, 1, 0, 0],
		[0, 0, 1, 0],
		[0, 0, 0, 1],
	];
	for (let sweep = 0; sweep < 100; sweep++) {
		let off = 0;
		for (let p = 0; p < 4; p++) {
			for (let q = p + 1; q < 4; q++) off += a[p]![q]! * a[p]![q]!;
		}
		if (off < 1e-20) break;
		for (let p = 0; p < 4; p++) {
			for (let q = p + 1; q < 4; q++) {
				const apq = a[p]![q]!;
				if (Math.abs(apq) < 1e-18) continue;
				const theta = (a[q]![q]! - a[p]![p]!) / (2 * apq);
				const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
				const c = 1 / Math.sqrt(t * t + 1);
				const s = t * c;
				for (let k = 0; k < 4; k++) {
					const akp = a[k]![p]!;
					const akq = a[k]![q]!;
					a[k]![p] = c * akp - s * akq;
					a[k]![q] = s * akp + c * akq;
				}
				for (let k = 0; k < 4; k++) {
					const apk = a[p]![k]!;
					const aqk = a[q]![k]!;
					a[p]![k] = c * apk - s * aqk;
					a[q]![k] = s * apk + c * aqk;
				}
				for (let k = 0; k < 4; k++) {
					const vkp = v[k]![p]!;
					const vkq = v[k]![q]!;
					v[k]![p] = c * vkp - s * vkq;
					v[k]![q] = s * vkp + c * vkq;
				}
			}
		}
	}
	let best = 0;
	for (let k = 1; k < 4; k++) {
		if (a[k]![k]! > a[best]![best]!) best = k;
	}
	return [v[0]![best]!, v[1]![best]!, v[2]![best]!, v[3]![best]!];
}

/** Finds optimal rigid-body rotation `R` and translation `t` mapping `P` onto `Q` (Horn's quaternion method). */
export function kabschHorn(P: readonly Point3[], Q: readonly Point3[]): SuperpositionFit | null {
	const n = P.length;
	if (n === 0 || n !== Q.length) return null;
	let pxSum = 0;
	let pySum = 0;
	let pzSum = 0;
	let qxSum = 0;
	let qySum = 0;
	let qzSum = 0;
	for (let i = 0; i < n; i++) {
		pxSum += P[i]!.x;
		pySum += P[i]!.y;
		pzSum += P[i]!.z;
		qxSum += Q[i]!.x;
		qySum += Q[i]!.y;
		qzSum += Q[i]!.z;
	}
	const pc: Vec3 = [pxSum / n, pySum / n, pzSum / n];
	const qc: Vec3 = [qxSum / n, qySum / n, qzSum / n];

	let Sxx = 0;
	let Sxy = 0;
	let Sxz = 0;
	let Syx = 0;
	let Syy = 0;
	let Syz = 0;
	let Szx = 0;
	let Szy = 0;
	let Szz = 0;
	for (let i = 0; i < n; i++) {
		const px = P[i]!.x - pc[0];
		const py = P[i]!.y - pc[1];
		const pz = P[i]!.z - pc[2];
		const qx = Q[i]!.x - qc[0];
		const qy = Q[i]!.y - qc[1];
		const qz = Q[i]!.z - qc[2];
		Sxx += px * qx;
		Sxy += px * qy;
		Sxz += px * qz;
		Syx += py * qx;
		Syy += py * qy;
		Syz += py * qz;
		Szx += pz * qx;
		Szy += pz * qy;
		Szz += pz * qz;
	}

	const N = [
		[Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
		[Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
		[Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
		[Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
	];

	let [w, x, y, z] = largestEigenvector4(N);
	const norm = Math.hypot(w, x, y, z) || 1;
	w /= norm;
	x /= norm;
	y /= norm;
	z /= norm;

	const R: Mat3 = [
		1 - 2 * (y * y + z * z),
		2 * (x * y - w * z),
		2 * (x * z + w * y),
		2 * (x * y + w * z),
		1 - 2 * (x * x + z * z),
		2 * (y * z - w * x),
		2 * (x * z - w * y),
		2 * (y * z + w * x),
		1 - 2 * (x * x + y * y),
	];
	const t: Vec3 = [
		qc[0] - (R[0] * pc[0] + R[1] * pc[1] + R[2] * pc[2]),
		qc[1] - (R[3] * pc[0] + R[4] * pc[1] + R[5] * pc[2]),
		qc[2] - (R[6] * pc[0] + R[7] * pc[1] + R[8] * pc[2]),
	];

	let sum = 0;
	for (let i = 0; i < n; i++) {
		const tp = applyRigidTransform(R, t, P[i]!);
		sum += (tp.x - Q[i]!.x) ** 2 + (tp.y - Q[i]!.y) ** 2 + (tp.z - Q[i]!.z) ** 2;
	}
	return { R, t, rmsd: Math.sqrt(sum / n) };
}

/** Applies rigid transform `(R, t)` to a 3D point. */
export function applyRigidTransform(R: Mat3, t: Vec3, p: Point3): Point3 {
	return {
		x: R[0] * p.x + R[1] * p.y + R[2] * p.z + t[0],
		y: R[3] * p.x + R[4] * p.y + R[5] * p.z + t[1],
		z: R[6] * p.x + R[7] * p.y + R[8] * p.z + t[2],
	};
}

/**
 * Aligns `mobileText` onto `refText` (PDB or mmCIF) via per-chain BLOSUM62 Needleman–Wunsch
 * and iterative outlier-pruned Horn quaternion superposition.
 */
export function alignStructures(mobileText: string, refText: string, opts: AlignOptions = {}): AlignResult {
	const pruneCutoff = opts.pruneCutoff ?? 5.0;
	const maxIter = opts.maxIter ?? 5;

	const mobileChains = parseCAAtomsByChain(mobileText, opts.mobileFormat);
	const refChains = parseCAAtomsByChain(refText, opts.refFormat);

	const mCandidates = opts.mobileChain
		? [[opts.mobileChain, mobileChains.get(opts.mobileChain) ?? []] as const]
		: [...mobileChains.entries()];
	const rCandidates = opts.refChain
		? [[opts.refChain, refChains.get(opts.refChain) ?? []] as const]
		: [...refChains.entries()];

	let bestPair:
		| {
				mobileChain: string;
				refChain: string;
				caM: CAAtom[];
				caR: CAAtom[];
				pairs: [number, number][];
				score: number;
		  }
		| undefined;

	for (const [mId, caM] of mCandidates) {
		if (caM.length < 3) continue;
		const seqM = caM.map((a) => a.one).join("");
		for (const [rId, caR] of rCandidates) {
			if (caR.length < 3) continue;
			const seqR = caR.map((a) => a.one).join("");
			const { pairs, score } = needlemanWunsch(seqM, seqR, { gap: opts.gap });
			if (pairs.length < 3) continue;
			if (!bestPair || score > bestPair.score) {
				bestPair = { mobileChain: mId, refChain: rId, caM, caR, pairs, score };
			}
		}
	}

	if (!bestPair) {
		return {
			ok: false,
			error: "Not enough alignable Cα atoms (need at least 3 residues on a chain in both structures).",
		};
	}

	const { mobileChain, refChain, caM, caR, pairs } = bestPair;
	let identical = 0;
	for (const [i, j] of pairs) {
		if (caM[i]!.one === caR[j]!.one && caM[i]!.one !== "X") identical++;
	}
	const seqIdentity = identical / pairs.length;

	let fit = kabschHorn(
		pairs.map(([i]) => caM[i]!),
		pairs.map(([, j]) => caR[j]!),
	);
	if (!fit) return { ok: false, error: "Superposition failed." };
	const rawRmsd = fit.rmsd;

	let active = pairs.slice();
	for (let iter = 0; iter < maxIter; iter++) {
		const scored = active.map(([i, j]) => {
			const tp = applyRigidTransform(fit!.R, fit!.t, caM[i]!);
			return {
				pair: [i, j] as [number, number],
				d: Math.hypot(tp.x - caR[j]!.x, tp.y - caR[j]!.y, tp.z - caR[j]!.z),
			};
		});
		let kept = scored.filter((s) => s.d <= pruneCutoff).map((s) => s.pair);
		// If severe outliers dragged the initial least-squares fit so fewer than 3 pairs fall within
		// `pruneCutoff`, drop the worst outliers (keep the closest 70%, at least 3) so the core can converge.
		if (kept.length < 3 && active.length > 3) {
			scored.sort((a, b) => a.d - b.d);
			const keepCount = Math.max(3, Math.floor(scored.length * 0.7));
			if (keepCount < active.length) {
				kept = scored.slice(0, keepCount).map((s) => s.pair);
			}
		}
		if (kept.length < 3) break;
		if (kept.length === active.length) {
			active = kept;
			break;
		}
		active = kept;
		const nextFit = kabschHorn(
			active.map(([i]) => caM[i]!),
			active.map(([, j]) => caR[j]!),
		);
		if (!nextFit) break;
		fit = nextFit;
	}

	// Final pass: include every sequence-matched residue within `pruneCutoff` of the converged core fit.
	const finalInliers: [number, number][] = [];
	for (const [i, j] of pairs) {
		const tp = applyRigidTransform(fit.R, fit.t, caM[i]!);
		if (Math.hypot(tp.x - caR[j]!.x, tp.y - caR[j]!.y, tp.z - caR[j]!.z) <= pruneCutoff) {
			finalInliers.push([i, j]);
		}
	}
	if (finalInliers.length >= 3) {
		const refined = kabschHorn(
			finalInliers.map(([i]) => caM[i]!),
			finalInliers.map(([, j]) => caR[j]!),
		);
		if (refined) {
			fit = refined;
			active = finalInliers;
		}
	}

	let nWithinCutoff = 0;
	for (const [i, j] of pairs) {
		const tp = applyRigidTransform(fit.R, fit.t, caM[i]!);
		if (Math.hypot(tp.x - caR[j]!.x, tp.y - caR[j]!.y, tp.z - caR[j]!.z) <= pruneCutoff) {
			nWithinCutoff++;
		}
	}

	return {
		ok: true,
		R: fit.R,
		t: fit.t,
		rmsd: fit.rmsd,
		rawRmsd,
		nAligned: active.length,
		nWithinCutoff,
		pruneCutoff,
		nSeqMatched: pairs.length,
		nMobileCA: caM.length,
		nRefCA: caR.length,
		seqIdentity,
		mobileChain,
		refChain,
	};
}

/** Applies rigid transform `(R, t)` to all ATOM/HETATM records in a PDB string. */
export function applyTransformToPdb(pdbText: string, R: Mat3, t: Vec3): string {
	return pdbText
		.split(/\r?\n/)
		.map((line) => {
			if (!line.startsWith("ATOM  ") && !line.startsWith("HETATM")) return line;
			if (line.length < 54) return line;
			const x = Number.parseFloat(line.slice(30, 38));
			const y = Number.parseFloat(line.slice(38, 46));
			const z = Number.parseFloat(line.slice(46, 54));
			if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(z)) return line;
			const tp = applyRigidTransform(R, t, { x, y, z });
			const fx = tp.x.toFixed(3).padStart(8);
			const fy = tp.y.toFixed(3).padStart(8);
			const fz = tp.z.toFixed(3).padStart(8);
			return `${line.slice(0, 30)}${fx}${fy}${fz}${line.slice(54)}`;
		})
		.join("\n");
}
