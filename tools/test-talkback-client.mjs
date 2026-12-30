// Smoke-test the talkback client factory offline: it must register both slots.
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const clientPath = fileURLToPath(new URL('../dsh-talkback/client.js', import.meta.url))
let definition
const sandbox = {
  window: { __ModuleLoader__: { load(d) { definition = d } } },
  console, setTimeout, clearTimeout, performance, Uint8Array, DataView, AudioContext: class {},
}
vm.runInNewContext(await readFile(clientPath, 'utf8'), sandbox)
if (!definition || definition.id !== 'dsh-talkback') throw new Error('client definition not registered')

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (value) => [value, () => {}],
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
  useCallback: (fn) => fn,
}
const registered = []
const ctx = {
  remote: { speech: {}, readAloud: {} },
  effect(fn) { return fn() },
  locale: { register: () => () => {} },
  slots: {
    inject(_name, fn) { return fn() },
    register(options, component) { registered.push({ name: options.name, id: options.id, component: typeof component }) },
  },
}
const module = definition.factory((name) => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
})
for (const required of ['slots', 'locale', 'remote', 'remote:speech', 'remote:readAloud']) {
  if (!module.inject.includes(required)) throw new Error('missing client inject: ' + required)
}
module.apply(ctx)
console.log('factory inject:', module.inject.join(','))
console.log('slots registered:', JSON.stringify(registered))
if (registered.length !== 2) throw new Error('expected two slot registrations')
if (!registered.some((entry) => entry.name === 'conversation.input.right' && entry.id === 'talkback')) throw new Error('Talkback toggle slot missing')
if (!registered.some((entry) => entry.name === 'conversation.chat.assistant-actions' && entry.id === 'talkback-latest')) throw new Error('reply watcher slot missing')
console.log('OK')
