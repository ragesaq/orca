// Which chats list under a bot's Tasks (the ones another agent's mail opened), where that mark is kept
// (the /clear root), that New chat never reopens one, and that teammates never see it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotChatTreeChat } from '../../shared/bots/bot-chat-tree'
import { BotChatTreeReadSchema } from '../../shared/bots/bot-chat-tree-schema'
import type { BotShareCallerScope } from '../runtime/rpc/callers/rpc-caller-scope'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { admitInNewChat } from '../runtime/rpc/methods/orchestration/messaging/bot-request-conversation'
import type { BotRequestRecord } from './bot-request-view'
import type { BotChatBaseChat, BotChatInputs } from './bot-chat-tree-base'
import { overlayBotChats } from './bot-chat-tree-overlay'
import { botChatTreeForViewer } from './bot-chat-tree-viewer'
import { botChatPlacementsForRead } from './bot-chat-pin-protection'
import { botShareAsker, emptyChatReusableBy } from './team-share/bot-share-chats'
import { asRuntime, asStub, makeBot, testChatId } from './bot-finished-chat-close.test-fixture'

const REQUEST_CHAT = testChatId(30)
const CLEARED = testChatId(31)
const OWNERS_EMPTY = testChatId(32)
const ALICES_EMPTY = testChatId(33)
const ALICES_MAIL = testChatId(34)

vi.mock('./bot-chat-session', () => ({
  startBotSession: vi.fn(async () => REQUEST_CHAT),
  closeBotSession: vi.fn(async () => ({ stopped: true })),
  requireStructuredHost: async () => ({ setUserConversationName: async () => undefined })
}))
vi.mock('./bot-session-tab-show', () => ({ showBotSessionTab: vi.fn(async () => undefined) }))

const bot = makeBot(testChatId(1))
const SCOPE: BotShareCallerScope = { kind: 'bot-share', botId: bot.id, accountId: 'acct-alice' }
const record = asStub<BotRequestRecord>({ fromBotId: 'ranger', fromBotName: 'Ranger' })

describe('bot chat Tasks', () => {
  let db: OrchestrationDb
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'orca-chat-tasks-'))
    db = new OrchestrationDb(join(tmpDir, 'orchestration.db'))
  })
  afterEach(() => {
    db.close()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  const runtime = () => asRuntime({ getOrchestrationDb: () => db })
  const admit = (sent: boolean | 'throws') =>
    admitInNewChat(runtime(), bot, record, 'orca_session_id:x', 'Review the guide', undefined, {
      admit: () => {
        if (sent === 'throws') {
          throw new Error('mailbox closed')
        }
        return { sent, receipt: { sent } }
      },
      release: () => {}
    })
  const row = (sessionId: string) =>
    db.db
      .prepare(
        'SELECT opened_by_mail, folder_id, pinned_at FROM bot_chat_placements WHERE session_id = ?'
      )
      .get(sessionId)

  it('lists a delivered request’s chat under Tasks by its /clear root, and nothing else', async () => {
    await admit(false)
    await expect(admit('throws')).rejects.toThrow('mailbox closed')
    expect(row(REQUEST_CHAT)).toBeUndefined()

    await admit(true)
    expect(row(REQUEST_CHAT)).toEqual({ opened_by_mail: 1, folder_id: 'tasks', pinned_at: null })
    // A pin and an unpin leave the mark: the row is the chat's whole placement.
    db.setBotChatPinned(bot.id, REQUEST_CHAT, true, 5)
    db.setBotChatPinned(bot.id, REQUEST_CHAT, false, 6)
    expect(row(REQUEST_CHAT)).toMatchObject({ opened_by_mail: 1, folder_id: 'tasks' })

    // After a /clear the chat runs on in CLEARED and still lists as its root, marked.
    const chat = asStub<BotChatBaseChat>({
      chatId: REQUEST_CHAT,
      liveSessionId: CLEARED,
      origin: 'side',
      lastActiveAt: 1,
      closed: false,
      title: 'Review the guide',
      paneKey: `pane:${CLEARED}`,
      empty: false
    })
    const [listed] = overlayBotChats([chat], asStub<BotChatInputs>({ runs: [] }), {
      rowByPaneKey: new Map(),
      readVerdicts: undefined,
      tabTitles: new Map(),
      tabbed: new Set(),
      unseen: new Set(),
      placements: botChatPlacementsForRead(() => db, bot.id)
    })
    expect(listed).toMatchObject({ chatId: REQUEST_CHAT, openedByMail: true })
  })

  it('never lets New chat reopen an empty chat mail opened, the owner’s or a teammate’s', () => {
    const sources = asStub<Parameters<typeof emptyChatReusableBy>[0]>({
      getOrchestrationDb: () => db,
      getExistingOrchestrationDb: () => db,
      listAutomationRuns: () => [],
      showAutomation: () => {
        throw new Error('gone')
      }
    })
    const alice = { actsFor: [botShareAsker(bot, SCOPE)] }
    db.recordBotConversationActsFor(ALICES_EMPTY, alice)
    db.recordBotConversationActsFor(ALICES_MAIL, alice)
    db.markBotChatOpenedByMail(bot.id, REQUEST_CHAT, 1)
    db.markBotChatOpenedByMail(bot.id, ALICES_MAIL, 1)

    const forOwner = emptyChatReusableBy(sources, null)
    const forAlice = emptyChatReusableBy(sources, SCOPE)
    expect(forOwner(OWNERS_EMPTY)).toBe(true)
    expect(forOwner(REQUEST_CHAT)).toBe(false)
    expect(forAlice(ALICES_EMPTY)).toBe(true)
    expect(forAlice(ALICES_MAIL)).toBe(false)
  })

  it('shows the Tasks mark to the owner alone, and reads a malformed one as none', () => {
    const chat: BotChatTreeChat = {
      chatId: REQUEST_CHAT,
      title: 'Review the guide',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 1,
      unread: false,
      closed: false,
      openedByMail: true,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const rowOf = (person: 'owner' | { accountId: string }) =>
      botChatTreeForViewer(
        { chats: [chat], workspaceChats: {} },
        { bot: {}, person },
        { page: false }
      ).chats.find((row) => row.chatId === REQUEST_CHAT)
    expect(rowOf('owner')).toMatchObject({ openedByMail: true })
    const theirs = rowOf({ accountId: 'acct-alice' })
    expect(theirs).toMatchObject({ chatId: REQUEST_CHAT })
    expect(theirs).not.toHaveProperty('openedByMail')

    const parsed = (openedByMail: unknown) =>
      BotChatTreeReadSchema.parse({ chats: [{ ...chat, openedByMail }], workspaceChats: {} })
        .chats[0]
    expect(parsed(true)?.openedByMail).toBe(true)
    // A malformed mark salvages to none and keeps the chat.
    expect(parsed('yes')).toMatchObject({ chatId: REQUEST_CHAT, openedByMail: undefined })
    expect(parsed(1)).toMatchObject({ chatId: REQUEST_CHAT, openedByMail: undefined })
    expect(parsed(undefined)?.openedByMail).toBeUndefined()
  })
})
