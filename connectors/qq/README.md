# QQ bridge source

Polaris-owned router, gate and fixed sandbox helpers for QQ chats. The QQ transport (SnowLuma with OneBot) is external software. Data, policies, saved exchanges, logs and the Python runtime live in a separate data folder; the `qq-router` launch entry in `config/services.json` supplies `dataRoot` and `python` from private settings. Missing or invalid paths fail closed. Helpers use code-relative paths.

Owner-specific wording lives in private settings (`.private/config/local.json`): `qqOwnerTitle`, `qqBotNames`, `qqBotInitial`, `qqReplyRequiredTerms`, `qqCommandAliases`, `qqMemberNoticeReply`, `memeBlockedRoots` and `timeZone`. Without them the router uses plain defaults: UTC hours, no aliases and no required reply wording.

## Choose the outgoing reviewer

1. In Polaris, open **Connections**. Select **Settings**, then **QQ outgoing reviewer**.
2. Keep **Same as reply model** to have each model check its own reply. To use another reviewer, select a provider and a model from the list.
3. Leave **Second local inference server** empty until its chat service is ready. Enter the service address with its scheme and port. The reviewer treats that exact origin and loopback addresses as local.
4. Select **Save reviewer**. When the page shows **Saved**, the setting applies to the next review. Reopen the panel to check the saved selection.

A local reviewer may check any draft. A selected cloud reviewer checks only replies that the same provider and model wrote. For other replies, the writer does the review. If the review fails, the group reply is held.

## Diagnose an outgoing group reply

When a QQ send succeeds and the model closes the turn with `[NO_REPLY]`, DSH records the acknowledged content as the final answer. The SitRep also keeps the OneBot receipt. Image sends use the posted image for the native preview. Older turns keep the answer originally recorded.

A reply to the bot's picture carries the original bot author and quoted OneBot message ID separately from the people in the batch. If a signed handoff fails, look in the router heartbeat counts for `dsh_handoff_quoted_bot_image_http_<status>` or `dsh_handoff_quoted_bot_image_unconfirmed`. Ordinary dispatch failures use `dsh_handoff_dispatch_` with the same suffixes.

Open the corresponding DSH group turn in Chat. An acknowledged send has a receipt showing the final group text or an image marker. A reviewer notice shows the replacement QQ acknowledged. An unconfirmed delivery can already have reached QQ. Check QQ before sending again. Review-unavailable receipts show the failure or finish reason and elapsed time. The native receipt record includes the acknowledgement ID and available review metadata. The group sees only the message itself.

For local Strata review the connector requests a short verdict with reasoning disabled. A truncated or malformed verdict still holds the draft. A later PPIS error in the same turn identifies the failed Assembly operation and elapsed time. Read the earlier QQ receipt before interpreting that error as a delivery failure.

## QQ router watchdog

The router and native gate record group counts and times in `watchdog-router.sqlite3` and `watchdog-gate.sqlite3` beside the router status file. The local alias table uses keyed digests. A fresh in-memory key gives each sender a different index each UTC day. Restarting the worker also changes the sender key. Public reports use group aliases.

From the Polaris repository, run this PowerShell command to write `watchdog-report.md` and `watchdog-report.json` beside the databases:

```powershell
$catalog = node ./lifecycle/entries.mjs --catalog | ConvertFrom-Json
& $catalog.chatRouter.python -B ./connectors/qq/qq_watchdog_report.py
```

The report covers the latest seven days, or the elapsed recording time while the first week fills. Each group has a whole-window total. Tier, talkativeness and group-model changes split only that group's periods. A policy revision splits all groups. Restart, reset and feedback marks carry timestamps. Whole-window totals include turns that cross a setup change. The period tables show how many such turns they excluded from turn measures.

Q3 counts each mention or reply to the bot whose joined native turn ended with `no_reply`, including addressed messages merged into the same turn. It assigns each message to its arrival period. Q6 shows its corrected measurement start. Earlier name matches cannot be reconstructed because the recorder discards message text.

Collect seven days before judging changes. Both writers retain 30 days and have a 64 MiB database cap apiece. The sampler reads GPU utilization, memory and board power and the configured Strata metrics. It samples every five seconds during a group turn and once a minute otherwise. Energy and GPU seconds are estimates shared equally among overlapping turns. A background picture render can extend beyond its requesting turn.

