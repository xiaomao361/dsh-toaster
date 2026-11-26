import { createHostBridge } from './host-bridge.js'
import { mountToaster } from './toaster.js'

const FRAME = 'conversation.hero.frame'
const UTILITIES = 'conversation.session.header.utilities'
const INPUT_LEFT = 'conversation.input.left'

function selectActivity(chat) {
  const live = chat?.legacy
  if (live?.runningCalls?.length) return 'tool'
  const kind = live?.partial?.blocks?.at(-1)?.kind
  if (kind === 'reasoning') return 'thinking'
  if (kind === 'tool-call') return 'tool'
  if (kind === 'text' || kind === 'image') return 'working'
  return 'busy'
}

function selectFailedEnding(chat) {
  const timeline = chat?.timeline
  const turn = timeline?.turnOrder?.at?.(-1)
  const reason = timeline?.turns?.get?.(turn)?.end?.data?.reason
  return reason?.kind === 'error' || reason?.kind === 'interrupted'
}

function selectSessionState(session) {
  if (session?.promptError || session?.openState === 'error') return 'error'
  if (session?.running === true) return 'busy'
  if (session?.openState === 'open' && session?.running === false) return 'idle'
  return 'unknown'
}

window.__ModuleLoader__.load({
  id: 'dsh-toaster',
  factory(require) {
    const React = require('react')
    return {
      name: 'dsh-toaster',
      inject: ['slots'],
      apply(ctx) {
        const bridge = createHostBridge(window)
        const widget = mountToaster(window, bridge, __TOASTER_CSS__)
        const snapshot = v => v
        const absent = () => undefined
        const noChat = select => select(undefined)

        function HeaderObserver({ sessionId, useSession, useSessions, useSessionStatus, useChat, useProjection }) {
          const state = useSession(selectSessionState) ?? 'unknown'
          const catalog = useSessions(snapshot)
          const statuses = useSessionStatus(snapshot)
          const legacy = useChat(c => c?.legacy)
          const activity = useChat(selectActivity) ?? 'busy'
          const endedInError = useChat(selectFailedEnding)
          const canRetry = useProjection?.('conversationContinuation', v => v != null) ?? false

          const waiting = Boolean(statuses?.get?.(sessionId)?.pendingInteraction)
          const status = waiting ? 'waiting' : state === 'busy' ? activity : (endedInError || canRetry) ? 'error' : state === 'unknown' ? 'idle' : state
          const row = catalog?.byId?.[sessionId]
          const title = row?.title || row?.displayTitle || ''

          React.useLayoutEffect(() => {
            bridge.setLegacy(legacy)
            bridge.update({ status, sessionId, sessionTitle: title })
          }, [status, sessionId, title, legacy])

          return null
        }

        function UtilitySlot(props) {
          const hasChat = typeof props.useChat === 'function'
          const hasCatalog = Boolean(props.useSessions)
          if (!props.sessionId) return null
          return React.createElement(HeaderObserver, {
            ...props,
            key: `${hasChat}:${hasCatalog}:${props.sessionId}`,
            useChat: hasChat ? props.useChat : noChat,
            useSessions: hasCatalog ? props.useSessions : absent,
          })
        }

        function InputObserver({ inputActions }) {
          React.useLayoutEffect(() => {
            if (!inputActions) return
            bridge.setInputController({
              captureInsertion: inputActions.captureInsertion,
              insertText: inputActions.insertText,
            })
            return () => bridge.setInputController(null)
          }, [inputActions])
          return null
        }

        function HeroObserver({ hero, children }) {
          React.useLayoutEffect(() => {
            if (hero) bridge.update({ status: 'idle', sessionId: null, sessionTitle: '主界面' })
          }, [hero])
          return children ?? null
        }

        ctx.slots.inject(UTILITIES, () => ctx.slots.register({ name: UTILITIES, id: 'toaster-observer' }, UtilitySlot))
        ctx.slots.inject(INPUT_LEFT, () => ctx.slots.register({ name: INPUT_LEFT, id: 'toaster-input' }, InputObserver))
        ctx.slots.inject(FRAME, () => ctx.slots.register({ name: FRAME, id: 'toaster-hero' }, HeroObserver))

        ctx.effect(() => () => widget.destroy())
      },
    }
  },
})
