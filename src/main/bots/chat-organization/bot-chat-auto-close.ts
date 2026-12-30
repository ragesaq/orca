// When Orca may close a bot chat on its own: a `never` folder keeps it, a folder's `days` rule sets its
// quiet time.
import type { BotChatFolderCloseRule } from '#shared/bots/chats/bot-chat-folders'

const DAY_MS = 24 * 60 * 60 * 1000

export const QUIET_BOT_CHAT_CLOSE_MS = 7 * DAY_MS

export type BotChatAutoClosePolicy = {
  /** In a folder that never auto-closes, or not known yet. */
  keepOpen: boolean
  /** The chat's folder sets its own quiet time, which also turns off the close when its task finishes. */
  customRule: boolean
  quietMs: number
}

export const STOCK_BOT_CHAT_AUTO_CLOSE: BotChatAutoClosePolicy = {
  keepOpen: false,
  customRule: false,
  quietMs: QUIET_BOT_CHAT_CLOSE_MS
}

export const KEEP_BOT_CHAT_OPEN: BotChatAutoClosePolicy = {
  ...STOCK_BOT_CHAT_AUTO_CLOSE,
  keepOpen: true
}

/** The policy for one chat, from the rule of each folder its session ids are filed in. */
export function botChatAutoClosePolicyOf(
  rules: readonly BotChatFolderCloseRule[]
): BotChatAutoClosePolicy {
  if (rules.some((rule) => rule.mode === 'never')) {
    return KEEP_BOT_CHAT_OPEN
  }
  const days = rules.flatMap((rule) => (rule.mode === 'days' ? [rule.days] : []))
  return days.length === 0
    ? STOCK_BOT_CHAT_AUTO_CLOSE
    : { keepOpen: false, customRule: true, quietMs: Math.max(...days) * DAY_MS }
}

/** Whether `policy` lets a close for `why` go ahead after `idleMs` without use. */
export function botChatAutoCloseAdmits(
  policy: BotChatAutoClosePolicy,
  why: 'task' | 'quiet',
  idleMs: number
): boolean {
  return !policy.keepOpen && (why === 'task' ? !policy.customRule : idleMs >= policy.quietMs)
}
