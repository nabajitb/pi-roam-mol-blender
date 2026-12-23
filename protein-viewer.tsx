// Interactive 3D protein & molecular structure viewer for Pi Roam's File pane.

import { type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { FileViewerProps, ViewedFile } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { inspectStructureText, molstarFormatFor, type StructureSummary } from "./formats.ts";
import { messages } from "./messages.ts";
import {
	type ColorMode,
	createMolstarEngine,
	type MolstarEngine,
	type MolstarEngineFactory,
	type StyleMode,
} from "./molstar-engine.ts";
import styles from "./protein-viewer.module.css";

/** Reads a structure file as UTF-8 text, falling back to its download URL when past `FILES_TEXT_MAX`. */
async function readStructureText(file: ViewedFile, ctx: Context): Promise<string> {
	const direct = await file.text(ctx);
	if (direct !== undefined) return direct;
	const url = await file.url("once", ctx);
	const response = await fetch(url, { signal: ctx.abortSignal });
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return await response.text();
}

export type ProteinViewerComponentProps = FileViewerProps & {
	/** Optional engine factory override for tests. */
	readonly engineFactory?: MolstarEngineFactory;
};

/** Renders a molecular structure file in 3D using headless Mol* and a compact native toolbar. */
export function ProteinViewer({ file, onStatus, engineFactory = createMolstarEngine }: ProteinViewerComponentProps) {
	const { t } = useMessages(messages);
	const action = useAction();

	const containerRef = useRef<HTMLDivElement | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const engineRef = useRef<MolstarEngine | null>(null);
	const needsPostRevealResetRef = useRef(false);

	const [summary, setSummary] = useState<StructureSummary | undefined>();
	const [colorMode, setColorMode] = useState<ColorMode>("chain-id");
	const [styleMode, setStyleMode] = useState<StyleMode>("cartoon");
	const [surface, setSurface] = useState(false);
	const [waterVisible, setWaterVisible] = useState(true);
	const [outline, setOutline] = useState(false);
	const [spin, setSpin] = useState(false);

	const runAction = useEffectEvent(action.overlap);
	const reportStatus = useEffectEvent(onStatus);
	const getText = useEffectEvent(t);
	const makeEngine = useEffectEvent(engineFactory);

	// Mount Mol* once per viewer instance and tear down its WebGL context on unmount.
	useEffect(() => {
		const aborted = new AbortController();
		const format = molstarFormatFor(file.name);
		if (!format) {
			reportStatus({ kind: "failed", text: getText("unsupportedFormat") });
			return () => aborted.abort();
		}

		reportStatus({ kind: "loading" });

		void runAction(async (ctx) => {
			const scoped = withAbortSignal(aborted.signal, ctx);
			const text = await readStructureText(file, scoped);
			if (aborted.signal.aborted) return;

			if (!text.trim()) {
				reportStatus({ kind: "failed", text: getText("emptyFile") });
				return;
			}

			const info = inspectStructureText(text, format);
			setSummary(info);
			const initialColor: ColorMode = info.looksLikePlddt ? "uncertainty" : "chain-id";
			setColorMode(initialColor);
			setStyleMode("cartoon");
			setSurface(false);
			setWaterVisible(true);
			setOutline(false);
			setSpin(false);

			let engine = engineRef.current;
			if (!engine) {
				const canvas = canvasRef.current;
				const container = containerRef.current;
				if (!canvas || !container) return;
				engine = await makeEngine(canvas, container);
				if (aborted.signal.aborted) {
					engine.dispose();
					return;
				}
				engineRef.current = engine;
			}

			await engine.loadStructure(text, format, file.name);
			if (aborted.signal.aborted) return;

			if (info.looksLikePlddt) {
				await engine.setColorMode("uncertainty");
			}
			if (aborted.signal.aborted) return;

			needsPostRevealResetRef.current = true;
			reportStatus({ kind: "shown" });

			// Pi Roam keeps the viewer wrapper `hidden` while loading; once `shown` unhides it,
			// resize the WebGL canvas and re-frame the camera on the next animation frame.
			if (typeof requestAnimationFrame === "function") {
				requestAnimationFrame(() => {
					if (aborted.signal.aborted) return;
					const current = engineRef.current;
					const el = containerRef.current;
					if (!current || !el) return;
					if (el.clientWidth > 0 && el.clientHeight > 0) {
						current.resize();
						if (needsPostRevealResetRef.current) {
							needsPostRevealResetRef.current = false;
							current.resetCamera();
						}
					}
				});
			}
		}).then((result) => {
			if (aborted.signal.aborted) return;
			if (result.kind === "failed") {
				const text = result.error.includes("webgl")
					? getText("webglUnavailable")
					: `${getText("loadFailed")} (${result.error})`;
				reportStatus({ kind: "failed", text });
			}
		});

		return () => {
			aborted.abort();
		};
	}, [file]);

	// Keep WebGL viewport in sync with File pane resizes, and dispose engine on unmount.
	useEffect(() => {
		const container = containerRef.current;
		let rafId = 0;
		const observer =
			typeof ResizeObserver !== "undefined" && container
				? new ResizeObserver(() => {
						if (rafId) cancelAnimationFrame(rafId);
						const run = () => {
							rafId = 0;
							const current = engineRef.current;
							if (!current || !container) return;
							if (container.clientWidth === 0 || container.clientHeight === 0) return;
							current.resize();
							if (needsPostRevealResetRef.current) {
								needsPostRevealResetRef.current = false;
								current.resetCamera();
							}
						};
						if (typeof requestAnimationFrame === "function") {
							rafId = requestAnimationFrame(run);
						} else {
							run();
						}
					})
				: undefined;
		if (observer && container) observer.observe(container);
		return () => {
			if (rafId) cancelAnimationFrame(rafId);
			observer?.disconnect();
			engineRef.current?.dispose();
			engineRef.current = null;
		};
	}, []);

	const handleColorChange = (next: ColorMode) => {
		setColorMode(next);
		void engineRef.current?.setColorMode(next);
	};

	const handleStyleChange = (next: StyleMode) => {
		setStyleMode(next);
		void engineRef.current?.setStyleMode(next, surface, colorMode);
	};

	const handleToggleSurface = () => {
		const next = !surface;
		setSurface(next);
		void engineRef.current?.setStyleMode(styleMode, next, colorMode);
	};

	const handleToggleWater = () => {
		const next = !waterVisible;
		setWaterVisible(next);
		engineRef.current?.setWaterVisible(next);
	};

	const handleToggleOutline = () => {
		const next = !outline;
		setOutline(next);
		engineRef.current?.setOutline(next);
	};

	const handleToggleSpin = () => {
		const next = !spin;
		setSpin(next);
		engineRef.current?.setSpin(next);
	};

	const handleReset = () => {
		engineRef.current?.resetCamera();
	};

	return (
		<div className={styles.root} data-protein-viewer="">
			<div className={styles.toolbar}>
				<label className={styles.group}>
					<span className={styles.label}>{t("colorLabel")}</span>
					<select
						aria-label={t("colorLabel")}
						className={styles.select}
						data-protein-color=""
						value={colorMode}
						onChange={(e) => handleColorChange(e.target.value as ColorMode)}
					>
						<option value="chain-id">{t("colorChain")}</option>
						<option value="element-symbol">{t("colorElement")}</option>
						<option value="residue-name">{t("colorResidue")}</option>
						<option value="secondary-structure">{t("colorSecondary")}</option>
						<option value="sequence-id">{t("colorRainbow")}</option>
						<option value="uncertainty">{t("colorPlddt")}</option>
					</select>
				</label>

				<label className={styles.group}>
					<span className={styles.label}>{t("styleLabel")}</span>
					<select
						aria-label={t("styleLabel")}
						className={styles.select}
						data-protein-style=""
						value={styleMode}
						onChange={(e) => handleStyleChange(e.target.value as StyleMode)}
					>
						<option value="cartoon">{t("styleCartoon")}</option>
						<option value="ball-and-stick">{t("styleBallAndStick")}</option>
						<option value="spacefill">{t("styleSpacefill")}</option>
					</select>
				</label>

				<button
					type="button"
					className={`${styles.button} ${surface ? styles.buttonActive : ""}`}
					aria-pressed={surface}
					onClick={handleToggleSurface}
				>
					{t("surface")}
				</button>

				{summary?.hasWater && (
					<button
						type="button"
						className={`${styles.button} ${waterVisible ? styles.buttonActive : ""}`}
						aria-pressed={waterVisible}
						onClick={handleToggleWater}
					>
						{t("water")}
					</button>
				)}

				<button
					type="button"
					className={`${styles.button} ${outline ? styles.buttonActive : ""}`}
					aria-pressed={outline}
					onClick={handleToggleOutline}
				>
					{t("outline")}
				</button>

				<button
					type="button"
					className={`${styles.button} ${spin ? styles.buttonActive : ""}`}
					aria-pressed={spin}
					onClick={handleToggleSpin}
				>
					{t("spin")}
				</button>

				<button type="button" className={styles.button} onClick={handleReset}>
					{t("resetCamera")}
				</button>

				{summary && (
					<span className={styles.meta} data-protein-meta="">
						{summary.format.toUpperCase()}
						{summary.chains.length > 0 ? ` · ${summary.chains.length} ch` : ""}
						{summary.residueCount > 0 ? ` · ${summary.residueCount} res` : ""}
						{summary.atomCount > 0 ? ` · ${summary.atomCount} atoms` : ""}
					</span>
				)}
			</div>

			<div ref={containerRef} className={styles.viewport}>
				<canvas ref={canvasRef} className={styles.canvas} />
				{colorMode === "uncertainty" && (
					<div className={styles.legend} data-protein-plddt-legend="">
						<span className={styles.swatch}>
							<span className={`${styles.dot} ${styles.dotVeryHigh}`} />
							{t("plddtVeryHigh")}
						</span>
						<span className={styles.swatch}>
							<span className={`${styles.dot} ${styles.dotConfident}`} />
							{t("plddtConfident")}
						</span>
						<span className={styles.swatch}>
							<span className={`${styles.dot} ${styles.dotLow}`} />
							{t("plddtLow")}
						</span>
						<span className={styles.swatch}>
							<span className={`${styles.dot} ${styles.dotVeryLow}`} />
							{t("plddtVeryLow")}
						</span>
					</div>
				)}
			</div>
		</div>
	);
}
