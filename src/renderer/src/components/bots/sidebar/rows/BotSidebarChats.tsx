import { useBotHostDown } from '@/lib/bot-host-views'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useShallow } from '@/store/shallow'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import type { Bot } from '#shared/bot-types'
import { botChatFoldKey } from '#shared/bots/chat-tree/bot-chat-tree'
import type { BotRowLineChat } from '#shared/bots/sidebar/bot-row-line'
import {
  botLiveWorkspaceIds,
  botSidebarListedChats,
  type BotLineLive
} from '#shared/bots/sidebar/bot-sidebar-chat-groups'
import { botWorkingWorkspaceIds } from '#shared/bots/sidebar/bot-sidebar-chat-folders'
import { buildBotSidebarTree, type BotSidebarChatView } from '#shared/bots/sidebar/bot-sidebar-tree'
import type { Worktree } from '#shared/worktree/types'
import { useBotWorkerLines } from '../../work/use-bot-worker-lines'
import { useConfirmedBotOthersWorkScope } from '@/lib/bot-own-work'
import type { BotChatTree } from '../../chat-tree/use-bot-chat-tree'
import { BotSidebarChat } from './BotSidebarChatRow'
import { BotChatDropZone, BotSidebarChatDnd } from '../BotSidebarChatDnd'
import { BotSidebarChatFolderSection } from './BotSidebarChatFolderSection'
import { useBotSidebarChatFolders, useFrontRowReport } from '../use-bot-sidebar-chat-folders'
import { botSidebarEntryKey } from '../../hosts/bot-sidebar-entry-keys'
import {
  findFoldedRevealChatId,
  toRevealHeld,
  useBotsRevealRequest
} from '../bots-sidebar-reveal-context'
import { BotSidebarOlderToggle, olderRowView } from '../BotSidebarOlderChats'
import {
  useBotHomeFrontTab,
  useBotSidebarOlderChats,
  useListHold,
  useOlderToggleFocusHandOff
} from '../use-bot-sidebar-older-chats'
import {
  useBotExpandedShortcutWorkersReport,
  type BotWindowEntryWorkersHandler
} from '../../hosts/bot-window-scope'
import { appStoreActions } from '@/store/actions'

/** Not chat ids: chat ids are session ids. */
const OLDER_TOGGLE_KEY = '\u0000older-toggle'
const FOLDER_KEY = '\u0000folder:'
const FOLDER_OLDER_TOGGLE_KEY = '\u0000folder-older-toggle:'

/** The bot's listed chats in the panel's order, each with the workspaces its workers have, nested by
 *  indent; settled ones a day old fold under one "Show N older" link. */
