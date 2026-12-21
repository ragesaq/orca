// A bot's sidebar chats split into its own and its built-in Tasks, with the Tasks fold this viewer keeps.
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStoreEntry } from '@/store/use-app-store-keys'
import type { Bot } from '../../../../shared/bot-types'
import {
  BOT_TASKS_FOLDER_ID,
  botChatFolderFoldKey,
  botChatFolderOpen,
  botChatFolderPeek,
  botChatFolderRollup,
  botSidebarTiers
} from '../../../../shared/bots/bot-sidebar-chat-folders'
import type { BotSidebarChatView } from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { revealTargetsAnyChat, type BotsRevealRequest } from './bots-sidebar-reveal-context'

type View = BotSidebarChatView<Worktree>

export function useBotSidebarTasks({
  bot,
  recent,
  older,
  workingLineIds,
  reveal
}: {
  bot: Pick<Bot, 'hostId' | 'id'>
  recent: readonly View[]
  older: readonly View[]
  workingLineIds: ReadonlySet<string>
  reveal: BotsRevealRequest | null
}) {
  const recentTiers = useMemo(() => botSidebarTiers(recent), [recent])
  const olderTiers = useMemo(() => botSidebarTiers(older), [older])
  const tasks = useMemo(
    () => [...recentTiers.tasks, ...olderTiers.tasks],
    [recentTiers.tasks, olderTiers.tasks]
  )
  const open = botChatFolderOpen(
    useAppStoreEntry(
      'botChatFolderFolds',
      botChatFolderFoldKey(bot.hostId, bot.id, BOT_TASKS_FOLDER_ID)
    )
  )
  const rollup = useMemo(() => botChatFolderRollup(tasks, workingLineIds), [tasks, workingLineIds])
  const setFold = appStoreActions.setBotChatFolderFold
  // Reveal current of a chat in Tasks, or of a worker under one, opens Tasks once per request.
  const revealNonce = reveal?.nonce ?? null
  const revealsTask = revealTargetsAnyChat(tasks, reveal)
  useEffect(() => {
    if (revealNonce !== null && revealsTask) {
      setFold(bot.hostId, bot.id, BOT_TASKS_FOLDER_ID, 'open')
    }
  }, [revealNonce, revealsTask, setFold, bot.hostId, bot.id])
  const headerRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const toggle = useCallback(() => {
    // Folding takes the focused row away; the header keeps focus instead of the page.
    if (open && bodyRef.current?.contains(document.activeElement)) {
      headerRef.current?.focus()
    }
    setFold(bot.hostId, bot.id, BOT_TASKS_FOLDER_ID, open ? 'folded' : 'open')
  }, [open, setFold, bot.hostId, bot.id])
  const peek = useMemo(() => botChatFolderPeek(recentTiers.tasks), [recentTiers.tasks])
  return {
    root: recentTiers.root,
    rootOlder: olderTiers.root,
    /** Shown under the header whether folded or open: Tasks' pinned chats. */
    peek,
    /** Shown only while open, after the pinned ones. */
    unpinned: useMemo(
      () => recentTiers.tasks.filter((view) => view.chat.pinned !== true),
      [recentTiers.tasks]
    ),
    tasksOlder: olderTiers.tasks,
    /** The chats listed with their workspaces right now, Tasks' hidden ones left out. */
    shown: useMemo(
      () => [...recentTiers.root, ...(open ? recentTiers.tasks : peek)],
      [recentTiers, open, peek]
    ),
    open,
    rollup,
    toggle,
    headerRef,
    bodyRef
  }
}