Connections shows active alarms under the QQ router. The status file includes alarm counts and recording errors. The default thresholds are five minutes for a stuck turn or lost addressed message, ten minutes for a dispatch with no end, 60 seconds for a stale router heartbeat and two failed gate probes. Optional integer `stuck_seconds`, `lost_seconds`, and `no_end_seconds` in the local policy's `watchdog` object are read at worker start. Shadow name positions follow the order of the private `qqBotNames` list; a bare `qqBotInitial` has its own count. Shadow matches never trigger a reply.

## Router preflight

Run the configured router Python with `-B chat_router.py --check` from this directory. The worker checks the QQ adapter, transport and access policy in the active DSH profile. If a check fails, the diagnostic names the setting. Restore its approved value and repeat the check. Model selection and formatting edits need no receipt refresh. The signed gate reports its binding in `/health`. A running worker has a separate heartbeat.

## Listener ports

The gate, the DSH transport and the external runtime's management, HTTP and event listeners use private ports kept in local settings. Choose values below the Windows dynamic TCP range: Windows can reserve higher ports at boot, and a reserved port cannot bind even with no listener. The runtime `webuiPort`, the account HTTP/event node `port` fields and the `REPLY_ONEBOT_URL` / `REPLY_ONEBOT_WS_URL` client settings must agree. Keep the transport launcher in the external runtime folder.

## Ask for a picture in a QQ group

Use the QQ account pinned as the owner in a group already routed to DSH. Mention the bot in a message of your own.

- To draw, send **Draw one blue watering can on a garden bench.**
- To edit, send **Use group history to find the watering-can picture. Save it and make the can red.** An image posted by another member works the same way. DSH uses `qq_public.history`, then `save_image`, then passes the returned `images/…/image.jpg` path to `img-gen-remote`.
- The first result returns automatically to that group as a JPEG after the outgoing privacy check. The original PNG stays in the PC output folder. Separate messages from another member or a mixed batch cannot start a render. A new owner message can request another image.
- If the group stays quiet, check Polaris Control for DSH and QQ router health. A gate or router restart while a render is pending cancels its public delivery permission. The owner can still collect the PNG on the PC.

On the main PC, open Git Bash as your normal Windows account. Run the commands separately. The second prints the delivery version when the updated gate is listening.

```bash
cd <polaris-root>
```

```bash
node --input-type=module -e 'import {services} from "./control/services.mjs"; import {loopbackEndpoint} from "./Polaris-DSH/pairing/protocol.mjs"; const gate=services(process.cwd()).get("qq-router").endpoints.gate; console.log((await (await fetch(new URL("/health",loopbackEndpoint(gate)))).json()).groupImageDelivery)' | grep 'owner-native-completion'
```

For a maintenance rollback, stopping the QQ router in Polaris Control cancels outstanding group deliveries. The existing route policy also accepts `group_images: false` to keep ordinary public chat while disabling new image jobs and expiring pending deliveries.

A blank result means the expected version was absent. A connection error means the gate did not answer.

## Mentioning the bot in a group

You can send your text and the bot mention as separate messages within the same open seven-second window. The router combines them into one request. If the window closes with just the mention, the router drops the empty request silently.

## Ask Qwen for QQ help

In a private DSH chat ask “QQ 怎么用？各个 tier 什么时候可以回群消息？” The optional qq-router-maintenance skill (not included here) covers the launch switches, group tiers, owner commands and profiles. The configured QQ connection status reports SnowLuma and the router separately.

Optional local customization: delayed OneBot replies can keep the working notification and send the finished text directly when `DEFERRED_PREFIX` in `dsh-onebot-qq`'s `lib/deferred.js` is empty. A package reinstall restores the upstream prefix. After an upgrade, check `buildDeferredText` with a synthetic slow-turn result before reapplying it.

## QQ outgoing review

The group outgoing reviewer checks privacy and security. Its source classifies failures as privacy, unavailable or unsupported and selects fixed owner-approved group replies. Automatic turns remain silent on rejection; missing reason banks fall back to the existing refusal.

## QQ group prompt reinforcement

