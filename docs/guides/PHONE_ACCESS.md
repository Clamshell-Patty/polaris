# Private phone access — sanitized setup recipe

Use this as a template, not as a record of this computer's network. Actual host names, route paths, ports, proxy files, pairing material and logs stay in existing private local configuration. Related: [service registry](../architecture/services.md).

## Registry configuration

Phone consumers read phone URLs and the shared project directory through config/services.json and named values in ignored .private/config/local.json. The existing values are unchanged. Control hands POLARIS_ROOT to the controller; a root-only local Launchpad locator permits later legacy/manual starts without a hard-coded path. Maintenance commands may also receive POLARIS_ROOT explicitly. This locator is only a reader location, not a second service catalog. Do not disclose it or copy its private configuration into Git.
## Existing Polaris controls

For an already configured installation, use Console → Output → Phone connection and its existing Start/Stop controls. These call the installed `Start-PhoneEntry.ps1` / `Stop-PhoneEntry.ps1` helpers and display retained helper output. They do not establish end-to-end phone readiness. Phone Stop disconnects phone links for Polaris, DSH and Strata; local AI services remain running. Closing Polaris leaves phone access running. Sources: [desktop control implementation](../../desktop/PhoneConnection.cs) and [desktop guide](../../desktop/README.md).

When DSH was started without private-phone trust, the controller requires an explicit owner restart with Private phone access enabled before pairing. Schedule that separately; this recipe does not restart it. Pair only on the local screen through the existing Pair phone action. Do not copy QR data, links, cookies or tokens into Git or chat.

The static phone page is the existing UI baseline. Native WebView commands, native-fed metrics, private graph data and loopback-only frames are not automatically available in a phone browser. Loading the shell is not proof that every desktop feature works.

## Values supplied locally

| Placeholder | Local meaning |
|---|---|
| `<tailnet-host>` | Existing private HTTPS host; never paste the actual value into tracked documentation |
| `<https-port>` | Approved HTTPS Serve port |
| `<phone-path>` | Approved mount path, including the leading slash |
| `<phone-port>` | Free/approved loopback proxy port; reuse the private local configuration |
| `<public-ui-folder>` | The intended public UI directory, not the repository root or private state |
| `<installed-caddy-executable>`, `<private-caddyfile>` | Existing installation and private configuration paths |

Use `%USERPROFILE%` and `%LOCALAPPDATA%` in prose instead of a literal Windows user folder. PowerShell expands `$env:USERPROFILE` and `$env:LOCALAPPDATA`; it does not expand percent-variable syntax automatically. Preserve existing original file/profile names.

## Configure a static loopback proxy

For a new or repaired setup, first compare the existing private proxy/Serve settings locally and preserve unrelated routes. Use the installed helpers when they already own the setup. The skeleton below describes one static UI proxy; it does not replace the existing authenticated DSH/Strata gateways.

Keep the completed Caddyfile in existing private local configuration. Substitute every placeholder locally:

```caddyfile
http://127.0.0.1:<phone-port> {
    bind 127.0.0.1
    root * "<public-ui-folder>"
    file_server
}
```

Caddy supports an explicit loopback bind and a static-file root. Serve only the intended public assets, with no links into private state; do not enable directory browsing. See [Caddy bind](https://caddyserver.com/docs/caddyfile/directives/bind) and [file_server](https://caddyserver.com/docs/caddyfile/directives/file_server).

Validate and, only when an owner-approved setup change is scheduled, run it in a visible PowerShell window:

```powershell
$CaddyExe = '<installed-caddy-executable>'
$Caddyfile = '<private-caddyfile>'
& $CaddyExe validate --config $Caddyfile --adapter caddyfile
# Continue only after successful validation and a local ownership/port check.
& $CaddyExe run --config $Caddyfile --adapter caddyfile
```

Do not start a second proxy when the installed helper already owns that listener. Keep installed DSH and model services on loopback.

## Attach the approved private path

On the PC and enrolled phone, use the existing Tailscale installation/account. Have the owner confirm access policy and HTTPS readiness locally. Inspect existing Serve status only on this computer; its output contains private network details.

In another visible PowerShell window, substitute the approved values and configure only the chosen path:

```powershell
$HttpsPort = '<https-port>'
$PhonePath = '<phone-path>'
$PhonePort = '<phone-port>'
tailscale serve --https=$HttpsPort --set-path=$PhonePath "http://127.0.0.1:$PhonePort"
```

This example uses foreground Serve. Preserve existing gateway routes, their authentication and the current Funnel-off policy. Serve supports HTTPS and path-specific proxy targets; verify installed CLI help if it differs. See [Tailscale Serve reference](https://tailscale.com/docs/reference/tailscale-cli/serve).

Open `https://<tailnet-host>:<https-port><phone-path>` on the enrolled phone. Any actual URL stays local.

## Verify and remove only this addition

Have the owner check the intended page on the phone, access policy, existing protected DSH/Strata links and the expected unavailable desktop features. Record outcomes without host names, ports, route text, screenshots of private details or log contents.

For the standalone example, remove only its approved mount when retiring it:

```powershell
tailscale serve --https=$HttpsPort --set-path=$PhonePath off
```

Use the existing helper's Stop control when removing its managed phone access instead. Do not reset all Serve configuration. Stop only a proxy started for the approved change; preserve owner services and unrelated routes. Foreground proxy/Serve examples need their normal restart after their terminals or host stop. No Windows autostart is added here.
