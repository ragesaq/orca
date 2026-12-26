// Chat pins survive a restart, and no chat may auto-close while its pin is unread, unanswered or in doubt.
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

it('keeps every chat open until the pins are read, then only the pinned ones, across a restart', async () => {
  const first = start()
  await first.organization.setPinned('bot-1', 'chat-1', true, 1)
  await first.dispose()

  const { organization } = start()
  expect(organization.keepsOpen('bot-1', ['chat-2'])).toBe(true)
  await organization.ready()
  expect(organization.keepsOpen('bot-1', ['live', 'chat-1'])).toBe(true)
  expect(organization.keepsOpen('bot-1', ['chat-2'])).toBe(false)
  expect(organization.keepsOpen('bot-2', ['chat-1'])).toBe(false)

  await organization.setPinned('bot-1', 'chat-1', false, 2)
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(false)
})

it('starts no worker for an owner who never pinned, also when a bot is deleted', async () => {
  const { organization, controls } = start()
  await organization.ready()
  await organization.forgetBot('bot-1')
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(false)
  expect(controls.spawned).toBe(0)
})

it('keeps chats open while the file is unreadable, and reads it again once it can', async () => {
  const seed = start()
  await seed.organization.setPinned('bot-1', 'chat-1', true, 1)
  await seed.dispose()

  const { organization, controls, pins } = start()
  controls.crashesOn = () => true
  await organization.ready()
  expect(organization.keepsOpen('bot-1', ['chat-2'])).toBe(true)
  expect(await pins('bot-1')).toEqual([])

  controls.crashesOn = () => false
  await vi.waitFor(async () => {
    await organization.ready()
    expect(organization.keepsOpen('bot-1', ['chat-2'])).toBe(false)
  })
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(true)
})

it('keeps chats open on a damaged file and refuses the pin', async () => {
  writeFileSync(file, 'not a database, and long enough to be read as a header'.repeat(20))
  const { organization } = start()
  await organization.ready()
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(true)
  await expect(organization.setPinned('bot-1', 'chat-1', true, 1)).rejects.toThrow()
})

it('refuses a pin whose answer cannot be read, and stores nothing of it', async () => {
  const { organization, pins } = start()
  await organization.setPinned('bot-1', 'chat-1', true, 1)
  const prepare = SyncDatabase.prototype.prepare
  const failing = vi.spyOn(SyncDatabase.prototype, 'prepare').mockImplementation(function (
    this: SyncDatabase,
    sql
  ) {
    if (sql.trimStart().startsWith('SELECT session_id')) {
      throw new Error('disk I/O error')
    }
    return prepare.call(this, sql)
  })
  await expect(organization.setPinned('bot-1', 'chat-2', true, 2)).rejects.toThrow('disk I/O error')
  await expect(organization.setPinned('bot-1', 'chat-1', false, 2)).rejects.toThrow()
  failing.mockRestore()

  const stored = new SyncDatabase(file)
  const rows = stored.prepare('SELECT session_id, pinned_at FROM bot_chat_placements').all()
  stored.close()
  expect(rows).toEqual([{ session_id: 'chat-1', pinned_at: 1 }])
  expect(await pins('bot-1')).toEqual(['chat-1'])
})

it('holds a bot’s chats from the moment a pin is asked for until the worker answers', async () => {
  const { organization } = start()
  await organization.ready()
  const pin = organization.setPinned('bot-1', 'chat-1', true, 1)
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(true)
  expect(organization.keepsOpen('bot-2', ['chat-9'])).toBe(false)
  await pin
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(true)
  expect(organization.keepsOpen('bot-1', ['chat-2'])).toBe(false)
})

it('fails a write the worker never answers, holds every chat, then trusts only the file', async () => {
  const { organization, controls } = start(50)
  await organization.setPinned('bot-1', 'chat-1', true, 1)
  controls.hangsOn = (request) => request.op === 'setPinned'
  await expect(organization.setPinned('bot-1', 'chat-1', false, 2)).rejects.toThrow('timed out')
  expect(organization.keepsOpen('bot-2', ['chat-9'])).toBe(true)

  await vi.waitFor(async () => {
    await organization.ready()
    expect(organization.keepsOpen('bot-2', ['chat-9'])).toBe(false)
  })
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(true)
})

it('removes only the deleted bot’s pins, and a failure never rejects', async () => {
  const { organization, controls, pins } = start()
  await organization.setPinned('bot-1', 'chat-1', true, 1)
  await organization.setPinned('bot-2', 'chat-2', true, 1)
  await organization.forgetBot('bot-1')
  expect(organization.keepsOpen('bot-1', ['chat-1'])).toBe(false)
  expect(await pins('bot-2')).toEqual(['chat-2'])

  controls.crashesOn = (request) => request.op === 'forgetBot'
  await expect(organization.forgetBot('bot-2')).resolves.toBeUndefined()
  expect(console.warn).toHaveBeenCalled()
})
