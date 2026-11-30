# Strata model server setup

Polaris's default local model server is Strata NVFP4, a separate MIT-licensed project: <https://github.com/sergqwer/strata-nvfp4>. Strata is not included in this repository. This guide shows the setup Polaris is used with day to day and how Polaris connects to it.

## What it runs

Qwen3.8-Flash-Next (a 125B mixture-of-experts model) quantized to NVFP4, on one GeForce RTX 20 to 50 series card with 12 GB of VRAM or more and 64 GB of RAM or more. Strata serves an OpenAI- and Anthropic-compatible API on `http://127.0.0.1:8080`, text and pictures. See Strata's own README for hardware notes, measurements and the switch for Qwen's built-in refusals.

## Install

1. Download a Strata release from the project page and unpack it, for example to `<strata-folder>`.
2. Run `prepare-model.cmd` once. It downloads the NVFP4 checkpoint and converts it into `models\`. It needs Python 3.11 or newer on PATH and about 300 GB free on that drive; the 126 GB `models\checkpoint` folder can be deleted afterwards. A failed run can simply be started again.
3. Save the launch profile below as `<strata-folder>\config\mtp-launch\strata-nvfp4.json`.
4. Point `start-server.cmd` at that profile: its last line should read
   `"%PY%" -m serve.server --engine strata --config config\mtp-launch\strata-nvfp4.json --port 8080 %*`
5. Run `start-server.cmd`. The first start creates `.venv-serve` and installs `requirements-serve.txt`.

## Launch profile

This profile is tuned for a card with 32 GB of VRAM and 64 GB of RAM or more: a 262,144-token context, speculative decoding with Strata's MTP draft model (`--spec 4`, `--mtp models/mtp/rt`), an int8 KV cache, picture input with the vision helper on the CPU, and a 16-slot conversation cache. On a card with less VRAM, lower `--max-context` first; Strata reports when the profile does not fit.

```json
{
  "exe": "engine/strata.exe",
  "args": [
    "--pack", "models/pack",
    "--native", "models/orca-nvfp4.gguf",
    "--native-dense-gguf", "models/orca-nvfp4.gguf",
    "--ple-gguf", "models/ple-fp8.gguf",
    "--embd-gguf", "models/token-embd-bf16.gguf",
    "--expert-profile", "data/expert-profile.bin",
    "--expert-cache", "auto",
    "--prefill", "auto:8192",
    "--spec", "4",
    "--spec-min-p", "0.5",
    "--mtp", "models/mtp/rt",
    "--max-context", "262144",
    "--kv", "int8",
    "--vision",
    "--vram-reserve-mib", "2048",
    "--conversation-cache-mib", "8192",
    "--conversation-cache-slots", "16",
    "--conversation-cache-min-free-mib", "4096",
    "--low-ram"
  ],
  "vision": {
    "exe": "engine/strata-vision.exe",
    "mmproj": "models/mmproj-f32.gguf",
    "model": "models/orca-nvfp4.gguf",
    "gpu": false,
    "max_tokens": 1024
  },
  "cwd": ".",
  "tokenizer": "models/pack/tokenizer",
  "model_name": "qwen3.8-flash-next-uncensored-nvfp4",
  "anthropic_thinking": "on_request",
  "log": "strata.log",
  "host": "127.0.0.1"
}
```

`--low-ram` keeps more of the model on disk and uses less system memory; `--no-low-ram` loads more into RAM for speed. Polaris can switch between the two (below).

## Measured speed

Measured in November 2026 with Strata v0.2.15-nvfp4.7 (engine 0.1.61) and a 262,144-token context on this system:

| Part | Spec |
|---|---|
| GPU | GeForce RTX 5090, 32 GB (the card this profile is tuned for) |
| CPU | AMD Ryzen 9 9900X |
| RAM | 96 GB DDR5-5600 |

Strata streams model experts between system memory and the GPU, so CPU, RAM size and RAM speed change these numbers noticeably, especially in Full RAM mode. "Agent session" means the same two-turn DSH task (build a small website and a Snake game) from a fresh process each time. These are small samples on one machine; treat them as a guide, not a benchmark.

**Draft method: MTP vs DFlash2.** Strata can draft tokens with its MTP head (`--mtp`) or with DFlash2. MTP is what this profile uses.

| Test | MTP | DFlash2 |
|---|---|---|
| Low RAM, 5 agent sessions each, mean time | 152.7 s | 155.1 s |
| Low RAM, sessions with a malformed tool call | 1 of 5 | 0 of 5 |
| Full RAM, 3 agent sessions each, mean decode | 186.4 tokens/s | 170.1 tokens/s |
| Full RAM, 3 sessions each, GPU busy while decoding | 36.4% | 39.6% |
| Full RAM, 3 sessions each, mean board power | 243 W | 262 W |
| Full RAM, 1 session each | 74.1 s, 174.6 tokens/s, 228 W | 80.0 s, 167.5 tokens/s, 260 W |

An earlier nine-prompt panel (Low RAM, previous engine) found MTP faster on Chinese, Japanese and Korean text and DFlash2 (confidence 0.70, window 6) faster on mixed generation. If your conversations are mostly CJK, MTP is the better default.

**Low RAM vs Full RAM** (DFlash2, same 56-request suite):

| Measure | Low RAM | Full RAM |
|---|---|---|
| Mixed decode | 100.8 tokens/s | 148.9 tokens/s |
| Agent-style decode | 108.6 tokens/s | 169.5 tokens/s |
| 32K-token prefill | 4,838 tokens/s | 6,563 tokens/s |
| 4K-token prefill | 4,004 tokens/s | 3,219 tokens/s |
| Whole suite | 84.4 s | 71.7 s |

Full RAM reserves a much larger memory arena (about 63 to 64 GiB, against about 49 GiB in Low RAM), so it needs plenty of free system memory. The fastest short chat reply measured was 188.4 tokens/s.

## Connect Polaris

Add these values to `.private/config/local.json` (see [the service registry](../architecture/services.md)):

| Setting | Value |
|---|---|
| `launchStrataCwd` | `<strata-folder>` |
| `launchStrataEntry` | `start-server.cmd` (relative to `launchStrataCwd`; Polaris refuses a full path here) |
| `launchStrataModel` | `qwen3.8-flash-next-uncensored-nvfp4` (the profile's `model_name`) |
| `launchStrataRequired0` | `<strata-folder>\.venv-serve\Scripts\python.exe` |
| `launchStrataRequired1` | `<strata-folder>\engine\strata.exe` |
| `launchStrataRequired2` | `<strata-folder>\models\pack\experts.bin` |
| `strataRamProfile` | `config/mtp-launch/strata-nvfp4.json` |

With these, **Start Polaris** starts Strata in its own visible console and waits until it is healthy, and DSH reaches it as a local provider at `http://127.0.0.1:8080`. In the desktop app, **Inference → Settings → Strata** switches between Low RAM and Full RAM for the next Strata start by editing `--low-ram` / `--no-low-ram` in the profile named by `strataRamProfile`.

## Check it works

Open `http://127.0.0.1:8080` for Strata's chat page, or check the Strata card in the Polaris dashboard: RDY means its health check passed.
