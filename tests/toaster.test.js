import test from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

import { createHostBridge, sanitizePaths } from '../src/host-bridge.js'
import { createToastTray, createRoastTimer, formatTrayMarkdown, DIAL_MINUTES } from '../src/tray.js'
import { mountToaster } from '../src/toaster.js'

function makeDom() {
  return new JSDOM(`<!doctype html><html><body>
    <div data-conversation-content>
      <div data-chat-flow-kind="user">检查 /Users/zhouwei/app/index.js</div>
      <div data-chat-flow-kind="assistant">所有检查已通过，可以发布了。</div>
    </div>
    <textarea id="draft" data-composer-input></textarea>
  </body></html>`, { url: 'http://localhost/' }).window
}

test('ToastTray stores slices, toggles butter, and exports sanitized Markdown', () => {
  const win = makeDom()
  const tray = createToastTray(win)
  const s = tray.addSlice({ title: 'Release', text: '路径 /Users/zhouwei/a.js 正常', kind: 'golden' })
  assert.ok(s)
  tray.toggleButter(s.id)
  assert.equal(tray.getSlices()[0].kind, 'buttered')

  const md = formatTrayMarkdown(tray.getSlices(), { sanitize: true })
  assert.match(md, /黄油吐司/)
  assert.match(md, /\/Users\/<user>\/a\.js/)
  assert.equal(sanitizePaths('C:\\Users\\Alice\\x.txt'), 'C:\\Users\\<user>\\x.txt')
})

test('RoastTimer maps dial 1..5 to focus minutes', () => {
  const win = makeDom()
  const timer = createRoastTimer(win)
  timer.setDial(2)
  assert.equal(timer.getSnapshot().remaining, DIAL_MINUTES[2] * 60)
  timer.start()
  assert.equal(timer.getSnapshot().running, true)
  timer.cancel()
  assert.equal(timer.getSnapshot().running, false)
  timer.destroy()
})

test('mountToaster reacts to DSH working -> idle (popped), waiting, and error (burnt + auto tray)', () => {
  const win = makeDom()
  const bridge = createHostBridge(win, { initialState: { status: 'idle', sessionId: 's1', sessionTitle: 'Deploy' } })
  const widget = mountToaster(win, bridge, '.tst-stage{}')

  bridge.update({ status: 'working' })
  assert.equal(widget.getRoastState(), 'toasting')

  bridge.update({ status: 'idle' })
  assert.equal(widget.getRoastState(), 'popped')

  bridge.update({ status: 'waiting' })
  assert.equal(widget.getRoastState(), 'waiting')

  bridge.update({ status: 'error' })
  assert.equal(widget.getRoastState(), 'burnt')
  assert.equal(widget.tray.getSlices().length, 1)
  assert.equal(widget.tray.getSlices()[0].kind, 'burnt')

  widget.applySkin('afterdark')
  widget.setFlying(true)
  assert.equal(widget.shadow.querySelector('.tst-sky').hidden, false)

  widget.destroy()
  assert.equal(win.document.getElementById('dsh-toaster-host'), null)
})
