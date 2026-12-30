// `bots.chats.organize`: the owner's sidebar folders for a bot's chats, kept on the bot's host.
import { BotChatsOrganize } from '#shared/rpc-contract/bots-chat-organization-params'
import { BotChatFolderRefused } from '../../../../../bots/chat-organization/bot-chat-organization-ops'
import {
  BotChatMoveRefused,
  organizeBotChats,
  runtimeBotChatOrganizeHost
} from '../../../../../bots/chats/bot-chat-organize'
import { defineMethod, InvalidArgumentError, notShared } from '../../../core'
import { ownerOnly } from '../access/caller-gates'

/** Owner only: anyone else's folders would reorder the owner's chats and change when they close. */
export const BOT_CHATS_ORGANIZE_METHOD = defineMethod({
  name: 'bots.chats.organize',
  ...notShared('workspace'),
  callers: { phone: 'refused', teammate: 'refused' },
  params: BotChatsOrganize,
  handler: async (params, context) => {
    ownerOnly(context, 'Only your owner changes chat folders, in Orca.')
    const { bots } = context.runtime.parts
    bots.records.assertEnabled()
    const bot = bots.records.list().find((entry) => entry.id === params.botId)
    if (!bot) {
      throw new InvalidArgumentError('bot_not_found')
    }
    const result = await organizeBotChats(
      runtimeBotChatOrganizeHost(context.runtime),
      bot,
      params
    ).catch((error: unknown) => {
      throw error instanceof BotChatMoveRefused || error instanceof BotChatFolderRefused
        ? new InvalidArgumentError(error.message)
        : error
    })
    bots.notifyBotsChanged({ botIds: [bot.id], kinds: ['chats'] })
    return result
  }
})
