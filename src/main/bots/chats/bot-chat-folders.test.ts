// A folder delete that stops halfway would lose where the owner filed chats, a rule outside its range would
// close chats early, and a teammate's read or call must never reach the owner's folders.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BOTS_SHARE_WORKSPACES_CAPABILITY } from '#shared/bot-runtime-capabilities'
import type { BotChatTreeChat } from '#shared/bots/chat-tree/bot-chat-tree'
import { BotChatTreeReadSchema } from '#shared/bots/chat-tree/bot-chat-tree-schema'
import { BotChatsOrganize } from '#shared/rpc-contract/bots-chat-organization-params'
import type { RpcContext, RpcMethod } from '../../runtime/rpc/core'
import { BOT_CHATS_ORGANIZE_METHOD } from '../../runtime/rpc/methods/bots/chats/chats-organize'
import type { BotShareDevice } from '../../runtime/rpc/server/pairing/bot-share-device-store'
import { botShareCallerScopeOf } from '../../runtime/rpc/server/pairing/device-principal'
import SyncDatabase from '../../sqlite/sync-database'
import { BotChatFolderRefused } from '../chat-organization/bot-chat-organization-ops'
import { workerChatOrganization } from '../chat-organization/bot-chat-organization.test-fixture'
import type { BotChatBaseChat } from '../chat-tree/bot-chat-tree-base'
import { botChatTreeForViewer } from '../chat-tree/bot-chat-tree-viewer'
import { admitTeammateCall } from '../team-share/teammate-call-admission'
import { BotDispatchPlacement } from '../work/bot-chat-dispatches'
import { BotChatMoveRefused, organizeBotChats, type BotChatOrganizeHost } from './bot-chat-organize'
import { asStub, makeBot, testChatId } from './bot-finished-chat-close.test-fixture'

const ROOT = testChatId(10)
const CLEARED = testChatId(11)
const PLAIN = testChatId(14)
const UNKNOWN_FOLDER = 'folder_000000000000'
const bot = makeBot(testChatId(1))

const baseChat = (chatId: string, facts: Partial<BotChatBaseChat> = {}): BotChatBaseChat => ({
  chatId,
  origin: 'side',
  lastActiveAt: 1,
  closed: false,
  home: false,
  title: 'Fix the build',
  paneKey: `pane:${chatId}`,
  empty: false,
  ...facts
})

