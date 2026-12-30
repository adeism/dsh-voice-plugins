/**
 * Host half of dsh-talkback: registers the Windows Indonesian voice (Microsoft Andika,
 * WinRT SpeechSynthesizer) as a local `text-to-speech` provider so DSH Read aloud and the
 * talkback client can synthesize speech without a cloud credential.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const inject = ['textToSpeech']

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, 'tts-andika.ps1')
/** Andika id-ID output verified on Windows 11: 16 kHz mono 16-bit PCM. */
const SAMPLE_RATE = 16000
const MAX_CHARACTERS = 2000
const CHUNK_BYTES = 32000

function extractPcm(wav) {
  if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Windows TTS returned an invalid WAV file')
  }
  let offset = 12
  let rate = 0
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4)
    const size = wav.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') rate = wav.readUInt32LE(body + 4)
    if (id === 'data') {
      if (rate !== SAMPLE_RATE) throw new Error(`Windows TTS returned ${rate || 'unknown'} Hz audio; expected ${SAMPLE_RATE} Hz`)
      return wav.subarray(body, Math.min(wav.length, body + size))
    }
    offset = body + size + (size % 2)
  }
  throw new Error('Windows TTS WAV has no data chunk')
}

/**
 * @param ctx - Host context carrying the experimental `textToSpeech` registry.
 * @param config - optional provider id/name/voice overrides.
 */
export function apply(ctx, config = {}) {
  const providerId = typeof config.providerId === 'string' && config.providerId.length > 0 ? config.providerId : 'windows-andika'
  const voice = typeof config.voice === 'string' && config.voice.length > 0 ? config.voice : 'andika'
  const displayName = typeof config.displayName === 'string' && config.displayName.length > 0 ? config.displayName : 'Windows TTS (Microsoft Andika, id-ID)'
  const maxCharacters = Number.isInteger(config.maxCharacters) && config.maxCharacters > 0 ? config.maxCharacters : MAX_CHARACTERS

  const provider = {
    info: {
      id: providerId,
      name: displayName,
      location: 'host-local',
      audio: { encoding: 'pcm-s16le', sampleRate: SAMPLE_RATE },
      maxCharacters,
      voices: [voice],
    },
    async *synthesize(input, signal) {
      signal.throwIfAborted()
      if (input.voice !== voice) throw new Error(`Windows TTS voice is not offered: ${input.voice}`)
      const text = typeof input.text === 'string' ? input.text : ''
      if (text.trim() === '') return
      if (text.length > maxCharacters) throw new Error(`Text exceeds ${maxCharacters} characters for one Windows TTS request`)

      const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-talkback-'))
      const textFile = path.join(dir, 'text.txt')
      const wavFile = path.join(dir, 'speech.wav')
      try {
        await writeFile(textFile, text, 'utf8')
        await new Promise((resolve, reject) => {
          const powershell = process.env.SystemRoot
            ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
            : 'powershell.exe'
          const child = spawn(powershell, [
            '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT,
            '-TextFile', textFile, '-OutFile', wavFile,
          ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
          let diagnostic = ''
          child.stderr.on('data', (chunk) => { if (diagnostic.length < 4096) diagnostic += chunk.toString('utf8') })
          const onAbort = () => { try { child.kill() } catch { /* already gone */ } }
          if (signal.aborted) onAbort()
          else signal.addEventListener('abort', onAbort, { once: true })
          child.on('error', (error) => {
            signal.removeEventListener('abort', onAbort)
            reject(new Error(`cannot start Windows TTS: ${error.message}`))
          })
          child.on('close', (code) => {
            signal.removeEventListener('abort', onAbort)
            if (signal.aborted) reject(Object.assign(new Error('TinyASR talkback synthesis aborted'), { name: 'AbortError' }))
            else if (code !== 0) reject(new Error(`Windows TTS failed${diagnostic.trim() ? `: ${diagnostic.trim().split(/\r?\n/)[0]}` : ''}`))
            else resolve()
          })
        })
        signal.throwIfAborted()
        const pcm = extractPcm(await readFile(wavFile))
        for (let offset = 0; offset < pcm.length; offset += CHUNK_BYTES) {
          signal.throwIfAborted()
          yield pcm.subarray(offset, Math.min(pcm.length, offset + CHUNK_BYTES))
        }
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => {})
      }
    },
  }

  ctx.effect(() => {
    const unregister = ctx.textToSpeech.register(provider)
    return async () => { await unregister() }
  })
}
