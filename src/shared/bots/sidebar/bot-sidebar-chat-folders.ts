// A bot's sidebar chats in tiers: its top-level chats, then the owner's folders. Presentation only: Activity
// and the phone keep `orderBotChats`.
import type { BotChatFolder } from '../chats/bot-chat-folders'
import {
  botChatFoldPrefix,
  botChatTreeWorkerIsWorking,
  chatWaitingCount,
  type BotChatFold,
  type BotChatTreeChat
} from '../chat-tree/bot-chat-tree'
import type { BotLineLive } from './bot-sidebar-chat-groups'

/** One folder of one bot on one host, in `botChatFolderFolds`. */
export function botChatFolderFoldKey(hostId: string, botId: string, folderId: string): string {
  return `${botChatFoldPrefix(hostId, botId)}${folderId}`
}

/** A folder stays open until the viewer folds it. */
export function botChatFolderOpen(fold: BotChatFold | undefined): boolean {
  return fold !== 'folded'
}

/** The folder the chat lists under, or null at the top level, as for a folder this read doesn't list
 *  (deleted elsewhere). */
export function botChatFolderOf(
  { origin, folderId }: Pick<BotChatTreeChat, 'origin' | 'folderId'>,
  folderIds: ReadonlySet<string>
): string | null {
  return origin !== 'home' && folderId !== undefined && folderIds.has(folderId) ? folderId : null
}

type ChatView = { chat: BotChatTreeChat; lines: readonly { id: string }[] }

export type BotSidebarTiers<V> = { root: V[]; folders: { folder: BotChatFolder; views: V[] }[] }

/** The bot's chats split into the top level and each folder in the owner's order (empty ones too), each
 *  in the order given. */
export function botSidebarTiers<V extends ChatView>(
  views: readonly V[],
  folders: readonly BotChatFolder[]
): BotSidebarTiers<V> {
  const ordered = folders.toSorted((a, b) => a.position - b.position)
  const ids = new Set(ordered.map((folder) => folder.folderId))
  const byTier = Map.groupBy(views, (view) => botChatFolderOf(view.chat, ids))
  return {
    root: byTier.get(null) ?? [],
    folders: ordered.map((folder) => ({ folder, views: byTier.get(folder.folderId) ?? [] }))
  }
}

export type BotChatFolderRollup = {
  count: number
  /** Something inside works: a chat replying, a working worker, or a live workspace. */
  active: boolean
  /** Chats inside that wait on the owner, theirs or a worker's. */
  waiting: number
  /** A chat inside has something the owner has not read. */
  unread: boolean
}

/** What a folder's header says of every chat in it, older ones included. */
export function botChatFolderRollup(
  views: readonly ChatView[],
  liveLineIds: ReadonlySet<string>
): BotChatFolderRollup {
  const active = views.some(
    ({ chat, lines }) =>
      chat.live === 'replying' ||
      chat.running.some(botChatTreeWorkerIsWorking) ||
      chat.runningTotal > chat.running.length ||
      lines.some((line) => liveLineIds.has(line.id))
  )
  const waiting = views.filter(
    ({ chat }) => chat.live === 'needs-you' || chatWaitingCount(chat) > 0
  ).length
  return { count: views.length, active, waiting, unread: views.some(({ chat }) => chat.unread) }
}

/** The workspaces that make a folded header spin: a worker works in it, or the viewer's own line works. */
export function botWorkingWorkspaceIds(
  chats: readonly BotChatTreeChat[],
  lineLive: BotLineLive = new Map()
): ReadonlySet<string> {
  const ids = new Set([...lineLive].flatMap(([id, rank]) => (rank === 1 ? [id] : [])))
  for (const chat of chats) {
    for (const worker of chat.running) {
      if (worker.worktreeId && botChatTreeWorkerIsWorking(worker)) {
        ids.add(worker.worktreeId)
      }
    }
  }
  return ids
}
