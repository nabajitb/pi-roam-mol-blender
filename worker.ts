// The MolBlender plugin on a session's worker: exposes `mol-blender` agent tools behind code mode.

import {
	agentTool,
	arr,
	bool,
	defineFacet,
	int,
	lit,
	num,
	obj,
	opt,
	str,
	union,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type SessionObjects,
	thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { RendererId, RendererKind } from "./contract.ts";
import {
	buildExportArgs,
	buildMovieExportArgs,
	buildRenderArgs,
	checkInputExists,
	ensureParentDir,
	type RunnerConfig,
	resolvePath,
	runMolBlender,
	tryParseJson,
} from "./runner.ts";

/** Where the seeded MolBlender renderer id comes from, as the tools' descriptions say it. */
const RENDERER_FROM = `\`renderer\` from ${agentTool(Workspace.name, "things")} ({ kind: "nabajitb__mol_blender__renderer" })`;

export default defineFacet((_host, self) => {
	thingTools(self, RendererKind, {
		description:
			"MolBlender: render protein, DNA, and RNA structures (.pdb, .cif, .mmcif, .pse, bundle .json) into images and animations using Blender and Molecular Nodes.",
		tools: ({ agent }) => [doctorTool(), presetsTool(), renderTool(agent), exportTool(agent), movieExportTool(agent)],
	});
});

/** Resolves the effective working directory from an explicit `cwd` or the session agent's location folder. */
function effectiveCwd(explicitCwd: string | undefined, agent: SessionObjects["agent"]): string | undefined {
	if (explicitCwd?.trim()) return resolvePath(explicitCwd);
	const folder = agent.location?.value?.folder;
	return folder ? resolvePath(folder) : undefined;
}

/** Reads the renderer config while enforcing the agent's `use` tick. */
async function readConfig(renderer: RendererId, context: Parameters<typeof chord>[1]): Promise<RunnerConfig> {
	return await chord(async (ctx) => {
		const ref = await getThingWith(RendererKind, renderer, "use", ctx);
		return {
			cliPath: ref.cliPath.value,
			molBlenderHome: ref.molBlenderHome.value,
			defaultPreset: ref.defaultPreset.value,
			defaultTimeoutSeconds: ref.defaultTimeoutSeconds.value,
		};
	}, context);
}

/** nabajitb__mol_blender__renderer__doctor: inspect local runtime configuration. */
function doctorTool() {
	return defineTool({
		name: "doctor",
		description:
			`Inspects the local mol-blender, Blender, and Molecular Nodes runtime configuration (${RENDERER_FROM}). ` +
			"Read-only; does not launch Blender. Answers `{ ok, blenderExecutable, exists, runtimeVerified, raw }`.",
		parameters: obj({
			renderer: RendererId,
		}),
		structuredOutputSchema: obj({
			ok: bool(),
			blenderExecutable: str(),
			exists: bool(),
			runtimeVerified: bool(),
			raw: str(),
			stderr: str(),
		}),
		execute: async ({ renderer }, _api, context) => {
			const config = await readConfig(renderer, context);
			const result = await runMolBlender(config, ["doctor"], { timeoutSeconds: 30 });
			const parsed = tryParseJson(result.stdout) as Record<string, unknown> | null;
			return answered({
				ok: result.exitCode === 0 && !result.timedOut,
				blenderExecutable: typeof parsed?.blender_executable === "string" ? parsed.blender_executable : "",
				exists: parsed?.exists === true,
				runtimeVerified: parsed?.runtime_verified === true,
				raw: result.stdout,
				stderr: result.stderr,
			});
		},
	});
}

/** nabajitb__mol_blender__renderer__presets: list built-in and local presets. */
function presetsTool() {
	return defineTool({
		name: "presets",
		description:
			`Lists all built-in and saved local mol-blender presets without launching Blender (${RENDERER_FROM}). ` +
			"Answers `{ presets }` with id, aliases, description, and representations.",
		parameters: obj({
			renderer: RendererId,
		}),
		structuredOutputSchema: obj({
			presets: arr(
				obj({
					id: str(),
					qualifiedId: str(),
					source: str(),
					description: str(),
					aliases: arr(str()),
					representations: arr(str()),
				}),
			),
		}),
		execute: async ({ renderer }, _api, context) => {
			const config = await readConfig(renderer, context);
			const result = await runMolBlender(config, ["presets"], { timeoutSeconds: 30 });
			if (result.exitCode !== 0) {
				throw new Error(`mol-blender presets failed (exit ${result.exitCode}): ${result.stderr || result.stdout}`);
			}
			const parsed = tryParseJson(result.stdout);
			if (!Array.isArray(parsed)) {
				throw new Error(`Unexpected output from mol-blender presets: ${result.stdout.slice(0, 300)}`);
			}
			const presets = parsed.map((item: Record<string, unknown>) => ({
				id: typeof item.id === "string" ? item.id : "",
				qualifiedId: typeof item.qualified_id === "string" ? item.qualified_id : "",
				source: typeof item.source === "string" ? item.source : "",
				description: typeof item.description === "string" ? item.description : "",
				aliases: Array.isArray(item.aliases) ? item.aliases.filter((a): a is string => typeof a === "string") : [],
				representations: Array.isArray(item.representations)
					? item.representations.filter((r): r is string => typeof r === "string")
					: [],
			}));
			return answered({ presets });
		},
	});
}

/** nabajitb__mol_blender__renderer__render: render a molecular structure locally. */
function renderTool(agent: SessionObjects["agent"]) {
	return defineTool({
		name: "render",
		description:
			`Renders a trusted local .pdb, .cif, .mmcif, .pse, or bundle .json file into a PNG (and optional .blend or rock/360 MP4/GIF animation) with mol-blender (${RENDERER_FROM}). ` +
			"Relative paths resolve against `cwd` (or the session's working folder); `~` is expanded. `output` should be a new file path. " +
			"Runs asynchronously with timeout protection. Answers `{ ok, output, exitCode, timedOut, stdout, stderr }`.",
		parameters: obj({
			renderer: RendererId,
			input: str({ min: 1, max: 1000 }),
			output: str({ min: 1, max: 1000 }),
			cwd: opt(str({ min: 1, max: 1000 })),
			preset: opt(str({ min: 1, max: 120 })),
			styleJson: opt(str({ min: 1, max: 1000 })),
			overridesJson: opt(str({ min: 1, max: 1000 })),
			selection: opt(str({ min: 1, max: 500 })),
			width: opt(int({ min: 64, max: 8192 })),
			height: opt(int({ min: 64, max: 8192 })),
			samples: opt(int({ min: 1, max: 4096 })),
			rough: opt(bool()),
			saveBlend: opt(bool()),
			transparent: opt(bool()),
			preserveView: opt(bool()),
			colorFollow: opt(bool()),
			animation: opt(union([lit("none"), lit("rock"), lit("360")])),
			duration: opt(num({ min: 0.5, max: 300 })),
			fps: opt(int({ min: 1, max: 120 })),
			rockAngle: opt(num({ min: 1, max: 180 })),
			gif: opt(bool()),
			warm: opt(bool()),
			timeout: opt(int({ min: 10, max: 7200 })),
		}),
		structuredOutputSchema: obj({
			ok: bool(),
			output: str(),
			exitCode: int(),
			timedOut: bool(),
			stdout: str(),
			stderr: str(),
		}),
		execute: async ({ renderer, cwd: explicitCwd, ...options }, _api, context) => {
			const config = await readConfig(renderer, context);
			const cwd = effectiveCwd(explicitCwd, agent);
			const resolvedInput = resolvePath(options.input, cwd);
			const resolvedOutput = resolvePath(options.output, cwd);

			const missingError = checkInputExists(resolvedInput, cwd);
			if (missingError) {
				return answered({
					ok: false,
					output: resolvedOutput,
					exitCode: 2,
					timedOut: false,
					stdout: "",
					stderr: missingError,
				});
			}

			ensureParentDir(resolvedOutput);
			const resolvedOptions = {
				...options,
				input: resolvedInput,
				output: resolvedOutput,
				...(options.styleJson ? { styleJson: resolvePath(options.styleJson, cwd) } : {}),
				...(options.overridesJson ? { overridesJson: resolvePath(options.overridesJson, cwd) } : {}),
			};
			const args = buildRenderArgs(resolvedOptions, config.defaultPreset);
			const timeoutSeconds = options.timeout ?? config.defaultTimeoutSeconds;
			const result = await runMolBlender(config, args, { cwd, timeoutSeconds });
			return answered({
				ok: result.exitCode === 0 && !result.timedOut,
				output: resolvedOutput,
				exitCode: result.exitCode,
				timedOut: result.timedOut,
				stdout: result.stdout,
				stderr: result.stderr,
			});
		},
	});
}

/** nabajitb__mol_blender__renderer__export: export a structure to a StructureBundle JSON. */
function exportTool(agent: SessionObjects["agent"]) {
	return defineTool({
		name: "export",
		description:
			`Exports a trusted local .pse, .cif, or .pdb file to a portable StructureBundle JSON (${RENDERER_FROM}). ` +
			"Relative paths resolve against `cwd` (or the session's working folder). Answers `{ ok, output, exitCode, stdout, stderr }`.",
		parameters: obj({
			renderer: RendererId,
			input: str({ min: 1, max: 1000 }),
			output: str({ min: 1, max: 1000 }),
			cwd: opt(str({ min: 1, max: 1000 })),
			selection: opt(str({ min: 1, max: 500 })),
		}),
		structuredOutputSchema: obj({
			ok: bool(),
			output: str(),
			exitCode: int(),
			stdout: str(),
			stderr: str(),
		}),
		execute: async ({ renderer, cwd: explicitCwd, ...options }, _api, context) => {
			const config = await readConfig(renderer, context);
			const cwd = effectiveCwd(explicitCwd, agent);
			const resolvedInput = resolvePath(options.input, cwd);
			const resolvedOutput = resolvePath(options.output, cwd);

			const missingError = checkInputExists(resolvedInput, cwd);
			if (missingError) {
				return answered({
					ok: false,
					output: resolvedOutput,
					exitCode: 2,
					stdout: "",
					stderr: missingError,
				});
			}

			ensureParentDir(resolvedOutput);
			const args = buildExportArgs({ ...options, input: resolvedInput, output: resolvedOutput });
			const result = await runMolBlender(config, args, { cwd, timeoutSeconds: 180 });
			return answered({
				ok: result.exitCode === 0 && !result.timedOut,
				output: resolvedOutput,
				exitCode: result.exitCode,
				stdout: result.stdout,
				stderr: result.stderr,
			});
		},
	});
}

/** nabajitb__mol_blender__renderer__movie_export: encode saved frames as GIF or MP4. */
function movieExportTool(agent: SessionObjects["agent"]) {
	return defineTool({
		name: "movie-export",
		description:
			`Encodes a saved mol-blender frames archive as a GIF or MP4 without re-rendering (${RENDERER_FROM}). ` +
			"Relative paths resolve against `cwd` (or the session's working folder). Answers `{ ok, output, exitCode, stdout, stderr }`.",
		parameters: obj({
			renderer: RendererId,
			archive: str({ min: 1, max: 1000 }),
			output: str({ min: 1, max: 1000 }),
			cwd: opt(str({ min: 1, max: 1000 })),
		}),
		structuredOutputSchema: obj({
			ok: bool(),
			output: str(),
			exitCode: int(),
			stdout: str(),
			stderr: str(),
		}),
		execute: async ({ renderer, cwd: explicitCwd, ...options }, _api, context) => {
			const config = await readConfig(renderer, context);
			const cwd = effectiveCwd(explicitCwd, agent);
			const resolvedArchive = resolvePath(options.archive, cwd);
			const resolvedOutput = resolvePath(options.output, cwd);

			const missingError = checkInputExists(resolvedArchive, cwd);
			if (missingError) {
				return answered({
					ok: false,
					output: resolvedOutput,
					exitCode: 2,
					stdout: "",
					stderr: missingError,
				});
			}

			ensureParentDir(resolvedOutput);
			const args = buildMovieExportArgs({ archive: resolvedArchive, output: resolvedOutput });
			const result = await runMolBlender(config, args, { cwd, timeoutSeconds: 300 });
			return answered({
				ok: result.exitCode === 0 && !result.timedOut,
				output: resolvedOutput,
				exitCode: result.exitCode,
				stdout: result.stdout,
				stderr: result.stderr,
			});
		},
	});
}
