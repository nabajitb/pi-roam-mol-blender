// The plugin's user-facing strings.

import { molBlenderPlugin } from "./plugin.ts";

export const messages = molBlenderPlugin.messages({
	en: {
		kindTitle: "MolBlender",
		viewTitle: "Settings",
		tickUse: "Render",
		tickEdit: "Configure",
		cliPathLabel: "mol-blender CLI path",
		molBlenderHomeLabel: "MOL_BLENDER_HOME (optional)",
		defaultPresetLabel: "Default preset (optional)",
		defaultTimeoutLabel: "Default timeout (seconds)",
		save: "Save",
		saved: "Saved.",
	},
});
