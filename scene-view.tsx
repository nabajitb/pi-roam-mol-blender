// Live reactive 3D view for `nabbo.protein.scene` things: mirrors server/agent state in real time
// (highlights, 3D annotations, color mode, style, camera focus) while letting the user also tweak controls.

import { type ThingViewProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { SceneKind } from "./contract.ts";
import { inspectStructureText, type StructureSummary } from "./formats.ts";
import { messages } from "./messages.ts";
import {
	type ColorMode,
	createMolstarEngine,
	type MolstarEngine,
	type MolstarEngineFactory,
	type StyleMode,
} from "./molstar-engine.ts";
import styles from "./protein-viewer.module.css";

export type SceneScreenProps = ThingViewProps<typeof SceneKind, ["structure", "view"]> & {
	readonly engineFactory?: MolstarEngineFactory;
};

/** Interactive 3D protein scene driven by both the user and Pi Roam's agent tools. */
export function SceneScreen({ held, engineFactory = createMolstarEngine }: SceneScreenProps) {
	const { structure, view } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);

	const containerRef = useRef<HTMLDivElement | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const engineRef = useRef<MolstarEngine | null>(null);
	const loadedKeyRef = useRef<string>("");
	const [engineReady, setEngineReady] = useState(0);
	const [error, setError] = useState<string | undefined>();

	const makeEngine = useEffectEvent(engineFactory);
	const getText = useEffectEvent(t);

	const summary: StructureSummary | undefined = structure.text.trim()
		? inspectStructureText(structure.text, structure.format)
		: undefined;

	// Load structure whenever `structure.text` or `structure.format` changes.
	useEffect(() => {
		const aborted = new AbortController();
		if (!structure.text.trim()) {
			loadedKeyRef.current = "";
			setError(undefined);
			return () => aborted.abort();
		}

		const key = `${structure.format}:${structure.label}:${structure.text.length}:${structure.text.slice(0, 64)}`;
		if (loadedKeyRef.current === key && engineRef.current) {
			return () => aborted.abort();
		}

		void (async () => {
			try {
				setError(undefined);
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
				await engine.loadStructure(structure.text, structure.format, structure.label || "structure");
				if (aborted.signal.aborted) return;
				loadedKeyRef.current = key;
				setEngineReady((n) => n + 1);
			} catch (err) {
				if (aborted.signal.aborted) return;
				const msg = err instanceof Error ? err.message : String(err);
				setError(msg.includes("webgl") ? getText("webglUnavailable") : `${getText("loadFailed")} (${msg})`);
			}
		})();

		return () => aborted.abort();
	}, [structure.text, structure.format, structure.label]);

	// Sync representation & color mode when style, surface, or color changes.
	useEffect(() => {
		const engine = engineRef.current;
		if (!engine || engineReady === 0) return;
		void engine.setStyleMode(view.styleMode, view.surface, view.colorMode);
	}, [engineReady, view.styleMode, view.surface, view.colorMode]);

	// Sync lightweight canvas/visibility toggles without rebuilding representations.
	useEffect(() => {
		const engine = engineRef.current;
		if (!engine || engineReady === 0) return;
		engine.setWaterVisible(view.waterVisible);
		engine.setOutline(view.outline);
		engine.setSpin(view.spin);
	}, [engineReady, view.waterVisible, view.outline, view.spin]);

	// Sync highlights and annotations.
	useEffect(() => {
		const engine = engineRef.current;
		if (!engine || engineReady === 0) return;
		let cancelled = false;
		void (async () => {
			await engine.setHighlights(view.highlights);
			if (cancelled) return;
			await engine.setAnnotations(view.annotations);
		})();
		return () => {
			cancelled = true;
		};
	}, [engineReady, view.highlights, view.annotations]);

	// Focus camera only when `view.focus` itself changes (not when adding labels or toggling spin).
	useEffect(() => {
		const engine = engineRef.current;
		if (!engine || engineReady === 0 || !view.focus) return;
		engine.focusResidues(view.focus);
	}, [engineReady, view.focus]);

	// Resize observer & clean WebGL disposal on unmount.
	useEffect(() => {
		const container = containerRef.current;
		const observer =
			typeof ResizeObserver !== "undefined" && container
				? new ResizeObserver(() => engineRef.current?.resize())
				: undefined;
		if (observer && container) observer.observe(container);
		return () => {
			observer?.disconnect();
			engineRef.current?.dispose();
			engineRef.current = null;
			loadedKeyRef.current = "";
		};
	}, []);

	const updateView = (patch: Parameters<NonNullable<typeof write>["setView"]>[0]) => {
		if (!write) return;
		void action.run((ctx) => write.setView(patch, ctx));
	};

	const clearAllMarks = () => {
		if (!write) return;
		void action.run(async (ctx) => {
			await write.clearHighlights({}, ctx);
			await write.clearAnnotations({}, ctx);
		});
	};

	return (
		<div className={styles.root} data-protein-scene="">
			<div className={styles.toolbar}>
				<label className={styles.group}>
					<span className={styles.label}>{t("colorLabel")}</span>
					<select
						aria-label={t("colorLabel")}
						className={styles.select}
						data-scene-color=""
						disabled={write === undefined}
						value={view.colorMode}
						onChange={(e) => updateView({ colorMode: e.target.value as ColorMode })}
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
						data-scene-style=""
						disabled={write === undefined}
						value={view.styleMode}
						onChange={(e) => updateView({ styleMode: e.target.value as StyleMode })}
					>
						<option value="cartoon">{t("styleCartoon")}</option>
						<option value="ball-and-stick">{t("styleBallAndStick")}</option>
						<option value="spacefill">{t("styleSpacefill")}</option>
					</select>
				</label>

				<button
					type="button"
					className={`${styles.button} ${view.surface ? styles.buttonActive : ""}`}
					aria-pressed={view.surface}
					disabled={write === undefined}
					onClick={() => updateView({ surface: !view.surface })}
				>
					{t("surface")}
				</button>

				{summary?.hasWater && (
					<button
						type="button"
						className={`${styles.button} ${view.waterVisible ? styles.buttonActive : ""}`}
						aria-pressed={view.waterVisible}
						disabled={write === undefined}
						onClick={() => updateView({ waterVisible: !view.waterVisible })}
					>
						{t("water")}
					</button>
				)}

				<button
					type="button"
					className={`${styles.button} ${view.outline ? styles.buttonActive : ""}`}
					aria-pressed={view.outline}
					disabled={write === undefined}
					onClick={() => updateView({ outline: !view.outline })}
				>
					{t("outline")}
				</button>

				<button
					type="button"
					className={`${styles.button} ${view.spin ? styles.buttonActive : ""}`}
					aria-pressed={view.spin}
					disabled={write === undefined}
					onClick={() => updateView({ spin: !view.spin })}
				>
					{t("spin")}
				</button>

				<button type="button" className={styles.button} onClick={() => engineRef.current?.resetCamera()}>
					{t("resetCamera")}
				</button>

				{write !== undefined && (view.highlights.length > 0 || view.annotations.length > 0) && (
					<button type="button" className={styles.button} onClick={clearAllMarks}>
						{t("clearMarks")}
					</button>
				)}

				{summary && (
					<span className={styles.meta} data-scene-meta="">
						{structure.label ? `${structure.label} · ` : ""}
						{summary.format.toUpperCase()}
						{summary.chains.length > 0 ? ` · ${summary.chains.length} ch` : ""}
						{summary.residueCount > 0 ? ` · ${summary.residueCount} res` : ""}
					</span>
				)}
			</div>

			<div ref={containerRef} className={styles.viewport}>
				<canvas ref={canvasRef} className={styles.canvas} />

				{!structure.text.trim() && !error && (
					<div className={styles.emptyState} data-scene-empty="">
						{t("noStructureYet")}
					</div>
				)}

				{error && (
					<div className={styles.emptyState} data-scene-error="">
						{error}
					</div>
				)}

				{view.colorMode === "uncertainty" && structure.text.trim() && (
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

			{(view.highlights.length > 0 || view.annotations.length > 0) && (
				<div className={styles.marksBar} data-scene-marks="">
					{view.highlights.map((h) => (
						<button
							key={h.id}
							type="button"
							className={styles.markChip}
							onClick={() => engineRef.current?.focusResidues({ chain: h.chain, residues: h.residues })}
						>
							<span className={styles.dot} style={{ background: h.color }} />
							<span>{h.label || `${h.chain}:${h.residues.join(",")}`}</span>
						</button>
					))}
					{view.annotations.map((a) => (
						<button
							key={a.id}
							type="button"
							className={styles.markChip}
							onClick={() => engineRef.current?.focusResidues({ chain: a.chain, residues: [a.resSeq] })}
						>
							<span>
								{a.chain}:{a.resSeq} · {a.label}
							</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
}
