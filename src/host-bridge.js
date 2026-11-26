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

function legacyText(blocks) {
  return (blocks || []).map(b => {
    const type = b.kind || b.type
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
      const text = legacyText(node.content)
      if (text.trim()) rows.push({ role: 'user', text })
    } else if (node.kind === 'assistant') {
      const text = legacyText(node.blocks)
      if (text.trim()) rows.push({ role: 'assistant', text })
    }
  }
  if (legacy.partial) {
    const text = legacyText(legacy.partial.blocks)
    if (text.trim()) rows.push({ role: 'assistant', text })
  }
  return rows
}

export function createHostBridge(win, options = {}) {
  const doc = win?.document
  const listeners = new Set()
  const transitionListeners = new Set()
  let latestLegacy = null
  let inputController = null

  let state = {
    status: 'idle',
    sessionId: null,
    sessionTitle: '',
    ...(options.initialState || {}),
  }

  function getSnapshot() { return { ...state } }

  function update(patch) {
    const prev = state.status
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
    const fromLegacy = extractLegacyMessages(latestLegacy)
    if (fromLegacy && fromLegacy.length) return fromLegacy
    return extractDomMessages(doc)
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
    setLegacy(l) { latestLegacy = l },
    setInputController(c) { inputController = c },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    onTransition(fn) { transitionListeners.add(fn); return () => transitionListeners.delete(fn) },
    fillHostDraft,
    getConversationMessages,
    getLatestAssistantMessage,
  }
}
