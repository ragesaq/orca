// The chat-organization store's calls the bots DB worker answers, their async shape on the main side,
// and the store's file. Each call is one request.
import { join } from 'node:path'
import type { BotChatOrganizationStore } from './bot-chat-organization-store'

/** A folder change the store won't make; the message says why. */
export class BotChatFolderRefused extends Error {}

export const BOT_CHAT_ORGANIZATION_OPS = [
  'all',
  'move',
  'createFolder',
  'renameFolder',
  'reorderFolders',
  'setFolderCloseRule',
  'deleteFolder',
  'forgetBot'
] as const satisfies readonly (keyof BotChatOrganizationStore)[]

export type BotChatOrganizationOp = (typeof BOT_CHAT_ORGANIZATION_OPS)[number]

/** The store as the main side reaches it: every call answered by the worker. */
export type BotChatOrganizationRemote = {
  [K in BotChatOrganizationOp]: BotChatOrganizationStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function botChatOrganizationFile(userDataPath: string): string {
  return join(userDataPath, 'bot-chats.sqlite')
}

export function isBotChatOrganizationOp(op: string): op is BotChatOrganizationOp {
  return BOT_CHAT_ORGANIZATION_OPS.some((entry) => entry === op)
}

/** Runs one call the client sent; `BotChatOrganizationRemote` gives each op its own method's arguments. */
export function callBotChatOrganizationOp(
  store: BotChatOrganizationStore,
  op: BotChatOrganizationOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the args crossed the worker boundary from a BotChatOrganizationRemote call of this same op.
  return method.apply(store, args as never[])
}
