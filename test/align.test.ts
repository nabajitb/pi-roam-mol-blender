import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	alignStructures,
	applyRigidTransform,
	applyTransformToPdb,
	blosum62Score,
	kabschHorn,
	type Mat3,
	needlemanWunsch,
	type Point3,
	parseCAAtoms,
	parseCAAtomsByChain,
	type Vec3,
} from "../align.ts";

function makePdbLine(serial: number, resName: string, chain: string, resSeq: number, p: Point3): string {
	return (
		`ATOM  ${String(serial).padStart(5)}  CA  ${resName.padEnd(3)} ${chain}${String(resSeq).padStart(4)}    ` +
		`${p.x.toFixed(3).padStart(8)}${p.y.toFixed(3).padStart(8)}${p.z.toFixed(3).padStart(8)}  1.00 90.00           C`
	);
}

function makeMmcifFromPoints(residues: readonly { resName: string; chain: string; seq: number; p: Point3 }[]): string {
	const header = [
		"data_test",
		"loop_",
		"_atom_site.group_PDB",
		"_atom_site.label_atom_id",
		"_atom_site.label_alt_id",
		"_atom_site.label_comp_id",
		"_atom_site.auth_asym_id",
		"_atom_site.auth_seq_id",
		"_atom_site.Cartn_x",
		"_atom_site.Cartn_y",
		"_atom_site.Cartn_z",
		"_atom_site.pdbx_PDB_model_num",
	];
	const rows = residues.map(
		(r) => `ATOM CA . ${r.resName} ${r.chain} ${r.seq} ${r.p.x.toFixed(3)} ${r.p.y.toFixed(3)} ${r.p.z.toFixed(3)} 1`,
	);
	return [...header, ...rows].join("\n");
}

