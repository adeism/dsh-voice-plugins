// Windows-only: exercise the dsh-talkback Host TTS provider directly and write a WAV sample.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

if (process.platform !== 'win32') {
  console.log('SKIP: the Windows Andika TTS test only runs on Windows')
  process.exit(0)
}
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const mod = await import(pathToFileURL(path.join(root, 'dsh-talkback', 'index.js')).href)
let provider
mod.apply({
  textToSpeech: { register(p) { provider = p; return async () => {} } },
  effect(fn) { fn() },
}, {})

console.log('provider:', JSON.stringify({
  id: provider.info.id, name: provider.info.name, location: provider.info.location,
  audio: provider.info.audio, voices: provider.info.voices, maxCharacters: provider.info.maxCharacters,
}))
const text = 'Halo, ini adalah balasan asisten yang dibacakan dengan suara Indonesia bawaan Windows. Apakah Anda bisa mendengarnya dengan jelas?'
const started = Date.now()
const chunks = []
for await (const chunk of provider.synthesize({ text, voice: provider.info.voices[0] }, new AbortController().signal)) chunks.push(Buffer.from(chunk))
const pcm = Buffer.concat(chunks)
console.log('synthesis wall ms:', Date.now() - started, '| pcm bytes:', pcm.length, '| seconds:', (pcm.length / 2 / 16000).toFixed(2))
if (pcm.length < 32000) throw new Error('synthesis produced too little audio')

const header = Buffer.alloc(44)
header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8, 'ascii')
header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
header.write('data', 36, 'ascii'); header.writeUInt32LE(pcm.length, 40)
const outDir = path.join(root, 'tmp')
await mkdir(outDir, { recursive: true })
const outFile = path.join(outDir, 'talkback-andika.wav')
await writeFile(outFile, Buffer.concat([header, pcm]))
console.log('wrote', path.relative(root, outFile))

let aborted = false
try {
  const ac = new AbortController()
  ac.abort()
  for await (const _chunk of provider.synthesize({ text: 'Tes abort.' }, ac.signal)) { /* should not run */ }
} catch (error) {
  aborted = error?.name === 'AbortError'
}
console.log('abort honored:', aborted)
if (!aborted) throw new Error('abort was not honored')
console.log('OK')
