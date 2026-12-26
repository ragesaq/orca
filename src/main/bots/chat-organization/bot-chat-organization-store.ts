// The owner's sidebar pins on bot chats (bot-chats.sqlite), by the chat's /clear root, so a cleared chat
// keeps its pin. Runs only in the bots DB worker; the main side reaches it through
// bot-chat-organization-ops.ts. Kept apart from orchestration, so its reset never touches these rows.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS bot_chat_placements (
  session_id     TEXT PRIMARY KEY,
  bot_id         TEXT NOT NULL,
  opened_by_mail INTEGER NOT NULL DEFAULT 0,
  folder_id      TEXT NULL,
  pinned_at      INTEGER NULL,
  updated_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_chat_placements_bot ON bot_chat_placements(bot_id);
`

const EMPTY_PLACEMENT = 'pinned_at IS NULL AND opened_by_mail = 0 AND folder_id IS NULL'

/** What the owner set on one chat, named by its /clear root. */
export type BotChatPlacement = { sessionId: string; pinned: boolean }

/** All of one bot's organization. Every write answers with it as committed, for the main side's copy. */
export type BotChatOrganization = { botId: string; placements: BotChatPlacement[] }

export class BotChatOrganizationStore {
  private constructor(private readonly db: SyncDatabase) {}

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
      .prepare('SELECT DISTINCT bot_id FROM bot_chat_placements')
      .all()
      .map((row) => this.of(String(row.bot_id)))
  }

  /** Pins or unpins one chat by its /clear root. A row left holding nothing is removed. */
  setPinned(botId: string, sessionId: string, pinned: boolean, now: number): BotChatOrganization {
    return this.write(botId, () => {
      if (pinned) {
        this.db
          .prepare(
            `INSERT INTO bot_chat_placements (session_id, bot_id, pinned_at, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(session_id) DO UPDATE SET bot_id = excluded.bot_id,
               pinned_at = COALESCE(bot_chat_placements.pinned_at, excluded.pinned_at),
               updated_at = excluded.updated_at`
          )
          .run(sessionId, botId, now, now)
        return
      }
      this.db
        .prepare(
          'UPDATE bot_chat_placements SET pinned_at = NULL, updated_at = ? WHERE session_id = ? AND bot_id = ?'
        )
        .run(now, sessionId, botId)
      this.dropEmptyPlacements(botId)
    })
  }

  /** Removes everything a deleted bot's owner set. */
  forgetBot(botId: string): BotChatOrganization {
    return this.write(botId, () => {
      this.db.prepare('DELETE FROM bot_chat_placements WHERE bot_id = ?').run(botId)
    })
  }

  private dropEmptyPlacements(botId: string): void {
    this.db
      .prepare(`DELETE FROM bot_chat_placements WHERE bot_id = ? AND ${EMPTY_PLACEMENT}`)
      .run(botId)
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
      throw error
    }
  }

  private of(botId: string): BotChatOrganization {
    const placements = this.db
      .prepare('SELECT session_id, pinned_at FROM bot_chat_placements WHERE bot_id = ?')
      .all(botId)
      .map((row) => ({ sessionId: String(row.session_id), pinned: row.pinned_at !== null }))
    return { botId, placements }
  }
}
