// How the owner files a bot's chats in their sidebar (bot-chats.sqlite): the bot's folders and which chats
// are in them, by the chat's /clear root, so a cleared chat keeps its folder. Runs only in the bots DB
// worker; the main side reaches it through bot-chat-organization-ops.ts. Kept apart from orchestration, so
// its reset never touches these rows.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BotChatFolder, BotChatFolderCloseRule } from '#shared/bots/chats/bot-chat-folders'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import { BOT_CHAT_FOLDERS_SCHEMA, BotChatFolderRows } from './bot-chat-folder-rows'
import { BotChatFolderRefused } from './bot-chat-organization-ops'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS bot_chat_placements (
  chat_id   TEXT PRIMARY KEY,
  bot_id    TEXT NOT NULL,
  folder_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_chat_placements_bot ON bot_chat_placements(bot_id);
${BOT_CHAT_FOLDERS_SCHEMA}`

/** A chat in a folder, named by its /clear root; one at the top level has none. */
export type BotChatPlacement = { chatId: string; folderId: string }

/** All of one bot's organization. Every write answers with it as committed, for the main side's copy. */
export type BotChatOrganization = {
  botId: string
  folders: BotChatFolder[]
  placements: BotChatPlacement[]
  /** Why the store refused the change; it then changed nothing. */
  refused?: string
}

export class BotChatOrganizationStore {
  private readonly folders: BotChatFolderRows

  private constructor(private readonly db: SyncDatabase) {
    this.folders = new BotChatFolderRows(db)
  }

  static open(path: string): BotChatOrganizationStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path, { timeout: 5000 })
    try {
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA temp_store = MEMORY;
      `)
      db.exec(SCHEMA)
    } catch (error) {
      // Every retry on a damaged file would leave another handle open.
      db.close()
      throw error
    }
    hardenSqliteDatabaseFiles(path)
    return new BotChatOrganizationStore(db)
  }

  /** Releases the database file, so its folder can be removed (Windows refuses while it is open). */
  dispose(): void {
    this.db.close()
  }

  shrinkMemory(): void {
    try {
      this.db.pragma('shrink_memory')
    } catch {
      // Best-effort release of idle SQLite page cache.
    }
  }

  /** Every bot's organization. */
  all(): BotChatOrganization[] {
    return this.db
      .prepare('SELECT bot_id FROM bot_chat_placements UNION SELECT bot_id FROM bot_chat_folders')
      .all()
      .map((row) => this.of(String(row.bot_id)))
  }

  /** Files a chat in a folder, or at the top level (null). */
  move(botId: string, chatId: string, folderId: string | null): BotChatOrganization {
    return this.write(botId, () => {
      if (folderId === null) {
        this.db
          .prepare('DELETE FROM bot_chat_placements WHERE chat_id = ? AND bot_id = ?')
          .run(chatId, botId)
        return
      }
      this.folders.require(botId, folderId)
      this.db
        .prepare(
          `INSERT INTO bot_chat_placements (chat_id, bot_id, folder_id) VALUES (?, ?, ?)
           ON CONFLICT(chat_id) DO UPDATE SET bot_id = excluded.bot_id, folder_id = excluded.folder_id`
        )
        .run(chatId, botId, folderId)
    })
  }

  createFolder(botId: string, folderId: string, name: string): BotChatOrganization {
    return this.write(botId, () => this.folders.create(botId, folderId, name))
  }

  renameFolder(botId: string, folderId: string, name: string): BotChatOrganization {
    return this.write(botId, () => this.folders.rename(botId, folderId, name))
  }

  reorderFolders(botId: string, folderIds: readonly string[]): BotChatOrganization {
    return this.write(botId, () => this.folders.reorder(botId, folderIds))
  }

  setFolderCloseRule(
    botId: string,
    folderId: string,
    closeRule: BotChatFolderCloseRule
  ): BotChatOrganization {
    return this.write(botId, () => this.folders.setCloseRule(botId, folderId, closeRule))
  }

  /** Deletes a folder; its chats go back to the top level. */
  deleteFolder(botId: string, folderId: string): BotChatOrganization {
    return this.write(botId, () => {
      this.folders.require(botId, folderId)
      this.db
        .prepare('DELETE FROM bot_chat_placements WHERE bot_id = ? AND folder_id = ?')
        .run(botId, folderId)
      this.folders.remove(botId, folderId)
    })
  }

  /** Removes everything a deleted bot's owner set. */
  forgetBot(botId: string): BotChatOrganization {
    return this.write(botId, () => {
      this.db.prepare('DELETE FROM bot_chat_placements WHERE bot_id = ?').run(botId)
      this.folders.removeAll(botId)
    })
  }

  /** Runs one write whole or not at all; its answer is read before the commit, so a failed read stores nothing. */
  private write(botId: string, work: () => void): BotChatOrganization {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      work()
      const written = this.of(botId)
      this.db.exec('COMMIT')
      return written
    } catch (error) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK')
      }
      if (error instanceof BotChatFolderRefused) {
        return { ...this.of(botId), refused: error.message }
      }
      throw error
    }
  }

  private of(botId: string): BotChatOrganization {
    const placements = this.db
      .prepare('SELECT chat_id, folder_id FROM bot_chat_placements WHERE bot_id = ?')
      .all(botId)
      .map((row) => ({ chatId: String(row.chat_id), folderId: String(row.folder_id) }))
    return { botId, folders: this.folders.list(botId), placements }
  }
}
