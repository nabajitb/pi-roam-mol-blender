import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectStructureText, molstarFormatFor, STRUCTURE_EXTENSIONS, STRUCTURE_FILE_TYPES } from "../formats.ts";

const SAMPLE_PDB = [
	"HEADER    TEST PROTEIN                            01-JAN-26   TEST",
	"ATOM      1  CA  ALA A   1       1.000   2.000   3.000  1.00 92.50           C",
	"ATOM      2  CA  GLY A   2       4.800   2.000   3.000  1.00 88.10           C",
	"ATOM      3  CA  VAL B   1       1.000   6.000   3.000  1.00 64.20           C",
	"HETATM    4  O   HOH A 101      10.000  10.000  10.000  1.00 20.00           O",
	"END",
].join("\n");

const SAMPLE_MMCIF = [
	"data_test",
	"# AlphaFold predicted structure",
	"loop_",
	"_atom_site.group_PDB",
	"_atom_site.label_atom_id",
	"_atom_site.label_comp_id",
	"_atom_site.auth_asym_id",
	"_atom_site.auth_seq_id",
	"_atom_site.Cartn_x",
	"_atom_site.Cartn_y",
	"_atom_site.Cartn_z",
	"_atom_site.B_iso_or_equiv",
	"ATOM CA ALA A 1 1.0 2.0 3.0 95.0",
	"ATOM CA LEU A 2 4.8 2.0 3.0 82.0",
	"HETATM O HOH A 101 10.0 10.0 10.0 30.0",
].join("\n");

describe("formats", () => {
	it("maps all declared extensions to Mol* formats and MIME types", () => {
		for (const ext of STRUCTURE_EXTENSIONS) {
			assert.ok(molstarFormatFor(`protein.${ext}`), `missing format for .${ext}`);
			assert.ok(molstarFormatFor(`PROTEIN.${ext.toUpperCase()}`), `case-insensitive check failed for .${ext}`);
		}
		assert.equal(molstarFormatFor("1crn.cif"), "mmcif");
		assert.equal(molstarFormatFor("1crn.mmcif"), "mmcif");
		assert.equal(molstarFormatFor("notes.txt"), undefined);
		assert.equal(STRUCTURE_FILE_TYPES.length, STRUCTURE_EXTENSIONS.length);
	});

	it("inspects PDB chains, residues, water, and pLDDT hints", () => {
		const info = inspectStructureText(SAMPLE_PDB, "pdb");
		assert.deepEqual(info.chains, ["A", "B"]);
		assert.equal(info.residueCount, 3);
		assert.equal(info.atomCount, 4);
		assert.equal(info.hasWater, true);
		assert.equal(info.looksLikePlddt, false); // only 3 atoms, no AlphaFold header

		const afPdb = `TITLE     AlphaFold Monomer v2\n${SAMPLE_PDB}`;
		assert.equal(inspectStructureText(afPdb, "pdb").looksLikePlddt, true);
	});

	it("inspects mmCIF chains, residues, water, and AlphaFold hints", () => {
		const info = inspectStructureText(SAMPLE_MMCIF, "mmcif");
		assert.deepEqual(info.chains, ["A"]);
		assert.equal(info.residueCount, 2);
		assert.equal(info.atomCount, 3);
		assert.equal(info.hasWater, true);
		assert.equal(info.looksLikePlddt, true);
	});
});
