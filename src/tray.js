import { getPrefs } from './prefs.js'
import { sanitizePaths } from './host-bridge.js'

const TRAY_KEY = 'tray.v1'
const MAX_SLICES = 30

// Doneness dial (1..5) maps to focus-toast minutes
export const DIAL_MINUTES = { 1: 5, 2: 10, 3: 15, 4: 25, 5: 45 }

export function formatClock(sec) {
  const s = Math.max(0, Math.floor(sec))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export function formatTrayMarkdown(slices, { sanitize = true } = {}) {
  if (!Array.isArray(slices) || !slices.length) return ''
  const clean = t => (sanitize ? sanitizePaths(t) : String(t || ''))
  const badge = kind => (kind === 'burnt' ? '焦炭吐司 (Error)' : kind === 'buttered' ? '黄油吐司 (Starred)' : '金黄吐司')
  return [
    '# DSH Toaster 吐司装盘合集',
    '',
    ...slices.flatMap((s, i) => [
      `## ${i + 1}. [${badge(s.kind)}] ${clean(s.title || '未命名会话')}`,
      `> ${new Date(s.createdAt).toLocaleString()}`,
      '',
      clean(s.text),
      '',
    ]),
  ].join('\n').trim()
}

export function createToastTray(win) {
  const prefs = getPrefs(win)
  const listeners = new Set()

  function load() {
    const raw = prefs.get(TRAY_KEY)
    return Array.isArray(raw) ? raw.slice(0, MAX_SLICES) : []
  }

  let slices = load()

  function save() {
    prefs.set(TRAY_KEY, slices)
    const snap = getSlices()
    for (const fn of listeners) {
      try { fn(snap) } catch {}
    }
  }

  function getSlices() {
    return slices.map(s => ({ ...s }))
  }

  function addSlice({ title, text, kind = 'golden' }) {
    const body = String(text || '').trim()
    if (!body) return null
    const slice = {
      id: 'sl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
      title: String(title || 'DSH 对话').trim(),
      text: body.slice(0, 4000),
      kind, // 'golden' | 'buttered' | 'burnt'
      createdAt: Date.now(),
    }
    slices.unshift(slice)
    slices = slices.slice(0, MAX_SLICES)
    save()
    return slice
  }

  function toggleButter(id) {
    const item = slices.find(s => s.id === id)
    if (!item || item.kind === 'burnt') return false
    item.kind = item.kind === 'buttered' ? 'golden' : 'buttered'
    save()
    return true
  }

  function removeSlice(id) {
    const before = slices.length
    slices = slices.filter(s => s.id !== id)
    if (slices.length !== before) save()
    return slices.length !== before
  }

  function clear() {
    slices = []
    save()
  }

  return {
    getSlices,
    addSlice,
    toggleButter,
    removeSlice,
    clear,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
}

export function createRoastTimer(win, onDone) {
  const listeners = new Set()
  let interval = null
  let state = {
    dial: 4, // default 25m
    running: false,
    remaining: DIAL_MINUTES[4] * 60,
    total: DIAL_MINUTES[4] * 60,
  }

  function emit() {
    const snap = { ...state }
    for (const fn of listeners) {
      try { fn(snap) } catch {}
    }
  }

  function stop() {
    if (interval) { win.clearInterval(interval); interval = null }
  }

  function setDial(level) {
    const n = Math.max(1, Math.min(5, Math.round(Number(level) || 4)))
    state.dial = n
    if (!state.running) {
      state.total = DIAL_MINUTES[n] * 60
      state.remaining = state.total
    }
    emit()
  }

  function start() {
    stop()
    state.total = DIAL_MINUTES[state.dial] * 60
    state.remaining = state.total
    state.running = true
    interval = win.setInterval(() => {
      state.remaining = Math.max(0, state.remaining - 1)
      if (state.remaining <= 0) {
        stop()
        state.running = false
        emit()
        onDone?.(state.dial)
        return
      }
      emit()
    }, 1000)
    emit()
  }

  function cancel() {
    stop()
    state.running = false
    state.remaining = DIAL_MINUTES[state.dial] * 60
    state.total = state.remaining
    emit()
  }

  return {
    getSnapshot: () => ({ ...state }),
    setDial,
    start,
    cancel,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    destroy() { stop(); listeners.clear() },
  }
}
