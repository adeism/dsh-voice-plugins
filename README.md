# DSH voice plugins

Local, privacy-friendly voice add-ons for DeepSeek Harness (DSH) Desktop:

| Plugin | What it does |
|---|---|
| [`dsh-tinyasr-voice`](dsh-tinyasr-voice/README.md) | Adds a local **TinyASR** recognizer (`id-ms` Indonesian/Malay by default) to the official **Voice input** plugin. Audio stays on the machine. |
| [`dsh-talkback`](dsh-talkback/README.md) | Adds a hands-free **Talkback** toggle: auto-stop on silence, auto-send, read the reply aloud through **Read aloud** with the Windows Indonesian voice (**Microsoft Andika**), then listen again. |

Both are ordinary DSH bundles (Host + Client where needed); nothing is published to npm and no DSH internals are patched.

## Requirements

- **DSH Desktop 0.4.x** (tested with 0.4.0-rc.2). The speech services these plugins use are marked experimental upstream, so a future DSH release may need small adaptations.
- Official **Voice input** plugin enabled for TinyASR (and for Talkback).
- Official **Read aloud** plugin enabled for Talkback.
- **Windows x64** for the bundled TinyASR helper binary (`bin/tinyasr-helper.exe`) and for Talkback's Windows TTS. On Linux/macOS you can rebuild the TinyASR helper (see below); Talkback is disabled on non-Windows by its bundle patch and leaves DSH's default TTS provider untouched.
- For Talkback: the Windows voice **Microsoft Andika (id-ID)** installed. Windows Settings → Time & language → Speech → Add a voice → Indonesian (Indonesia).
- Node.js 20+ only for development/tests.

## Install (local plugin folder)

1. Clone or copy this repository to any folder, e.g. `git clone https://github.com/<you>/dsh-voice-plugins`.
2. In DSH open **Plugins → Add plugin** and choose each plugin folder:
   - `dsh-tinyasr-voice`
   - `dsh-talkback`
   (Local directories are linked into the profile; keep the repo where it is or re-add it after moving.)
3. Open **Plugins → Voice input → details**, choose **TinyASR** under **Recognition service**, click **Download and prepare** (~34 MB for `id-ms` + VAD + paragraph model, pinned SHA-256, Hugging Face with HF-Mirror fallback).
4. Optional: choose your microphone under **Input device** in the same page. Talkback follows this choice; if it is unset/unavailable it uses the system default.
5. Refresh DSH Desktop if a client button does not appear immediately (if a refresh is unavailable, fully quit and reopen DSH).

### Use Talkback (Windows)

1. Enable **Read aloud** and **Voice input**, pick a recognizer in Voice input, and pick a case model for the conversation. For fast spoken replies choose a fast model and a low/off reasoning effort in the model selector or model settings.
2. Click **Talkback** in the composer tool row. Speak and pause for about 1.2 s: the clip is sent automatically, the reply is read aloud with Andika, then listening resumes.
3. Click **Talkback** again to stop the loop. Headphones are recommended so the microphone does not hear the spoken reply.

While the agent is busy, DSH queues the submitted transcript (shown above the composer) and Talkback stays on *Thinking…* until that turn finishes; this is normal.

## Privacy

- TinyASR runs locally through the native helper; recordings never leave the machine. The only network access is downloading the pinned model assets from Hugging Face / HF-Mirror (or an origin you configure).
- Talkback records through the browser `MediaRecorder` and sends the WAV only to the speech provider you selected in DSH (TinyASR local, SenseVoice local, or DeepSeek cloud if you chose that).
- Speech synthesis in Talkback uses the Windows-bundled Microsoft Andika voice locally through WinRT; no DeepSeek credential or cloud TTS is required on Windows.
- No telemetry, analytics, API keys, tokens, or personal data are included in this repository. The only persisted browser settings are the microphone choice DSH Voice input already stores, and the optional Talkback debug flag (`localStorage['dsh-talkback.debug'] = '1'`).
- The optional helpers/tests work on local files only. Review `.gitignore` before committing your own files.

## Repository layout

```
dsh-tinyasr-voice/   DSH bundle: local TinyASR speech-to-text provider (index.js, locales, icon, helper exe)
dsh-talkback/        DSH bundle: hands-free client toggle + local Windows TTS provider
tinyasr-helper/      Rust CLI helper (stdin: f32le 16 kHz mono PCM; stdout: JSON transcript)
vendor/tinyasr/      Pinned upstream TinyASR Rust source (Apache-2.0) used to build the helper
tools/               Smoke tests, manifest validator, helper build scripts
.github/workflows/   Cross-platform CI (syntax, manifest hygiene, client factory smoke test)
```

## Development

