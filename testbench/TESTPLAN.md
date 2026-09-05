# Printer Extension Test Plan

How a new "rapid printer extension" plugin gets validated before it's trusted
to touch a real printer. Three tiers, each a superset of trust:

## Tier 1 — Manifest + wiring (automated, `run.mjs`, no network)

- `manifest.json` (loaded by the app) and the `manifest` object exported from
  `src/index.ts` (loaded by the test bench) must both pass
  `validatePrinterExtensionManifest` and agree on `name`.
- Every capability listed in `manifest.capabilities` must have a
  corresponding function exported from the plugin's default export
  (`discover` -> `discover()`, `upload` -> `uploadFile()`, `print` ->
  `startPrint()`, `pause`/`resume`/`cancel` -> matching methods, `status` ->
  `getStatus()`, `camera` -> `captureSnapshot()`).

## Tier 2 — Protocol behavior against mock servers (automated, `run.mjs`)

Exercises the plugin's actual network code against local mock servers
(`mocks/mockSdcpServer.mjs` for SDCP-based plugins) on high, non-privileged
ports — no real printer involved, safe to run anywhere, in CI.

Required coverage for any plugin claiming a capability:
- **discover**: resolves the device id from a correctly-shaped reply; does
  not throw on a bare timeout (resolves `found:false` at the
  `PrinterExtensionPlugin` layer).
- **upload**: a multi-chunk-sized payload round-trips and the returned
  remote filename matches what was sent.
- **print**: an accepted (Ack/status = success) response resolves; a
  *rejected* response (wrong file, busy, checksum failure, etc.) must
  produce a **rejected promise / `success:false` result with the decoded
  reason** — never silently succeed. This is a regression test: the original
  Elegoo client's first version logged "Print command acknowledged" for what
  was actually an Ack=2 rejection, because it treated "got a WebSocket
  response" as success instead of checking the response's own status code.
  Any new printer plugin must be tested against at least one real "rejected"
  response code from its protocol, not just the happy path.
  A second, harder-won lesson from the same command: don't assume a vendor
  protocol's "minimal" documented payload is the whole story. The Centauri
  Carbon's start-print command *looked* like it only needed `{Filename,
  StartLayer}` per community docs, and a mock test against that assumption
  passes fine -- but real firmware expected several more fields
  (`Calibration_switch`, `PrintPlatformType`, `Tlp_Switch`, `slot_map`) that
  the vendor's own official client always sends, and omitting them didn't
  just get politely rejected, it was suspected of crashing the printer's
  whole network stack on repeated live attempts. A mock server can only
  catch this if the test asserts on the *shape of what was sent*, not just
  whether the mock's canned response resolves -- when in doubt, find and
  read the vendor's own reference client instead of trusting a payload guess
  the mock will happily accept.
- **status**: a status payload from the mock server parses into the correct
  `PrinterStatusInfo` fields (state, temps, layer/progress).
- **pause/resume/cancel** (if claimed): each resolves on an accepted
  response.

Run: `node testbench/run.mjs [plugin-name]` (omit the name to run every
plugin with tests registered in `run.mjs`).

## Tier 3 — Live hardware (manual, opt-in, never part of `run.mjs`)

Only after Tiers 1-2 pass. Two separate scripts, escalating in risk:

- **`live-check.mjs <ip>`** — read-only: discovery + one status query. Safe
  to run any time; confirms the printer is actually reachable and its SDCP
  services are responding (this printer has previously gone silent on its
  network-control ports mid-session while still answering ping -- this
  script is the fast way to confirm that isn't happening before trying
  anything else).
- **`live-print.mjs <ip> <gcode-file>`** — the real thing: discover -> assert
  status is `idle` (refuses to proceed otherwise, so it can never interrupt
  an existing job) -> upload -> startPrint -> poll status a bounded number of
  times with a hard overall timeout, then exit and report. It does **not**
  loop indefinitely or retry a rejected/timed-out command automatically --
  a failure is reported and left for a human to look at, on the theory that
  automatic retries against a printer with known intermittent unresponsiveness
  are more likely to make things worse than better. Only ever run manually,
  once, with someone able to see the printer.
