# Polaris desktop

**What it is:** the Windows desktop app that starts, stops and shows Polaris and its services, and hosts the DSH web app, Control pages and the PPIS memory views in one window.

## Runs as

- `desktop\bin\Polaris.exe`, a .NET Framework WinForms app with WebView2. Open it through `Start-Polaris.cmd` (Windows Explorer launch keeps the normal desktop profile; DSH rejects a redirected profile).
- One instance at a time. Opening it again restores the existing window.
- Closing the window either exits the app or minimizes it to the tray (**Settings → Window**). Closing the app never stops the services.

Build:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File desktop\Build.ps1
```

Regenerate the icon from `assets/logo/polaris_white.svg` with `node desktop/Build-Icon.mjs`. It reuses the `sharp` package of the DSH installation configured in `config/services.json`.

## Depends on

- WebView2 Runtime. The app's browser data is in `%LOCALAPPDATA%\Polaris\WebView2`.
- Polaris Control (`control/`), which the app starts automatically when it is closed, and the lifecycle controller (`lifecycle/`), which owns starting and stopping workloads.
- The services listed in `config/services.json`: DSH, the selected model server, the PPIS database, embeddings, Memory and Assembly, and the optional connections.

## What it does

- **Start Polaris** runs the controller's start plan and succeeds only when the selected model service, DSH, Control, database, embeddings, Memory and Assembly pass their health checks. Optional items report failures beside them. Running services are reused.
- **Stop Polaris** stops the Polaris services (PPIS, embeddings, speech workers, the database containers and the desktop pet) and keeps DSH and the model server running. **Stop All** also stops DSH and the model server. Both ask for confirmation and report each target.
- **Service states** come from the shared service reader: Off, Starting, STBY (reachable), RDY (healthy) and Failed. An open port alone shows STBY; RDY needs the service's own health check. The refresh icon and the card Status buttons request one full check.
- **Console** shows startup progress and the Memory, Assembly and Embeddings logs, with per-component Start, Stop, Restart and Status.
- **Harness → DSH** shows the local DSH web app in its own private WebView2 profile, signed in through the Windows-protected pairing key. HTTP and HTTPS links open in the default browser.
- **Settings** holds launch choices (model server, phone, browser, pet, QQ components), the Strata Low RAM / Full RAM mode, window behavior, and the Control pages for CMPS, SITREP, Connections and speech. Saved launch choices apply at the next Start.
- **Connections** shows the QQ transport and router, the phone entry and any extra connections configured in `.private/config/extra-connections.json`, with their own buttons.
- **PPIS → Inspector / Trust Control / Visualization.** Visualization starts off on every launch. **Start visualization** loads the last memory capture into the 2D/3D graph viewer; **Refresh from memory** makes a new read-only capture with `ppis/memory-sea/build_snapshot.py`. Private text starts masked. Captures stay under `.private/memory-sea/`.
- **Monitor dock** shows live model-server measurements. Missing or stale readings clear rather than freeze.

## Phone access

An optional private phone entry serves `desktop/ui` through a local Caddy proxy and a Tailscale Serve route on your own tailnet. Setup and placeholders are in [docs/guides/PHONE_ACCESS.md](../docs/guides/PHONE_ACCESS.md). Funnel stays off; nothing is exposed to the public internet.

## Owns

- `desktop/bin/` build output, `desktop/ui/` pages and assets.
- `.private/desktop-settings.json` (window behavior) and `.private/memory-sea/` (visualization captures).

## Check it works

Open Polaris, press **Start Polaris** and wait for the core cards to show RDY. Control answers at `http://127.0.0.1:3091` and `GET /api/lifecycle` reports the stage.

## Known limits

- Windows only.
- LM Studio is never started automatically.
- Console log views are retained output, not a health test.

## Third-party code

- `desktop/ui/memory-sea/upstream/`: hungnv26/2d-3d-knowledge-graph (MIT), unmodified, with its licence, notice and manifest.
- WebView2 SDK (Microsoft) under its own licence.

## History

See [CHANGELOG.md](../CHANGELOG.md).
