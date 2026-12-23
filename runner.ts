// Async subprocess runner and CLI argument builders for `mol-blender`.

import { spawn } from "node:child_process";

/** Effective runtime configuration read from the MolBlender renderer thing. */
export interface RunnerConfig {
	readonly cliPath: string;
	readonly molBlenderHome: string;
	readonly defaultPreset: string;
	readonly defaultTimeoutSeconds: number;
}

/** Options accepted by the `render` tool, mirroring `mol-blender render`. */
export interface RenderOptions {
	readonly input: string;
	readonly output: string;
	readonly preset?: string;
	readonly styleJson?: string;
	readonly overridesJson?: string;
	readonly selection?: string;
	readonly width?: number;
	readonly height?: number;
	readonly samples?: number;
	readonly rough?: boolean;
	readonly saveBlend?: boolean;
	readonly transparent?: boolean;
	readonly preserveView?: boolean;
	readonly colorFollow?: boolean;
	readonly animation?: "none" | "rock" | "360";
	readonly duration?: number;
	readonly fps?: number;
	readonly rockAngle?: number;
	readonly gif?: boolean;
	readonly warm?: boolean;
	readonly timeout?: number;
}

/** Options accepted by the `export` tool, mirroring `mol-blender export`. */
export interface ExportOptions {
	readonly input: string;
	readonly output: string;
	readonly selection?: string;
}

/** Options accepted by the `movie_export` tool, mirroring `mol-blender movie-export`. */
export interface MovieExportOptions {
	readonly archive: string;
	readonly output: string;
}

/** Raw result of one `mol-blender` CLI invocation. */
export interface CliResult {
	readonly command: readonly string[];
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
}

/** Builds CLI arguments for `mol-blender render`. */
export function buildRenderArgs(options: RenderOptions, defaultPreset: string): string[] {
	const args = ["render", options.input, "-o", options.output];

	const preset = options.preset ?? (options.styleJson ? undefined : defaultPreset || undefined);
	if (preset) args.push("--preset", preset);
	if (options.styleJson) args.push("--style-json", options.styleJson);
	if (options.overridesJson) args.push("--overrides-json", options.overridesJson);
	if (options.selection) args.push("--selection", options.selection);
	if (options.width !== undefined) args.push("--width", String(options.width));
	if (options.height !== undefined) args.push("--height", String(options.height));
	if (options.samples !== undefined) args.push("--samples", String(options.samples));

	if (options.rough === true) args.push("--rough");
	else if (options.rough === false) args.push("--no-rough");

	if (options.saveBlend === true) args.push("--save-blend");
	else if (options.saveBlend === false) args.push("--no-save-blend");

	if (options.transparent === true) args.push("--transparent");
	else if (options.transparent === false) args.push("--no-transparent");

	if (options.preserveView === true) args.push("--preserve-view");
	else if (options.preserveView === false) args.push("--no-preserve-view");

	if (options.colorFollow === true) args.push("--color-follow");
	else if (options.colorFollow === false) args.push("--no-color-follow");

	if (options.animation !== undefined) args.push("--animation", options.animation);
	if (options.duration !== undefined) args.push("--duration", String(options.duration));
	if (options.fps !== undefined) args.push("--fps", String(options.fps));
	if (options.rockAngle !== undefined) args.push("--rock-angle", String(options.rockAngle));

	if (options.gif === true) args.push("--gif");
	else if (options.gif === false) args.push("--no-gif");

	if (options.warm === true) args.push("--warm");
	if (options.timeout !== undefined) args.push("--timeout", String(options.timeout));

	return args;
}

/** Builds CLI arguments for `mol-blender export`. */
export function buildExportArgs(options: ExportOptions): string[] {
	const args = ["export", options.input, "-o", options.output];
	if (options.selection) args.push("--selection", options.selection);
	return args;
}

/** Builds CLI arguments for `mol-blender movie-export`. */
export function buildMovieExportArgs(options: MovieExportOptions): string[] {
	return ["movie-export", options.archive, "-o", options.output];
}

/**
 * Spawns `mol-blender` asynchronously without blocking the worker event loop.
 * Enforces a timeout and terminates the subprocess if the timeout fires or `signal` aborts.
 */
export async function runMolBlender(
	config: Pick<RunnerConfig, "cliPath" | "molBlenderHome" | "defaultTimeoutSeconds">,
	args: readonly string[],
	options?: { readonly timeoutSeconds?: number; readonly signal?: AbortSignal },
): Promise<CliResult> {
	const executable = config.cliPath.trim() || "mol-blender";
	const timeoutSeconds = options?.timeoutSeconds ?? config.defaultTimeoutSeconds;
	const env: NodeJS.ProcessEnv = { ...process.env };
	if (config.molBlenderHome.trim()) {
		env.MOL_BLENDER_HOME = config.molBlenderHome.trim();
	}

	return await new Promise<CliResult>((resolve, reject) => {
		const child = spawn(executable, args, {
			env,
			stdio: ["ignore", "pipe", "pipe"],
		});

		const stdoutChunks: Buffer[] = [];
		const stderrChunks: Buffer[] = [];
		let timedOut = false;
		let settled = false;

		const killChild = () => {
			if (!child.killed) {
				child.kill("SIGTERM");
				setTimeout(() => {
					if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
				}, 2000).unref();
			}
		};

		const timer = setTimeout(() => {
			timedOut = true;
			killChild();
		}, Math.max(1, timeoutSeconds) * 1000);
		timer.unref();

		const onAbort = () => {
			killChild();
		};
		options?.signal?.addEventListener("abort", onAbort, { once: true });

		const cleanup = () => {
			clearTimeout(timer);
			options?.signal?.removeEventListener("abort", onAbort);
		};

		child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
		child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

		child.on("error", (err) => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(
				new Error(
					`Failed to launch "${executable}": ${err.message}. ` +
						"Install mol-blender or update cliPath on the MolBlender renderer.",
				),
			);
		});

		child.on("close", (code) => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve({
				command: [executable, ...args],
				exitCode: code ?? (timedOut ? 124 : 1),
				stdout: Buffer.concat(stdoutChunks).toString("utf8").trim(),
				stderr: Buffer.concat(stderrChunks).toString("utf8").trim(),
				timedOut,
			});
		});
	});
}

/** Parses JSON output from `mol-blender` subcommands, returning `null` if stdout is not JSON. */
export function tryParseJson(text: string): unknown {
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
