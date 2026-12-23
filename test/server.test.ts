import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { RendererKind } from "../contract.ts";
import { molBlenderPlugin } from "../plugin.ts";
import rendererServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof RendererKind>;
beforeEach(async () => {
	k = await kindServer({ name: molBlenderPlugin.name, root: ROOT, server: rendererServer }, RendererKind, context);
});
afterEach(() => k.close());

it("lets an Editor configure the renderer and a Participant read it", async () => {
	const editorUser = await k.person("Editor");
	const participantUser = await k.person("Participant");
	const renderer = await k.thingIn(k.pi);
	await k.role(k.pi, renderer, { kind: "person", person: editorUser.person }, "editor");
	await k.role(k.pi, renderer, { kind: "person", person: participantUser.person }, "participant");

	await k.holding(editorUser, k.pi, renderer, async (ref, ctx) => {
		await until(ref.cliPath!, (v) => v === "mol-blender", within("default cliPath", ctx));
		await until(ref.defaultTimeoutSeconds!, (v) => v === 600, within("default timeout", ctx));

		await ref.configure!(
			{
				cliPath: "/opt/mol_blender/.venv/bin/mol-blender",
				molBlenderHome: "/opt/mol_blender/.runtime",
				defaultPreset: "dried_paint_green",
				defaultTimeoutSeconds: 900,
			},
			ctx,
		);
		await until(ref.defaultPreset!, (v) => v === "dried_paint_green", within("updated preset", ctx));

		// Partial update keeps untouched fields intact.
		await ref.configure!({ defaultPreset: "northern_nights" }, ctx);
		await until(ref.defaultPreset!, (v) => v === "northern_nights", within("partial update", ctx));
		assert.equal(ref.cliPath!.value, "/opt/mol_blender/.venv/bin/mol-blender");
	});

	await k.holding(participantUser, k.pi, renderer, async (ref, ctx) => {
		assert.equal(ref.configure, undefined);
		await until(ref.defaultPreset!, (v) => v === "northern_nights", within("participant reads preset", ctx));
	});
});
