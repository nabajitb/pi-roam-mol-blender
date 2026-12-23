// The MolBlender renderer kind (`nabajitb.mol-blender.renderer`): a single seeded
// configuration thing per Pi holding the local `mol-blender` CLI path, optional `MOL_BLENDER_HOME`,
// default preset, and timeout. Data only: every facet imports it.

import { editor, type IdOf, int, method, obj, opt, participant, str } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { molBlenderPlugin } from "./plugin.ts";

/** The renderer's configuration view (`nabajitb.mol-blender.renderer`). */
export const RendererView = molBlenderPlugin.view("renderer");

/** Configuration fields editable on the seeded MolBlender renderer. */
export const RendererConfigInput = obj({
	cliPath: opt(str({ min: 1, max: 500 })),
	molBlenderHome: opt(str({ max: 500 })),
	defaultPreset: opt(str({ max: 120 })),
	defaultTimeoutSeconds: opt(int({ min: 10, max: 7200 })),
});

/** The local MolBlender renderer: one in Pi, seeded when the kind registers. */
export const RendererKind = molBlenderPlugin.thing("renderer", {
	version: 1,
	state: {
		cliPath: str(),
		molBlenderHome: str(),
		defaultPreset: str(),
		defaultTimeoutSeconds: int(),
	},
	methods: {
		/** Updates local `mol-blender` CLI path, runtime home, default preset, or timeout. */
		configure: method(RendererConfigInput),
	},
	ticks: {
		use: {
			label: messages.message("tickUse"),
			gives: ["cliPath", "molBlenderHome", "defaultPreset", "defaultTimeoutSeconds"],
			atLeast: participant,
		},
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["use", "configure"],
			atLeast: editor,
		},
	},
	seed: { name: "MolBlender", input: {} },
});

/** Identifier for a MolBlender renderer thing. */
export type RendererId = IdOf<typeof RendererKind>;
export const RendererId = str<RendererId>();
