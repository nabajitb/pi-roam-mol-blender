import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeStructure, findBindingInterface } from "../analyze.ts";

// Two-chain complex with a salt bridge (ASP A:10 OD1 <-> LYS B:20 NZ at 2.8 Å),
// an H-bond (SER A:11 OG <-> ASN B:21 OD1 at 3.0 Å), a hydrophobic contact (LEU A:12 CD1 <-> VAL B:22 CG1 at 3.8 Å),
// plus a ligand ATP contacting chain A (SER A:11 OG <-> ATP O1G at 2.9 Å).
const COMPLEX_PDB = [
	"TITLE     AlphaFold Multimer Test Complex",
	"ATOM      1  CA  ASP A  10       0.000   0.000   0.000  1.00 94.00           C",
	"ATOM      2  OD1 ASP A  10       1.000   0.000   0.000  1.00 94.00           O",
	"ATOM      3  CA  SER A  11       3.800   0.000   0.000  1.00 82.00           C",
	"ATOM      4  OG  SER A  11       4.500   0.000   0.000  1.00 82.00           O",
	"ATOM      5  CA  LEU A  12       7.600   0.000   0.000  1.00 62.00           C",
	"ATOM      6  CD1 LEU A  12       8.000   0.000   0.000  1.00 62.00           C",
	"ATOM      7  CA  GLY A  13      11.400   0.000   0.000  1.00 45.00           C",
	"ATOM      8  CA  LYS B  20       1.000   4.000   0.000  1.00 91.00           C",
	"ATOM      9  NZ  LYS B  20       1.000   2.800   0.000  1.00 91.00           N",
	"ATOM     10  CA  ASN B  21       4.500   4.200   0.000  1.00 85.00           C",
	"ATOM     11  OD1 ASN B  21       4.500   3.000   0.000  1.00 85.00           O",
	"ATOM     12  CA  VAL B  22       8.000   5.000   0.000  1.00 78.00           C",
	"ATOM     13  CG1 VAL B  22       8.000   3.800   0.000  1.00 78.00           C",
	"HETATM   14  O1G ATP A 301       4.500  -2.900   0.000  1.00 80.00           O",
	"HETATM   15  PG  ATP A 301       4.500  -4.400   0.000  1.00 80.00           P",
	"HETATM   16  O   HOH A 401      20.000  20.000  20.000  1.00 30.00           O",
	"END",
].join("\n");

describe("analyze", () => {
	it("computes chains, ligands, water, and pLDDT stats with low-confidence stretches", () => {
		const info = analyzeStructure(COMPLEX_PDB, "pdb");
		assert.equal(info.chains.length, 2);
		assert.equal(info.chains[0]?.chain, "A");
		assert.equal(info.chains[0]?.residueCount, 4);
		assert.equal(info.chains[1]?.chain, "B");
		assert.equal(info.chains[1]?.residueCount, 3);
		assert.equal(info.ligands.length, 1);
		assert.equal(info.ligands[0]?.resName, "ATP");
		assert.equal(info.ligands[0]?.atomCount, 2);
		assert.equal(info.waterCount, 1);

		assert.equal(info.looksLikePlddt, true);
		assert.ok(info.plddt);
		assert.equal(info.plddt.min, 45);
		assert.equal(info.plddt.max, 94);
		// Residues A:12 (62) and A:13 (45) form a contiguous low-confidence stretch < 70
		assert.equal(info.plddt.lowConfidenceRegions.length, 1);
		assert.equal(info.plddt.lowConfidenceRegions[0]?.chain, "A");
		assert.equal(info.plddt.lowConfidenceRegions[0]?.startResSeq, 12);
		assert.equal(info.plddt.lowConfidenceRegions[0]?.endResSeq, 13);
	});

	it("finds protein-protein binding interface and classifies salt-bridge, h-bond, and hydrophobic contacts", () => {
		const res = findBindingInterface(COMPLEX_PDB, { format: "pdb", chainA: "A", chainB: "B", cutoff: 4.5 });
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.deepEqual(
			res.residuesA.map((r) => r.resSeq),
			[10, 11, 12],
		);
		assert.deepEqual(
			res.residuesB.map((r) => r.resSeq),
			[20, 21, 22],
		);

		const types = new Set(res.contacts.map((c) => c.type));
		assert.ok(types.has("salt-bridge"), "expected salt-bridge between ASP 10 and LYS 20");
		assert.ok(types.has("h-bond"), "expected h-bond between SER 11 and ASN 21");
		assert.ok(types.has("hydrophobic"), "expected hydrophobic contact between LEU 12 and VAL 22");
	});

	it("finds protein-ligand interface when targeting a ligand", () => {
		const res = findBindingInterface(COMPLEX_PDB, { format: "pdb", ligand: "ATP", cutoff: 4.0 });
		assert.equal(res.ok, true);
		if (!res.ok) return;

		assert.equal(res.selectionB, "ligand ATP");
		assert.deepEqual(
			res.residuesA.map((r) => `${r.chain}:${r.resSeq}`),
			["A:11"],
		);
		assert.equal(res.contacts[0]?.type, "h-bond");
	});
});
