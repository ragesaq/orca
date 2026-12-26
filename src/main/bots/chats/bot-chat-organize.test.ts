// Who may pin which chat, where a pin is kept (the /clear root), and who sees it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BotShareDevice } from '../../runtime/rpc/server/pairing/bot-share-device-store'
import { botShareCallerScopeOf } from '../../runtime/rpc/server/pairing/device-principal'
import type { RpcContext, RpcMethod } from '../../runtime/rpc/core'
import { BOT_CHATS_ORGANIZE_METHOD } from '../../runtime/rpc/methods/bots-chats-organize'
import { BOTS_SHARE_WORKSPACES_CAPABILITY } from '../../../shared/bot-runtime-capabilities'
import type { BotChatHostChat } from '../../../shared/bots/chat-tree/bot-chat-tree-model'
import type { BotChatBaseChat } from '../chat-tree/bot-chat-tree-base'
import { BotDispatchPlacement } from '../work/bot-chat-dispatches'
import { workerChatOrganization } from '../chat-organization/bot-chat-organization.test-fixture'
import { setBotChatPin, type BotChatOrganizeHost } from './bot-chat-organize'
import { botChatTreeForViewer } from '../chat-tree/bot-chat-tree-viewer'
import { admitTeammateCall } from '../team-share/teammate-call-admission'
import { asStub, makeBot, testChatId } from './bot-finished-chat-close.test-fixture'

const ROOT = testChatId(10)
const CLEARED = testChatId(11)
const bot = makeBot(testChatId(1))

const baseChat = (chatId: string, facts: Partial<BotChatBaseChat> = {}): BotChatBaseChat => ({
  chatId,
  home: false,
  title: 'Fix the build',
  paneKey: `pane-${chatId}`,
  origin: 'side',
  lastActiveAt: 1,
  closed: false,
  empty: false,
  ...facts
})

describe('bot chat pins', () => {
  let worker: ReturnType<typeof workerChatOrganization>
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'orca-chat-pins-'))
    worker = workerChatOrganization(join(tmpDir, 'bot-chats.sqlite'))
  })

  afterEach(async () => {
    await worker.dispose()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  const pins = () => worker.pins(bot.id)

  /** A host whose bot has `chats`, ROOT continuing in CLEARED after a /clear, and no workers. */
  const pinHost = (chats: BotChatBaseChat[]): BotChatOrganizeHost => ({
    base: async () => ({
      chats: new Map(chats.map((chat) => [chat.chatId, chat])),
      placement: new BotDispatchPlacement(
        () => null,
        () => null,
        { orcaSessionIds: [], paneKeys: [] }
      ),
      rootOf: (id) => (id === CLEARED ? ROOT : id)
    }),
    chatDeleted: () => false,
    organization: worker.organization,
    now: () => 5
  })

  it('refuses Home, closed, empty and unknown chats, and writes nothing for them', async () => {
    const host = pinHost([
      baseChat(testChatId(1), { home: true, origin: 'home', whoseHome: 'owner' }),
      baseChat(testChatId(2), { whoseHome: { accountId: 'acct-2' } }),
      baseChat(testChatId(3), { closed: true }),
      baseChat(testChatId(4), { empty: true })
    ])
    for (const chatId of [1, 2, 3, 4, 5].map(testChatId)) {
      await expect(setBotChatPin(host, bot, chatId, true)).rejects.toThrow()
    }
    await expect(setBotChatPin(host, bot, 'run:automation-run-1', true)).rejects.toThrow()
    expect(await pins()).toEqual([])
  })

  it('keeps a pin by the /clear root, whichever session names the chat', async () => {
    const host = pinHost([baseChat(ROOT)])
    expect(await setBotChatPin(host, bot, CLEARED, true)).toEqual({ chatId: ROOT, pinned: true })
    expect(await pins()).toEqual([ROOT])

    expect(await setBotChatPin(host, bot, CLEARED, false)).toEqual({ chatId: ROOT, pinned: false })
    expect(await pins()).toEqual([])
  })

  it('keeps pins from teammates: their tree has none and their call is refused', async () => {
    const chat: BotChatHostChat = {
      ...baseChat(ROOT),
      live: 'idle',
      unread: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0,
      pinned: true,
      empty: true
    }
    const tree = { chats: [chat], workspaceChats: {} }
    const rowOf = (person: 'owner' | { accountId: string }) =>
      botChatTreeForViewer(tree, { bot: {}, person }, { page: false }).chats.find(
        (row) => row.chatId === ROOT
      )
    expect(rowOf('owner')).toMatchObject({ pinned: true, empty: true })
    const theirs = rowOf({ accountId: 'acct-2' })
    expect(theirs && 'pinned' in theirs).toBe(false)
    expect(theirs && 'empty' in theirs).toBe(false)

    const device = asStub<BotShareDevice>({ botId: bot.id, accountId: 'acct-2', name: 'Alice' })
    const scope = botShareCallerScopeOf(device, [BOTS_SHARE_WORKSPACES_CAPABILITY])
    const answer = await admitTeammateCall(
      asStub<RpcContext>({ runtime: {}, callerScope: scope }),
      scope,
      {
        method: asStub<RpcMethod>(BOT_CHATS_ORGANIZE_METHOD),
        params: { op: 'pin', botId: bot.id, chatId: ROOT, pinned: true }
      }
    )
    expect(answer).toEqual({ refusal: 'method_not_found' })
  })
})
