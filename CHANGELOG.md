## [0.2.0]

### Added

- Integrated the interactive Mol* 3D Protein & Molecular Structure Viewer (`fileViewer` for `.pdb`, `.cif`, `.mmcif`, `.pdbqt`, `.pqr`, `.gro`, `.xyz`, `.mol`, `.mol2`, `.sdf`).
- Added live agent-controllable 3D Protein Scenes (`nabajitb.mol-blender.scene`) with `make`, `load`, `inspect`, `find-interface`, `set-view`, `highlight`, `clear-highlights`, `annotate`, `clear-annotations`, and `align` tools.
- Added Settings UI (`web.tsx`) for configuring `mol-blender` CLI path, `MOL_BLENDER_HOME`, default preset, and timeout.
- Fixed File pane full-height layout and hidden-mount WebGL resize in WKWebView.

## [0.1.0]

### Added

- First version of the Pi Roam MolBlender plugin.
- Seeded `nabajitb.mol-blender.renderer` configuration kind with customizable CLI path, `MOL_BLENDER_HOME`, default preset, and timeout.
- Agent tools wrapping `mol-blender`: `doctor`, `presets`, `render`, `export`, and `movie-export`.
