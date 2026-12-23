// Worker facet: exposes both MolBlender rendering tools (`nabajitb__mol_blender__renderer__*`)
// and interactive 3D Protein Scene tools (`nabajitb__mol_blender__scene__*`).

import {
	agentTool,
	arr,
	bool,
	defineFacet,
	int,
	lit,
	nullable,
	num,
	obj,
	opt,
	str,
	union,
	Workspace,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	MAKER_NOTE,
	makeAsAgents,
	type SessionObjects,
	thingTools,
	WORKSPACE_FROM,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	AlignOutputSchema,
	ColorModeSchema,
	FindInterfaceOutputSchema,
	HighlightReprSchema,
	InspectOutputSchema,
	MolstarFormatSchema,
	RendererId,
	RendererKind,
	ResidueFocusSchema,
	SceneId,
	SceneKind,
	SceneViewStateSchema,
	StyleModeSchema,
} from "./contract.ts";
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

const RENDERER_FROM = `\`renderer\` from ${agentTool(Workspace.name, "things")} ({ kind: "nabajitb__mol_blender__renderer" })`;
const SCENE_FROM = `\`scene\` from ${agentTool(Workspace.name, "things")} or \`make\`'s answer`;

export default defineFacet((_host, self) => {
	thingTools(self, RendererKind, {
		description:
			"MolBlender: render protein, DNA, and RNA structures (.pdb, .cif, .mmcif, .pse, bundle .json) into images and animations using Blender and Molecular Nodes.",
		tools: ({ agent }) => [doctorTool(), presetsTool(), renderTool(agent), exportTool(agent), movieExportTool(agent)],
	});

	thingTools(self, SceneKind, {
		description:
			"Interactive 3D protein scenes (Mol*): load PDB/mmCIF files or PDB/AlphaFold accessions, inspect chains/ligands/pLDDT, compute binding interfaces, highlight residues, pin 3D labels, and align structures.",
		tools: ({ here }) => [
			makeSceneTool(here),
			loadSceneTool(),
			inspectSceneTool(),
			findInterfaceTool(),
			setViewTool(),
			highlightTool(),
			clearHighlightsTool(),
			annotateTool(),
			clearAnnotationsTool(),
			alignTool(),
		],
	});
});

// ---------------------------------------------------------------------------
// MolBlender Renderer Tools
// ---------------------------------------------------------------------------

function effectiveCwd(explicitCwd: string | undefined, agent: SessionObjects["agent"]): string | undefined {
	if (explicitCwd?.trim()) return resolvePath(explicitCwd);
	const folder = agent.location?.value?.folder;
	return folder ? resolvePath(folder) : undefined;
}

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

function doctorTool() {
	return defineTool({
		name: "doctor",
		description:
			`Inspects the local mol-blender, Blender, and Molecular Nodes runtime configuration (${RENDERER_FROM}). ` +
			"Read-only; does not launch Blender. Answers `{ ok, blenderExecutable, exists, runtimeVerified, raw }`.",
		parameters: obj({ renderer: RendererId }),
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

function presetsTool() {
	return defineTool({
		name: "presets",
		description:
			`Lists all built-in and saved local mol-blender presets without launching Blender (${RENDERER_FROM}). ` +
			"Answers `{ presets }` with id, aliases, description, and representations.",
		parameters: obj({ renderer: RendererId }),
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

// ---------------------------------------------------------------------------
// Interactive 3D Protein Scene Tools
// ---------------------------------------------------------------------------

function makeSceneTool(here: SessionObjects["here"]) {
	return defineTool({
		name: "make",
		description:
			`Creates a live 3D Protein Scene in your session (or in \`workspace\`, ${WORKSPACE_FROM}). ` +
			"Optionally loads a structure immediately from `filePath` (local PDB/mmCIF/etc.), `accession` (4-char PDB ID or UniProt ID for AlphaFold DB), or raw `text`. " +
			`Answers \`{ scene }\`. ${MAKER_NOTE}`,
		parameters: obj({
			workspace: opt(WorkspaceId),
			name: str({ min: 1, max: 200 }),
			filePath: opt(str({ min: 1, max: 1000 })),
			accession: opt(str({ min: 3, max: 32 })),
			text: opt(str({ min: 1 })),
			format: opt(MolstarFormatSchema),
			label: opt(str({ min: 1, max: 200 })),
		}),
		structuredOutputSchema: obj({ scene: SceneId }),
		execute: async ({ workspace, name, ...input }, _api, context) =>
			answered({
				scene: await chord((ctx) => makeAsAgents(here, workspace, SceneKind, { name, input }, ctx), context),
			}),
	});
}

function loadSceneTool() {
	return defineTool({
		name: "load",
		description:
			`Loads a structure into a Protein Scene (${SCENE_FROM}) from \`filePath\`, \`accession\` (PDB or UniProt ID), or raw \`text\`. ` +
			"Auto-enables pLDDT coloring when AlphaFold/ESMFold confidence scores are detected and returns the structure inspection summary.",
		parameters: obj({
			scene: SceneId,
			filePath: opt(str({ min: 1, max: 1000 })),
			accession: opt(str({ min: 3, max: 32 })),
			text: opt(str({ min: 1 })),
			format: opt(MolstarFormatSchema),
			label: opt(str({ min: 1, max: 200 })),
		}),
		structuredOutputSchema: InspectOutputSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).load(input, ctx), context),
			),
	});
}

function inspectSceneTool() {
	return defineTool({
		name: "inspect",
		description: `Inspects the loaded structure in a Protein Scene (${SCENE_FROM}): returns chains, residue ranges, ligands, water count, and pLDDT statistics (mean, median, confidence bands, and low-confidence stretches).`,
		parameters: obj({ scene: SceneId }),
		structuredOutputSchema: InspectOutputSchema,
		execute: async ({ scene }, _api, context) =>
			answered(
				await chord(async (ctx) => (await getThingWith(SceneKind, scene, "read", ctx)).inspect(ctx), context),
			),
	});
}

function findInterfaceTool() {
	return defineTool({
		name: "find-interface",
		description:
			`Deterministically computes heavy-atom binding-interface contacts (salt bridges, H-bonds, hydrophobic, vdW) in a Protein Scene (${SCENE_FROM}) ` +
			"between two chains (`chainA`, `chainB`) or between a chain and a `ligand` (e.g. `ATP`) within `cutoff` Å (default 4.5). " +
			"Set `autoHighlight: true` to immediately highlight both sides of the interface as colored sticks and zoom the 3D view onto it.",
		parameters: obj({
			scene: SceneId,
			chainA: opt(str({ min: 1, max: 16 })),
			chainB: opt(str({ min: 1, max: 16 })),
			ligand: opt(str({ min: 1, max: 16 })),
			cutoff: opt(num({ min: 1.5, max: 12 })),
			autoHighlight: opt(bool()),
		}),
		structuredOutputSchema: FindInterfaceOutputSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).findInterface(input, ctx),
					context,
				),
			),
	});
}

