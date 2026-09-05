# Printer Extension Template

Starting point for a new "rapid printer extension" plugin — a plugin that
teaches kuziSlicer how to talk to one printer (or firmware family) over the
network: discover it, upload G-code, start/pause/resume/cancel a print, and
read live status.

## Rapid development steps

1. Copy this whole folder to `../your-printer-name/`.
2. In the copy, rename in **three** places: the folder itself, `name` in
   `manifest.json`, and `name`/`title`/`vendor`/`protocol`/`nozzleDiameters`/
   `capabilities` in `src/index.ts`'s `manifest` object (keep both in sync —
   `manifest.json` is what the app reads at load time; the `manifest` object
   in `index.ts` is what `npm test` in the testbench validates against).
3. Implement the methods in `src/index.ts` — delete `throw new Error('not
   implemented')` as you go. Only `discover`, `uploadFile`, `startPrint`,
   `getStatus` are required; the rest are optional (add to
   `manifest.capabilities` once implemented).
4. Keep the low-level wire protocol (sockets, HTTP calls, JSON envelopes) in
   its own file (e.g. `src/protocol.ts`) and have `index.ts` be a thin
   adapter onto the `PrinterExtensionPlugin` contract — see
   `../elegoo-centauri-carbon/src/sdcp.ts` + `src/index.ts` for the pattern.
5. Run `npm --prefix ../../testbench test` (see `../../testbench/TESTPLAN.md`)
   against your plugin before wiring it into the app.

## Contract

`src/printer-extension-contract.ts` is a vendored copy of the plugin
contract (not a shared package — every plugin ships its own copy so it stays
independently buildable). Don't edit it unless you're intentionally
proposing a contract change; if you do, bump
`PRINTER_EXTENSION_CONTRACT_VERSION` and update every other plugin's copy to
match.
