<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/polaris_white.svg">
    <img src="assets/logo/polaris_black.svg" alt="Polaris" width="160">
  </picture>
</p>

# Polaris

Polaris is a personal AI workstation for Windows, built on DeepSeek Harness (DSH) and local models. It adds long-term memory, switchable personas, progress reports and a desktop app that starts, stops and watches everything in one place.

It is one person's working setup, shared as-is. Expect to adapt paths, models and services to your own machine.

## Screenshots

All screenshots use made-up data.

| | |
|---|---|
| ![Desktop dashboard](docs/images/dashboard.png) | ![PPIS memory visualization](docs/images/visualization.png) |
| Desktop dashboard: service status and live model metrics | PPIS memory visualization: memories placed by meaning, grouped into clusters |
| ![CMPS persona and role defaults](docs/images/cmps.png) | ![PPIS trust controls](docs/images/ppis-trust.png) |
| CMPS: persona and role defaults | PPIS trust controls: what Polaris may guess or draft for you |

## What is in it

| Part | Folder | What it does |
|---|---|---|
| Desktop app | `desktop/` | Windows app (WinForms + WebView2) that starts and stops Polaris, shows service health, hosts the DSH web app and the memory views |
| Control | `control/` | Local settings server on `127.0.0.1:3091`: connections, personas, SITREP, trust, lifecycle API |
| Lifecycle | `lifecycle/` | The controller that owns starting and stopping every workload |
| Polaris-DSH | `Polaris-DSH/` | DSH plugin bundle: CMPS personas, PPIS memory bridge, SITREP progress reports |
| PPIS | `ppis/` | Long-term memory services (Memory, Assembly, Inspector) on MongoDB through [Asuna](platform/asuna/README.md) |
| CMPS | `cmps/` | Persona and role library used by the CMPS preset |
| QQ connector | `connectors/qq/` | Optional QQ group and private chat router with an outgoing privacy reviewer |
| Screen | `extensions/screen/` | Optional DSH screen-capture extension |
| Platform | `platform/` | MongoDB recipe and account script, Asuna recipe and patch |
| Deploy | `deploy/` | Scripts that update an installed DSH plugin copy with hash checks and rollback |

Speech (text to speech) is not included in this release. Notification sounds still work.

Some roles and the QQ connector mention optional DSH skills that are not included here: `say-human`, `ponytail`, `ponytail-review`, `grilling`, `ask-matt`, `qq-router-maintenance` and `qq-stack-services`. Install your own versions or edit `cmps/roles.json` to remove them.

## Requirements

- Windows 10 or 11 (x64), PowerShell, Node.js, Python 3, the .NET Framework 4 compiler that ships with Windows, and the WebView2 Runtime.
- A DSH installation.
- Docker Desktop for MongoDB with search (`platform/mongo/compose.yaml`).
- An OpenAI-compatible local model server (Polaris is set up for [Strata](docs/guides/STRATA.md)) and a local embedding server.
- Optional: LM Studio, Tailscale for private phone access, a QQ transport (SnowLuma with OneBot).

## Getting started

1. Clone this repository.
2. Copy `config/local.example.json` to `.private/config/local.json` and replace each `<placeholder>` with your own paths and addresses. The [service registry guide](docs/architecture/services.md) explains every setting. Everything under `.private/` is ignored by Git.
3. Set up the database: start `platform/mongo/compose.yaml` with your own `.private/ppis/mongo.env`, then run `platform/mongo/accounts.py fresh` with the PPIS Python. It creates separate setup, application and search accounts without printing passwords.
4. Build the PPIS runtime with `deploy/ppis-bootstrap.py` (see [platform/asuna](platform/asuna/README.md)).
5. Install `Polaris-DSH/` through DSH's plugin management, and point DSH at this folder with `.dsh-local/launchpad/polaris-root.json` (`{"root": "<polaris-folder>"}`) in the DSH folder, or set `POLARIS_ROOT`.
6. Download the Microsoft.Web.WebView2 NuGet package and extract it to `desktop\vendor\Microsoft.Web.WebView2` (ignored by Git). Build the desktop app with `desktop\Build.ps1`, then open `Start-Polaris.cmd` and press **Start Polaris**.

## Known limits

- Windows only, and shaped around one person's machine. Expect to adjust paths and services.
- The lifecycle controller expects a DSH recovery extension that provides `recover-user-state.mjs` and `process-owner.mjs` next to each other (`controllerRecoveryModule` in the settings). It is not included.
- The QQ transport launcher and the one-off QQ maintenance scripts are not included.
- Some tests need a DSH installation (set `POLARIS_TEST_DSH_ROOT`) or the PPIS runtime.

## Privacy model

- Private memory is used only with a verified local model. Cloud models and outside chat apps see only memory marked public.
- Machine-specific values, credentials and memory never go in tracked files; they live under `.private/`.
- Services listen on loopback. Optional phone access goes over your own tailnet, never the public internet.
- The QQ outgoing reviewer checks every group reply for private information before it is sent.

## Documentation

- [Desktop app](desktop/README.md), [Control guide](docs/guides/CONTROL.md), [Phone access](docs/guides/PHONE_ACCESS.md)
- [Polaris-DSH](Polaris-DSH/README.md), [PPIS](ppis/README.md), [SITREP](Polaris-DSH/SITREP/EVENTS.md), [QQ connector](connectors/qq/README.md)
- [Service registry and settings](docs/architecture/services.md), [Role maintenance](docs/guides/MAINTENANCE.md)
- [Strata model server setup](docs/guides/STRATA.md): the launch profile Polaris runs with, and measured speeds
- [XP skill](skills/xp/xp.md): lets agents in Codex, Claude Code, Antigravity and DSH hand work to each other and return results to the right session. Copy the `skills/xp` folder into each harness's skills folder as `crossplatform`, or use the shared pointer in [install-xp-pointer.md](skills/xp/install-xp-pointer.md)

## Licence

Polaris is licensed under the [GNU General Public License v3.0 only](LICENSE) (GPL-3.0-only), the same licence as Asuna, with an [additional permission](LICENSE-EXCEPTION.md) for linking the desktop app with the Microsoft WebView2 SDK. Third-party components keep their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Polaris is provided as-is, without any warranty (GPL-3.0 sections 15 and 16). It is a personal project and is not affiliated with DeepSeek, Anthropic, OpenAI, Google, Microsoft, Tencent or any other company whose software or models it works with.

The six public personas in `cmps/personas/` are named after the AI models that wrote them. They are fan works and are not affiliated with or endorsed by those models' makers.