function setViewTool() {
	return defineTool({
		name: "set-view",
		description: `Updates the 3D view settings of a Protein Scene (${SCENE_FROM}): \`colorMode\` (\`uncertainty\` for pLDDT, \`chain-id\`, \`secondary-structure\`, \`element-symbol\`, \`residue-name\`, \`sequence-id\`), \`styleMode\` (\`cartoon\`, \`ball-and-stick\`, \`spacefill\`), \`surface\`, \`waterVisible\`, \`outline\`, \`spin\`, or camera \`focus\` on \`{ chain, residues }\`.`,
		parameters: obj({
			scene: SceneId,
			colorMode: opt(ColorModeSchema),
			styleMode: opt(StyleModeSchema),
			surface: opt(bool()),
			waterVisible: opt(bool()),
			outline: opt(bool()),
			spin: opt(bool()),
			focus: opt(nullable(ResidueFocusSchema)),
		}),
		structuredOutputSchema: SceneViewStateSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).setView(input, ctx),
					context,
				),
			),
	});
}

function highlightTool() {
	return defineTool({
		name: "highlight",
		description: `Highlights specific residue numbers on a \`chain\` in a Protein Scene (${SCENE_FROM}) with a custom hex \`color\` (e.g. \`#ff5a36\`) and \`representation\` (default \`ball-and-stick\`). Set \`focus: true\` to zoom the camera onto the highlighted residues.`,
		parameters: obj({
			scene: SceneId,
			id: opt(str({ min: 1, max: 64 })),
			label: opt(str({ max: 120 })),
			chain: str({ min: 1, max: 16 }),
			residues: arr(int()),
			color: opt(str({ min: 4, max: 16 })),
			representation: opt(HighlightReprSchema),
			focus: opt(bool()),
		}),
		structuredOutputSchema: SceneViewStateSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).highlight(input, ctx),
					context,
				),
			),
	});
}

function clearHighlightsTool() {
	return defineTool({
		name: "clear-highlights",
		description: `Clears all highlights (or a single highlight by \`id\`) in a Protein Scene (${SCENE_FROM}).`,
		parameters: obj({
			scene: SceneId,
			id: opt(str({ min: 1, max: 64 })),
		}),
		structuredOutputSchema: SceneViewStateSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).clearHighlights(input, ctx),
					context,
				),
			),
	});
}

function annotateTool() {
	return defineTool({
		name: "annotate",
		description: `Pins a 3D text \`label\` onto residue \`resSeq\` of \`chain\` in a Protein Scene (${SCENE_FROM}).`,
		parameters: obj({
			scene: SceneId,
			id: opt(str({ min: 1, max: 64 })),
			chain: str({ min: 1, max: 16 }),
			resSeq: int(),
			label: str({ min: 1, max: 120 }),
		}),
		structuredOutputSchema: SceneViewStateSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).annotate(input, ctx),
					context,
				),
			),
	});
}

function clearAnnotationsTool() {
	return defineTool({
		name: "clear-annotations",
		description: `Clears all 3D annotations (or a single annotation by \`id\`) in a Protein Scene (${SCENE_FROM}).`,
		parameters: obj({
			scene: SceneId,
			id: opt(str({ min: 1, max: 64 })),
		}),
		structuredOutputSchema: SceneViewStateSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).clearAnnotations(input, ctx),
					context,
				),
			),
	});
}

function alignTool() {
	return defineTool({
		name: "align",
		description: `Aligns a second structure (\`mobileFilePath\` or \`mobileText\`) onto the structure loaded in a Protein Scene (${SCENE_FROM}) using per-chain BLOSUM62 sequence alignment and hinge-pruned Horn quaternion superposition. Returns core RMSD, raw RMSD, aligned count, and sequence identity.`,
		parameters: obj({
			scene: SceneId,
			mobileFilePath: opt(str({ min: 1, max: 1000 })),
			mobileText: opt(str({ min: 1 })),
			mobileFormat: opt(MolstarFormatSchema),
			mobileChain: opt(str({ min: 1, max: 16 })),
			refChain: opt(str({ min: 1, max: 16 })),
			pruneCutoff: opt(num({ min: 0.5, max: 20 })),
		}),
		structuredOutputSchema: AlignOutputSchema,
		execute: async ({ scene, ...input }, _api, context) =>
			answered(
				await chord(
					async (ctx) => (await getThingWith(SceneKind, scene, "write", ctx)).alignWith(input, ctx),
					context,
				),
			),
	});
}
