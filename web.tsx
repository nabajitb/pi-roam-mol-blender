// Page facet: registers
// 1. MolBlender Settings view (`nabajitb.mol-blender.renderer`)
// 2. Interactive 3D File pane viewer (`fileViewer` for PDB/mmCIF/SDF/MOL2/etc.)
// 3. Live agent-controllable 3D Protein Scene view (`nabajitb.mol-blender.scene`)

import { Button, ControlAndLabel, Input, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { fileTypes } from "@earendil-works/pi-roam/v1/files";
import {
	AddIcon,
	ErrorLine,
	SettingsIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { fileViewer } from "@earendil-works/pi-roam/v1/web/files";
import { useEffect, useState } from "react";
import { RendererKind, RendererView, SceneKind, SceneView } from "./contract.ts";
import { STRUCTURE_EXTENSIONS, STRUCTURE_FILE_TYPES } from "./formats.ts";
import { messages } from "./messages.ts";
import { molBlenderPlugin } from "./plugin.ts";
import { ProteinViewer } from "./protein-viewer.tsx";
import { SceneScreen } from "./scene-view.tsx";

export default defineFacet((_host, self) => {
	fileTypes(self, STRUCTURE_FILE_TYPES);
	fileViewer(self, {
		viewer: molBlenderPlugin.id("molstar"),
		title: messages.message("viewerTitle"),
		extensions: STRUCTURE_EXTENSIONS,
		holds: "text",
		component: ProteinViewer,
	});
	thingPage(self, RendererKind, {
		title: messages.message("rendererTitle"),
		icon: SettingsIcon,
		configuration: true,
		views: [
			{
				id: RendererView,
				title: messages.message("rendererViewTitle"),
				area: "main",
				component: RendererSettingsScreen,
				read: ["cliPath", "molBlenderHome", "defaultPreset", "defaultTimeoutSeconds"],
			},
		],
	});
	thingPage(self, SceneKind, {
		title: messages.message("kindTitle"),
		icon: AddIcon,
		views: [
			{
				id: SceneView,
				title: messages.message("sceneView"),
				area: "main",
				component: SceneScreen,
				read: ["structure", "view"],
			},
		],
	});
	self.contribute(Translations, messages.translations);
});

/** Configuration screen for the seeded MolBlender renderer. */
function RendererSettingsScreen({
	held,
}: ThingViewProps<typeof RendererKind, ["cliPath", "molBlenderHome", "defaultPreset", "defaultTimeoutSeconds"]>) {
	const data = held.data;
	const edit = held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);

	const [cliPath, setCliPath] = useState(data.cliPath);
	const [molBlenderHome, setMolBlenderHome] = useState(data.molBlenderHome);
	const [defaultPreset, setDefaultPreset] = useState(data.defaultPreset);
	const [defaultTimeoutSeconds, setDefaultTimeoutSeconds] = useState(String(data.defaultTimeoutSeconds));
	const [savedNote, setSavedNote] = useState(false);

	useEffect(() => {
		setCliPath(data.cliPath);
		setMolBlenderHome(data.molBlenderHome);
		setDefaultPreset(data.defaultPreset);
		setDefaultTimeoutSeconds(String(data.defaultTimeoutSeconds));
	}, [data.cliPath, data.molBlenderHome, data.defaultPreset, data.defaultTimeoutSeconds]);

	const readOnly = edit === undefined;

	const handleSave = () => {
		if (!edit) return;
		setSavedNote(false);
		const parsedTimeout = Number.parseInt(defaultTimeoutSeconds, 10);
		void action
			.run((ctx) =>
				edit.configure(
					{
						cliPath: cliPath.trim() || "mol-blender",
						molBlenderHome: molBlenderHome.trim(),
						defaultPreset: defaultPreset.trim(),
						...(Number.isFinite(parsedTimeout) && parsedTimeout >= 10 && parsedTimeout <= 7200
							? { defaultTimeoutSeconds: parsedTimeout }
							: {}),
					},
					ctx,
				),
			)
			.then(() => setSavedNote(true));
	};

	return (
		<Stack gap="medium">
			<ControlAndLabel label={t("cliPathLabel")}>
				<Input
					value={cliPath}
					disabled={readOnly}
					placeholder="mol-blender or /path/to/.venv/bin/mol-blender"
					onChange={(event) => {
						setCliPath(event.currentTarget.value);
						setSavedNote(false);
					}}
				/>
			</ControlAndLabel>
			<ControlAndLabel label={t("molBlenderHomeLabel")}>
				<Input
					value={molBlenderHome}
					disabled={readOnly}
					placeholder="/path/to/mol_blender/.runtime"
					onChange={(event) => {
						setMolBlenderHome(event.currentTarget.value);
						setSavedNote(false);
					}}
				/>
			</ControlAndLabel>
			<ControlAndLabel label={t("defaultPresetLabel")}>
				<Input
					value={defaultPreset}
					disabled={readOnly}
					placeholder="preset_1_interface"
					onChange={(event) => {
						setDefaultPreset(event.currentTarget.value);
						setSavedNote(false);
					}}
				/>
			</ControlAndLabel>
			<ControlAndLabel label={t("defaultTimeoutLabel")}>
				<Input
					value={defaultTimeoutSeconds}
					disabled={readOnly}
					placeholder="600"
					onChange={(event) => {
						setDefaultTimeoutSeconds(event.currentTarget.value);
						setSavedNote(false);
					}}
				/>
			</ControlAndLabel>
			{edit !== undefined && (
				<Stack direction="row" gap="small">
					<Button pending={action.pending} onClick={handleSave}>
						{t("save")}
					</Button>
					{savedNote && !action.error && <Text>{t("saved")}</Text>}
				</Stack>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
