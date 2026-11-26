import { getPrefs } from './prefs.js'

function synth(win, notes, force = false) {
  if (!win) return false
  if (!force && getPrefs(win).get('sound', false) !== true) return false
  const AudioCtx = win.AudioContext || win.webkitAudioContext
  if (!AudioCtx) return false
  let ctx
  try {
    ctx = new AudioCtx()
    if (ctx.state === 'suspended') Promise.resolve(ctx.resume()).catch(() => {})
    const now = ctx.currentTime
    let maxEnd = 0
    for (const n of notes) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = n.type || 'sine'
      const t0 = now + (n.start || 0)
      osc.frequency.setValueAtTime(n.freq, t0)
      if (n.freqEnd) osc.frequency.exponentialRampToValueAtTime(n.freqEnd, t0 + n.dur)
      gain.gain.setValueAtTime(0.0001, t0)
      gain.gain.linearRampToValueAtTime(n.vol ?? 0.05, t0 + 0.004)
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(t0)
      osc.stop(t0 + n.dur + 0.02)
      maxEnd = Math.max(maxEnd, (n.start || 0) + n.dur + 0.05)
    }
    win.setTimeout(() => {
      if (ctx && ctx.state !== 'closed') Promise.resolve(ctx.close()).catch(() => {})
    }, Math.ceil(maxEnd * 1000) + 60)
    return true
  } catch {
    if (ctx && ctx.state !== 'closed') Promise.resolve(ctx.close()).catch(() => {})
    return false
  }
}

export const toasterSound = {
  lever(win) {
    // Mechanical lever press clunk
    return synth(win, [
      { freq: 240, freqEnd: 95, dur: 0.055, type: 'triangle', vol: 0.05 },
      { freq: 620, freqEnd: 380, dur: 0.025, type: 'square', vol: 0.025, start: 0.03 },
    ])
  },
  pop(win, force = false) {
    // Iconic metallic spring POP + bright kitchen DING!
    return synth(win, [
      { freq: 190, freqEnd: 520, dur: 0.06, type: 'triangle', vol: 0.055, start: 0 },
      { freq: 1760, dur: 0.42, type: 'sine', vol: 0.055, start: 0.045 },
      { freq: 2637, dur: 0.32, type: 'sine', vol: 0.03, start: 0.045 },
    ], force)
  },
  waiting(win) {
    // Half-popped nudge double-clink
    return synth(win, [
      { freq: 880, dur: 0.09, type: 'triangle', vol: 0.04, start: 0 },
      { freq: 1174, dur: 0.14, type: 'triangle', vol: 0.045, start: 0.11 },
    ])
  },
  burnt(win) {
    // Burnt toast low buzz
    return synth(win, [
      { freq: 185, freqEnd: 115, dur: 0.22, type: 'sawtooth', vol: 0.045, start: 0 },
      { freq: 130, freqEnd: 82, dur: 0.28, type: 'sawtooth', vol: 0.045, start: 0.2 },
    ])
  },
  click(win) {
    return synth(win, [{ freq: 1400, freqEnd: 750, dur: 0.02, type: 'square', vol: 0.025 }])
  },
}
