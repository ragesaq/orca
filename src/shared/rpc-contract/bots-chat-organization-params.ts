import * as z from 'zod'
import { BOT_CHAT_FOLDER_RULE_DAYS_MAX } from '../bots/chats/bot-chat-folders'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

const botId = () => requiredString('Missing bot id')
const folderId = () => requiredString('Missing folder id')

const closeRule = () =>
  z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('inherit') }),
    z.object({ mode: z.literal('never') }),
    z.object({
      mode: z.literal('days'),
      days: z.number().int().min(1).max(BOT_CHAT_FOLDER_RULE_DAYS_MAX)
    })
  ])

/** `bots.chats.organize`: the owner's sidebar folders for one bot's chats. A chat is named by any session
 *  of its lineage; the host keeps it by the /clear root. A `move` to null files it at the top level. */
export const BotChatsOrganize = lazyZodSchema(() =>
  z.discriminatedUnion('op', [
    z.object({
      op: z.literal('move'),
      botId: botId(),
      chatId: requiredString('Missing chat id'),
      folderId: folderId().nullable()
    }),
    z.object({ op: z.literal('folder.create'), botId: botId(), name: z.string() }),
    z.object({
      op: z.literal('folder.rename'),
      botId: botId(),
      folderId: folderId(),
      name: z.string()
    }),
    z.object({
      op: z.literal('folder.reorder'),
      botId: botId(),
      folderIds: z.array(folderId()).max(500)
    }),
    z.object({
      op: z.literal('folder.setCloseRule'),
      botId: botId(),
      folderId: folderId(),
      closeRule: closeRule()
    }),
    z.object({ op: z.literal('folder.delete'), botId: botId(), folderId: folderId() })
  ])
)

export type BotChatsOrganizeResult =
  | { chatId: string; folderId: string | null }
  | { folderId: string }
  | { folderIds: string[] }
