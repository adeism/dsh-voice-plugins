/**
 * Client half of dsh-talkback.
 *
 * Adds a Talkback toggle to the composer tool row. While active it:
 *   1. records the microphone and stops by itself after ~1.2 s of silence,
 *   2. transcribes with the selected DSH speech provider (TinyASR), inserts + submits,
 *   3. waits until the new finalized reply appears (Read aloud watcher),
 *   4. reads that reply through the Read aloud Remote (which now uses the Windows Andika
 *      provider registered by this bundle's Host half), and
 *   5. starts listening again.
 */
window.__ModuleLoader__.load({
  id: 'dsh-talkback',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'talkback'

    const en = {
      title: 'Talkback',
      idle: 'Talkback',
      hint: 'Talkback: click to start hands-free voice conversation. Click again to stop.',
      'phase.idle': 'Starting…',
      'phase.listening': 'Listening…',
      'phase.transcribing': 'Writing…',
      'phase.waiting': 'Thinking…',
      'phase.speaking': 'Speaking…',
      'phase.cooldown': 'Listening…',
      noMic: 'This browser cannot record audio.',
      tooLong: 'The recording exceeds the speech service limit.',
      conflict: 'Your draft changed; the transcript could not be inserted.',
      noReply: 'No reply was received in time.',
    }
    const DICTS = { zh: en, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en }

    // Latest finalized assistant message per session, captured from the assistant action row.
    const latestReply = new Map()

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    function encodeWave(samples) {
      const bytes = new Uint8Array(44 + samples.length * 2)
      const view = new DataView(bytes.buffer)
      const text = (at, value) => { for (let i = 0; i < value.length; i += 1) bytes[at + i] = value.charCodeAt(i) }
      text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt ')
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
      view.setUint32(24, 16000, true); view.setUint32(28, 32000, true)
      view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data')
      view.setUint32(40, samples.length * 2, true)
      for (let i = 0; i < samples.length; i += 1) {
        const value = Math.max(-1, Math.min(1, samples[i]))
        view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true)
      }
      return bytes
    }

    function audioBase64(bytes) {
      let text = ''
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
      return btoa(text)
    }

    function frameBytes(base64) {
      const binary = atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      return bytes
    }

    /** Read the microphone chosen in the official Voice input settings, if any. */
    function savedMicrophoneId() {
      try {
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i)
          if (!key || !key.includes('voice-input.microphone')) continue
          const raw = localStorage.getItem(key)
          if (!raw) continue
          const value = JSON.parse(raw)
          const id = value?.id ?? value?.value?.id ?? value?.state?.id
          if (typeof id === 'string' && id.length > 0) return id
        }
      } catch { /* no saved preference */ }
      return ''
    }

    /** Stream PCM16 mono chunks back to back; mirrors the Read aloud client player. */
    function createPcmPlayer() {
      const context = new AudioContext()
      const playing = new Set()
      let end = 0
      return {
        enqueue(pcm, sampleRate) {
          const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength)
          const buffer = context.createBuffer(1, Math.max(1, pcm.byteLength >> 1), sampleRate)
          const channel = buffer.getChannelData(0)
          for (let i = 0; i < channel.length; i += 1) channel[i] = view.getInt16(i * 2, true) / 32768
          const source = context.createBufferSource()
          source.buffer = buffer
          source.connect(context.destination)
          const start = Math.max(end, context.currentTime + 0.03)
          source.start(start)
          end = start + buffer.duration
          playing.add(source)
          source.addEventListener('ended', () => { playing.delete(source) }, { once: true })
        },
        bufferedSeconds() { return Math.max(0, end - context.currentTime) },
        close() {
          for (const source of playing) { try { source.stop() } catch { /* ended */ } }
          playing.clear()
          void context.close().catch(() => {})
        },
      }
    }

    function WatchLatestAssistant({ sessionId, messageId }) {
      React.useEffect(() => {
        if (typeof sessionId === 'string' && typeof messageId === 'string') latestReply.set(sessionId, messageId)
      }, [sessionId, messageId])
      return null
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote:speech', 'remote:readAloud'],
      apply(ctx) {
        try { ctx.effect(() => ctx.locale.register(NS, DICTS)) } catch { /* English labels remain as fallback */ }
        const remote = () => {
          const services = ctx.remote
          if (!services || !services.speech || !services.readAloud) throw new Error('Speech or Read aloud service is not available')
          return services
        }

          function TalkbackButton(props) {
            const { sessionId, inputActions } = props
            const t = typeof props.t === 'function' ? props.t : (key) => en[key] ?? key
            const [active, setActive] = React.useState(false)
            const [phase, setPhase] = React.useState('idle')
            const [notice, setNotice] = React.useState('')
            const [debug, setDebug] = React.useState('')
              const activeRef = React.useRef(false)
            const phaseRef = React.useRef('idle')
            const abortRef = React.useRef(null)
            const playerRef = React.useRef(null)
            const generation = React.useRef(0)

            const updatePhase = (next) => { phaseRef.current = next; setPhase(next) }

            const stopAll = React.useCallback(() => {
              generation.current += 1
              activeRef.current = false
              setActive(false)
              const abort = abortRef.current
              abortRef.current = null
              if (abort !== null) abort.abort()
              const player = playerRef.current
              playerRef.current = null
              if (player !== null) { try { player.close() } catch { /* closed */ } }
              phaseRef.current = 'idle'
              setPhase('idle')
              setDebug('')
            }, [])

            React.useEffect(() => () => { stopAll() }, [stopAll])
            React.useEffect(() => { stopAll(); setNotice('') }, [sessionId, stopAll])

            async function listenOnce(signal, run) {
              if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') throw Object.assign(new Error(t('noMic')), { name: 'NoMic' })
              const catalogResult = await remote().speech.catalog()
              if (!catalogResult.ok) throw new Error(catalogResult.error?.message ?? 'Speech recognition is unavailable')
              const catalog = catalogResult.value
              const selection = catalog.selection
              setNotice('')
              const deviceId = savedMicrophoneId()
              let stream
              try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, ...(deviceId === '' ? {} : { deviceId: { exact: deviceId } }) }, video: false })
              } catch (first) {
                if (deviceId === '') throw first
                stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
              }
              let audioContext
              let recorder
              try {
                audioContext = new AudioContext()
                await audioContext.resume().catch(() => {})
                const analyser = audioContext.createAnalyser()
                analyser.fftSize = 2048
                const sourceNode = audioContext.createMediaStreamSource(stream)
                const silentGain = audioContext.createGain()
                silentGain.gain.value = 0
                sourceNode.connect(analyser)
                analyser.connect(silentGain)
                silentGain.connect(audioContext.destination)
                recorder = new MediaRecorder(stream)
                const chunks = []
                recorder.ondataavailable = (event) => { if (event.data && event.data.size > 0) chunks.push(event.data) }
                const started = new Promise((resolve, reject) => {
                  recorder.onstart = () => resolve()
                  recorder.onerror = () => reject(new Error('Microphone recording failed'))
                })
                recorder.start()
                await started
                updatePhase('listening')
                const maxDuration = Math.max(1, Math.min(catalog.maxDurationSeconds ?? 120, 120))
                const startedAt = performance.now()
                const samples = new Float32Array(analyser.fftSize)
                let hasSpeech = false
                let lastLoud = startedAt
                let aborted = false
                let noiseAvg = 0
                let calibration = 0
                let lastDebug = 0
                const debugEnabled = (() => { try { return localStorage.getItem('dsh-talkback.debug') === '1' } catch { return false } })()
                const MAX_UTTERANCE_MS = 30000
                for (;;) {
                  if (signal.aborted || generation.current !== run) { aborted = true; break }
                  await sleep(80)
                  if (signal.aborted || generation.current !== run) { aborted = true; break }
                  analyser.getFloatTimeDomainData(samples)
                  let sum = 0
                  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i]
                  const rms = Math.sqrt(sum / samples.length)
                  const now = performance.now()
                  if (!hasSpeech) {
                    if (calibration < 6) { noiseAvg = (noiseAvg * calibration + rms) / (calibration + 1); calibration += 1 }
                    else noiseAvg = noiseAvg * 0.97 + rms * 0.03
                  }
                  const threshold = Math.min(0.09, Math.max(0.015, noiseAvg * 2.2 + 0.008))
                  if (debugEnabled && now - lastDebug > 400) {
                    lastDebug = now
                    setDebug(`rms ${rms.toFixed(3)} thr ${threshold.toFixed(3)}${hasSpeech ? ' speech' : ''}`)
                  }
                  if (rms > threshold) { hasSpeech = true; lastLoud = now }
                  if (hasSpeech && now - lastLoud > 1200) break
                  if (hasSpeech && now - startedAt > MAX_UTTERANCE_MS) break
                  if (!hasSpeech && now - startedAt > 15000) break
                  if (now - startedAt > (maxDuration - 0.4) * 1000) break
                }
                const stopped = recorder.state === 'recording'
                  ? new Promise((resolve) => { recorder.onstop = resolve; recorder.stop() })
                  : Promise.resolve()
                await stopped
              if (aborted || !hasSpeech || chunks.length === 0) return null
                const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' })
                const decoded = await audioContext.decodeAudioData(await blob.arrayBuffer())
                const duration = Math.min(decoded.duration, maxDuration)
                const offline = new OfflineAudioContext(1, Math.max(1, Math.floor(duration * 16000)), 16000)
                const source = offline.createBufferSource()
                source.buffer = decoded
                source.connect(offline.destination)
                source.start()
                const rendered = await offline.startRendering()
                const wav = encodeWave(rendered.getChannelData(0))
                if (wav.byteLength > (catalog.maxAudioBytes ?? 4 * 1024 * 1024)) throw new Error(t('tooLong'))
                updatePhase('transcribing')
                const result = await remote().speech.transcribe({
                  audioBase64: audioBase64(wav),
                  providerId: selection.providerId,
                  language: selection.language,
                }, signal)
                if (signal.aborted || generation.current !== run) return null
                if (!result.ok) throw new Error(result.error?.message ?? 'Speech recognition failed')
                const text = result.value.text
                return typeof text === 'string' && text.trim() !== '' ? text : null
              } finally {
                stream.getTracks().forEach((track) => { track.stop() })
                if (audioContext !== undefined) await audioContext.close().catch(() => {})
              }
            }

            async function waitForReply(sid, previousId, signal, run) {
              const deadline = Date.now() + 15 * 60 * 1000
              while (!signal.aborted && generation.current === run && Date.now() < deadline) {
                const latest = latestReply.get(sid) ?? null
                if (latest !== null && latest !== previousId) return latest
                await sleep(300)
              }
              return null
            }

            async function speakReply(sid, messageId, signal) {
              const player = createPcmPlayer()
              playerRef.current = player
              try {
                const result = await remote().readAloud.plan({ sessionId: sid, messageId }, signal)
                if (!result.ok) throw new Error(result.error?.message ?? 'Read aloud is unavailable')
                const plan = result.value
                for (const segment of plan.segments) {
                  if (signal.aborted) return
                  const request = { sessionId: sid, messageId, seq: plan.seq, voice: plan.voice, start: segment.start, end: segment.end }
                  for await (const frame of remote().readAloud.synthesize(request, signal)) {
                    if (signal.aborted) return
                    player.enqueue(frameBytes(frame.pcm), plan.sampleRate)
                  }
                }
                while (!signal.aborted && player.bufferedSeconds() > 0.05) await sleep(120)
              } catch (error) {
                if (!signal.aborted) setNotice(error instanceof Error ? error.message : String(error))
              } finally {
                if (playerRef.current === player) playerRef.current = null
                try { player.close() } catch { /* closed */ }
              }
            }

            async function runLoop() {
              const run = ++generation.current
              const signal = abortRef.current.signal
              while (activeRef.current && !signal.aborted && generation.current === run) {
                let text = null
                try {
                  text = await listenOnce(signal, run)
                } catch (error) {
                  if (signal.aborted || generation.current !== run) return
                  setNotice(error instanceof Error ? error.message : String(error))
                  if (error && (error.name === 'NotAllowedError' || error.name === 'NotFoundError' || error.name === 'NoMic')) {
                    stopAll()
                    return
                  }
                  updatePhase('idle')
                  await sleep(1200)
                  continue
                }
                if (!activeRef.current || signal.aborted || generation.current !== run) return
                if (!text) continue
                const previousId = latestReply.get(sessionId) ?? null
                if (!inputActions.insertText(text, inputActions.captureInsertion())) { setNotice(t('conflict')); continue }
                inputActions.submit()
                updatePhase('waiting')
                const replyId = await waitForReply(sessionId, previousId, signal, run)
                if (!activeRef.current || signal.aborted || generation.current !== run) return
                if (replyId === null) { setNotice(t('noReply')); continue }
                updatePhase('speaking')
                await speakReply(sessionId, replyId, signal)
                if (!activeRef.current || signal.aborted || generation.current !== run) return
                updatePhase('cooldown')
                await sleep(500)
              }
            }

            const toggle = () => {
              if (activeRef.current) { stopAll(); return }
              if (!inputActions || typeof sessionId !== 'string') return
              activeRef.current = true
              setActive(true)
              setNotice('')
              setDebug('')
              generation.current += 1
              abortRef.current = new AbortController()
              phaseRef.current = 'idle'
              setPhase('idle')
              void runLoop().catch((error) => {
                setNotice(error instanceof Error ? error.message : String(error))
                stopAll()
              })
            }

            if (typeof sessionId !== 'string' || !inputActions) return null
            const label = active ? (notice || t(`phase.${phase}`)) : t('idle')
            return h('button', {
              type: 'button',
              'aria-label': `${t('title')}: ${label}`,
              'aria-pressed': active,
              title: notice || (active && debug ? `${t('hint')} | ${debug}` : t('hint')),
              onClick: toggle,
              style: {
                display: 'inline-flex', alignItems: 'center', gap: '6px', height: '28px', padding: '0 8px',
                borderRadius: '8px', border: active ? '1px solid #3F77D8' : '1px solid var(--dsh-color-border, rgba(128,128,128,0.35))',
                background: active ? 'rgba(63,119,216,0.14)' : 'transparent', color: 'inherit',
                font: 'inherit', fontSize: '12px', lineHeight: '16px', cursor: 'pointer', whiteSpace: 'nowrap',
                maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis',
              },
            }, h('span', {
              'aria-hidden': true,
              style: { width: '8px', height: '8px', flex: '0 0 auto', borderRadius: '50%', background: active ? '#3F77D8' : 'currentColor', opacity: active ? 1 : 0.5 },
            }), label)
          }

          ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
            name: 'conversation.input.right', id: 'talkback', order: 30, locale: NS,
          }, TalkbackButton))
          ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
            name: 'conversation.chat.assistant-actions', id: 'talkback-latest', order: 30,
          }, WatchLatestAssistant))
      },
    }
  },
})
