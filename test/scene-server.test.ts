// Server-side integration tests for `nabajitb.mol-blender.scene` via Pi Roam's `kindServer`.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { SceneKind } from "../contract.ts";
import { molBlenderPlugin } from "../plugin.ts";
import proteinServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const COMPLEX_PDB = [
	"TITLE     AlphaFold Multimer Complex",
	"ATOM      1  CA  ASP A  10       0.000   0.000   0.000  1.00 94.00           C",
	"ATOM      2  OD1 ASP A  10       1.000   0.000   0.000  1.00 94.00           O",
	"ATOM      3  CA  SER A  11       3.800   0.000   0.000  1.00 82.00           C",
	"ATOM      4  CA  LEU A  12       7.600   0.000   0.000  1.00 62.00           C",
	"ATOM      5  CA  LYS B  20       1.000   4.000   0.000  1.00 91.00           C",
	"ATOM      6  NZ  LYS B  20       1.000   2.800   0.000  1.00 91.00           N",
	"ATOM      7  CA  ASN B  21       4.500   4.200   0.000  1.00 85.00           C",
	"ATOM      8  CA  VAL B  22       8.000   5.000   0.000  1.00 78.00           C",
	"END",
].join("\n");

let k: KindServer<typeof SceneKind>;
beforeEach(async () => {
	k = await kindServer({ name: molBlenderPlugin.name, root: ROOT, server: proteinServer }, SceneKind, context);
});
afterEach(() => k.close());

it("loads a structure, detects pLDDT, finds and auto-highlights the interface, and pins annotations", async () => {
	const ann = await k.person("Ann");
	const scene = await k.thingIn(k.pi);
	await k.role(k.pi, scene, { kind: "person", person: ann.person }, "participant");

	await k.holding(ann, k.pi, scene, async (ref, ctx) => {
		const info = await ref.load!({ text: COMPLEX_PDB, format: "pdb", label: "complex.pdb" }, ctx);
		assert.equal(info.loaded, true);
		assert.equal(info.looksLikePlddt, true);
		assert.equal(info.chains.length, 2);

		await until(ref.view!, (v) => v.colorMode === "uncertainty", within("auto pLDDT colorMode", ctx));

		const iface = await ref.findInterface!({ chainA: "A", chainB: "B", autoHighlight: true }, ctx);
		assert.equal(iface.ok, true);
		assert.equal(iface.contacts[0]?.type, "salt-bridge");

		await until(ref.view!, (v) => v.highlights.length === 2, within("auto-highlighted interface", ctx));

		await ref.annotate!({ chain: "A", resSeq: 10, label: "Asp10 salt bridge" }, ctx);
		await until(ref.view!, (v) => v.annotations.length === 1, within("annotation added", ctx));

		await ref.clearHighlights!({}, ctx);
		await ref.clearAnnotations!({}, ctx);
		await until(
			ref.view!,
			(v) => v.highlights.length === 0 && v.annotations.length === 0,
			within("marks cleared", ctx),
		);
	});
});

it("lets a Viewer inspect the scene but not mutate it", async () => {
	const bob = await k.person("Bob");
	const scene = await k.thingIn(k.pi);
	await k.role(k.pi, scene, { kind: "person", person: bob.person }, "viewer");

	await k.holding(bob, k.pi, scene, async (ref, ctx) => {
		assert.equal(ref.highlight, undefined);
		assert.equal(ref.setView, undefined);
		const info = await ref.inspect!(ctx);
		assert.equal(info.loaded, false);
	});
});
