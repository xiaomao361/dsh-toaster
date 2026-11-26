import { getPrefs } from './prefs.js'
import { toasterSound } from './sound.js'
import { createToastTray, createRoastTimer, DIAL_MINUTES, formatClock, formatTrayMarkdown } from './tray.js'

const SKINS = [
  { id: 'chrome', label: "Chrome '58" },
  { id: 'mint', label: 'Mint Diner' },
  { id: 'afterdark', label: 'After Dark' },
]

function flyingToasterSvg() {
  return `<svg viewBox="0 0 36 28" width="44" height="34" shape-rendering="crispEdges" aria-hidden="true">
    <g class="tst-wing-l"><path fill="#f8fafc" stroke="#18181b" stroke-width="1.2" d="M10 10L2 5v4l5 3-5 1v3l8-1z"/></g>
    <g class="tst-wing-r"><path fill="#f8fafc" stroke="#18181b" stroke-width="1.2" d="M26 10l8-5v4l-5 3 5 1v3l-8-1z"/></g>
    <rect x="13" y="4" width="10" height="6" rx="2" fill="#e6a23c" stroke="#18181b" stroke-width="1.2"/>
    <rect x="10" y="9" width="16" height="12" rx="3" fill="#d4d4d8" stroke="#18181b" stroke-width="1.4"/>
    <rect x="12" y="11" width="4" height="8" rx="1" fill="#ffffff" opacity="0.65"/>
    <rect x="9" y="20" width="18" height="3" rx="1" fill="#27272a"/>
  </svg>`
}

