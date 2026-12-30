// Chat folders survive a restart, and no chat may auto-close while its folder is unread, unanswered or in doubt.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { workerChatOrganization } from './bot-chat-organization.test-fixture'

let dir: string
let file: string
const opened: ReturnType<typeof workerChatOrganization>[] = []

function start(timeoutMs?: number) {
  const started = workerChatOrganization(file, timeoutMs)
  opened.push(started)
  return started
}

/** Files `chatId` in a new folder of the bot that never auto-closes; returns the folder. */
async function keep(
  { organization }: ReturnType<typeof workerChatOrganization>,
  botId: string,
  chatId: string
): Promise<string> {
  const folderId = await organization.createFolder(botId, 'Keep')
  await organization.setFolderCloseRule(botId, folderId, { mode: 'never' })
  await organization.move(botId, chatId, folderId)
  return folderId
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orca-chat-organization-'))
  file = join(dir, 'bot-chats.sqlite')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  for (const each of opened.splice(0)) {
    await each.dispose()
  }
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

it('keeps every chat open until the folders are read, then only a never folder’s, across a restart', async () => {
  const first = start()
  await keep(first, 'bot-1', 'chat-1')
  await first.dispose()

  const { organization } = start()
  expect(organization.autoClosePolicy('bot-1', ['chat-2']).keepOpen).toBe(true)
  await organization.ready()
  expect(organization.autoClosePolicy('bot-1', ['live', 'chat-1']).keepOpen).toBe(true)
  expect(organization.autoClosePolicy('bot-1', ['chat-2']).keepOpen).toBe(false)
  expect(organization.autoClosePolicy('bot-2', ['chat-1']).keepOpen).toBe(false)

  await organization.move('bot-1', 'chat-1', null)
  expect(organization.autoClosePolicy('bot-1', ['chat-1']).keepOpen).toBe(false)
})

it('starts no worker for an owner without folders, also when a bot is deleted', async () => {
  const { organization, controls } = start()
  await organization.ready()
  await organization.forgetBot('bot-1')
  expect(organization.autoClosePolicy('bot-1', ['chat-1']).keepOpen).toBe(false)
  expect(controls.spawned).toBe(0)
})

it('keeps chats open while the file is unreadable, and reads it again once it can', async () => {
  const seed = start()
  await keep(seed, 'bot-1', 'chat-1')
  await seed.dispose()

  const { organization, controls, filed } = start()
  controls.crashesOn = () => true
  await organization.ready()
  expect(organization.autoClosePolicy('bot-1', ['chat-2']).keepOpen).toBe(true)
  expect(await filed('bot-1')).toEqual({})

  controls.crashesOn = () => false
  await vi.waitFor(async () => {
    await organization.ready()
    expect(organization.autoClosePolicy('bot-1', ['chat-2']).keepOpen).toBe(false)
  })
  expect(organization.autoClosePolicy('bot-1', ['chat-1']).keepOpen).toBe(true)
})

it('keeps chats open on a damaged file and refuses the change', async () => {
  writeFileSync(file, 'not a database, and long enough to be read as a header'.repeat(20))
  const { organization } = start()
  await organization.ready()
  expect(organization.autoClosePolicy('bot-1', ['chat-1']).keepOpen).toBe(true)
  await expect(organization.createFolder('bot-1', 'Reviews')).rejects.toThrow()
})

it('refuses a move whose answer cannot be read, and stores nothing of it', async () => {
  const started = start()
  const { organization, filed } = started
  const folderId = await keep(started, 'bot-1', 'chat-1')
  const prepare = SyncDatabase.prototype.prepare
  const failing = vi.spyOn(SyncDatabase.prototype, 'prepare').mockImplementation(function (
    this: SyncDatabase,
    sql
  ) {
    if (sql.startsWith('SELECT chat_id')) {
      throw new Error('disk I/O error')
    }
    return prepare.call(this, sql)
  })
  await expect(organization.move('bot-1', 'chat-2', folderId)).rejects.toThrow('disk I/O error')
  await expect(organization.move('bot-1', 'chat-1', null)).rejects.toThrow()
  failing.mockRestore()

  const stored = new SyncDatabase(file)
  const rows = stored.prepare('SELECT chat_id, folder_id FROM bot_chat_placements').all()
  stored.close()
  expect(rows).toEqual([{ chat_id: 'chat-1', folder_id: folderId }])
  expect(await filed('bot-1')).toEqual({ 'chat-1': folderId })
})

it('holds a bot’s chats from the moment a move is asked for until the worker answers', async () => {
  const started = start()
  const { organization } = started
  const folderId = await keep(started, 'bot-1', 'chat-0')
  const move = organization.move('bot-1', 'chat-1', folderId)
  expect(organization.autoClosePolicy('bot-1', ['chat-1']).keepOpen).toBe(true)
  expect(organization.autoClosePolicy('bot-1', ['chat-2']).keepOpen).toBe(true)
  expect(organization.autoClosePolicy('bot-2', ['chat-9']).keepOpen).toBe(false)
  await move
  expect(organization.autoClosePolicy('bot-1', ['chat-1']).keepOpen).toBe(true)
  expect(organization.autoClosePolicy('bot-1', ['chat-2']).keepOpen).toBe(false)
})

it('fails a write the worker never answers, holds every chat, then trusts only the file', async () => {
  const seed = start()
  await keep(seed, 'bot-1', 'chat-1')
  await seed.dispose()
  const { organization, controls } = start(50)
  controls.hangsOn = (request) => request.op === 'move'
  await expect(organization.move('bot-1', 'chat-1', null)).rejects.toThrow('timed out')
  expect(organization.autoClosePolicy('bot-2', ['chat-9']).keepOpen).toBe(true)

  await vi.waitFor(async () => {
    await organization.ready()
    expect(organization.autoClosePolicy('bot-2', ['chat-9']).keepOpen).toBe(false)
  })
  expect(organization.autoClosePolicy('bot-1', ['chat-1']).keepOpen).toBe(true)
})

it('removes only the deleted bot’s folders, and a failure never rejects', async () => {
  const started = start()
  const { organization, controls, filed } = started
  await keep(started, 'bot-1', 'chat-1')
  const theirs = await keep(started, 'bot-2', 'chat-2')
  await organization.forgetBot('bot-1')
  expect(await organization.filing('bot-1')).toEqual({ folders: [], folderIdByChat: new Map() })
  expect(await filed('bot-2')).toEqual({ 'chat-2': theirs })

  controls.crashesOn = (request) => request.op === 'forgetBot'
  await expect(organization.forgetBot('bot-2')).resolves.toBeUndefined()
  expect(console.warn).toHaveBeenCalled()
})
