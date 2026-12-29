import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { extractChatMessages, selectActivity } from '../src/host-bridge.js'

const text = value => ({ kind: 'text', text: value })
const privateThought = { kind: 'reasoning', text: 'private reasoning' }
const reply = (blocks, status = 'running') => ({
  kind: 'assistant-step', visibility: 'visible', data: { turn: 2, step: 1, status, blocks },
})
const tool = root => ({ kind: 'tool-call', data: { root } })

function snapshot(entries, reason) {
  const nodes = new Map(entries)
  const order = entries.map(([key]) => key)
  const last = reason ? { status: 'closed', end: { data: { reason: { kind: reason } } } } : { status: 'open' }
  return {
    order, nodes,
    locations: { getTurn: turn => order.filter(key => nodes.get(key)?.data.turn === turn || nodes.get(key)?.data.root?.turn === turn) },
    navigation: { items: () => [{ response: 'private preview' }] },
    timeline: { turnOrder: [1, 2], turns: new Map([[2, last]]) },
  }
}

test('0.4 tracks only active work in the latest turn, including parallel tools', () => {
  const chat = snapshot([
    ['old', tool({ turn: 1, phase: 'start' })],
    ['step', reply([privateThought])],
    ['call', tool({ turn: 2, kind: 'tool-result' })],
  ])
  assert.equal(selectActivity(chat), 'thinking')
  chat.nodes.set('step', reply([privateThought, text('draft')]))
  assert.equal(selectActivity(chat), 'working')
  for (const phase of ['preparing', 'start']) {
    chat.nodes.set('call', tool({ turn: 2, phase }))
    assert.equal(selectActivity(chat), 'tool')
  }
  chat.nodes.set('call', tool({ turn: 2, kind: 'tool-result' }))
  chat.nodes.set('step', reply([text('done')], 'settled'))
  assert.equal(selectActivity(chat), 'busy')
  chat.nodes.set('step', reply([{ kind: 'tool-call', argsRaw: 'private' }]))
  assert.equal(selectActivity(chat), 'tool')
  chat.timeline.turns.set(2, { status: 'closed' })
  assert.equal(selectActivity(chat), 'busy')
})

test('0.4 reads ordered public blocks exactly once, including offscreen and interrupted replies', () => {
  const answer = reply([privateThought, text('answer'), { kind: 'image', attachment: 'private' },
    { kind: 'tool-call', argsRaw: 'private' }, { kind: 'other', text: 'private' }], 'settled')
  answer.data.finalNode = { blocks: answer.data.blocks }
  const chat = snapshot([
    ['u', { kind: 'user', data: { content: [{ type: 'text', text: 'question' }] } }],
    ['ctx', { kind: 'context', data: { content: [text('private')] } }],
    ['a', answer],
    ['tool', tool({ kind: 'tool-result', content: [text('private')] })],
    ['tail', { kind: 'turn-tail', data: { closing: answer.data } }],
    ['s', { kind: 'steering', data: { content: [{ type: 'image' }, text('continue')] } }],
    ['b', reply([text('answer')], 'interrupted')],
    ['hidden', { ...reply([text('private')]), visibility: 'hidden' }],
    ['thinking', reply([privateThought])],
  ])
  chat.order.push('b', 'missing')
  chat.nodes.set('unlisted', reply([text('private')]))
  assert.deepEqual(extractChatMessages(chat), [
    { role: 'user', text: 'question' },
    { role: 'assistant', text: 'answer\n\n[图片]' },
    { role: 'user', text: '[图片]\n\ncontinue' },
    { role: 'assistant', text: 'answer' },
  ])
})

test('legacy keeps running calls, partial replies and image placeholders', () => {
  const legacy = {
    nodes: [
      { kind: 'steering', content: [{ type: 'text', text: 'go' }] },
      { kind: 'assistant', blocks: [privateThought, text('first'), { kind: 'image' }] },
    ],
    partial: { blocks: [privateThought] },
  }
  assert.equal(selectActivity({ legacy }), 'thinking')
  legacy.partial.blocks.push(text('second'))
  assert.equal(selectActivity({ legacy }), 'working')
  legacy.runningCalls = [{}]
  assert.equal(selectActivity({ legacy }), 'tool')
  assert.deepEqual(extractChatMessages({ legacy }), [
    { role: 'user', text: 'go' },
    { role: 'assistant', text: 'first\n\n[图片]' },
    { role: 'assistant', text: 'second' },
  ])
  legacy.partial = { turn: 1, step: 1, blocks: [text('obsolete prefix')] }
  legacy.nodes[1] = { ...legacy.nodes[1], turn: 1, step: 1 }
  assert.equal(extractChatMessages({ legacy }).length, 2)
})

