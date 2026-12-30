// Dragging a bot's sidebar chat between its top level and the owner's folders: the ids the drag and its drop
// zones carry, and the move a drop asks of the host.
import type { BotChatTreeChat } from '../chat-tree/bot-chat-tree'
import { botChatFolderOf } from '../sidebar/bot-sidebar-chat-folders'

const CHAT_DRAG_PREFIX = 'bot-chat:'
const FOLDER_DROP_PREFIX = 'bot-chat-drop:folder:'
export const BOT_CHAT_ROOT_DROP_ID = 'bot-chat-drop:root'

type MovableChat = Pick<BotChatTreeChat, 'origin' | 'homeOf' | 'run'>

/** A Home (the owner's or a teammate's) and a terminal run stay where they are. */
export function botChatMovable(chat: MovableChat): boolean {
  return !chat.run && chat.origin !== 'home' && chat.homeOf === undefined
}

export function botChatDragId(chatId: string): string {
  return `${CHAT_DRAG_PREFIX}${chatId}`
}

export function botChatDragChatId(id: string | number): string | null {
  return typeof id === 'string' &&
    id.startsWith(CHAT_DRAG_PREFIX) &&
    id.length > CHAT_DRAG_PREFIX.length
    ? id.slice(CHAT_DRAG_PREFIX.length)
    : null
}

/** The drop zone of a folder, or of the top level for null. */
export function botChatDropId(folderId: string | null): string {
  return folderId === null ? BOT_CHAT_ROOT_DROP_ID : `${FOLDER_DROP_PREFIX}${folderId}`
}

/** The tier a drop zone files into: a folder id, null for the top level, undefined for no zone. */
export function botChatDropFolder(
  id: string | number | null | undefined
): string | null | undefined {
  if (id === BOT_CHAT_ROOT_DROP_ID) {
    return null
  }
  return typeof id === 'string' &&
    id.startsWith(FOLDER_DROP_PREFIX) &&
    id.length > FOLDER_DROP_PREFIX.length
    ? id.slice(FOLDER_DROP_PREFIX.length)
    : undefined
}

/** Folders sit inside the top level's zone, so a pointer over one files there, not at the top. */
export function botChatDropPick<T extends { id: string | number }>(hits: readonly T[]): T[] {
  const folders = hits.filter((hit) => typeof botChatDropFolder(hit.id) === 'string')
  return folders.length > 0 ? folders : hits.filter((hit) => botChatDropFolder(hit.id) === null)
}

/** The folder a drop files the chat into (null: the top level), or undefined when it changes nothing:
 *  an immovable chat, no zone, a folder this list doesn't show, or the tier it already lists in. */
export function botChatDropMove(
  chat: MovableChat & Pick<BotChatTreeChat, 'folderId'>,
  overId: string | number | null | undefined,
  folderIds: ReadonlySet<string>
): { folderId: string | null } | undefined {
  const target = botChatDropFolder(overId)
  if (!botChatMovable(chat) || target === undefined) {
    return undefined
  }
  if (target !== null && !folderIds.has(target)) {
    return undefined
  }
  return botChatFolderOf(chat, folderIds) === target ? undefined : { folderId: target }
}
