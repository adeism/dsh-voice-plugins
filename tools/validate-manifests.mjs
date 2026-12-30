// Validate plugin manifests/files and scan repository text for private or machine-specific data.
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const plugins = ['dsh-tinyasr-voice', 'dsh-talkback']
const failures = []
const fail = (message) => { failures.push(message); console.error('FAIL:', message) }

async function exists(file) {
  try { await stat(file); return true } catch { return false }
}

for (const name of plugins) {
  const dir = path.join(root, name)
  const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
  if (pkg.name !== name) fail(`${name}: package.json name is ${pkg.name}`)
  if (!pkg.dsh || !pkg.dsh.bundle || typeof pkg.dsh.bundle.patch !== 'string') fail(`${name}: missing dsh.bundle.patch`)
  else if (!(await exists(path.join(dir, pkg.dsh.bundle.patch)))) fail(`${name}: patch file missing`)
  if (pkg.exports && !pkg.exports['./package.json']) fail(`${name}: exports must expose ./package.json`)
  if (pkg.exports && !pkg.exports['./locale/*.json']) fail(`${name}: exports must expose ./locale/*.json`)
  if (pkg.exports && !pkg.exports['./icon']) fail(`${name}: exports must expose ./icon`)
  if (pkg.dsh && pkg.dsh.client) {
    if (!pkg.exports || !pkg.exports['./client']) fail(`${name}: dsh.client without ./client export`)
    const target = pkg.exports && pkg.exports['./client']
    const rel = typeof target === 'string' ? target : target && target.default
    if (!rel || !(await exists(path.join(dir, rel)))) fail(`${name}: client export target missing`)
  }
  for (const entry of pkg.files ?? []) {
    if (entry.includes('*')) {
      const parent = path.join(dir, path.dirname(entry))
      const base = path.basename(entry).replace(/\*/g, '.*')
      const re = new RegExp('^' + base + '$')
      const names = await readdir(parent).catch(() => [])
      if (!names.some((file) => re.test(file))) fail(`${name}: files glob matched nothing: ${entry}`)
    } else if (!(await exists(path.join(dir, entry)))) {
      fail(`${name}: files entry missing: ${entry}`)
    }
  }
  for (const localeFile of ['locale/en.json', 'locale/id.json']) {
    const file = path.join(dir, localeFile)
    if (await exists(file)) {
      const data = JSON.parse(await readFile(file, 'utf8'))
      if (!data.meta || !data.meta.title || !data.meta.description) fail(`${name}: ${localeFile} meta incomplete`)
    }
  }
}

// Scan our own text files (not vendored upstream source) for private identifiers and absolute personal paths.
const textExt = /\.(md|json|js|mjs|cjs|ps1|sh|yml|yaml|toml)$/i
const skipDirs = new Set(['.git', 'node_modules', 'target', 'vendor', 'tmp'])
const privatePatterns = [
  ['windows-user-path', /[A-Za-z]:\\(?:Users|Github)\\/i],
  ['home-path', /\/home\/[A-Za-z0-9._-]+\//],
  ['personal-email', /[A-Za-z0-9._%+-]+@gmail\.com/i],
  ['api-key', /\bsk-[A-Za-z0-9_-]{16,}\b/],
  ['github-token', /\b(?:gho|ghp|ghs)_[A-Za-z0-9]{10,}\b/],
  ['device-name', /Spirit DTS2/i],
]
const selfPath = fileURLToPath(import.meta.url)
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue
      await walk(path.join(dir, entry.name))
    } else if (textExt.test(entry.name)) {
      const file = path.join(dir, entry.name)
      if (file === selfPath) continue
      const text = await readFile(file, 'utf8')
      for (const [label, re] of privatePatterns) {
        if (re.test(text)) fail(`privacy scan (${label}) matched ${path.relative(root, file)}`)
      }
    }
  }
}
await walk(root)

if (failures.length > 0) {
  console.error(`\n${failures.length} problem(s) found`)
  process.exit(1)
}
console.log('Manifests and privacy scan OK for:', plugins.join(', '))
