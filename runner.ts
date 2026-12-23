// Async subprocess runner, path resolution, and CLI argument builders for `mol-blender`.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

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
	readonly cwd?: string;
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
	readonly cwd?: string;
	readonly selection?: string;
}

/** Options accepted by the `movie_export` tool, mirroring `mol-blender movie-export`. */
export interface MovieExportOptions {
	readonly archive: string;
	readonly output: string;
	readonly cwd?: string;
}

/** Raw result of one `mol-blender` CLI invocation. */
export interface CliResult {
	readonly command: readonly string[];
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
	readonly timedOut: boolean;
}

/** Expands a leading `~` and resolves relative paths against `cwd` (or `process.cwd()`). */
export function resolvePath(filePath: string, cwd?: string): string {
	const trimmed = filePath.trim();
	const expanded =
		trimmed === "~"
			? homedir()
			: trimmed.startsWith("~/") || trimmed.startsWith("~\\")
				? join(homedir(), trimmed.slice(2))
				: trimmed;
	if (isAbsolute(expanded)) return expanded;
	const base = cwd?.trim() ? resolvePath(cwd) : process.cwd();
	return resolve(base, expanded);
}

/** Ensures the parent directory of an output path exists. */
export function ensureParentDir(outputPath: string): void {
	const dir = dirname(outputPath);
	if (dir && !existsSync(dir)) {
		mkdirSync(dir, { recursive: true });
	}
}

/** Returns a clear error string if `inputPath` does not exist, or `null` when present. */
export function checkInputExists(inputPath: string, cwd?: string): string | null {
	if (existsSync(inputPath)) return null;
	const where = cwd ? ` (working directory: ${cwd})` : "";
	return `Input file not found: ${inputPath}${where}. Pass an absolute path or set cwd to the folder containing the structure file.`;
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
	options?: { readonly cwd?: string; readonly timeoutSeconds?: number; readonly signal?: AbortSignal },
): Promise<CliResult> {
	const rawExe = config.cliPath.trim() || "mol-blender";
	const executable = rawExe.startsWith("~") ? resolvePath(rawExe) : rawExe;
	const timeoutSeconds = options?.timeoutSeconds ?? config.defaultTimeoutSeconds;
	const env: NodeJS.ProcessEnv = { ...process.env };
	if (config.molBlenderHome.trim()) {
		env.MOL_BLENDER_HOME = resolvePath(config.molBlenderHome);
	}
	const cwd = options?.cwd && existsSync(options.cwd) ? options.cwd : undefined;

	return await new Promise<CliResult>((resolvePromise, reject) => {
		const child = spawn(executable, args, {
			cwd,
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
			resolvePromise({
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
