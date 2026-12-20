// A bot's sidebar chats in tiers: its own chats, then the built-in Tasks folder that collects the chats
// other agents' mail opened. Presentation only: Activity and the phone keep `orderBotChats`.
import {
  botChatFoldPrefix,
  botChatTreeWorkerIsWorking,
  chatWaitingCount,
  type BotChatFold,
  type BotChatTreeChat
} from './bot-chat-tree'
import type { BotLineLive } from './bot-sidebar-chat-groups'

/** The built-in folder of mail-opened chats; also its folder id in `bot_chat_placements`. */
export const BOT_TASKS_FOLDER_ID = 'tasks'

/** One folder of one bot on one host, in `botChatFolderFolds`. */
export function botChatFolderFoldKey(hostId: string, botId: string, folderId: string): string {
  return `${botChatFoldPrefix(hostId, botId)}${folderId}`
}

/** A folder stays folded until the viewer opens it. */
export function botChatFolderOpen(fold: BotChatFold | undefined): boolean {
  return fold === 'open'
}

export function botChatInTasks(chat: Pick<BotChatTreeChat, 'origin' | 'openedByMail'>): boolean {
  return chat.origin !== 'home' && chat.openedByMail === true
}

type ChatView = { chat: BotChatTreeChat; lines: readonly { id: string }[] }

/** Home first, then pinned chats, then the rest, each in the order given. */
function pinnedFirst<V extends ChatView>(views: readonly V[]): V[] {
  const rank = (view: V) => (view.chat.origin === 'home' ? 0 : view.chat.pinned ? 1 : 2)
  return views.toSorted((a, b) => rank(a) - rank(b))
}

export type BotSidebarTiers<V> = { root: V[]; tasks: V[] }

/** The bot's chats split into its own and its Tasks, pinned first inside each. */
export function botSidebarTiers<V extends ChatView>(views: readonly V[]): BotSidebarTiers<V> {
  const root: V[] = []
  const tasks: V[] = []
  for (const view of views) {
    if (botChatInTasks(view.chat)) {
      tasks.push(view)
    } else {
      root.push(view)
    }
  }
  return { root: pinnedFirst(root), tasks: pinnedFirst(tasks) }
}

/** What a folder's chats show while it is folded: its pinned ones. */
export function botChatFolderPeek<V extends ChatView>(views: readonly V[]): V[] {
  return views.filter((view) => view.chat.pinned === true)
}

export type BotChatFolderRollup = {
  count: number
  /** Something inside works: a chat replying, a working worker, or a live workspace. */
  active: boolean
  /** Chats inside that wait on the owner, theirs or a worker's. */
  waiting: number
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
  return { count: views.length, active, waiting }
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