describe("align", () => {
	it("recovers an exact 3D rotation and translation via kabschHorn", () => {
		const P: Point3[] = [
			{ x: 0, y: 0, z: 0 },
			{ x: 3.8, y: 0, z: 0 },
			{ x: 5.2, y: 3.1, z: 1.2 },
			{ x: 2.0, y: 4.5, z: -2.0 },
			{ x: -1.5, y: 2.2, z: 3.3 },
		];
		// 90-degree rotation around Z + translation (10, -5, 7)
		const R: Mat3 = [0, -1, 0, 1, 0, 0, 0, 0, 1];
		const t: Vec3 = [10, -5, 7];
		const Q = P.map((p) => applyRigidTransform(R, t, p));

		const fit = kabschHorn(P, Q);
		assert.ok(fit);
		assert.ok(fit.rmsd < 1e-6, `expected near-zero RMSD, got ${fit.rmsd}`);
		for (let i = 0; i < P.length; i++) {
			const mapped = applyRigidTransform(fit.R, fit.t, P[i]!);
			assert.ok(Math.hypot(mapped.x - Q[i]!.x, mapped.y - Q[i]!.y, mapped.z - Q[i]!.z) < 1e-6);
		}
	});

	it("uses BLOSUM62 scoring so conservative substitutions outscore non-conservative ones", () => {
		assert.ok(blosum62Score("I", "V") > 0);
		assert.ok(blosum62Score("D", "E") > 0);
		assert.ok(blosum62Score("W", "D") < 0);
		// Distant homolog with conservative substitutions (I/V, L/M, D/E, K/R)
		const a = "ACDEFGHIKLM";
		const b = "ACEDFGHRKVL";
		const { pairs, score } = needlemanWunsch(a, b);
		assert.equal(pairs.length, a.length);
		assert.ok(score > 0);
	});

	it("parses mmCIF and aligns PDB mobile onto mmCIF reference", () => {
		const pts: Point3[] = [
			{ x: 0, y: 0, z: 0 },
			{ x: 3.8, y: 0.2, z: 0.1 },
			{ x: 6.1, y: 2.8, z: -0.5 },
			{ x: 4.0, y: 5.5, z: 1.9 },
			{ x: 1.2, y: 4.1, z: 3.4 },
			{ x: -1.0, y: 1.5, z: 2.1 },
		];
		const names = ["ALA", "VAL", "LEU", "GLY", "SER", "THR"];
		const R: Mat3 = [0, 0, 1, 1, 0, 0, 0, 1, 0];
		const t: Vec3 = [-4, 8, 2];

		const refCif = makeMmcifFromPoints(
			pts.map((p, i) => ({ resName: names[i]!, chain: "A", seq: i + 1, p: applyRigidTransform(R, t, p) })),
		);
		const mobilePdb = pts.map((p, i) => makePdbLine(i + 1, names[i]!, "A", i + 1, p)).join("\n");

		assert.equal(parseCAAtoms(refCif, "mmcif").length, 6);
		const res = alignStructures(mobilePdb, refCif, { mobileFormat: "pdb", refFormat: "mmcif" });
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(res.rmsd < 1e-2, `expected tight superposition, got ${res.rmsd}`);
		assert.equal(res.seqIdentity, 1);
		assert.equal(res.nAligned, 6);

		const transformedPdb = applyTransformToPdb(mobilePdb, res.R, res.t);
		const transformedAtoms = parseCAAtoms(transformedPdb, "pdb");
		const refAtoms = parseCAAtoms(refCif, "mmcif");
		for (let i = 0; i < refAtoms.length; i++) {
			const d = Math.hypot(
				transformedAtoms[i]!.x - refAtoms[i]!.x,
				transformedAtoms[i]!.y - refAtoms[i]!.y,
				transformedAtoms[i]!.z - refAtoms[i]!.z,
			);
			assert.ok(d < 0.02);
		}
	});

	it("keeps chains separate instead of concatenating all chains", () => {
		const chainA: Point3[] = [
			{ x: 0, y: 0, z: 0 },
			{ x: 3.8, y: 0, z: 0 },
			{ x: 5.0, y: 3.5, z: 1.0 },
			{ x: 2.0, y: 5.0, z: -1.0 },
		];
		const chainB: Point3[] = [
			{ x: 50, y: 50, z: 50 },
			{ x: 53.8, y: 50, z: 50 },
			{ x: 55.0, y: 53.5, z: 51.0 },
			{ x: 52.0, y: 55.0, z: 49.0 },
		];
		const multiPdb = [
			...chainA.map((p, i) => makePdbLine(i + 1, ["ALA", "CYS", "ASP", "GLU"][i]!, "A", i + 1, p)),
			...chainB.map((p, i) => makePdbLine(i + 5, ["TRP", "TYR", "PHE", "HIS"][i]!, "B", i + 1, p)),
		].join("\n");
		const singleBPdb = chainB
			.map((p, i) =>
				makePdbLine(i + 1, ["TRP", "TYR", "PHE", "HIS"][i]!, "X", i + 1, { x: p.x + 10, y: p.y, z: p.z }),
			)
			.join("\n");

		const byChain = parseCAAtomsByChain(multiPdb, "pdb");
		assert.deepEqual([...byChain.keys()], ["A", "B"]);

		const res = alignStructures(singleBPdb, multiPdb);
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.equal(res.refChain, "B");
		assert.equal(res.mobileChain, "X");
		assert.ok(res.rmsd < 1e-3);
	});

	it("prunes flexible hinge outliers to recover core RMSD", () => {
		const core: Point3[] = [
			{ x: 0, y: 0, z: 0 },
			{ x: 3.8, y: 0, z: 0 },
			{ x: 5.5, y: 3.2, z: 0.5 },
			{ x: 2.2, y: 5.1, z: -1.2 },
			{ x: -1.1, y: 3.0, z: 2.4 },
			{ x: 1.4, y: -2.0, z: 3.1 },
		];
		const tailRef: Point3[] = [
			{ x: 10, y: 0, z: 0 },
			{ x: 13.8, y: 0, z: 0 },
		];
		// Tail swung away by 20 Å
		const tailMob: Point3[] = [
			{ x: 10, y: 20, z: 0 },
			{ x: 13.8, y: 20, z: 0 },
		];
		const resNames = ["ALA", "GLY", "VAL", "LEU", "ILE", "PRO", "SER", "THR"];
		const refPdb = [...core, ...tailRef].map((p, i) => makePdbLine(i + 1, resNames[i]!, "A", i + 1, p)).join("\n");
		const mobPdb = [...core, ...tailMob].map((p, i) => makePdbLine(i + 1, resNames[i]!, "A", i + 1, p)).join("\n");

		const res = alignStructures(mobPdb, refPdb, { pruneCutoff: 3.0 });
		assert.equal(res.ok, true);
		if (!res.ok) return;
		assert.ok(res.rawRmsd > 5.0, `raw RMSD should be large, got ${res.rawRmsd}`);
		assert.ok(res.rmsd < 0.05, `pruned core RMSD should be near zero, got ${res.rmsd}`);
		assert.equal(res.nAligned, 6);
	});
});
