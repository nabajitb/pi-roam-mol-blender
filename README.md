# Pi Roam MolBlender

A [Pi Roam](https://pi.dev) plugin that wraps [mol_blender](https://github.com/magnusbauer/mol_blender) so Pi Roam agents can render publication-grade protein, DNA, and RNA figures and animations locally using **Blender** and **Molecular Nodes**.

Everything stays anchored to your real structure files (`.pdb`, `.cif`, `.mmcif`, `.pse`, or exported `StructureBundle` `.json`) — no distorted AI-redrawn proteins. You pick the presets, colors, lighting, camera, or animation recipes, and Pi Roam runs `mol-blender` asynchronously on your host machine with timeout protection.

## Features

- **Real structural geometry** via `mol-blender`, Blender 5.0.1, and Molecular Nodes 4.5.10.
- **17+ built-in presets** (soft pastel ribbons, frosted surfaces, cutaway pockets, vivid binding-site views, and custom saved presets).
- **Still figures & animations**: transparent PNGs, editable `.blend` scenes, `rock` and `360` MP4/GIF animations, and `movie-export` re-encoding.
- **Native Pi Roam integration**:
  - Automatically seeds a single `MolBlender` configuration thing (`basicallynabbo.mol-blender.renderer`) in your Pi.
  - Exposes 5 typed agent tools behind Pi Roam code mode, gated by Pi Roam's `Render` (`use`) permission tick.
  - Runs `mol-blender` as an async child process with configurable timeouts so long Blender renders never block your session worker.

## Prerequisites

Install [mol_blender](https://github.com/magnusbauer/mol_blender) and its pinned Blender + Molecular Nodes runtime on the machine running Pi Roam:

```sh
git clone https://github.com/magnusbauer/mol_blender.git
cd mol_blender
uv sync --locked
source .venv/bin/activate
mol-blender setup --install-runtime
mol-blender doctor
```

If you keep Blender inside a local checkout (`export MOL_BLENDER_HOME="$PWD/.runtime"`), note both the path to `.venv/bin/mol-blender` and `.runtime` — you can configure them on the seeded `MolBlender` renderer thing in Pi Roam.

## Install in Pi Roam

Install directly from GitHub:

```sh
pi-roam plugin install github:basicallynabbo/pi-roam-mol-blender
```

Or install from a local clone:

```sh
git clone https://github.com/basicallynabbo/pi-roam-mol-blender.git
pi-roam plugin install ./pi-roam-mol-blender
```

## Configure

When the plugin loads, Pi Roam automatically creates one `MolBlender` renderer (`basicallynabbo.mol-blender.renderer`). Editors can configure:

| Field | Default | Description |
| --- | --- | --- |
| `cliPath` | `"mol-blender"` | Command name or absolute path to `.venv/bin/mol-blender` |
| `molBlenderHome` | `""` | Optional `MOL_BLENDER_HOME` directory override |
| `defaultPreset` | `""` | Optional preset applied when a render omits `preset` and `styleJson` |
| `defaultTimeoutSeconds` | `600` | Default subprocess timeout in seconds (`10`–`7200`) |

## Agent Tools

All tools are exposed under `basicallynabbo__mol_blender__renderer__*`:

- **`doctor`** — Read-only check of your local `mol-blender`, Blender, and Molecular Nodes runtime.
- **`presets`** — Lists all built-in and saved local presets (IDs, aliases, descriptions, and representations) without launching Blender.
- **`render`** — Renders a trusted local `.pdb`, `.cif`, `.mmcif`, `.pse`, or bundle `.json` to PNG, optional `.blend`, and optional `rock` / `360` MP4 or GIF animation.
- **`export`** — Exports a trusted local `.pse`, `.cif`, or `.pdb` to a portable `StructureBundle` JSON.
- **`movie_export`** — Encodes a saved frames archive to GIF or MP4 without re-rendering.

### Example (Pi Roam code mode)

```js
const { things } = await tools.pi__things__workspace__things({
  kind: "basicallynabbo__mol_blender__renderer",
});
const renderer = things[0].id;

// Check local runtime
await tools.basicallynabbo__mol_blender__renderer__doctor({ renderer });

// List available presets
const { presets } = await tools.basicallynabbo__mol_blender__renderer__presets({ renderer });

// Render a structure
await tools.basicallynabbo__mol_blender__renderer__render({
  renderer,
  input: "examples/1sps.cif",
  output: "renders/1sps.png",
  preset: "dried_paint_green",
  transparent: true,
  saveBlend: true,
});
```

> **Security note:** `.pse` PyMOL session files can execute Python code on load. Only render trusted local `.pse` files.

## Develop & Test

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

## Credits & License

Built on top of [mol_blender](https://github.com/magnusbauer/mol_blender) by Magnus Bauer. Released under the [MIT License](LICENSE).
