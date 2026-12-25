# Pi Roam MolBlender

An all-in-one [Pi Roam](https://pi.dev) structural biology plugin combining:

1. **[mol_blender](https://github.com/magnusbauer/mol_blender)** — render publication-grade protein, DNA, and RNA figures and animations locally using **Blender** and **Molecular Nodes**.
2. **Interactive 3D Protein & Molecular Viewer (Mol\*)** — click any `.pdb`, `.cif`, `.mmcif`, `.sdf`, `.mol2`, `.gro`, `.xyz`, `.pdbqt`, or `.pqr` file in Pi Roam's File pane to inspect it in 3D, plus live agent-controllable 3D Protein Scenes with pLDDT inspection, binding-interface detection, and BLOSUM62/Kabsch alignment.

## Features

### Local Blender Rendering (`nabajitb.mol-blender.renderer`)
- **Real structural geometry** via `mol-blender`, Blender 5.0.1, and Molecular Nodes 4.5.10.
- **17+ built-in presets** (pastel ribbons, frosted surfaces, cutaway pockets, vivid binding-site views, nucleic acid assemblies).
- **Still figures & animations**: transparent PNGs, editable `.blend` scenes, `rock` and `360` MP4/GIF animations, and `movie-export` re-encoding.
- **Settings UI**: configure `cliPath`, `MOL_BLENDER_HOME`, `defaultPreset`, and `defaultTimeoutSeconds` directly in **Settings -> MolBlender**.

### Interactive 3D Viewer & Protein Scenes (`nabajitb.mol-blender.scene`)
- **File pane 3D viewer**: open `.pdb`, `.cif`, `.mmcif`, `.sdf`, `.mol2`, etc. directly in Pi Roam with cartoon/ball-and-stick/spacefill styles, surface toggle, water toggle, outline, spin, and pLDDT coloring.
- **Agent-controllable 3D scenes**: load from local file, PDB ID, or UniProt/AlphaFold ID; inspect chains, ligands, and pLDDT; compute heavy-atom binding interfaces; highlight residues; pin 3D labels; and align structures with RMSD reporting.

## Install in Pi Roam

```sh
pi-roam plugin install github:nabajitb/pi-roam-mol-blender
```

## Prerequisites (for Blender rendering)

The interactive 3D Mol\* viewer works out of the box with no external setup. For local Blender rendering, install [mol_blender](https://github.com/magnusbauer/mol_blender) and its pinned Blender + Molecular Nodes runtime:

```sh
git clone https://github.com/magnusbauer/mol_blender.git
cd mol_blender
uv sync --locked
source .venv/bin/activate
mol-blender setup --install-runtime
mol-blender doctor
```

Then set **mol-blender CLI path** (and optional **MOL_BLENDER_HOME**) in Pi Roam under **Settings -> MolBlender** (for example, `<path-to-mol_blender>/.venv/bin/mol-blender` and `<path-to-mol_blender>/.runtime`).

## Optional: Live PyMOL Control (`co_pymol` MCP)

`pi-roam-mol-blender` handles Mol\* 3D viewing and file-based `.pdb`/`.cif`/`.pse` Blender renders on its own. If you also want Pi Roam to drive a live **PyMOL** session (and render the active PyMOL camera view in Blender), configure the `co_pymol` MCP server included in [mol_blender](https://github.com/magnusbauer/mol_blender):

1. Add `pymol` to `~/.config/pi/mcp.json`, pointing `command` to the Python environment where both `pymol` and `co_pymol` are installed:

```json
{
  "mcpServers": {
    "pymol": {
      "command": "/path/to/pymol-env/bin/python",
      "args": ["-m", "co_pymol", "proxy"]
    }
  }
}
```

2. Auto-start the `co_pymol` bridge when PyMOL launches by adding this line to `~/.pymolrc.py`:

```python
from co_pymol import __init_plugin__; __init_plugin__()
```

3. Restart Pi Roam and keep PyMOL open when using live PyMOL tools.

## Example Prompts to Try

- **Quick preview**: *"Download `1CRN.cif` from RCSB and render a rough preview with MolBlender using the `pastel` preset."*
- **Transparent slide figure**: *"Fetch `4HHB.cif` and render it with MolBlender using `frosted_blue`, transparent background, 2000x1500, 96 samples."*
- **Inspect + highlight binding pocket**: *"Create a 3D Protein Scene for PDB `1HSG`, find the binding interface between chain A and ligand `MK1` with `autoHighlight: true`, then render it with MolBlender using `northern_nights_cutaway`."*
- **DNA turntable animation**: *"Download `1BNA.cif` and render a 4-second `360` animation at 24 fps with `neon_duplex_hero` and `gif: true`."*
- **Editable Blender scene**: *"Render `1hsg.cif` with `dried_paint_green` and `saveBlend: true` so I can tweak lighting in desktop Blender."*
- **AlphaFold confidence check**: *"Create a Protein Scene for UniProt `P69905`, inspect its pLDDT bands and low-confidence regions, and highlight them in 3D."*

## Agent Tools

### MolBlender Renderer (`nabajitb__mol_blender__renderer__*`)
- `doctor` — Check local `mol-blender`, Blender, and Molecular Nodes runtime.
- `presets` — List all built-in and saved local presets.
- `render` — Render `.pdb`, `.cif`, `.mmcif`, `.pse`, or bundle `.json` to PNG, `.blend`, or `rock` / `360` MP4/GIF.
- `export` — Export a structure to a portable `StructureBundle` JSON.
- `movie-export` — Encode a saved frames archive as GIF or MP4.

### Interactive 3D Protein Scene (`nabajitb__mol_blender__scene__*`)
- `make`, `load`, `inspect`, `find-interface`, `set-view`, `highlight`, `clear-highlights`, `annotate`, `clear-annotations`, `align`.

> **Security note:** `.pse` PyMOL session files can execute Python code on load. Only render trusted local `.pse` files.

## Optional: Add to Your Pi Roam `SKILL.md`

Add this block to your global Pi Roam `SKILL.md` so your agent knows when to suggest MolBlender presets, animations, and 3D scene analysis automatically:

````markdown
---
name: mol-blender
description: Inspect protein, DNA, and RNA structures interactively in 3D (Mol*) and render publication-grade figures and animations locally with Blender and Molecular Nodes.
---

# MolBlender & 3D Protein Viewer

Use the `nabajitb.mol-blender` Pi Roam plugin for structural biology tasks.

- **Interactive 3D inspection & analysis** (`nabajitb__mol_blender__scene__*`):
  `make`, `load` (file, PDB ID, or UniProt/AlphaFold ID), `inspect` (chains, ligands, pLDDT), `find-interface` (heavy-atom contacts + `autoHighlight`), `set-view`, `highlight`, `annotate`, `align` (BLOSUM62 + Kabsch RMSD).
- **Publication renders & animations** (`nabajitb__mol_blender__renderer__*`):
  Look up the seeded renderer via `pi__things__workspace__things({ kind: "nabajitb__mol_blender__renderer" })`, then use `doctor`, `presets`, `render` (PNG, `.blend`, `rock`/`360` MP4/GIF), `export`, or `movie-export`. Always write to a new output path.
- **Live PyMOL (`co_pymol` MCP, optional)**:
  When `pymol` is configured in `~/.config/pi/mcp.json` and PyMOL is open, use the `pymol` MCP tools for live PyMOL commands, triage, or rendering the current PyMOL view with Blender.
- **Popular presets**: `pastel`, `dried_paint_green`, `frosted_blue`, `black_tubes`, `vivid_binding_site`, `northern_nights_cutaway`, `mint_sky_assembly`, `neon_duplex_hero`, `milky_green`, `cyan_candy_mesh`.
- When the user asks to visualize or render a structure without specifying a style, suggest 2-3 fitting presets (and offer a quick `rough: true` draft before a high-sample render or animation).
````

## Develop & Test

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

## Credits & License

Blender rendering wraps [mol_blender](https://github.com/magnusbauer/mol_blender) by Magnus Bauer. Interactive 3D visualization is powered by [Mol*](https://molstar.org/). Released under the [MIT License](LICENSE).