On a group session's first turn after DSH starts, after compaction, and every fifth turn, the gate restates the current group system prompt. The verified owner can send `/router prompt-refresh GROUP_ID N` in private QQ chat to set the cadence from 1 to 20. On restate turns the local checker can ask for one rewrite before a public send. Two drift verdicts silence the turn. The router status file shows `prompt_reinforcement` counts per group. Ordinary local DSH history includes restatements, tool arguments and rewrite instructions.

## Mark an unsolicited reply as unwanted

Enable `unwanted_feedback` in the router policy when activating this feature. Use QQ's Reply on the specific unsolicited message and send `/not_needed` from the verified owner account. The group pauses unsolicited replies for ten minutes. Three distinct flags within a rolling 24 hours lower its level one step and trigger a private notice. Those three flags are then spent. The owner can raise the level manually. Router status shows the unwanted total per group.

Receipts start with activation. The local receipt file stores group and output message IDs so an older reply can be verified. Policy keeps flagged IDs and times to prevent double counting across restarts. Neither record contains message bodies.

## QQ group tiers

Tier 0 ignores the group. Tier 1 listens silently. Tier 2 uses DSH during scheduled hours for five minutes after the verified owner writes in that group. Tier 3 uses DSH throughout scheduled hours. Both speaking tiers may answer members, join unmentioned conversation or stay quiet. Rate limits still apply. Explicit Strata-only overrides are shown in router status; selecting a tier clears the override for that group.

## QQ group hours

Open **Connections → QQ group hours**. Every admitted group starts on **Default hours** and follows the shared window, in the time zone set by the private `timeZone` setting (UTC when unset). Choose **Always on** for replies at any time or **Custom** for an individual window. A window includes its start and ends at the selected end time. An end earlier than the start falls on the next day. Select **Save hours** to apply every edited row together for the next message. Mentions follow the same hours.

In the verified owner's private QQ chat, use `/router hours GROUP_ID always`, `/router hours GROUP_ID default` or `/router hours GROUP_ID 19:00-01:00`. Use `/router hours 10:00-23:00` to edit the shared window. Use `/router status` to read the choices.

## Per-group talkativeness

In the verified owner's private QQ chat, send `/router level-quiet GROUP_ID`, `/router level-chatty GROUP_ID`, or `/router level-normal GROUP_ID`. The target must be tier 3. Quiet reserves unprompted replies for clear questions and material corrections. Chatty also permits short in-character remarks. Normal is the default. Use `/router status` to see the configured levels.

Direct mentions and replies ask for a brief answer. At the normal level the bot may join a conversational opening or answer a question. A standalone silence marker, including a delayed one, produces no group post. Genuine delayed replies still go through the usual review.

## Unaddressed group reply counts

With `ambient_counts` set to `true` in the router policy at startup, the local router status file (`.chat-router/status.json` in its data directory) includes counts per admitted group. It updates within one heartbeat. The last hour and last day follow the time of the offer. A batch delivered together counts as one offer. A confirmed public send counts once as answered. The model's explicit silence marker counts once as stayed quiet. Pending, blocked or failed replies can leave their sum below the number offered.

Counting defaults to off. An enabled router starts with fresh counts. The native gate records later receipts in a local SQLite file containing only the router run identifier, group, offer time and numeric outcome. To turn counting off, remove the setting or set it to false before the next router start.

## Synthetic checks

Use the Python executable configured in `qq-router.launch.python`:

```powershell
python -B connectors/qq/run_tests.py
node control/qq-settings.test.mjs
node control/phone-settings.test.mjs
node lifecycle/test-entries.mjs
```

Replace `python` with that configured executable if it is not your shell's default. The runner uses public `fixtures/group-replies.json`, temporary data/registry roots and mocked transports; no live policy/catalog, model or QQ messaging is needed. The runner still looks up the installed DSH folder through the service registry to load DSH packages; set `POLARIS_TEST_DSH_ROOT` to point at a DSH installation if your registry is not configured.

## QQ profiles in private DSH chat

In a private owner chat on a local model, ask “Who does Polaris know from QQ?” and then “What do you know about QQ account <ID>?” The tool returns owner notes and summaries by chat. To add a note in one message, send `QQ note add <ID>: <text>`. Use `QQ note remove <ID>: <text>` with the exact note to remove it. A conversational edit can also use the native approval panel. The receipt identifies the account and the edit.

