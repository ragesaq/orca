import {
  BOT_CHAT_FOLDS_MAX,
  botChatFoldPrefix,
  normalizeBotChatFolds,
  type BotChatFold
} from '../bots/chat-tree/bot-chat-tree'
import type { WindowClaim } from '../window-ownership/window-claims'

/** Extract only the chat (or chat folder) fold entries belonging to bot claims: both keys start with the bot. */
export function pickBotChatFoldsForClaims(
  sourceChatFolds: Readonly<Record<string, BotChatFold>> | undefined,
  claims: readonly WindowClaim[]
): Record<string, BotChatFold> {
  const prefixes: string[] = []
  for (const claim of claims) {
    if (claim.kind === 'bot') {
      prefixes.push(botChatFoldPrefix(claim.hostId, claim.botId))
    }
  }
  if (prefixes.length === 0) {
    return {}
  }
  const normalized = normalizeBotChatFolds(sourceChatFolds)
  const picked = Object.entries(normalized).filter(([key]) =>
    prefixes.some((prefix) => key.startsWith(prefix))
  )
  return Object.fromEntries(picked.slice(-BOT_CHAT_FOLDS_MAX))
}
