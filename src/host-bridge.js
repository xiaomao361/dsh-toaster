export function sanitizePaths(text) {
  if (!text) return ''
  return String(text)
    .replace(/\/Users\/[^/\s"'`]+/g, '/Users/<user>')
    .replace(/\/home\/[^/\s"'`]+/g, '/home/<user>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+/g, 'C:\\Users\\<user>')
}

export function extractDomMessages(doc) {
  if (!doc) return []
  const content = doc.querySelector('[data-conversation-content]') || doc.querySelector('#thread')
  if (!content) return []
  const rows = []
  const flowNodes = content.querySelectorAll('[data-chat-flow-kind="user"], [data-chat-flow-kind="steering"], [data-chat-flow-kind="assistant"]')
  if (flowNodes.length) {
    for (const node of flowNodes) {
      if (node.closest('[hidden], [aria-hidden="true"]') || node.dataset.chatGroupPart === 'process') continue
      const text = (node.textContent || '').trim()
      if (!text) continue
      rows.push({ role: node.dataset.chatFlowKind === 'assistant' ? 'assistant' : 'user', text })
    }
    return rows
  }
  const article = content.matches('article') ? content : content.querySelector('article')
  if (!article) return rows
  for (const el of article.children) {
    const text = (el.textContent || '').trim()
    if (!text) continue
    if (el.matches('.user-message')) rows.push({ role: 'user', text })
    else if (rows.at(-1)?.role === 'assistant') rows.at(-1).text += '\n\n' + text
    else rows.push({ role: 'assistant', text })
  }
  return rows
}

function messageText(blocks) {
  if (!Array.isArray(blocks)) return ''
  return blocks.map(b => {
    const type = b?.kind ?? b?.type
    if (type === 'text' && typeof b.text === 'string') return b.text
    if (type === 'image') return '[图片]'
    return ''
  }).filter(Boolean).join('\n\n')
}

export function extractLegacyMessages(legacy) {
  if (!Array.isArray(legacy?.nodes)) return null
  const rows = []
  for (const node of legacy.nodes) {
    if (node.kind === 'user' || node.kind === 'steering') {
      const text = messageText(node.content)
      if (text.trim()) rows.push({ role: 'user', text })
    } else if (node.kind === 'assistant') {
      const text = messageText(node.blocks)
      if (text.trim()) rows.push({ role: 'assistant', text })
    }
  }
  const partial = legacy.partial
  const settled = partial?.turn != null && partial.step != null && legacy.nodes.some(node =>
    node.kind === 'assistant' && node.turn === partial.turn && node.step === partial.step)
  if (partial && !settled) {
    const text = messageText(partial.blocks)
    if (text.trim()) rows.push({ role: 'assistant', text })
  }
  return rows
}

function blockActivity(block) {
  const kind = block?.kind ?? block?.type
  if (kind === 'reasoning') return 'thinking'
  if (kind === 'tool-call') return 'tool'
  if (kind === 'text' || kind === 'image') return 'working'
  return 'busy'
}

export function selectActivity(chat) {
  if (chat?.legacy) {
    if (chat.legacy.runningCalls?.length) return 'tool'
    return blockActivity(chat.legacy.partial?.blocks?.at(-1))
  }

  if (typeof chat?.nodes?.get !== 'function') return 'busy'
  const turn = chat.timeline?.turnOrder?.at(-1)
  const location = chat.timeline?.turns?.get(turn)
  if (location?.end || location?.status === 'closed') return 'busy'
  const keys = chat.locations?.getTurn?.(turn) ?? chat.order ?? []
  let activity = 'busy'
  for (const key of keys) {
    const node = chat.nodes.get(key)
    if (!node || node.visibility === 'hidden') continue
    if (node.kind === 'tool-call') {
      const phase = node.data?.root?.phase
      if (phase === 'preparing' || phase === 'start') return 'tool'
    } else if (node.kind === 'assistant-step' && node.data?.status === 'running') {
      activity = blockActivity(node.data.blocks?.at(-1))
    }
  }
  return activity
}

export function extractChatMessages(chat) {
  const legacy = extractLegacyMessages(chat?.legacy)
  if (legacy) return legacy

  if (!Array.isArray(chat?.order) || typeof chat.nodes?.get !== 'function') return []
  const rows = []
  // order covers the loaded conversation, including rows outside the viewport.
  // finalNode, turn-tail and navigation repeat or abbreviate the same reply.
  for (const key of new Set(chat.order)) {
    const node = chat.nodes.get(key)
    if (!node || node.visibility === 'hidden') continue
    const assistant = node.kind === 'assistant-step'
    if (!assistant && node.kind !== 'user' && node.kind !== 'steering') continue
    const text = messageText(assistant ? node.data?.blocks : node.data?.content)
    if (text.trim()) rows.push({ role: assistant ? 'assistant' : 'user', text })
  }
  return rows
}

export function createHostBridge(win, options = {}) {
  const doc = win?.document
  const listeners = new Set()
  const transitionListeners = new Set()
  let latestChat
  let inputController = null

  let state = {
    status: 'idle',
    sessionId: null,
    sessionTitle: '',
    ...(options.initialState || {}),
  }

  function getSnapshot() { return { ...state } }

  function update(next) {
    const { chat, ...patch } = next
    const switched = 'sessionId' in patch && patch.sessionId !== state.sessionId
    const prev = switched ? null : state.status
    if ('chat' in next) latestChat = chat
    else if (switched) latestChat = null
    state = { ...state, ...patch }
    if (patch.status && patch.status !== prev) {
      for (const fn of transitionListeners) {
        try { fn(prev, patch.status, getSnapshot()) } catch {}
      }
    }
    const snap = getSnapshot()
    for (const fn of listeners) {
      try { fn(snap) } catch {}
    }
  }

  function findComposer() {
    if (!doc) return null
    return doc.querySelector('[data-composer-input]') || doc.querySelector('textarea#draft') || doc.querySelector('textarea')
  }

  function fillHostDraft(text) {
    const value = String(text ?? '')
    if (!value) return false
    if (inputController?.insertText && inputController?.captureInsertion) {
      try {
        const span = inputController.captureInsertion()
        if (span && inputController.insertText(value, span)) return true
      } catch {}
    }
    const el = findComposer()
    if (!el) return false
    if ('value' in el) {
      const next = el.value ? el.value + '\n' + value : value
      const proto = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement?.prototype || {}, 'value')
      if (proto?.set) proto.set.call(el, next)
      else el.value = next
      el.dispatchEvent(new win.Event('input', { bubbles: true }))
      el.focus?.()
      return true
    }
    return false
  }

  function getConversationMessages() {
    if (!state.sessionId) return []
    // Only hosts without a chat hook (and the standalone preview) need the DOM.
    return latestChat === undefined ? extractDomMessages(doc) : extractChatMessages(latestChat)
  }

  function getLatestAssistantMessage() {
    const msgs = getConversationMessages()
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === 'assistant') return msgs[i].text
    }
    return ''
  }

  return {
    getSnapshot,
    update,
    clearChat(sessionId) {
      if (state.sessionId === sessionId) latestChat = null
    },
    setInputController(c) { inputController = c },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    onTransition(fn) { transitionListeners.add(fn); return () => transitionListeners.delete(fn) },
    fillHostDraft,
    getConversationMessages,
    getLatestAssistantMessage,
  }
}
