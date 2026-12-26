// Which of a bot's chats its tree lists only as a worker row, by the tree's own rules, so what the tree
// hides and what the owner may organize agree. Reads the base the index keeps, never the database.
import { placeBotChatDispatches } from '../../../shared/bots/chat-tree/bot-chat-tree-model'
import { partitionWorkerChats } from '../workspaces/bot-workspace-origin-chats'
import type { BotChatBaseBuild } from './bot-chat-tree-base'

/** Whether `root` is a worker's own chat, or one a Dispatch was placed in. Not for a Home, the one row
 *  that work without a chat falls back to. */
export function isHiddenWorkerChat(
  build: Pick<BotChatBaseBuild, 'chats' | 'placement' | 'rootOf'>,
  root: string,
  chatDeleted: (sessionId: string) => boolean
): boolean {
  const placed = placeBotChatDispatches(
    [...build.chats.values()],
    build.placement
      .dispatches()
      .filter(({ workerSessionId }) => !(workerSessionId && chatDeleted(workerSessionId)))
  )
  return partitionWorkerChats([{ chatId: root }], placed, build).hidden.length > 0
}
