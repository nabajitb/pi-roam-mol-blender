// The MolBlender renderer on the server: persists CLI configuration for the seeded renderer thing.

import { defineFacet, int, str } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { RendererKind } from "./contract.ts";
import { molBlenderPlugin } from "./plugin.ts";

/** Path or command name of the `mol-blender` CLI executable. */
const CliPath = molBlenderPlugin.thingValue(RendererKind, "cli-path", {
	version: 1,
	schema: str(),
	empty: "mol-blender",
});

/** Optional `MOL_BLENDER_HOME` directory override. */
const MolBlenderHome = molBlenderPlugin.thingValue(RendererKind, "mol-blender-home", {
	version: 1,
	schema: str(),
	empty: "",
});

/** Optional default preset applied when a render call omits `preset` and `styleJson`. */
const DefaultPreset = molBlenderPlugin.thingValue(RendererKind, "default-preset", {
	version: 1,
	schema: str(),
	empty: "",
});

/** Default render timeout in seconds. */
const DefaultTimeoutSeconds = molBlenderPlugin.thingValue(RendererKind, "default-timeout-seconds", {
	version: 1,
	schema: int(),
	empty: 600,
});

export default defineFacet((host) => {
	thingServer(host, RendererKind, {
		values: [CliPath, MolBlenderHome, DefaultPreset, DefaultTimeoutSeconds],
		implement: ({ thing, self }) => {
			const cliPath = CliPath.at(self, thing);
			const molBlenderHome = MolBlenderHome.at(self, thing);
			const defaultPreset = DefaultPreset.at(self, thing);
			const defaultTimeoutSeconds = DefaultTimeoutSeconds.at(self, thing);
			return {
				cliPath: () => cliPath.value,
				molBlenderHome: () => molBlenderHome.value,
				defaultPreset: () => defaultPreset.value,
				defaultTimeoutSeconds: () => defaultTimeoutSeconds.value,
				configure: async (input, ctx) => {
					if (input.cliPath !== undefined) await cliPath.update(() => input.cliPath!, ctx);
					if (input.molBlenderHome !== undefined) await molBlenderHome.update(() => input.molBlenderHome!, ctx);
					if (input.defaultPreset !== undefined) await defaultPreset.update(() => input.defaultPreset!, ctx);
					if (input.defaultTimeoutSeconds !== undefined) {
						await defaultTimeoutSeconds.update(() => input.defaultTimeoutSeconds!, ctx);
					}
					return null;
				},
			};
		},
	});
});
