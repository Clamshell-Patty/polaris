# Polaris-DSH

**What it is:** the DSH plugin bundle that connects Polaris to DeepSeek Harness (DSH). It provides three components, each with its own switch under Plugins → Polaris-DSH:

| Component | Source | What it does |
|---|---|---|
| CMPS | `CMPS.mjs`, `CMPS/` | Configurable Multi-Mission Persona System: assembles the persona and role prompt for the CMPS preset. See [CMPS/README.md](CMPS/README.md). |
| PPIS | `PPIS.mjs`, `PPISPrivacy.mjs`, `PPIS/` | Memory recall and memory tools for each turn, and the privacy guard that keeps private memory on local models. See [ppis/README.md](../ppis/README.md). |
| SITREP | `SITREP.mjs`, `SITREP/` | Short progress reports and notification sounds. See [SITREP/EVENTS.md](SITREP/EVENTS.md). |

The bundle also provides the desktop pairing link (`index.mjs`, `pairing/`), the desktop integration (`desktop.mjs`) and the bundle patch (`cordis.patch.yml`) that enables these components in DSH.

## Runs as

DSH loads the installed copy of this folder as an extension. It finds the Polaris folder from the `POLARIS_ROOT` environment variable, or from `.dsh-local/launchpad/polaris-root.json` in the DSH folder (`versions.mjs`, `settings.mjs`). Owner-specific choices are read from `.private/config/local.json` under that folder.

## Install and update

Install through DSH's native plugin management from this folder. To update an installed copy, use the deploy scripts. Each one copies only its own files, checks source, target and sibling hashes, refuses drift, and keeps the replaced files for rollback:

```powershell
node deploy/cmps-deploy.mjs check --plugin <dsh-folder>\extensions\Polaris-DSH --out .private\deployments\cmps-plan.json
node deploy/cmps-deploy.mjs apply --plan .private\deployments\cmps-plan.json --receipt .private\deployments\cmps-<new-folder>
node deploy/cmps-deploy.mjs rollback --receipt .private\deployments\cmps-<folder>
```

`ppis-deploy.mjs` and `sitrep-deploy.mjs` work the same way. Restart DSH afterwards. Uninstall through Plugins → Polaris-DSH → Uninstall.

## Check it works

From the repository root, with the DSH packages available to Node. Set `POLARIS_TEST_DSH_ROOT` to your DSH folder when `.private/config/local.json` is not set up:

```powershell
node Polaris-DSH/paths.test.mjs
node Polaris-DSH/PPIS/integration.test.mjs
node Polaris-DSH/CMPS/switching.test.mjs
node Polaris-DSH/SITREP/report.test.mjs
```

## History

See [CHANGELOG.md](../CHANGELOG.md).
