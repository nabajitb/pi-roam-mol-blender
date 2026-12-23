import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	buildExportArgs,
	buildMovieExportArgs,
	buildRenderArgs,
	checkInputExists,
	ensureParentDir,
	resolvePath,
	runMolBlender,
	tryParseJson,
} from "../runner.ts";

describe("runner argument builders", () => {
	it("builds render arguments with flags and default preset fallback", () => {
		const args = buildRenderArgs(
			{
				input: "examples/1sps.cif",
				output: "renders/out.png",
				rough: true,
				saveBlend: true,
				transparent: true,
				preserveView: false,
				width: 1200,
				height: 900,
				samples: 64,
				animation: "rock",
				duration: 4,
				fps: 24,
				rockAngle: 15,
				gif: true,
				warm: true,
			},
			"preset_1_interface",
		);
		assert.deepEqual(args, [
			"render",
			"examples/1sps.cif",
			"-o",
			"renders/out.png",
			"--preset",
			"preset_1_interface",
			"--width",
			"1200",
			"--height",
			"900",
			"--samples",
			"64",
			"--rough",
			"--save-blend",
			"--transparent",
			"--no-preserve-view",
			"--animation",
			"rock",
			"--duration",
			"4",
			"--fps",
			"24",
			"--rock-angle",
			"15",
			"--gif",
			"--warm",
		]);
	});

	it("omits default preset when styleJson is provided", () => {
		const args = buildRenderArgs({ input: "a.pse", output: "b.png", styleJson: "custom.json" }, "preset_1_interface");
		assert.deepEqual(args, ["render", "a.pse", "-o", "b.png", "--style-json", "custom.json"]);
	});

	it("builds export and movie-export arguments", () => {
		assert.deepEqual(buildExportArgs({ input: "a.pse", output: "bundle.json", selection: "chain A" }), [
			"export",
			"a.pse",
			"-o",
			"bundle.json",
			"--selection",
			"chain A",
		]);
		assert.deepEqual(buildMovieExportArgs({ archive: "frames.tar", output: "movie.mp4" }), [
			"movie-export",
			"frames.tar",
			"-o",
			"movie.mp4",
		]);
	});

	it("expands ~ and resolves relative paths against cwd", () => {
		assert.equal(resolvePath("~/1crn.cif"), join(homedir(), "1crn.cif"));
		assert.equal(resolvePath("1crn.cif", "/tmp/work"), "/tmp/work/1crn.cif");
		assert.equal(resolvePath("/abs/1crn.cif", "/tmp/work"), "/abs/1crn.cif");
	});

	it("checks missing inputs and creates output parent directories", () => {
		const dir = mkdtempSync(join(tmpdir(), "mol-blender-paths-"));
		try {
			const missing = checkInputExists(join(dir, "missing.cif"), dir);
			assert.ok(missing?.includes("Input file not found"));
			const nestedOut = join(dir, "renders", "sub", "out.png");
			ensureParentDir(nestedOut);
			assert.equal(existsSync(join(dir, "renders", "sub")), true);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("runMolBlender", () => {
	it("runs asynchronously, passes MOL_BLENDER_HOME, and parses JSON output", async () => {
		const dir = mkdtempSync(join(tmpdir(), "mol-blender-test-"));
		try {
			const script = join(dir, "fake-mol-blender");
			writeFileSync(
				script,
				`#!/usr/bin/env node
console.log(JSON.stringify({ home: process.env.MOL_BLENDER_HOME ?? "", args: process.argv.slice(2) }));
`,
			);
			chmodSync(script, 0o755);

			const res = await runMolBlender(
				{ cliPath: script, molBlenderHome: "/tmp/custom-home", defaultTimeoutSeconds: 10 },
				["doctor"],
			);
			assert.equal(res.exitCode, 0);
			assert.equal(res.timedOut, false);
			assert.deepEqual(tryParseJson(res.stdout), { home: "/tmp/custom-home", args: ["doctor"] });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("enforces timeout on long-running processes", async () => {
		const dir = mkdtempSync(join(tmpdir(), "mol-blender-timeout-"));
		try {
			const script = join(dir, "slow-mol-blender");
			writeFileSync(
				script,
				`#!/usr/bin/env node
setTimeout(() => {}, 60000);
`,
			);
			chmodSync(script, 0o755);

			const res = await runMolBlender(
				{ cliPath: script, molBlenderHome: "", defaultTimeoutSeconds: 1 },
				["render", "a.cif", "-o", "b.png"],
				{ timeoutSeconds: 1 },
			);
			assert.equal(res.timedOut, true);
			assert.notEqual(res.exitCode, 0);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
