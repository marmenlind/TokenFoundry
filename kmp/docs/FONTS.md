# Bundled fonts

Roboto comes from the same installed Forge font asset used by the original frontend.
Noto Sans Mono is bundled as a subset variable font (`wght` 400–700) so token paths, values, URLs, and raw JSON remain crisp and monospaced in both Desktop and Wasm renderers.

- [Noto Sans Mono source](https://github.com/google/fonts/tree/main/ofl/notosansmono)
- Font binaries (`roboto_regular.ttf`, `roboto_medium.ttf`, `noto_sans_mono.ttf`) and Open Font License files (`NotoSansMono-OFL.txt`, etc.) live in `kmp/app/src/commonMain/composeResources/font`.
