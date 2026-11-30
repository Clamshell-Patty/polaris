# Polaris service registry

[config/services.json](../../config/services.json) lists every service Polaris starts, checks or links to. [control/services.mjs](../../control/services.mjs) is the one reader used by Control, the lifecycle controller, PPIS and the QQ connector. Nothing else keeps its own copy of these addresses.

## Services

| ID | Group | Address | Owner | What it is |
|---|---|---|---|---|
| `model-strata` | core | `http://127.0.0.1:8080` | external | Default local model server (OpenAI-compatible) |
| `model-lmstudio` | optional | `http://127.0.0.1:1234` | external | LM Studio, started manually |
| `host-dsh` | core | `http://127.0.0.1:3080` | external | DeepSeek Harness (DSH), the agent host |
| `control` | core | `http://127.0.0.1:3091` | Polaris | Polaris Control settings server |
| `db-mongo` | core | `mongodb://127.0.0.1:37691` | external (Docker) | MongoDB with search, from `platform/mongo/compose.yaml` |
| `embeddings` | core | `http://127.0.0.1:18081` | external | Local embedding server |
| `ppis-memory` | core | `http://127.0.0.1:3092` | Polaris | PPIS Memory |
| `ppis-assembly` | core | `http://127.0.0.1:3093` | Polaris | PPIS Assembly |
| `ppis-inspector` | optional | `http://127.0.0.1:3094` | Polaris | PPIS Inspector |
| `phone-dsh`, `phone-strata`, `phone-login`, `phone-polaris` | optional | private | external | Private phone entries over your own tailnet ([guide](../guides/PHONE_ACCESS.md)) |
| `qq-transport` | optional | private | external | QQ transport (SnowLuma with OneBot) |
| `qq-router` | optional | none | Polaris | QQ router worker ([connectors/qq](../../connectors/qq/README.md)) |
| `speech` | optional | in DSH | Polaris | Speech state for SITREP |
| `pet`, `blender` | optional | private | external | Optional desktop pet and Blender bridge |

Core services must be healthy for **Start Polaris** to succeed. Optional ones report beside them. An open port alone means Reachable; Healthy needs the service's own health check.

Extra request-only connections (for example a home sensor) can be added without changing tracked files: list them in `.private/config/extra-connections.json` and put their adapters in `.private/connections/<id>.mjs`. The reader validates each entry and ignores the file with one warning if it is invalid.

## Private settings

Machine-specific values never go in `services.json`. A field such as `{"local": "launchDshCwd"}` is read from the `values` object in the ignored `.private/config/local.json`. Missing values stop only the feature that needs them, with a message naming the setting.

To set up a new machine:

1. Copy [config/local.example.json](../../config/local.example.json) to `.private/config/local.json`.
2. Replace each `<placeholder>` with your own path or address. Remove optional entries you do not use.
3. Run `node control/services.test.mjs` for the reader's own checks, then open Polaris and press **Start Polaris**.

The same file holds personal choices read by Polaris code:

| Key | Used by | Default when missing |
|---|---|---|
| `timeZone` | QQ group hours, learning scores | `UTC` |
| `memoryLanguages` | PPIS memory-writing rule (`critical`, `other`) | the conversation's language |
| `memeBlockedRoots` | QQ media scan | empty list: media scan off |
| `qqOwnerTitle`, `qqBotNames`, `qqBotInitial` | QQ router wording and name matching | `owner`, none, none |
| `qqReplyRequiredTerms` | QQ fixed reply bank check | none |
| `qqCommandAliases` | Extra QQ group command names | none |
| `qqMemberNoticeReply` | Reply to member-posted notices | neutral text |
| `lockedTrustAreas` | Extra trust areas, always locked Off | none |
| `extraToolLabels`, `extraToolFunctions` | SITREP labels for extra tools | none |

## API exposure

`GET /api/status` and `GET /api/lifecycle` return only service IDs, groups, owners, configured flags and short errors. They never return resolved URLs, commands, token paths or health bodies. Automatic health checks are loopback-only.

## Check it works

```powershell
node control/services.test.mjs
node control/control.test.mjs
```

Both use temporary synthetic endpoints and start no real process.