```bash
# static checks + client factory smoke test (any OS)
node --check dsh-tinyasr-voice/index.js
node --check dsh-talkback/index.js
node --check dsh-talkback/client.js
node tools/test-talkback-client.mjs
node tools/validate-manifests.mjs

# Windows TTS provider test (requires the Microsoft Andika voice)
node tools/test-talkback-tts.mjs

# rebuild the native TinyASR helper and place it in the plugin bin directory
pwsh tools/build-helper.ps1            # Windows (x86_64-pc-windows-msvc)
bash tools/build-helper.sh             # Linux / macOS (needs Rust 1.85+; produces tinyasr-helper)
```

The vendored TinyASR source is pinned to commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (API version 10, Apache-2.0). Model assets are not in this repo: the provider downloads `models/<pack>.tzf.gz` + Silero VAD + optional `tinypar` from Hugging Face at revision `0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239` and verifies SHA-256 before use. A prebuilt Windows x64 `tinyasr-helper.exe` is included for convenience.

## Configuration notes

- **TinyASR model packs**: edit the row `speech-to-text-tinyasr` in the profile or use the plugin's config; `packs: [id-ms, en-es-it-pt]` recognizes more languages (all 38 pack names in `models/` are supported with pinned hashes). `defaultLanguage` applies when the recognition language is "Detect automatically".
- **Talkback** reroutes the `text-to-speech` row's `defaultProvider` to `windows-andika` on Windows. On other platforms it keeps `deepseek-tts` so the official Read aloud plugin is unaffected. Remove/edit that patch row if you prefer DeepSeek TTS on Windows.
- **Microphone**: Talkback follows the browser microphone saved by Voice input (`voice-input.microphone`); if unavailable it falls back to the system default. Change the device in **Plugins → Voice input → details**.
- **Thinking level / fast model**: these are DSH model settings, not plugin settings. Each model declares its default reasoning effort (some local models default to `off`) and can be changed per conversation or in model settings.

## Troubleshooting

- **No Talkback button**: confirm both official Voice input and Read aloud are enabled, reload the DSH page/restart DSH, and check that the plugin's row shows *Running* in Plugins. The button appears in the composer tool row left of the model selector.
- **TinyASR prepare fails**: check network access to `huggingface.co` (or set `downloadSources` to a reachable HF-compatible origin), disk space, and that the helper binary exists in `dsh-tinyasr-voice/bin/`.
- **Talkback keeps saying Listening…**: it probably hears silence. Set the correct microphone under Voice input, and optionally enable the diagnostic overlay with `localStorage['dsh-talkback.debug'] = '1'` (tooltip then shows `rms … thr … speech`). Ensure the microphone is not muted and the Windows input level is non-zero.
- **No sound**: confirm **Read aloud → Voice** shows `andika`; install the Windows Indonesian voice; make sure the `text-to-speech` row uses `defaultProvider: windows-andika` on Windows.
- **Long replies / code**: Read aloud omits code blocks, tables and formulas, and splits long replies into segments.

## License

Plugin code, helper CLI, and documentation: MIT (see [LICENSE](LICENSE)). Upstream TinyASR and model files: Apache-2.0. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Bahasa Indonesia (ringkas)

- `dsh-tinyasr-voice`: pengenal suara lokal TinyASR (Indonesia/Melayu) untuk plugin **Voice input** resmi. Di DSH: **Plugins → Add plugin → pilih folder `dsh-tinyasr-voice`**, lalu di **Voice input → details** pilih **TinyASR** dan klik **Download and prepare** (±34 MB, unduh dari Hugging Face/HF-Mirror, hash terverifikasi). Audio tidak keluar dari komputer.
- `dsh-talkback`: tombol **Talkback** di composer — otomatis berhenti merekam saat hening (~1,2 detik), mengirim transkrip, membacakan balasan lewat **Read aloud** dengan suara Indonesia bawaan Windows (**Microsoft Andika**), lalu mendengarkan lagi. Perlu **Voice input** dan **Read aloud** aktif serta suara Indonesia Windows terpasang. Khusus Windows; di OS lain plugin talkback dinonaktifkan dan TTS default DSH tidak diubah.
- Pilih mikrofon di **Voice input → Input device**; Talkback mengikuti pilihan itu. Gunakan headphone. Pilih model cepat dengan *thinking* rendah/off di pemilih model untuk balasan cepat.
- Jika tombol **Talkback** belum muncul: refresh halaman DSH atau tutup-lalu-buka DSH sepenuhnya. Jika Talkback terus `Listening…`, periksa mikrofon; aktifkan diagnostik dengan `localStorage['dsh-talkback.debug'] = '1'` untuk melihat `rms/thr` di tooltip tombol.
