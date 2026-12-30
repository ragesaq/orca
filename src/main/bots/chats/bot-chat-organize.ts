// The owner's sidebar folders on a bot's chats: kept by the chat's /clear root, so a cleared chat stays in
// its folder.
import type { z } from 'zod'
import { isOrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import type { Bot } from '#shared/bot-types'
import type {
  BotChatsOrganize,
  BotChatsOrganizeResult
} from '#shared/rpc-contract/bots-chat-organization-params'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotChatOrganizationHost } from '../chat-organization/bot-chat-organization-host'
import type { BotChatBaseBuild, BotChatBaseChat } from '../chat-tree/bot-chat-tree-base'
import { isHiddenWorkerChat } from '../chat-tree/bot-chat-tree-placement'

/** A move the chat can't take; its message says why. */
export class BotChatMoveRefused extends Error {}

export type BotChatOrganizeHost = {
  /** The bot's chats and Dispatches as the tree index keeps them. */
  base: (bot: Bot) => Promise<Pick<BotChatBaseBuild, 'chats' | 'placement' | 'rootOf'>>
  /** Whether the user deleted the chat this session was part of. */
  chatDeleted: (sessionId: string) => boolean
  organization: Pick<
    BotChatOrganizationHost,
    | 'move'
    | 'createFolder'
    | 'renameFolder'
    | 'reorderFolders'
    | 'setFolderCloseRule'
    | 'deleteFolder'
  >
}

export function runtimeBotChatOrganizeHost(runtime: OrcaRuntimeService): BotChatOrganizeHost {
  return {
    base: async (bot) => {
      // Before the record store opens, the index would answer with no chats.
      await runtime.parts.chatHost.ensureStructuredAgentSessionHost()
      const index = runtime.parts.bots.botChatTreeIndex
      if (!index) {
        throw new Error('This agent’s chats can’t be read right now.')
      }
      return index.base(bot)
    },
    chatDeleted: (sessionId) =>
      getStructuredAgentSessionHost()?.deps.store.deletedChats.hasSession(sessionId) ?? false,
    organization: runtime.parts.bots.botChatOrganization
  }
}

/** Why the chat can't be filed in a folder; null when it can. */
function botChatMoveRefusal(
  chat: BotChatBaseChat | undefined,
  hiddenWorker: boolean
): string | null {
  if (!chat) {
    return 'Only a chat of this agent can be moved.'
  }
  if (chat.home || chat.whoseHome) {
    return 'Home Chat always stays at the top.'
  }
  return hiddenWorker
    ? 'A worker’s chat can’t be moved. It is listed under the chat that started it.'
    : null
}

/** Files `chatId` (any session of its lineage) in a folder, or at the top level (null). */
async function moveBotChat(
  host: BotChatOrganizeHost,
  bot: Bot,
  chatId: string,
  folderId: string | null
): Promise<BotChatsOrganizeResult> {
  if (!isOrcaSessionId(chatId)) {
    throw new BotChatMoveRefused('Only a chat of this agent can be moved.')
  }
  const build = await host.base(bot)
  const root = build.rootOf(chatId)
  const refusal = botChatMoveRefusal(
    build.chats.get(root),
    isHiddenWorkerChat(build, root, host.chatDeleted)
  )
  if (refusal) {
    throw new BotChatMoveRefused(refusal)
  }
  await host.organization.move(bot.id, root, folderId)
  return { chatId: root, folderId }
}

/** Runs one `bots.chats.organize` op; a refused one throws `BotChatMoveRefused` or `BotChatFolderRefused`. */
export async function organizeBotChats(
  host: BotChatOrganizeHost,
  bot: Bot,
  params: z.output<typeof BotChatsOrganize>
): Promise<BotChatsOrganizeResult> {
  const { organization } = host
  switch (params.op) {
    case 'move':
      return moveBotChat(host, bot, params.chatId, params.folderId)
    case 'folder.create':
      return { folderId: await organization.createFolder(bot.id, params.name) }
    case 'folder.rename':
      await organization.renameFolder(bot.id, params.folderId, params.name)
      return { folderId: params.folderId }
    case 'folder.reorder':
      await organization.reorderFolders(bot.id, params.folderIds)
      return { folderIds: params.folderIds }
    case 'folder.setCloseRule':
      await organization.setFolderCloseRule(bot.id, params.folderId, params.closeRule)
      return { folderId: params.folderId }
    case 'folder.delete':
      await organization.deleteFolder(bot.id, params.folderId)
      return { folderId: params.folderId }
  }
}
