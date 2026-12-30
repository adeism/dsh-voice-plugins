# TinyASR voice provider

Adds an on-device recognizer built on [TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) to the official DSH **Voice input** plugin. The microphone button stays in the composer; only the recognizer behind it changes. Audio never leaves the machine and no account or API key is needed.

## Requirements

- DSH Desktop 0.4.x with the experimental `speechToText` plugin API (tested with 0.4.0-rc.2). The official **Voice input** plugin must be enabled.
- Windows x64 for the bundled helper (`bin/tinyasr-helper.exe`). Linux and macOS are supported after building the helper for that platform (see [Platform support](#platform-support)).
- Node.js 20+ only for development/tests.

## Use

1. In **Plugins**, make sure the official **Voice input** plugin is enabled and this bundle is installed.
2. Open **Plugins** > **Voice input** > details. Under **Recognition service**, choose **TinyASR**.
3. Click **Download and prepare** on the TinyASR card. It downloads the default Indonesian/Malay pack (`id-ms`, about 34 MB total including VAD and paragraph models) from Hugging Face (HF-Mirror as fallback), verifies pinned SHA-256 hashes, and unpacks the files under `<DSH home>/speech-to-text/tinyasr/models`.
4. Click the microphone beside Send, speak, and click **Stop and transcribe**. The transcript is placed in the draft for review.

This plugin has no settings page of its own; the recognizer and recognition language are chosen in **Voice input**'s details.

### Languages

The default `id-ms` pack recognizes Indonesian (`id`) and Malay (`ms`). DSH's language menu may show language codes such as `id`/`ms` without display names. **Detect automatically** uses `defaultLanguage` (default `id` for `id-ms`).

## Configuration

The bundle inserts the row `speech-to-text-tinyasr` with `name: dsh-tinyasr-voice`. Its defaults can be changed in the row's `config`:

```yaml
config:
  # dataRoot: <DSH home>/speech-to-text/tinyasr  (supplied by the bundle patch)
  packs: [id-ms]          # any pack names from Hugging Face models/<pack>.tzf.gz
  defaultLanguage: id     # used when Recognition language is Detect automatically
  paragraphs: true        # also fetch the tinypar paragraph/line-break model
  # threads: 4            # defaults to min(4, host CPUs)
  # beam: 4
  # providerId: tinyasr-local
```

Add packs to recognize more languages — for example `packs: [id-ms, en-es-it-pt]` advertises `id, ms, en, es, it, pt`. Every pack file in the upstream `models/` directory is supported; hashes are pinned to Hugging Face revision `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239`.

Other options:

- `languages`: override the advertised codes (useful for script-variant packs such as Serbian Latin or Uzbek).
- `inferenceTimeoutMs` (default 300000), `downloadSources` (default `https://huggingface.co` and `https://hf-mirror.com`; an explicit `downloadSource` in the prepare UI uses only that origin).
- `dataRoot`: absolute cache directory. The bundle patch sets it with DSH's `dshHomePath('speech-to-text', 'tinyasr')`; when omitted, `~/.dsh/speech-to-text/tinyasr` is used.

## Platform support

- Windows x64: `bin/tinyasr-helper.exe` is prebuilt from the pinned TinyASR source and ready to use.
- Windows ARM64: build the helper from source and replace the binary.
- Linux / macOS: build the helper from source. In this repository run `bash tools/build-helper.sh` (needs Rust 1.85+ and the platform toolchain) or `cargo build --release` inside `tinyasr-helper/`, then copy `target/release/tinyasr-helper` to `dsh-tinyasr-voice/bin/tinyasr-helper` (no `.exe`). The plugin looks for `tinyasr-helper.exe` on Windows and `tinyasr-helper` elsewhere.

## How it works

- `index.js` registers a `host-local` provider with `ctx.speechToText`. Preparation downloads, unzips, and verifies the assets; transcription converts the canonical 16 kHz mono PCM16 WAV into f32 samples and pipes them to the helper's stdin. If the helper binary is missing, preparation fails with a reinstall message.
- `tinyasr-helper/src/main.rs` (folder `tinyasr-helper`) links the TinyASR Rust library at GitHub `dkaraush/tinyasr` commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (API version 10, vendored under `vendor/tinyasr`). It runs the full-context `Transcription` pass and prints `{"text","audioSeconds","inferenceSeconds"}`.
- The helper is one-shot: each recording loads the model. Model assets are cached under `dataRoot` and reused after restarts.

## Privacy

- Recordings stay on the machine; the only network access is downloading the pinned model files from Hugging Face (or the configured mirror/origin).
- SHA-256 and size checks are enforced before any downloaded asset is used.
- No telemetry, analytics, or credentials are collected.

## Limitations

- DSH records a complete clip and transcribes it after Stop; TinyASR's streaming mode is not used.
- `id` and `ms` may appear as bare codes in DSH's language menu; display names would require an upstream Voice input change.
- The bundled helper targets `x86_64-pc-windows-msvc`; other targets must build it from source.
- The speech API used here is marked experimental upstream; future DSH releases may require changes.

## Development

```powershell
node --check dsh-tinyasr-voice/index.js
# rebuild the helper from the vendored source (repo root)
pwsh tools/build-helper.ps1
```

Third-party components: TinyASR (Apache-2.0; vendored source under `vendor/tinyasr`) and Silero VAD (MIT, used through the TinyASR model files). Model weights are downloaded at use time and are not distributed with this bundle.
