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

Then set **mol-blender CLI path** (and optional **MOL_BLENDER_HOME**) in Pi Roam under **Settings -> MolBlender**.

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