export function BotSidebarChats({
  bot,
  tree,
  ownChats,
  workspaces,
  allWorkspaces,
  lineageChildrenByParentIdentity,
  activeLine,
  lineLive,
  steps,
  onStep,
  showOlder,
  onToggleOlder,
  onOpen,
  onFrontRowShown,
  onShortcutWorkersChange
}: {
  bot: Bot
  tree: BotChatTree
  ownChats?: readonly BotRowLineChat[]
  /** The bot's lines in Smart order, sleeping ones already left out. */
  workspaces: readonly Worktree[]
  /** Every line, sleeping ones too: attention under a hidden line still keeps its chat listed. */
  allWorkspaces: readonly Worktree[]
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  activeLine: Worktree | undefined
  /** The viewer's own live lines; one whose chat is not listed shows under Home Chat. */
  lineLive?: BotLineLive
  steps: Readonly<Record<string, number>>
  onStep: (chatId: string, steps: number) => void
  showOlder: boolean
  onToggleOlder: () => void
  onOpen: () => void
  /** Whether one of the rows drawn here is the chat in front. */
  onFrontRowShown?: (shown: boolean) => void
  onShortcutWorkersChange?: BotWindowEntryWorkersHandler
}): React.JSX.Element | null {
  const { chats, workspaceChats, workspaceChatsByHost: byHost } = tree
  // Only this bot's chats' folds, so a fold anywhere else re-renders nothing here.
  // Only the chats it lists, keyed once per chat list, not on every store write the selector runs for.
  const listed = useMemo(() => botSidebarListedChats(chats, ownChats), [chats, ownChats])
  const foldKeys = useMemo(
    () => listed.map((chat) => botChatFoldKey(bot.hostId, bot.id, chat.chatId)),
    [listed, bot.hostId, bot.id]
  )
  const folds = useAppStoreFields(
    ['botChatFolds'],
    useShallow((s) => foldKeys.map((key) => s.botChatFolds[key]))
  )
  const { hostId } = bot
  const view = useMemo(() => {
    const foldById = new Map(listed.map((chat, index) => [chat.chatId, folds[index]]))
    return buildBotSidebarTree({
      chats,
      listedChats: listed,
      workspaces,
      workspaceChats,
      workspaceChatsByHost: byHost,
      botHostId: hostId,
      foldOf: (chatId) => foldById.get(chatId),
      stepsOf: (chatId) => steps[chatId] ?? 0,
      activeLine,
      lineLive
    })
  }, [
    chats,
    listed,
    workspaceChats,
    byHost,
    hostId,
    workspaces,
    folds,
    steps,
    activeLine,
    lineLive
  ])
  // A reveal of a worker line under a folded chat opens that chat, once per request.
  const reveal = useBotsRevealRequest(botSidebarEntryKey(bot))
  const revealWorker = reveal?.target.hostDown ? undefined : reveal?.target.worker
  const revealNonce = reveal?.nonce ?? null
  const setBotChatFold = appStoreActions.setBotChatFold
  const foldedHolder = findFoldedRevealChatId(view.chats, revealWorker)
  useEffect(() => {
    if (revealNonce !== null && foldedHolder) {
      setBotChatFold(bot.hostId, bot.id, foldedHolder, 'open')
    }
  }, [revealNonce, foldedHolder, setBotChatFold, bot.hostId, bot.id])
  const { held, ref: holdRef, handlers: holdHandlers } = useListHold()
  const front = useBotHomeFrontTab(bot.folderWorkspaceId)
  // The older chat whose row (or portaled menu, through React's tree) holds focus, so Hide can take
  // focus first; checked against the chats listed as older now, so a row that lifted out never counts.
  const focusedOlderChat = useRef<string | null>(null)
  const olderChatIds = useRef<ReadonlySet<string>>(new Set())
  const setOlderFocused = useCallback((chatId: string | null) => {
    focusedOlderChat.current = chatId
  }, [])
  const liveLineIds = useMemo(() => botLiveWorkspaceIds(chats, lineLive), [chats, lineLive])
  const workingLineIds = useMemo(() => botWorkingWorkspaceIds(chats, lineLive), [chats, lineLive])
  const revealHeld = useMemo(() => toRevealHeld(reveal), [reveal])
  const { recent, older } = useBotSidebarOlderChats({
    bot,
    entryKey: botSidebarEntryKey(bot),
    views: view.chats,
    readChats: chats,
    workspaces: allWorkspaces,
    workspaceChats,
    workspaceChatsByHost: byHost,
    lineageChildrenByParentIdentity,
    liveLineIds,
    activeLineId: activeLine?.id ?? null,
    reveal: revealHeld,
    front,
    fresh: tree.state === 'ready' && tree.landed && !tree.refreshFailed,
    changes: tree.changes,
    held
  })
  const tiers = useBotSidebarChatFolders({
    bot,
    folders: tree.chatFolders,
    recent,
    older,
    workingLineIds,
    reveal
  })
  useFrontRowReport(front?.entityId, tiers, showOlder, onFrontRowShown)
  useLayoutEffect(() => {
    const ids = new Set(older.map((chatView) => chatView.chat.chatId))
    // A chat that leaves the older list no longer counts as a focused older row, even if it folds again.
    if (focusedOlderChat.current !== null && !ids.has(focusedOlderChat.current)) {
      focusedOlderChat.current = null
    }
    olderChatIds.current = ids
  }, [older])
  // Focus is in one of this list's older rows: its own DOM, or a portal its row opened while it is still
  // listed as older. Another bot's list, an outside input or a lifted row never counts.
  const olderFocused = useCallback((): boolean => {
    const active = document.activeElement
    if (!active || active === document.body) {
      return false
    }
    const owned = [
      ...(holdRef.current?.querySelectorAll('[data-bot-sidebar-older-chat]') ?? [])
    ].some((row) => row.contains(active))
    const chatId = focusedOlderChat.current
    return owned || (chatId !== null && olderChatIds.current.has(chatId))
  }, [holdRef])
  const markToggleLeftWithFocus = useOlderToggleFocusHandOff(holdRef, older.length)
  const entryKey = botSidebarEntryKey(bot)
  const visibleRootWorkers = useMemo(
    () =>
      onShortcutWorkersChange
        ? [
            ...tiers.shown.flatMap((chatView) => (chatView.open ? chatView.lines : [])),
            ...view.stray
          ]
        : null,
    [onShortcutWorkersChange, tiers.shown, view.stray]
  )
  useBotExpandedShortcutWorkersReport(
    onShortcutWorkersChange,
    entryKey,
    true,
    visibleRootWorkers,
    lineageChildrenByParentIdentity
  )

  const others = useConfirmedBotOthersWorkScope(bot)
  const down = useBotHostDown(bot.hostId)
  const workerLines = useBotWorkerLines(view.notes, tree.workspaceTasks, hostId)

  const chatRow = (
    chatView: BotSidebarChatView<Worktree>,
    folded: boolean,
    nested = false
  ): React.JSX.Element => (
    <BotSidebarChat
      key={chatView.chat.chatId}
      bot={bot}
      // Listed under "Hide older", a chat is its row alone: its workspace cards (and their reads) stay
      // unmounted until it is opened or lifts back up.
      view={folded ? olderRowView(chatView) : chatView}
      folded={folded}
      nested={nested}
      // The list's one front-tab read marks the current row, so no row subscribes to the tabs itself.
      active={front?.entityId === chatView.chat.chatId}
      onOlderFocus={setOlderFocused}
      workerLines={workerLines}
      others={down ? null : others}
      lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
      onStep={(next) => onStep(chatView.chat.chatId, next)}
      onOpen={onOpen}
    />
  )
  // Each tier lists its own share of the older chats after its "Show N older"; one choice shows all.
  const olderRows = (
    key: string,
    views: readonly BotSidebarChatView<Worktree>[],
    nested: boolean
  ): React.JSX.Element[] => {
    if (views.length === 0) {
      return []
    }
    return [
      <BotSidebarOlderToggle
        key={key}
        count={views.length}
        open={showOlder}
        nested={nested}
        onToggle={onToggleOlder}
        onRemovedWithFocus={markToggleLeftWithFocus}
        olderFocused={olderFocused}
      />,
      ...(showOlder ? views.map((chatView) => chatRow(chatView, true, nested)) : [])
    ]
  }
  // One keyed list, toggles included, so a chat moving between recent and older keeps its row (focus,
  // open menu) instead of mounting again under another parent. An empty folder lists too, to drop into.
  const rows = [
    ...tiers.root.map((chatView) => chatRow(chatView, false)),
    ...olderRows(OLDER_TOGGLE_KEY, tiers.rootOlder, false),
    ...tiers.sections.map((tier) => {
      const { folderId } = tier.folder
      return (
        <BotSidebarChatFolderSection
          key={`${FOLDER_KEY}${folderId}`}
          bot={bot}
          tier={tier}
          tiers={tiers}
        >
          {tier.recent.map((chatView) => chatRow(chatView, false, true))}
          {olderRows(`${FOLDER_OLDER_TOGGLE_KEY}${folderId}`, tier.older, true)}
        </BotSidebarChatFolderSection>
      )
    })
  ]

  if (rows.length === 0 && view.stray.length === 0) {
    return null
  }

  return (
    <BotSidebarChatDnd bot={bot} entryKey={entryKey} chats={chats} folderIds={tiers.folderIds}>
      {/* The top level's drop zone, with the parent's row gap; it also watches the pointer and focus. */}
      <BotChatDropZone folderId={null} rootRef={holdRef} {...holdHandlers}>
        {rows}
        {view.stray.length > 0 ? (
          <div className="-ml-1 flex flex-col gap-1">
            <AttachedWorktreeCards
              roots={view.stray}
              lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
              compactLine
              lineOwnerHostId={bot.hostId}
              {...workerLines}
              onOpen={onOpen}
            />
          </div>
        ) : null}
      </BotChatDropZone>
    </BotSidebarChatDnd>
  )
}
