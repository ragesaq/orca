// A bot's sidebar chats split into the top level and the owner's folders, with the folds this viewer keeps
// for each.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useShallow } from '@/store/shallow'
import { appStoreActions } from '@/store/actions'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import type { Bot } from '#shared/bot-types'
import type { BotChatFolder } from '#shared/bots/chats/bot-chat-folders'
import {
  botChatFolderFoldKey,
  botChatFolderOpen,
  botChatFolderRollup,
  botSidebarTiers,
  type BotChatFolderRollup
} from '#shared/bots/sidebar/bot-sidebar-chat-folders'
import type { BotSidebarChatView } from '#shared/bots/sidebar/bot-sidebar-tree'
import type { Worktree } from '#shared/worktree/types'
import { revealTargetsAnyChat, type BotsRevealRequest } from './bots-sidebar-reveal-context'

type View = BotSidebarChatView<Worktree>

export type BotSidebarChatFolderTier = {
  folder: BotChatFolder
  open: boolean
  rollup: BotChatFolderRollup
  /** Shown only while open. */
  recent: View[]
  older: View[]
  revealed: boolean
}

const NO_FOLDERS: BotChatFolder[] = []

export function useBotSidebarChatFolders({
  bot,
  folders = NO_FOLDERS,
  recent,
  older,
  workingLineIds,
  reveal
}: {
  bot: Pick<Bot, 'hostId' | 'id'>
  folders?: readonly BotChatFolder[]
  recent: readonly View[]
  older: readonly View[]
  workingLineIds: ReadonlySet<string>
  reveal: BotsRevealRequest | null
}) {
  const recentTiers = useMemo(() => botSidebarTiers(recent, folders), [recent, folders])
  const olderTiers = useMemo(() => botSidebarTiers(older, folders), [older, folders])
  const foldKeys = useMemo(
    () =>
      recentTiers.folders.map(({ folder }) =>
        botChatFolderFoldKey(bot.hostId, bot.id, folder.folderId)
      ),
    [recentTiers.folders, bot.hostId, bot.id]
  )
  const folds = useAppStoreFields(
    ['botChatFolderFolds'],
    useShallow((s) => foldKeys.map((key) => s.botChatFolderFolds[key]))
  )
  const sections = useMemo(
    () =>
      recentTiers.folders.map(({ folder, views }, index): BotSidebarChatFolderTier => {
        const olderViews = olderTiers.folders[index]?.views ?? []
        const all = [...views, ...olderViews]
        return {
          folder,
          open: botChatFolderOpen(folds[index]),
          rollup: botChatFolderRollup(all, workingLineIds),
          recent: views,
          older: olderViews,
          revealed: revealTargetsAnyChat(all, reveal)
        }
      }),
    [recentTiers, olderTiers, folds, workingLineIds, reveal]
  )
  const setFold = appStoreActions.setBotChatFolderFold
  // Reveal current of a chat in a folded folder, or of a worker under one, opens it once per request.
  const revealNonce = reveal?.nonce ?? null
  const toReveal = sections
    .filter((entry) => entry.revealed && !entry.open)
    .map((entry) => entry.folder.folderId)
    .join('\0')
  useEffect(() => {
    if (revealNonce === null || toReveal === '') {
      return
    }
    for (const folderId of toReveal.split('\0')) {
      setFold(bot.hostId, bot.id, folderId, 'open')
    }
  }, [revealNonce, toReveal, setFold, bot.hostId, bot.id])
  const headers = useRef(new Map<string, HTMLButtonElement>())
  const bodies = useRef(new Map<string, HTMLDivElement>())
  const headerRef = useCallback(
    (folderId: string) => (element: HTMLButtonElement | null) => {
      if (element) {
        headers.current.set(folderId, element)
      } else {
        headers.current.delete(folderId)
      }
    },
    []
  )
  const bodyRef = useCallback(
    (folderId: string) => (element: HTMLDivElement | null) => {
      if (element) {
        bodies.current.set(folderId, element)
      } else {
        bodies.current.delete(folderId)
      }
    },
    []
  )
  const toggle = useCallback(
    (folderId: string, open: boolean) => {
      // Folding takes the focused row away; the header keeps focus instead of the page.
      if (open && bodies.current.get(folderId)?.contains(document.activeElement)) {
        headers.current.get(folderId)?.focus()
      }
      setFold(bot.hostId, bot.id, folderId, open ? 'folded' : 'open')
    },
    [setFold, bot.hostId, bot.id]
  )
  return {
    root: recentTiers.root,
    rootOlder: olderTiers.root,
    sections,
    /** The chats listed with their workspaces right now, folded folders' hidden ones left out. */
    shown: useMemo(
      () => [...recentTiers.root, ...sections.flatMap((entry) => (entry.open ? entry.recent : []))],
      [recentTiers.root, sections]
    ),
    /** The older chats listed while "Show N older" is open, folded folders' left out. */
    shownOlder: useMemo(
      () => [...olderTiers.root, ...sections.flatMap((entry) => (entry.open ? entry.older : []))],
      [olderTiers.root, sections]
    ),
    /** The folders listed, for what a drop may file into. */
    folderIds: useMemo(
      () => new Set(recentTiers.folders.map((tier) => tier.folder.folderId)),
      [recentTiers.folders]
    ),
    toggle,
    headerRef,
    bodyRef
  }
}

export type BotSidebarChatFolders = ReturnType<typeof useBotSidebarChatFolders>

/** Tells the bot's card whether one of the rows drawn is the chat in front; one in a folded folder is not. */
export function useFrontRowReport(
  frontChatId: string | undefined,
  tiers: Pick<BotSidebarChatFolders, 'shown' | 'shownOlder'>,
  showOlder: boolean,
  onFrontRowShown: ((shown: boolean) => void) | undefined
): void {
  const frontRowShown =
    frontChatId !== undefined &&
    (showOlder ? [...tiers.shown, ...tiers.shownOlder] : tiers.shown).some(
      ({ chat }) => chat.chatId === frontChatId
    )
  // Before paint, so the bot's card and the row never both draw as current.
  useLayoutEffect(() => {
    if (!frontRowShown || !onFrontRowShown) {
      return
    }
    onFrontRowShown(true)
    return () => onFrontRowShown(false)
  }, [frontRowShown, onFrontRowShown])
}
