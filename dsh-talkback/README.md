# Hands-free talkback

Adds a **Talkback** toggle to the composer tool row. While it is on:

1. the microphone is recorded and capture stops by itself after about 1.2 seconds of silence (or at the speech service's duration limit);
2. the clip is transcribed by the selected DSH speech provider (for example the local TinyASR provider in `dsh-tinyasr-voice`), inserted into the draft and **submitted automatically**;
3. the plugin waits for the new finalized assistant reply;
4. the reply is read aloud through DSH **Read aloud**, using the Windows Indonesian voice **Microsoft Andika** registered by this bundle's Host half;
5. the plugin starts listening again after playback ends. Click **Talkback** again to stop the loop at any time.

Use headphones in a continuous loop; otherwise the microphone can hear the spoken reply.

## Requirements

- Official **Voice input** plugin enabled with a ready recognizer (TinyASR, SenseVoice small, or DeepSeek cloud as configured by you).
- Official **Read aloud** plugin enabled (it supplies the read-aloud Remote this plugin drives).
- **Windows** with the Indonesian TTS voice **Microsoft Andika (id-ID)** installed (Windows Settings → Time & language → Speech → Add voices). No model download or DeepSeek credential is needed for speech on Windows.
- A page refresh (or restart of DSH Desktop) after first installing this bundle so the client module registers its Talkback button.

### Platform behaviour

- On Windows the bundle patch sets the `text-to-speech` row's `defaultProvider` to `windows-andika`, so Read aloud (both the per-reply button and Talkback's automatic playback) uses the local Windows voice.
- On non-Windows the bundle's patch disables the talkback row and keeps `defaultProvider: deepseek-tts`, leaving the official Read aloud unchanged. A port of the Host TTS provider to another platform would need a local synthesizer plus a change in `cordis.patch.yml` and `index.js`.

## Fast replies and thinking level

Talkback answers through the same agent as the current session, so pick a fast model for that conversation in the composer's model selector. Each model declares its default reasoning effort (`defaultReasoningEffort` in the provider/model config; many local models default to `off`). Reasoning effort can be raised or lowered per conversation or in model settings. The bundle does not override the model; freshly created agents keep the profile's configured default (`agent-default-model`).

## How it works

- `index.js` (Host) registers a `host-local` text-to-speech provider (`windows-andika`, 16 kHz mono 16-bit PCM, voice `andika`, up to 2000 characters per request). `tts-andika.ps1` calls the WinRT `Windows.Media.SpeechSynthesis.SpeechSynthesizer` with the id-ID voice and writes a temporary WAV; the Host strips its header and streams PCM. A typical sentence synthesizes in well under a second.
- `client.js` (Client) adds a compact toggle in `conversation.input.right`. It captures audio with `MediaRecorder` and measures an `AnalyserNode` RMS level. The speech threshold adapts to the microphone noise floor (first ~480 ms calibration, then threshold = clamp(noise × 2.2 + 0.008, 0.015–0.09)); capture stops after 1.2 s of silence or at most 30 s of continuous speech, waits up to 15 s for speech to begin, and never exceeds the catalog duration limit. The clip is resampled to 16 kHz mono PCM16 WAV and sent through `ctx.remote.speech.transcribe`. It inserts text with `inputActions.insertText` and calls `inputActions.submit`.
- Talkback follows the microphone selected in the official Voice input settings (`localStorage` key containing `voice-input.microphone`); if that device is unavailable it falls back to the system default.
- A hidden entry in `conversation.chat.assistant-actions` remembers the latest finalized assistant message id; once a new finalized message exists after submit, the client calls `ctx.remote.readAloud.plan` / `synthesize` and plays the PCM frames with Web Audio.
- The client module declares `inject: ['slots', 'locale', 'remote', 'remote:speech', 'remote:readAloud']` so both official Remotes are available, and registers its slots directly in `apply`.

## Configuration and limits

- Host row `talkback-windows-tts` accepts optional `providerId`, `voice`, `displayName`, and `maxCharacters` overrides.
- VAD calibration, silence time, wait-for-speech time, and maximum utterance are constants in `client.js` (noise calibration ~480 ms, silence 1200 ms, wait 15000 ms, maximum utterance 30000 ms).
- One request to the Windows synthesizer accepts up to 2000 characters; Read aloud splits longer replies into segments. Code blocks, tables, and formulas are omitted by Read aloud's text extraction.
- The loop waits up to 15 minutes for a reply before asking again; a permission error or pressing Talkback stops it. Transcripts are sent without review, so a misrecognition is submitted immediately.
- While the agent is busy, `inputActions.submit()` queues the message (shown above the composer) and Talkback stays on **Thinking…** until that turn finishes. This is DSH's normal queueing behaviour.
- Optional diagnostics: set `localStorage['dsh-talkback.debug'] = '1'` in the DSH page and reload to append `rms … thr … speech` to the button's tooltip while listening. Leave it unset for normal use.
- Verified in DSH Desktop 0.4.0-rc.2 on Windows: the Talkback button appears and toggles; with a working microphone, speech (RMS well above the adaptive threshold) triggers auto-stop after silence, transcription, and a queued message; **Plugins > Read aloud** shows Voice = `andika` and clicking **Read aloud** switches to **Stop reading** while audio plays. Automatic end-to-end playback of the new reply and re-listening after speech depend on the agent finishing its turn and were not fully observed in automated tests.

## Troubleshooting

- **No Talkback button**: confirm both official plugins are enabled and the plugin row shows *Running*; refresh or fully restart DSH. The toggle sits in the composer tool row left of the model selector.
- **Talkback keeps saying Listening…**: it is probably hearing silence (wrong or muted microphone). Choose the correct device under **Plugins > Voice input > details → Input device**, unmute the mic, and optionally enable the diagnostics flag above to inspect `rms` versus `thr`.
- **Stuck on Thinking…**: the agent is still working or your message was queued. Wait for the turn to finish; the reply is read once finalized.
- **No sound**: verify **Read aloud → Voice** is `andika`, the Windows Indonesian voice is installed, the output device works, and the `text-to-speech` row uses `defaultProvider: windows-andika` (Windows).
- **Auto-send mistakes**: transcripts are sent without review by design; keep the Talkback toggle off when you do not want voice submissions.

## Development

```powershell
node --check dsh-talkback/index.js
node --check dsh-talkback/client.js
node tools/test-talkback-client.mjs   # offline client factory smoke test
node tools/test-talkback-tts.mjs      # Windows only: synthesize a sample into tmp/
```

Third-party components: none bundled in this plugin; it uses the Windows-bundled Microsoft Andika voice and DSH's existing experimental speech services. The optional TinyASR provider lives in `dsh-tinyasr-voice`.
