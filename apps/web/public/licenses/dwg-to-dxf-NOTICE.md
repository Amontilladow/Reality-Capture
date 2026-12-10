# Licensing of dwg-to-dxf

The repository root `LICENSE` is the verbatim Mozilla Public License 2.0, which
is the licence the project as a whole is distributed under — the WASM binary is
a covered work of acadrust, so the licence cannot be narrowed to the Rust tree
alone. The per-directory split, however, is narrower than that, and this file is
where that detail lives. A licence detector reading the root file only sees
MPL-2.0; a human reading this file sees the full picture.

## Rust / WASM — Mozilla Public License 2.0

`wasm/` (the crate, and the `dwg_to_dxf_bg.wasm` binary produced from it) is a
covered work of [acadrust](https://github.com/hakanaktt/acadrust), which is
**MPL-2.0**, not MIT as the original dwgdxf README stated.

    Full text: LICENSES/MPL-2.0.txt
    Attribution for ported code and format specifications:
               LICENSES/THIRD_PARTY_NOTICES.md

MPL-2.0 §3.2/§3.3 obligations are met by this package: the Source Code Form of
every MPL-covered file is included (`wasm/Cargo.toml`, `wasm/Cargo.lock`,
`wasm/src/lib.rs`), and modifications are documented in README.md.

## TypeScript / JavaScript glue — MIT

`src/*.ts` derives from dwgdxf, © 2025 Jorge Soares, used under its original
MIT licence.

    Full text: LICENSES/MIT.txt

Because MIT is permissive, the glue stays usable under MIT as well; distributing
the combined work under MPL-2.0 does not revoke that.

## Trademark notice

DWG and DXF are trademarks or registered trademarks of Autodesk, Inc. This
software is not affiliated with, sponsored, or endorsed by Autodesk, Inc. The
DWG format is read by acadrust, an independent open-source implementation; no
Autodesk proprietary code or SDK is used. (The same notice appears in
LICENSES/MIT.txt, where it describes acadrust as MIT-licensed — that statement
is incorrect and is corrected above.)