describe('bot chat folders', () => {
  let worker: ReturnType<typeof workerChatOrganization>
  let organization: ReturnType<typeof workerChatOrganization>['organization']
  let tmpDir: string
  let file: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'orca-chat-folders-'))
    file = join(tmpDir, 'bot-chats.sqlite')
    worker = workerChatOrganization(file)
    organization = worker.organization
  })

  afterEach(async () => {
    await worker.dispose()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  /** A host whose bot has `chats`, ROOT continuing in CLEARED after a /clear. */
  const moveHost = (chats: BotChatBaseChat[]): BotChatOrganizeHost => ({
    base: async () => ({
      chats: new Map(chats.map((chat) => [chat.chatId, chat])),
      rootOf: (id) => (id === CLEARED ? ROOT : id),
      placement: new BotDispatchPlacement(
        () => null,
        () => null,
        { orcaSessionIds: [], paneKeys: [] }
      )
    }),
    chatDeleted: () => false,
    organization
  })

  const folders = async (botId = bot.id) => (await organization.filing(botId)).folders
  const filed = () => worker.filed(bot.id)

  it('creates, renames and reorders folders, refusing unknown folders and bad names', async () => {
    const reviews = await organization.createFolder(bot.id, '  Reviews  ')
    const ops = await organization.createFolder(bot.id, 'Ops')
    const docs = await organization.createFolder(bot.id, 'x'.repeat(80))
    for (const name of ['', '   ', 'x'.repeat(81)]) {
      await expect(organization.createFolder(bot.id, name)).rejects.toThrow(BotChatFolderRefused)
    }
    for (const [botId, folderId] of [
      [bot.id, UNKNOWN_FOLDER],
      ['other-bot', reviews]
    ]) {
      await expect(organization.renameFolder(botId, folderId, 'Mine')).rejects.toThrow(
        BotChatFolderRefused
      )
    }
    await organization.renameFolder(bot.id, docs, ' Docs ')
    await organization.reorderFolders(bot.id, [docs])
    for (const folderIds of [[UNKNOWN_FOLDER], [ops, ops]]) {
      await expect(organization.reorderFolders(bot.id, folderIds)).rejects.toThrow(
        BotChatFolderRefused
      )
    }
    const last = await organization.createFolder(bot.id, 'Last')
    expect(await folders()).toEqual([
      { folderId: docs, name: 'Docs', position: 0 },
      { folderId: reviews, name: 'Reviews', position: 1 },
      { folderId: ops, name: 'Ops', position: 2 },
      { folderId: last, name: 'Last', position: 3 }
    ])
  })

  it('sets a folder’s auto-close rule, refusing anything but never or 1 to 365 whole days', async () => {
    const folderId = await organization.createFolder(bot.id, 'Reviews')
    for (const days of [0, -1, 366, 1.5]) {
      const closeRule = { mode: 'days' as const, days }
      await expect(organization.setFolderCloseRule(bot.id, folderId, closeRule)).rejects.toThrow(
        BotChatFolderRefused
      )
      const params = { op: 'folder.setCloseRule', botId: bot.id, folderId, closeRule }
      expect(BotChatsOrganize.safeParse(params).success).toBe(false)
    }
    await expect(
      organization.setFolderCloseRule(bot.id, UNKNOWN_FOLDER, { mode: 'never' })
    ).rejects.toThrow(BotChatFolderRefused)
    const folder = { folderId, name: 'Reviews', position: 0 }
    for (const closeRule of [{ mode: 'days', days: 365 }, { mode: 'never' }] as const) {
      await organization.setFolderCloseRule(bot.id, folderId, closeRule)
      expect(await folders()).toEqual([{ ...folder, closeRule }])
    }
    await organization.setFolderCloseRule(bot.id, folderId, { mode: 'inherit' })
    expect(await folders()).toEqual([folder])
  })

  it('moves chats between folders and the top level, where a deleted folder’s chats go too', async () => {
    const reviews = await organization.createFolder(bot.id, 'Reviews')
    const ops = await organization.createFolder(bot.id, 'Ops')
    await organization.move(bot.id, ROOT, reviews)
    await organization.move(bot.id, PLAIN, reviews)
    await expect(organization.move(bot.id, PLAIN, UNKNOWN_FOLDER)).rejects.toThrow(
      BotChatFolderRefused
    )
    // A refusal is an answer: the copy stays trusted, so nothing is held open for it.
    expect(organization.autoClosePolicy(bot.id, [PLAIN]).keepOpen).toBe(false)
    expect(await filed()).toEqual({ [ROOT]: reviews, [PLAIN]: reviews })

    await organization.move(bot.id, PLAIN, ops)
    await organization.deleteFolder(bot.id, reviews)
    expect(await filed()).toEqual({ [PLAIN]: ops })
    await organization.move(bot.id, PLAIN, null)
    expect(await filed()).toEqual({})
  })

  it('deletes a folder whole or not at all when SQLite fails partway, and holds its chats meanwhile', async () => {
    const folderId = await organization.createFolder(bot.id, 'Reviews')
    await organization.move(bot.id, PLAIN, folderId)
    const before = { filed: await filed(), folders: await folders() }
    // The folder's own row goes last, so its chats are already moved when this fails.
    const side = new SyncDatabase(file)
    try {
      side.exec(
        "CREATE TRIGGER fail_delete BEFORE DELETE ON bot_chat_folders BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END"
      )
      await expect(organization.deleteFolder(bot.id, folderId)).rejects.toThrow('disk I/O error')
      expect(organization.autoClosePolicy(bot.id, [PLAIN]).keepOpen).toBe(true)
      expect({ filed: await filed(), folders: await folders() }).toEqual(before)
      expect(organization.autoClosePolicy(bot.id, [PLAIN]).keepOpen).toBe(false)
      side.exec('DROP TRIGGER fail_delete')
    } finally {
      side.close()
    }
    await organization.deleteFolder(bot.id, folderId)
    expect(await filed()).toEqual({})
    expect(await folders()).toEqual([])
  })

  it('files a chat by its /clear root and refuses Home, a teammate’s Home, runs, workers and unknown chats', async () => {
    const folderId = await organization.createFolder(bot.id, 'Reviews')
    const host = moveHost([
      baseChat(testChatId(1), { home: true, origin: 'home', whoseHome: 'owner' }),
      baseChat(testChatId(2), { whoseHome: { accountId: 'acct-2' } }),
      baseChat(testChatId(3), { worker: true }),
      baseChat(ROOT)
    ])
    const move = (chatId: string, to: string | null = folderId) =>
      organizeBotChats(host, bot, { op: 'move', botId: bot.id, chatId, folderId: to })
    for (const chatId of [...[1, 2, 3, 5].map(testChatId), 'run:automation-run-1']) {
      await expect(move(chatId)).rejects.toThrow(BotChatMoveRefused)
      await expect(move(chatId, null)).rejects.toThrow(BotChatMoveRefused)
    }
    expect(await filed()).toEqual({})
    expect(await move(CLEARED)).toEqual({ chatId: ROOT, folderId })
    expect(await filed()).toEqual({ [ROOT]: folderId })
  })

  it('shows folders to the owner’s full read only, and salvages a malformed folder', async () => {
    const chat: BotChatTreeChat = {
      chatId: ROOT,
      title: 'Fix the build',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 1,
      unread: false,
      closed: false,
      folderId: 'folder_1',
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const chatFolders = [{ folderId: 'folder_1', name: 'Reviews', position: 0 }]
    const tree = { chats: [chat], workspaceChats: {}, chatFolders }
    const read = (person: 'owner' | { accountId: string }, page = false) =>
      botChatTreeForViewer(tree, { bot: {}, person }, { page })
    const rowOf = ({ chats }: ReturnType<typeof read>) => chats.find((row) => row.chatId === ROOT)
    expect(read('owner').chatFolders).toEqual(chatFolders)
    expect(rowOf(read('owner'))?.folderId).toBe('folder_1')
    expect(read('owner', true)).not.toHaveProperty('chatFolders')
    for (const page of [false, true]) {
      const theirs = read({ accountId: 'acct-2' }, page)
      expect(theirs).not.toHaveProperty('chatFolders')
      expect(rowOf(theirs)).toBeDefined()
      expect(rowOf(theirs)).not.toHaveProperty('folderId')
    }

    const device = asStub<BotShareDevice>({ botId: bot.id, accountId: 'acct-2', name: 'Alice' })
    for (const access of ['full', 'member'] as const) {
      const scope = botShareCallerScopeOf(device, [BOTS_SHARE_WORKSPACES_CAPABILITY], access)
      const answer = await admitTeammateCall(
        asStub<RpcContext>({ runtime: {}, callerScope: scope }),
        scope,
        {
          method: asStub<RpcMethod>(BOT_CHATS_ORGANIZE_METHOD),
          params: { op: 'move', botId: bot.id, chatId: ROOT, folderId: null }
        }
      )
      expect(answer).toHaveProperty('refusal')
    }

    const parse = (sent: unknown) =>
      BotChatTreeReadSchema.parse({ chats: [], workspaceChats: {}, chatFolders: sent }).chatFolders
    expect(
      parse([
        { ...chatFolders[0], closeRule: { mode: 'days', days: 0 } },
        { name: 'No id', position: 1 }
      ])
    ).toEqual([{ ...chatFolders[0], closeRule: undefined }])
    expect(parse('many')).toBeUndefined()
  })

  it('removes a deleted bot’s folders, and keeps every other bot’s across a restart', async () => {
    const mine = await organization.createFolder(bot.id, 'Reviews')
    await organization.move(bot.id, ROOT, mine)
    const theirs = await organization.createFolder('other-bot', 'Empty')
    await organization.forgetBot(bot.id)
    await worker.dispose()
    worker = workerChatOrganization(file)
    organization = worker.organization
    expect(await folders()).toEqual([])
    expect(await filed()).toEqual({})
    expect(await folders('other-bot')).toEqual([{ folderId: theirs, name: 'Empty', position: 0 }])
  })
})
