// A bot's chat folders in the sidebar and the auto-close rule each can set for the chats in it.

export const BOT_CHAT_FOLDER_NAME_MAX = 80
export const BOT_CHAT_FOLDER_RULE_DAYS_MAX = 365

/** How long a chat in the folder may sit quiet before Orca closes it: the host's default, never, or a
 *  whole number of days. */
export type BotChatFolderCloseRule =
  | { mode: 'inherit' }
  | { mode: 'never' }
  | { mode: 'days'; days: number }

export type BotChatFolder = {
  folderId: string
  name: string
  position: number
  /** Absent: the host's default. */
  closeRule?: BotChatFolderCloseRule
}

export function validBotChatFolderDays(days: unknown): days is number {
  return (
    typeof days === 'number' &&
    Number.isInteger(days) &&
    days >= 1 &&
    days <= BOT_CHAT_FOLDER_RULE_DAYS_MAX
  )
}

export function validBotChatFolderCloseRule(rule: unknown): rule is BotChatFolderCloseRule {
  if (!rule || typeof rule !== 'object') {
    return false
  }
  const mode: unknown = Reflect.get(rule, 'mode')
  const days: unknown = Reflect.get(rule, 'days')
  return mode === 'inherit' || mode === 'never' || (mode === 'days' && validBotChatFolderDays(days))
}

/** The stored form: null inherits, `never`, or `days:<N>`. */
export function encodeBotChatFolderCloseRule(rule: BotChatFolderCloseRule): string | null {
  return rule.mode === 'inherit' ? null : rule.mode === 'never' ? 'never' : `days:${rule.days}`
}

/** A stored rule read back; anything unreadable inherits. */
export function decodeBotChatFolderCloseRule(stored: string | null): BotChatFolderCloseRule {
  if (stored === 'never') {
    return { mode: 'never' }
  }
  const days = stored?.startsWith('days:') ? Number(stored.slice('days:'.length)) : Number.NaN
  return validBotChatFolderDays(days) ? { mode: 'days', days } : { mode: 'inherit' }
}

/** A folder name as kept: trimmed, non-empty and at most `BOT_CHAT_FOLDER_NAME_MAX` characters;
 *  null when it can't be. */
export function botChatFolderName(name: string): string | null {
  const trimmed = name.trim()
  return trimmed.length > 0 && trimmed.length <= BOT_CHAT_FOLDER_NAME_MAX ? trimmed : null
}
