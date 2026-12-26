// The owner's sidebar pins on a bot's chats: kept by the chat's /clear root, so a cleared chat stays
// pinned. A pin keeps the chat listed without a tab and stops every automatic close.
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../../shared/bot-types'
import type { BotChatsOrganizeResult } from '../../../shared/rpc-contract/bots-chat-organization-params'
import type { BotChatOrganizationHost } from '../chat-organization/bot-chat-organization-host'
import type { BotChatBaseBuild, BotChatBaseChat } from '../chat-tree/bot-chat-tree-base'
import { isHiddenWorkerChat } from '../chat-tree/bot-chat-tree-placement'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

/** A pin the chat can't take; its message says why. */
export class BotChatPinRefused extends Error {}

export type BotChatOrganizeHost = {
  /** The bot's chats and Dispatches as the tree index keeps them. */
  base: (bot: Bot) => Promise<Pick<BotChatBaseBuild, 'chats' | 'placement' | 'rootOf'>>
  /** Whether the user deleted the chat this session was part of. */
  chatDeleted: (sessionId: string) => boolean
  organization: Pick<BotChatOrganizationHost, 'setPinned'>
  now?: () => number
}

export function runtimeBotChatOrganizeHost(runtime: OrcaRuntimeService): BotChatOrganizeHost {
  return {
    base: async (bot) => {
      // Before the record store opens, the index would answer with no chats.
      await runtime.ensureStructuredAgentSessionHost()
      if (!runtime.botChatTreeIndex) {
        throw new Error('This agent’s chats can’t be read right now.')
      }
      return runtime.botChatTreeIndex.base(bot)
    },
    chatDeleted: (sessionId) =>
      getStructuredAgentSessionHost()?.deps.store.deletedChats.hasSession(sessionId) ?? false,
    organization: runtime.botChatOrganization
  }
}

/** Why the chat can't be pinned; null when it can. Unpinning is never refused. */
function botChatPinRefusal(
  chat: BotChatBaseChat | undefined,
  hiddenWorker: boolean
): string | null {
  if (!chat) {
    return 'Only a chat of this agent can be pinned.'
  }
  if (chat.home || chat.whoseHome) {
    return 'Home Chat is always listed and never closes on its own.'
  }
  if (hiddenWorker) {
    return 'A worker’s chat can’t be pinned. It is listed under the chat that started it.'
  }
  if (chat.closed) {
    return 'A closed chat can’t be pinned. Open it first.'
  }
  if (chat.empty) {
    return 'An empty chat can’t be pinned. Send it something first.'
  }
  return null
}

/** Pins or unpins `chatId` (any session of its lineage); throws the refusal when it can't be pinned. */
export async function setBotChatPin(
  host: BotChatOrganizeHost,
  bot: Bot,
  chatId: string,
  pinned: boolean
): Promise<BotChatsOrganizeResult> {
  if (!isOrcaSessionId(chatId)) {
    if (pinned) {
      throw new BotChatPinRefused('Only a chat of this agent can be pinned.')
    }
    return { chatId, pinned: false }
  }
  const build = await host.base(bot)
  const root = build.rootOf(chatId)
  const refusal = pinned
    ? botChatPinRefusal(build.chats.get(root), isHiddenWorkerChat(build, root, host.chatDeleted))
    : null
  if (refusal) {
    throw new BotChatPinRefused(refusal)
  }
  await host.organization.setPinned(bot.id, root, pinned, host.now?.() ?? Date.now())
  return { chatId: root, pinned }
}