test('built slots follow streaming publications, isolate sessions and export only tray text', t => {
  const { window } = new JSDOM(`<main></main><div data-conversation-content>
    <div data-chat-flow-kind="assistant">DOM only</div></div>`,
  { url: 'http://localhost/', runScripts: 'outside-only' })
  globalThis.window = window
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const root = createRoot(window.document.querySelector('main'))
  let dispose, markdown, plugin
  t.after(() => {
    act(() => root.unmount())
    dispose?.()
    window.close()
    delete globalThis.window
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
  })
  window.navigator.clipboard = { writeText: value => { markdown = value } }
  window.__ModuleLoader__ = { load: mod => { plugin = mod.factory(() => React) } }
  window.eval(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'))
  const slots = {}
  plugin.apply({
    slots: {
      inject: (_, register) => register(),
      register: ({ name }, component) => { slots[name] = component },
    },
    effect: setup => { dispose = setup() },
  })
  const shadow = window.document.querySelector('#dsh-toaster-host').shadowRoot
  const collect = () => shadow.querySelector('[data-act="butter-now"]').click()
  const tray = () => JSON.parse(window.localStorage.getItem('dsh-toaster.tray.v1') ?? '[]')
  const roast = () => shadow.querySelector('[data-roast]').dataset.roast
  let chat = snapshot([['a', reply([privateThought])]])
  const listeners = new Set()
  const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn) }
  const useChat = select => React.useSyncExternalStore(subscribe, () => select(chat))
  let inserted
  const inputActions = { captureInsertion: () => ({}), insertText: value => { inserted = value; return true } }
  function render(sessionId, running = false, pending = false, hook = useChat) {
    const props = {
      sessionId, useChat: hook, inputActions,
      useSession: select => select({ openState: 'open', running }),
      useSessions: select => select({ byId: { [sessionId]: { displayTitle: sessionId } } }),
      useSessionStatus: select => select(new Map([[sessionId, { pendingInteraction: pending }]])),
      useProjection: (key, select) => select(undefined),
    }
    act(() => root.render(React.createElement(slots['conversation.hero.frame'], { hero: !sessionId },
      React.createElement(slots['conversation.session.header.utilities'], props),
      React.createElement(slots['conversation.input.left'], props))))
  }

  render('A', true)
  assert.equal(roast(), 'toasting')
  collect()
  assert.deepEqual(tray(), [])
  chat.nodes.set('a', reply([privateThought, text('live /Users/Alice/file')]))
  chat = { ...chat }
  act(() => listeners.forEach(fn => fn()))
  collect()
  assert.equal(tray()[0].text, 'live /Users/Alice/file')
  render('A', true, true)
  assert.equal(roast(), 'waiting')
  render('A', true)
  render('A')
  assert.equal(roast(), 'popped')

  chat = snapshot([])
  render('B')
  collect()
  chat = snapshot([['a', reply([privateThought, text('prefix')], 'interrupted')]], 'interrupted')
  act(() => listeners.forEach(fn => fn()))
  assert.equal(roast(), 'burnt')
  assert.deepEqual(tray().map(s => [s.kind, s.title, s.text]), [
    ['burnt', 'B', 'prefix'], ['buttered', 'A', 'live /Users/Alice/file'],
  ])
  shadow.querySelector('[data-sact="fill"]').click()
  assert.equal(inserted, 'prefix')
  shadow.querySelector('[data-act="copy-md"]').click()
  assert.ok(markdown.includes('live /Users/<user>/file'))
  assert.doesNotMatch(markdown, /Alice|private|DOM only/)

  render(null)
  assert.equal(listeners.size, 0)
  collect()
  chat = undefined
  render('C')
  collect()
  assert.equal(tray().length, 2)
  chat = { legacy: { nodes: [{ kind: 'assistant', blocks: [text('legacy')] }] } }
  render('D')
  collect()
  assert.equal(tray()[0].text, 'legacy')
  render('E', false, false, null)
  collect()
  assert.equal(tray()[0].text, 'DOM only')
})