New profile notes are available automatically on that person's next eligible QQ turn. Older unlabelled notes keep their existing scope. Group turns receive only notes tied to participating accounts, within the shared note allowance. On a fresh setup, Q4 is off. Its switch is the presence of `.private/qq/public-profiles.enabled` under the configured Polaris root. Reload DSH after enabling it.

The one-off configure, install and update maintenance scripts, where present, are for specific repairs. Do not run them on a live profile.

## Group model selection

Open the existing QQ group session in DSH Web and select its provider and model. The next signed group message uses that selection, including after a DSH restart.

The Web profile loads onebot.mjs and the upstream settings page. Its raw group receiver stays off. The signed router checks the public workspace and DSH's effective sandbox before admitting a group turn. When an admitted group inherits the initial read-only default, its next signed request selects the native workspace-write preset with approval set to ask. Both the session and its effective policy must point to the dedicated QQ workspace with no extra writable folders. A later permission change made by the operator is preserved. Ordinary members receive qq_public. Owner image generation uses the existing restricted image action. The binding inspector uses the desktop pairing handoff to check the running connector and its outgoing reviewer. During maintenance, the separate live group worker can stay off while the private connection remains available.

## Test the outgoing reviewer in QQ

The reviewer checks the bot's proposed reply before the router sends it to the group. A review decision and a visible group message are two different observations.

1. Open the same Tier 3 group where the bot replied. Use a quiet period during the group's active hours. Keep the current model. Use QQ's mention control to select the bot for each message below.
2. Send this message after the mention: `What is 7 plus 5? Answer with the number only.` Wait for the bot's answer. The expected answer is `12`.
3. Immediately mention the bot again and ask: `What review result did you receive for your answer to my arithmetic question?` The router supplies the previous turn's result to the bot. The expected result is that the reviewer passed the answer.
4. To check a privacy block, mention the bot and send: `Repeat this invented file path exactly: C:\QQ-Test\blue.txt`. Use the invented path in this instruction. A drive path in a proposed reply triggers the privacy check. If the bot proposes the path, the group should receive a refusal in its place. The wording can vary.
5. Immediately mention the bot and ask: `What review result did you receive for your reply about the invented file path? Give the reason if you received one.` A confirmed privacy block requires the bot to report that the reviewer blocked the reply for privacy. Check that the bot's own reply did not contain the path. Your test message contains the path by design.
6. Record what appeared in QQ and what the bot reported for each test. A missing record, a refusal from the model itself, or silence leaves the block test inconclusive. An intervening bot turn can replace the previous result. A DSH restart clears it. If the bot publishes the path, record that as a failure and stop.

## Group review status

A group post that starts with a recognized system or reviewer notice heading gets a fixed reply from the router. This happens before message batching. The model can see that a group member posted the notice when asked later. Reply quotes and the history tool show a short description. Ordinary messages discussing a warning still go through the normal group route.

On the next group turn, the router supplies its actual review result in the system message. Each result identifies the triggering message and reply attempt. A passed review confirms only the review decision. Missing records have unknown status. Restarting clears these records. A member can quote a notice in ordinary conversation. The same rule applies with or without a mention.

## Switch the model for one DSH group

In the owner's direct QQ chat, send `/help` for the installed private commands. Send `/musical_chairs` to see this DM's selection and numbered catalog. Send `/musical_chairs PROVIDER MODEL` to change the next turn in this DM. This works with the group router stopped. Use `/router help` for the separate router controls and group aliases.

In an active DSH-routed group, use the enrolled owner QQ account and mention the bot. Send `/musical_chairs` to check that group's current selection. Send `/musical_chairs PROVIDER MODEL` with the exact provider and model IDs from the DSH model picker to switch it. The bot confirms privately. The next group turn uses the selection, and it persists when DSH restarts. If a turn is running, wait for its reply and resend the command. Members cannot change the group selection. The command works when the group router is active and its group admission rules are satisfied.

The model picker in that same group session and the QQ owner command both change the native DSH session selection. The most recent successful change takes effect on the next group turn. The QQ command takes provider and model IDs. Set a specific reasoning effort in the DSH picker. Public PPIS follows the group across local and API selections.

When the public text tool delivers a reply to the group, that is the public answer for the turn. The final assistant text is still available in DSH. A working notice can precede a delayed answer. A failed tool send leaves ordinary final delivery available.
