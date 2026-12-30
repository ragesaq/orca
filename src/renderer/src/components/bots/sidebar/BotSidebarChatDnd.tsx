// Dragging a bot's sidebar chats between its top level and its folders. The list has its own DndContext, so
// a chat drag never reaches the sidebar's section swap or the bots' reorder.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type Modifier,
  type UniqueIdentifier
} from '@dnd-kit/core'
import { useCombinedRefs } from '@dnd-kit/utilities'
import { cn } from '@/lib/class-names'
import type { Bot } from '#shared/bot-types'
import {
  botChatDragChatId,
  botChatDragId,
  botChatDropId,
  botChatDropMove,
  botChatDropPick,
  botChatMovable
} from '#shared/bots/chats/bot-chat-drop-target'
import type { BotChatTreeChat } from '#shared/bots/chat-tree/bot-chat-tree'
import { botOffersChatFolders, moveBotChatToFolder } from '../chats/bot-chat-folders-client'
import { clearBotSidebarChatDragEntry, setBotSidebarChatDragEntry } from './bot-sidebar-chat-drag'

const SENSOR_OPTIONS = { activationConstraint: { distance: 6 } }
const PREVIEW_Z_INDEX = 999
const DROP_HIGHLIGHT = 'rounded-md ring-1 ring-ring/50'

const collisionDetection: CollisionDetection = (args) => botChatDropPick(pointerWithin(args))
// The preview stays in the sidebar's column.
const verticalOnly: Modifier[] = [({ transform }) => ({ ...transform, x: 0 })]

type ChatDrop = {
  enabled: boolean
  /** The tier the hovered zone would file the dragged chat into; undefined while a drop changes nothing. */
  target: string | null | undefined
}

const ChatDropContext = createContext<ChatDrop>({
  enabled: false,
  target: undefined
})

export function BotSidebarChatDnd({
  bot,
  entryKey,
  chats,
  folderIds,
  children
}: {
  bot: Bot
  entryKey: string
  chats: readonly BotChatTreeChat[]
  /** The folders this list shows. */
  folderIds: ReadonlySet<string>
  children: React.ReactNode
}): React.JSX.Element {
  const enabled = botOffersChatFolders(bot)
  const sensors = useSensors(useSensor(PointerSensor, SENSOR_OPTIONS))
  const [activeId, setActiveId] = useState<string | null>(null)
  const [overId, setOverId] = useState<UniqueIdentifier | null>(null)
  const chatById = useMemo(() => new Map(chats.map((chat) => [chat.chatId, chat])), [chats])
  const active = activeId ? chatById.get(activeId) : undefined
  const target = active ? botChatDropMove(active, overId, folderIds)?.folderId : undefined
  const drop = useMemo(() => ({ enabled, target }), [enabled, target])
  useEffect(() => () => clearBotSidebarChatDragEntry(entryKey), [entryKey])
  const end = (): void => {
    setActiveId(null)
    setOverId(null)
    clearBotSidebarChatDragEntry(entryKey)
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      modifiers={verticalOnly}
      onDragStart={({ active: started }) => {
        setActiveId(botChatDragChatId(started.id))
        setBotSidebarChatDragEntry(entryKey)
      }}
      onDragOver={({ over }) => setOverId(over?.id ?? null)}
      onDragEnd={({ active: dropped, over }) => {
        const chatId = botChatDragChatId(dropped.id)
        const chat = chatId ? chatById.get(chatId) : undefined
        const move = chat ? botChatDropMove(chat, over?.id, folderIds) : undefined
        end()
        if (chatId && move) {
          void moveBotChatToFolder(bot, chatId, move.folderId)
        }
      }}
      onDragCancel={end}
    >
      <ChatDropContext.Provider value={drop}>{children}</ChatDropContext.Provider>
      {createPortal(
        <DragOverlay dropAnimation={null} zIndex={PREVIEW_Z_INDEX}>
          {active ? (
            <div className="pointer-events-none flex h-6 items-center gap-1.5 rounded-md bg-worktree-sidebar pr-1 pl-1 text-xs text-foreground shadow-xs ring-1 ring-worktree-sidebar-border">
              <span className="min-w-0 flex-1 truncate">{active.title}</span>
            </div>
          ) : null}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  )
}

/** A chat row's drag: off for a Home, a run, a teammate's or shared agent, or a host without folders. */
export function useBotChatDrag(chat: BotChatTreeChat): {
  setNodeRef: (element: HTMLElement | null) => void
  onPointerDown: ((event: React.PointerEvent<HTMLElement>) => void) | undefined
  dragging: boolean
} {
  const { enabled } = useContext(ChatDropContext)
  const disabled = !enabled || !botChatMovable(chat)
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: botChatDragId(chat.chatId),
    disabled
  })
  const start = listeners?.onPointerDown
  return {
    setNodeRef,
    // The row's own buttons (fold, ⋯) keep their press.
    onPointerDown:
      disabled || !start
        ? undefined
        : (event) => {
            if (!(event.target instanceof Element) || !event.target.closest('button')) {
              start(event)
            }
          },
    dragging: isDragging
  }
}

/** A tier's drop zone: the whole list for the top level, a folder's header and body. */
export function BotChatDropZone({
  folderId,
  rootRef,
  className,
  children,
  ...handlers
}: {
  folderId: string | null
  rootRef?: React.RefObject<HTMLDivElement | null>
  className?: string
  children: React.ReactNode
} & React.DOMAttributes<HTMLDivElement>): React.JSX.Element {
  const { enabled, target } = useContext(ChatDropContext)
  const { setNodeRef } = useDroppable({
    id: botChatDropId(folderId),
    disabled: !enabled
  })
  const holdRoot = useCallback(
    (element: HTMLDivElement | null) => {
      if (rootRef) {
        rootRef.current = element
      }
    },
    [rootRef]
  )
  const ref = useCombinedRefs<HTMLDivElement | null>(setNodeRef, holdRoot)
  return (
    <div
      ref={ref}
      data-bot-chat-drop={folderId ?? ''}
      className={cn(
        'flex min-w-0 flex-col gap-1',
        target === folderId && DROP_HIGHLIGHT,
        className
      )}
      {...handlers}
    >
      {children}
    </div>
  )
}
