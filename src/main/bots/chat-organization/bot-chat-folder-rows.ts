// The owner's chat folders for a bot and their auto-close rules, as rows of bot-chats.sqlite.
// BotChatOrganizationStore runs every change in its write transaction.
import {
  botChatFolderName,
  decodeBotChatFolderCloseRule,
  encodeBotChatFolderCloseRule,
  validBotChatFolderCloseRule,
  type BotChatFolder,
  type BotChatFolderCloseRule
} from '#shared/bots/chats/bot-chat-folders'
import type SyncDatabase from '../../sqlite/sync-database'
import { BotChatFolderRefused } from './bot-chat-organization-ops'

export const BOT_CHAT_FOLDERS_SCHEMA = `
CREATE TABLE IF NOT EXISTS bot_chat_folders (
  bot_id     TEXT NOT NULL,
  folder_id  TEXT NOT NULL,
  name       TEXT NOT NULL,
  position   INTEGER NOT NULL,
  close_rule TEXT NULL,
  PRIMARY KEY (bot_id, folder_id)
);
`

function keptName(name: string): string {
  const kept = botChatFolderName(name)
  if (kept === null) {
    throw new BotChatFolderRefused('A folder name needs 1 to 80 characters.')
  }
  return kept
}

export class BotChatFolderRows {
  constructor(private readonly db: SyncDatabase) {}

  /** The bot's folders in sidebar order. */
  list(botId: string): BotChatFolder[] {
    return this.db
      .prepare(
        `SELECT folder_id, name, position, close_rule FROM bot_chat_folders WHERE bot_id = ?
           ORDER BY position, folder_id`
      )
      .all(botId)
      .map((row) => {
        const rule = decodeBotChatFolderCloseRule(
          typeof row.close_rule === 'string' ? row.close_rule : null
        )
        return {
          folderId: String(row.folder_id),
          name: String(row.name),
          position: Number(row.position),
          ...(rule.mode === 'inherit' ? {} : { closeRule: rule })
        }
      })
  }

  /** Refuses a folder the bot doesn't have. */
  require(botId: string, folderId: string): void {
    if (!this.list(botId).some((folder) => folder.folderId === folderId)) {
      throw new BotChatFolderRefused('No such folder.')
    }
  }

  /** Adds a folder at the end of the bot's folders. */
  create(botId: string, folderId: string, name: string): void {
    const last = this.list(botId).at(-1)?.position ?? -1
    this.db
      .prepare(
        'INSERT INTO bot_chat_folders (bot_id, folder_id, name, position) VALUES (?, ?, ?, ?)'
      )
      .run(botId, folderId, keptName(name), last + 1)
  }

  rename(botId: string, folderId: string, name: string): void {
    this.require(botId, folderId)
    this.db
      .prepare('UPDATE bot_chat_folders SET name = ? WHERE bot_id = ? AND folder_id = ?')
      .run(keptName(name), botId, folderId)
  }

  /** Puts `folderIds` first in that order; folders it leaves out keep their order after them. */
  reorder(botId: string, folderIds: readonly string[]): void {
    if (new Set(folderIds).size !== folderIds.length) {
      throw new BotChatFolderRefused('A folder is listed twice.')
    }
    for (const folderId of folderIds) {
      this.require(botId, folderId)
    }
    const rest = this.list(botId)
      .map((folder) => folder.folderId)
      .filter((folderId) => !folderIds.includes(folderId))
    const update = this.db.prepare(
      'UPDATE bot_chat_folders SET position = ? WHERE bot_id = ? AND folder_id = ?'
    )
    for (const [position, folderId] of [...folderIds, ...rest].entries()) {
      update.run(position, botId, folderId)
    }
  }

  setCloseRule(botId: string, folderId: string, closeRule: BotChatFolderCloseRule): void {
    if (!validBotChatFolderCloseRule(closeRule)) {
      throw new BotChatFolderRefused('Auto-close takes never, or 1 to 365 whole days.')
    }
    this.require(botId, folderId)
    this.db
      .prepare('UPDATE bot_chat_folders SET close_rule = ? WHERE bot_id = ? AND folder_id = ?')
      .run(encodeBotChatFolderCloseRule(closeRule), botId, folderId)
  }

  remove(botId: string, folderId: string): void {
    this.db
      .prepare('DELETE FROM bot_chat_folders WHERE bot_id = ? AND folder_id = ?')
      .run(botId, folderId)
  }

  removeAll(botId: string): void {
    this.db.prepare('DELETE FROM bot_chat_folders WHERE bot_id = ?').run(botId)
  }
}
