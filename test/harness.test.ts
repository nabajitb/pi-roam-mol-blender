import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import {
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { RendererKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PLUGIN_FILES = [
	"plugin.json",
	"plugin.ts",
	"messages.ts",
	"align.ts",
	"analyze.ts",
	"formats.ts",
	"contract.ts",
	"server.ts",
	"runner.ts",
	"worker.ts",
];

let t: TestServer;
let h: TestHarness;
let tempDir: string;
let fakeCli: string;

beforeEach(async () => {
	tempDir = mkdtempSync(join(tmpdir(), "pi-roam-mol-blender-harness-"));
	// Copy plugin source files without node_modules so testServer's plugin scanner does not walk devDependencies.
	const pluginDir = join(tempDir, "plugin");
	mkdirSync(pluginDir, { recursive: true });
	for (const file of PLUGIN_FILES) {
		copyFileSync(join(ROOT, file), join(pluginDir, file));
	}

	fakeCli = join(tempDir, "mol-blender");
	writeFileSync(
		fakeCli,
		`#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "doctor") {
  console.log(JSON.stringify({ blender_executable: "/fake/Blender", exists: true, runtime_verified: true }));
} else if (args[0] === "presets") {
  console.log(JSON.stringify([
    {
      id: "preset_1_interface",
      qualified_id: "builtin/preset_1_interface",
      source: "builtin",
      description: "Soft opaque pastel cartoons.",
      aliases: ["pastel"],
      representations: ["cartoon", "sticks"],
    },
  ]));
} else if (args[0] === "render") {
  console.log(JSON.stringify({ rendered: true, args }));
} else {
  console.error("unknown command");
  process.exit(2);
}
`,
	);
	chmodSync(fakeCli, 0o755);

	t = await testServer({ plugins: [pluginDir, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [pluginDir] }, context);

	// Point the seeded MolBlender renderer at our fake CLI executable.
	await t.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: RendererKind.name });
		const thing = await until(one.thing, (id) => id !== "", within("seeded renderer", ctx));
		const ref = await ctx.get(RendererKind.contract, { workspace: h.workspace, thing });
		await ref.configure!({ cliPath: fakeCli, defaultPreset: "preset_1_interface" }, ctx);
	}, context);
});

afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		try {
			await t?.close(context);
		} finally {
			rmSync(tempDir, { recursive: true, force: true });
		}
	}
});

it("runs doctor, presets, and render through Pi Roam code mode", async () => {
	const sampleCif = join(tempDir, "1sps.cif");
	writeFileSync(sampleCif, "data_1SPS\n");
	const outRel = "renders/out.png";

	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code:
						'const listed = await tools.pi__things__workspace__things({ kind: "nabajitb__mol_blender__renderer" });\n' +
						"const list = Array.isArray(listed) ? listed : (listed.things ?? listed.items ?? listed.entries ?? []);\n" +
						"const first = list[0];\n" +
						"const renderer = typeof first === 'string' ? first : (first?.thing ?? first?.id);\n" +
						"if (!renderer) throw new Error('listed=' + JSON.stringify(listed));\n" +
						"const doc = await tools.nabajitb__mol_blender__renderer__doctor({ renderer });\n" +
						"const pre = await tools.nabajitb__mol_blender__renderer__presets({ renderer });\n" +
						`const ren = await tools.nabajitb__mol_blender__renderer__render({ renderer, cwd: ${JSON.stringify(tempDir)}, input: "1sps.cif", output: ${JSON.stringify(outRel)}, rough: true });\n` +
						"return { listed, doc, pre, ren };",
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Rendered.")]),
	]);

	assert.equal((await h.ask("Check mol-blender and render 1sps.cif.", context)).status, "done");
	const text = h.results()[0]!.text;
	assert.ok(text.includes("{"), `Expected JSON payload in tool result, got: ${text}`);
	const payload = JSON.parse(text.slice(text.indexOf("{")));
	assert.equal(payload.doc.ok, true);
	assert.equal(payload.doc.exists, true);
	assert.equal(payload.pre.presets.length, 1);
	assert.equal(payload.pre.presets[0].id, "preset_1_interface");
	assert.equal(payload.ren.ok, true);
	assert.equal(payload.ren.output, join(tempDir, outRel));
});
