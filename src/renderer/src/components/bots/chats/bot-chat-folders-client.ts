// The owner's chat folders on a bot, kept on the bot's host: the calls that change them, and the one name
// prompt every entry point (bot menu, chat menu, folder menu) opens.
import { toast } from 'sonner'
import { botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { isSharedBotHost } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { BOTS_CHAT_FOLDERS_RUNTIME_CAPABILITY } from '#shared/bot-runtime-capabilities'
import type { Bot } from '#shared/bot-types'
import type { BotChatFolderCloseRule } from '#shared/bots/chats/bot-chat-folders'
import { botChatMovable } from '#shared/bots/chats/bot-chat-drop-target'
import type { BotChatTreeChat } from '#shared/bots/chat-tree/bot-chat-tree'
import type { BotChatsOrganizeResult } from '#shared/rpc-contract/bots-chat-organization-params'
import type { RpcSendParams } from '#shared/rpc-contract/rpc-send-params'
import { botHostTakes } from '../hosts/bot-host-capability'
import { botErrorMessage } from '../core/bot-presentation'
import { chatTreeRead } from '../chat-tree/use-bot-chat-tree'

/** Folders show on the owner's own agents, on a host that keeps them. */
export function botOffersChatFolders(bot: Pick<Bot, 'id' | 'hostId'>): boolean {
  return !isSharedBotHost(bot.hostId) && botHostTakes(bot, BOTS_CHAT_FOLDERS_RUNTIME_CAPABILITY)
}

/** The owner's folders on the bot, from its last chats read. */
export const readBotChatFolders = (bot: Bot) =>
  chatTreeRead.snapshot(botRefKey(bot))?.chatFolders ?? []

/** A chat can be moved unless it is a Home (the owner's or a teammate's) or a terminal run. */
export function botChatOffersMove(
  bot: Pick<Bot, 'id' | 'hostId'>,
  chat: Pick<BotChatTreeChat, 'origin' | 'homeOf' | 'run'>
): boolean {
  return botChatMovable(chat) && botOffersChatFolders(bot)
}

type OrganizeParams = RpcSendParams<'bots.chats.organize'>

/** The host's answer; null when it refused the change, which a toast then says. */
async function organize(bot: Bot, params: OrganizeParams): Promise<BotChatsOrganizeResult | null> {
  try {
    return await callBotRpc(bot, 'bots.chats.organize', params)
  } catch (error) {
    toast.error(botErrorMessage(error))
    return null
  }
}

/** Files the chat in a folder, or at the top level (null). */
export async function moveBotChatToFolder(
  bot: Bot,
  chatId: string,
  folderId: string | null
): Promise<void> {
  await organize(bot, { op: 'move', botId: bot.id, chatId, folderId })
}

/** The new folder's id; null when the host refused it. */
export async function createBotChatFolder(bot: Bot, name: string): Promise<string | null> {
  const created = await organize(bot, { op: 'folder.create', botId: bot.id, name })
  return created && 'folderId' in created ? created.folderId : null
}

export async function renameBotChatFolder(bot: Bot, folderId: string, name: string): Promise<void> {
  await organize(bot, { op: 'folder.rename', botId: bot.id, folderId, name })
}

export async function setBotChatFolderCloseRule(
  bot: Bot,
  folderId: string,
  closeRule: BotChatFolderCloseRule
): Promise<void> {
  await organize(bot, { op: 'folder.setCloseRule', botId: bot.id, folderId, closeRule })
}

export async function deleteBotChatFolder(bot: Bot, folderId: string): Promise<void> {
  await organize(bot, { op: 'folder.delete', botId: bot.id, folderId })
}

export type BotChatFolderNamePrompt = {
  kind: 'create' | 'rename'
  initial: string
  onSubmit: (name: string) => void
}

const listeners = new Set<() => void>()
let prompt: BotChatFolderNamePrompt | null = null

function setPrompt(next: BotChatFolderNamePrompt | null): void {
  prompt = next
  for (const listener of listeners) {
    listener()
  }
}

/** Opens the folder name prompt; `onSubmit` gets the trimmed name. */
export const askBotChatFolderName = (next: BotChatFolderNamePrompt): void => setPrompt(next)
export const closeBotChatFolderNamePrompt = (): void => setPrompt(null)
export const currentBotChatFolderNamePrompt = (): BotChatFolderNamePrompt | null => prompt

export function subscribeBotChatFolderNamePrompt(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Asks for a name, creates the folder and, given a chat, files that chat in it. */
export function newBotChatFolder(bot: Bot, chatId?: string): void {
  askBotChatFolderName({
    kind: 'create',
    initial: '',
    onSubmit: (name) => {
      void createBotChatFolder(bot, name).then((folderId) =>
        folderId && chatId ? moveBotChatToFolder(bot, chatId, folderId) : undefined
      )
    }
  })
}