export function mountToaster(win, bridge, cssText) {
  const doc = win.document
  const prefs = getPrefs(win)

  const host = doc.createElement('div')
  host.id = 'dsh-toaster-host'
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147482900;'
  const shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host
  const styleEl = doc.createElement('style')
  styleEl.textContent = cssText || ''
  shadow.append(styleEl)

  const stage = doc.createElement('div')
  stage.className = 'tst-stage'
  shadow.append(stage)
  doc.body.append(host)

  let skin = prefs.get('skin', 'chrome')
  if (!SKINS.some(s => s.id === skin)) skin = 'chrome'
  let soundOn = prefs.get('sound', false) === true
  let trayOpen = false
  let flyingOn = false
  let roastState = 'idle' // idle | toasting | waiting | popped | burnt
  let bubbleTimer = null

  const tray = createToastTray(win)
  const timer = createRoastTimer(win, dial => {
    setRoastState('popped')
    toasterSound.pop(win, false)
    showBubble(`叮！${DIAL_MINUTES[dial]} 分钟专注吐司出炉，休息一下！`, 'popped')
  })

  // --- Flying Toasters Screensaver Layer (After Dark homage) ---
  const skyEl = doc.createElement('div')
  skyEl.className = 'tst-sky'
  skyEl.hidden = true
  for (let i = 0; i < 6; i++) {
    const flyer = doc.createElement('div')
    flyer.className = 'tst-flyer'
    flyer.style.setProperty('--i', String(i))
    flyer.innerHTML = flyingToasterSvg()
    skyEl.append(flyer)
  }
  stage.append(skyEl)

  // --- Floating Toaster Hardware ---
  const wrap = doc.createElement('div')
  wrap.className = 'tst-wrap'
  const savedPos = prefs.get('pos')
  if (savedPos && Number.isFinite(savedPos.x) && Number.isFinite(savedPos.y)) {
    wrap.style.left = `${savedPos.x}px`
    wrap.style.top = `${savedPos.y}px`
  } else {
    wrap.style.right = '24px'
    wrap.style.bottom = '24px'
  }

  wrap.innerHTML = `
    <div class="tst-bubble" data-bubble hidden>
      <div class="tst-bubble-text" data-bubble-text></div>
      <div class="tst-bubble-acts">
        <button type="button" class="tst-btn-xs" data-bact="butter">🧈 涂黄油收藏</button>
        <button type="button" class="tst-btn-xs" data-bact="close">×</button>
      </div>
    </div>

    <section class="tst-tray-panel" data-tray hidden role="dialog" aria-label="DSH Toaster 吐司托盘">
      <header class="tst-tray-head">
        <strong>🍞 DSH Toaster</strong>
        <div class="tst-tray-tools">
          <button type="button" class="tst-btn-xs" data-act="skin" title="切换机身涂装">涂装</button>
          <button type="button" class="tst-btn-xs" data-act="fly" title="After Dark 飞翔吐司机彩蛋">放飞</button>
          <button type="button" class="tst-btn-xs" data-act="sound" data-sound-btn title="提示音开关">🔇</button>
          <button type="button" class="tst-btn-xs" data-act="close-tray" aria-label="收起托盘">×</button>
        </div>
      </header>

      <div class="tst-dial-box">
        <div class="tst-dial-row">
          <span class="tst-dial-label">烘烤档位（专注计时）</span>
          <strong class="tst-dial-clock" data-clock>25:00</strong>
        </div>
        <div class="tst-dial-levels" data-levels>
          <button type="button" class="tst-dial-btn" data-dial="1">1·5m</button>
          <button type="button" class="tst-dial-btn" data-dial="2">2·10m</button>
          <button type="button" class="tst-dial-btn" data-dial="3">3·15m</button>
          <button type="button" class="tst-dial-btn" data-dial="4">4·25m</button>
          <button type="button" class="tst-dial-btn" data-dial="5">5·45m</button>
        </div>
        <div class="tst-dial-actions">
          <button type="button" class="tst-btn" data-act="toggle-roast" data-roast-btn>按杆开烤</button>
          <button type="button" class="tst-btn" data-act="ding">试听叮!</button>
          <button type="button" class="tst-btn" data-act="butter-now">🧈 收藏最新回复</button>
        </div>
      </div>

      <div class="tst-tray-bar">
        <span>吐司托盘 (<span data-count>0</span>)</span>
        <div class="tst-tray-bar-acts">
          <button type="button" class="tst-btn-xs" data-act="copy-md">装盘复制 MD</button>
          <button type="button" class="tst-btn-xs" data-act="dl-md">下载 .md</button>
        </div>
      </div>
      <div class="tst-slice-list" data-slices></div>
    </section>

    <div class="tst-machine" data-machine role="button" tabindex="0" aria-label="打开 DSH 吐司机托盘">
      <div class="tst-smoke" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="tst-wings" aria-hidden="true">
        <span class="tst-wing is-left"></span>
        <span class="tst-wing is-right"></span>
      </div>
      <div class="tst-slices" aria-hidden="true">
        <div class="tst-toast is-back"><span class="tst-butter"></span></div>
        <div class="tst-toast is-front"><span class="tst-butter"></span></div>
      </div>
      <div class="tst-body">
        <div class="tst-slot-rim"><span class="tst-coil"></span></div>
        <div class="tst-shine"></div>
        <div class="tst-front-plate">
          <span class="tst-knob" data-knob title="烘烤档位">4</span>
          <span class="tst-status-led" data-led>IDLE</span>
        </div>
        <div class="tst-base"></div>
      </div>
      <button type="button" class="tst-lever" data-lever title="按下拉杆开始/取消烘烤计时" aria-label="吐司机拉杆"></button>
    </div>
  `
  stage.append(wrap)

  const machineEl = wrap.querySelector('[data-machine]')
  const trayEl = wrap.querySelector('[data-tray]')
  const bubbleEl = wrap.querySelector('[data-bubble]')
  const bubbleTextEl = wrap.querySelector('[data-bubble-text]')
  const soundBtn = wrap.querySelector('[data-sound-btn]')
  const clockEl = wrap.querySelector('[data-clock]')
  const roastBtn = wrap.querySelector('[data-roast-btn]')
  const knobEl = wrap.querySelector('[data-knob]')
  const ledEl = wrap.querySelector('[data-led]')
  const countEl = wrap.querySelector('[data-count]')
  const slicesEl = wrap.querySelector('[data-slices]')
  const leverEl = wrap.querySelector('[data-lever]')

  function applySkin(next) {
    skin = next
    prefs.set('skin', skin)
    stage.dataset.skin = skin
  }

  function applySound(next) {
    soundOn = Boolean(next)
    prefs.set('sound', soundOn)
    soundBtn.textContent = soundOn ? '🔊' : '🔇'
    soundBtn.title = soundOn ? '提示音：开' : '提示音：静音'
  }

  function setRoastState(next) {
    roastState = next
    wrap.dataset.roast = next
    const labels = {
      idle: 'IDLE',
      toasting: 'ROAST',
      waiting: 'HALF!',
      popped: 'DING!',
      burnt: 'BURNT',
    }
    ledEl.textContent = labels[next] || 'IDLE'
  }

  function showBubble(text, kind = 'popped') {
    bubbleTextEl.textContent = text
    bubbleEl.dataset.kind = kind
    bubbleEl.hidden = false
    win.clearTimeout(bubbleTimer)
    bubbleTimer = win.setTimeout(() => { bubbleEl.hidden = true }, 7000)
  }

  function captureLatestToast(kind = 'buttered') {
    const text = bridge.getLatestAssistantMessage()
    if (!text) {
      showBubble('当前会话还没有可装盘的助手回复。', 'info')
      return null
    }
    const snap = bridge.getSnapshot()
    const item = tray.addSlice({ title: snap.sessionTitle || 'DSH 回复', text, kind })
    showBubble(kind === 'burnt' ? '已将报错记录为焦炭吐司。' : '已涂黄油收入吐司托盘！', kind)
    return item
  }

  function renderTimer() {
    const t = timer.getSnapshot()
    clockEl.textContent = formatClock(t.remaining)
    knobEl.textContent = String(t.dial)
    roastBtn.textContent = t.running ? '弹起取消' : '按杆开烤'
    for (const btn of wrap.querySelectorAll('[data-dial]')) {
      btn.classList.toggle('is-active', Number(btn.dataset.dial) === t.dial)
    }
    if (t.running && roastState !== 'toasting') {
      setRoastState('toasting')
    }
  }

  function renderTray() {
    const list = tray.getSlices()
    countEl.textContent = String(list.length)
    slicesEl.replaceChildren()
    if (!list.length) {
      const empty = doc.createElement('div')
      empty.className = 'tst-empty'
      empty.textContent = '托盘还是空的。DSH 跑完任务弹出金黄吐司时，点「涂黄油收藏」就能留存精华片段。'
      slicesEl.append(empty)
      return
    }
    for (const item of list) {
      const card = doc.createElement('div')
      card.className = `tst-slice-card is-${item.kind}`
      const head = doc.createElement('div')
      head.className = 'tst-slice-head'
      const tag = item.kind === 'burnt' ? '🔥 焦炭' : item.kind === 'buttered' ? '🧈 黄油' : '🍞 金黄'
      head.textContent = `${tag} · ${item.title}`
      const body = doc.createElement('div')
      body.className = 'tst-slice-body'
      body.textContent = item.text.slice(0, 180) + (item.text.length > 180 ? '…' : '')
      const acts = doc.createElement('div')
      acts.className = 'tst-slice-acts'
      acts.innerHTML = `
        ${item.kind !== 'burnt' ? `<button type="button" class="tst-btn-xs" data-sact="butter" data-id="${item.id}">${item.kind === 'buttered' ? '去黄油' : '🧈 涂黄油'}</button>` : ''}
        <button type="button" class="tst-btn-xs" data-sact="fill" data-id="${item.id}">填入主框</button>
        <button type="button" class="tst-btn-xs" data-sact="copy" data-id="${item.id}">复制</button>
        <button type="button" class="tst-btn-xs" data-sact="del" data-id="${item.id}">×</button>
      `
      card.append(head, body, acts)
      slicesEl.append(card)
    }
  }

  // --- Host DSH State Transitions ---
  const unsubBridge = bridge.onTransition((prev, next, snap) => {
    const active = ['thinking', 'working', 'tool', 'busy']
    if (active.includes(next)) {
      if (!active.includes(prev)) toasterSound.lever(win)
      setRoastState('toasting')
    } else if (next === 'waiting') {
      toasterSound.waiting(win)
      setRoastState('waiting')
      showBubble(`半熟！${snap.sessionTitle || '当前会话'} 在等审批，快去确认！`, 'waiting')
    } else if (next === 'error') {
      toasterSound.burnt(win)
      setRoastState('burnt')
      showBubble(`烤糊了！${snap.sessionTitle || '当前会话'} 报错冒黑烟！`, 'burnt')
      const last = bridge.getLatestAssistantMessage()
      if (last) tray.addSlice({ title: snap.sessionTitle || '报错复盘', text: last, kind: 'burnt' })
    } else if (next === 'idle') {
      if (active.includes(prev)) {
        toasterSound.pop(win, false)
        setRoastState('popped')
        showBubble(`叮！${snap.sessionTitle || '任务'} 金黄吐司出炉！`, 'popped')
      } else if (!timer.getSnapshot().running) {
        setRoastState('idle')
      }
    }
  })

  // --- Interactions ---
  leverEl.addEventListener('click', e => {
    e.stopPropagation()
    if (timer.getSnapshot().running) {
      toasterSound.pop(win, false)
      timer.cancel()
      setRoastState('idle')
    } else {
      toasterSound.lever(win)
      timer.start()
      setRoastState('toasting')
      showBubble(`开始烘烤 ${DIAL_MINUTES[timer.getSnapshot().dial]} 分钟专注吐司…`, 'info')
    }
  })

  bubbleEl.addEventListener('click', e => {
    const btn = e.target.closest('[data-bact]')
    if (!btn) return
    e.stopPropagation()
    toasterSound.click(win)
    if (btn.dataset.bact === 'close') {
      bubbleEl.hidden = true
    } else if (btn.dataset.bact === 'butter') {
      captureLatestToast('buttered')
      bubbleEl.hidden = true
      setTrayOpen(true)
    }
  })

  wrap.addEventListener('click', async e => {
    const dialBtn = e.target.closest('[data-dial]')
    if (dialBtn) {
      toasterSound.click(win)
      timer.setDial(Number(dialBtn.dataset.dial))
      return
    }
    const sact = e.target.closest('[data-sact]')
    if (sact) {
      toasterSound.click(win)
      const id = sact.dataset.id
      const act = sact.dataset.sact
      const slice = tray.getSlices().find(s => s.id === id)
      if (!slice) return
      if (act === 'butter') tray.toggleButter(id)
      else if (act === 'del') tray.removeSlice(id)
      else if (act === 'fill') {
        const ok = bridge.fillHostDraft(slice.text)
        showBubble(ok ? '吐司内容已填入外部 DSH 输入框' : '未找到外部输入框', 'info')
      } else if (act === 'copy') {
        try {
          await win.navigator.clipboard.writeText(slice.text)
          showBubble('吐司内容已复制', 'info')
        } catch {}
      }
      return
    }
    const actBtn = e.target.closest('[data-act]')
    if (!actBtn) return
    const act = actBtn.dataset.act
    toasterSound.click(win)
    if (act === 'close-tray') setTrayOpen(false)
    else if (act === 'sound') applySound(!soundOn)
    else if (act === 'skin') {
      const idx = SKINS.findIndex(s => s.id === skin)
      const next = SKINS[(idx + 1) % SKINS.length]
      applySkin(next.id)
      showBubble(`涂装已切至 ${next.label}`, 'info')
    } else if (act === 'fly') {
      flyingOn = !flyingOn
      skyEl.hidden = !flyingOn
      actBtn.classList.toggle('is-active', flyingOn)
    } else if (act === 'toggle-roast') {
      leverEl.click()
    } else if (act === 'ding') {
      toasterSound.pop(win, true)
      setRoastState('popped')
    } else if (act === 'butter-now') {
      captureLatestToast('buttered')
    } else if (act === 'copy-md') {
      const md = formatTrayMarkdown(tray.getSlices(), { sanitize: true })
      if (!md) return showBubble('托盘还是空的', 'info')
      try {
        await win.navigator.clipboard.writeText(md)
        showBubble('吐司装盘 Markdown 已复制（已脱敏路径）', 'info')
      } catch { showBubble('剪贴板不可用', 'info') }
    } else if (act === 'dl-md') {
      const md = formatTrayMarkdown(tray.getSlices(), { sanitize: true })
      if (!md) return showBubble('托盘还是空的', 'info')
      const url = win.URL.createObjectURL(new win.Blob([md + '\n'], { type: 'text/markdown;charset=utf-8' }))
      const a = doc.createElement('a')
      a.href = url
      a.download = `dsh-toaster-${Date.now()}.md`
      a.click()
      win.setTimeout(() => win.URL.revokeObjectURL(url), 1000)
    }
  })

  // --- Dragging Toaster ---
  let dragged = false
  machineEl.addEventListener('pointerdown', e => {
    if (e.target.closest('[data-lever]')) return
    dragged = false
    const startX = e.clientX
    const startY = e.clientY
    const rect = wrap.getBoundingClientRect()
    const onMove = ev => {
      if (Math.abs(ev.clientX - startX) + Math.abs(ev.clientY - startY) < 5) return
      dragged = true
      wrap.style.right = 'auto'
      wrap.style.bottom = 'auto'
      const x = Math.max(8, Math.min(win.innerWidth - rect.width - 8, rect.left + ev.clientX - startX))
      const y = Math.max(8, Math.min(win.innerHeight - rect.height - 8, rect.top + ev.clientY - startY))
      wrap.style.left = `${x}px`
      wrap.style.top = `${y}px`
    }
    const onUp = () => {
      win.removeEventListener('pointermove', onMove)
      win.removeEventListener('pointerup', onUp)
      if (dragged) {
        const cur = wrap.getBoundingClientRect()
        prefs.set('pos', { x: Math.round(cur.left), y: Math.round(cur.top) })
      }
    }
    win.addEventListener('pointermove', onMove)
    win.addEventListener('pointerup', onUp)
  })

  function setTrayOpen(next) {
    trayOpen = Boolean(next)
    trayEl.hidden = !trayOpen
  }

  machineEl.addEventListener('click', e => {
    if (dragged || e.target.closest('[data-lever]')) return
    toasterSound.click(win)
    setTrayOpen(!trayOpen)
  })
  machineEl.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setTrayOpen(!trayOpen) }
  })

  // --- Init ---
  applySkin(skin)
  applySound(soundOn)
  setRoastState('idle')
  const unsubTimer = timer.subscribe(renderTimer)
  const unsubTray = tray.subscribe(renderTray)
  renderTimer()
  renderTray()

  return {
    host,
    shadow,
    tray,
    timer,
    setTrayOpen,
    applySkin,
    setFlying(on) { flyingOn = Boolean(on); skyEl.hidden = !flyingOn },
    getRoastState: () => roastState,
    destroy() {
      win.clearTimeout(bubbleTimer)
      unsubBridge()
      unsubTimer()
      unsubTray()
      timer.destroy()
      host.remove()
    },
  }
}
