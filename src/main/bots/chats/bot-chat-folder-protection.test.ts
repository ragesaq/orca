// A bot chat in a `never` folder never closes on its own: not for a finished task, not for quiet days, not in
// a host-start or daily pass, and not when the rule or the move lands while a close is already reading. A
// folder's `days` rule replaces the 7 quiet days and the close when its task finishes.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OrcaSessionId } from '#shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '#shared/agent-session/identity/orca-session-address-test-fixture'
import type { BotChatFolderCloseRule } from '#shared/bots/chats/bot-chat-folders'
import { BOT_WORK_CHOICE_DEFAULTS } from '#shared/bots/settings/bot-work-choices'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { HOST_TEST_NOW } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { sessionTabPlaceCheck } from '../../runtime/orchestration/mailbox/routing/structured-session-mail-address'
import {
  closeableBotChat,
  closeFinishedBotChat,
  QUIET_BOT_CHAT_CLOSE_MS
} from './bot-finished-chat-close'
import { closeFinishedBotChatsOnStart, closeQuietBotChats } from './bot-finished-chat-sweeps'
import { workerChatOrganization } from '../chat-organization/bot-chat-organization.test-fixture'
import { BotItemWriteRevisions } from '../items/bot-item-write-revisions'
import { BotItemsStore } from '../items/bot-items-store'
import {
  addDoneItem,
  asRuntime,
  asyncItemsRemote,
  attachChat,
  BG_TASK_CHAT,
  botLoc,
  HOME,
  HOME_FOLDER_ID,
  makeBot,
  TASK_CHAT
} from './bot-finished-chat-close.test-fixture'

const newerChats = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    testOrcaSessionId(`9a1c4c55-1f7e-4c55-9d43-${String(index).padStart(12, '0')}`)
  )

const DAY = 24 * 60 * 60 * 1000

describe('bot chat auto-close: folder rules', () => {
  let rig: QueuedMessageTestRig | undefined
  let db: OrchestrationDb | undefined
  let itemsStore: BotItemsStore | undefined
  let organized: ReturnType<typeof workerChatOrganization> | undefined
  let tmpDir: string | undefined

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    await rig?.dispose()
    db?.close()
    itemsStore?.dispose()
    await organized?.dispose()
    void (tmpDir && rmSync(tmpDir, { recursive: true, force: true }))
    rig = db = itemsStore = organized = tmpDir = undefined
  })

  async function setup() {
    let clock = HOST_TEST_NOW
    tmpDir = mkdtempSync(join(tmpdir(), 'orca-chat-folder-rules-'))
    const d = (db = new OrchestrationDb(join(tmpDir, 'orchestration.db')))
    const store = (itemsStore = BotItemsStore.open(join(tmpDir, 'bot-items.sqlite')))
    const r = (rig = await createQueuedMessageTestRig({
      sessionId: TASK_CHAT,
      location: botLoc(),
      now: () => clock,
      restartable: true
    }))
    setStructuredAgentSessionHost(r.host)
    await eventually(() =>
      expect(r.host.collaboratorsForTests().sessions.get(TASK_CHAT)?.child?.phase).toBe('ready')
    )
    expect(await attachChat(r.host, HOME, 'thread-home')).toMatchObject({ ok: true })
    await r.host.tabs.setSessionTabVisibility(HOME, true)
    const bot = makeBot(HOME)
    const chats = (organized = workerChatOrganization(join(tmpDir, 'bot-chats.sqlite')))
    const items = asyncItemsRemote(store)
    let onItemsRead: (() => unknown) | undefined
    let onOpenRead: (() => unknown) | undefined
    const runtime = asRuntime({
      parts: {
        bots: {
          records: {
            list: () => [bot],
            assertEnabled: () => {},
            workChoices: () => BOT_WORK_CHOICE_DEFAULTS
          },
          lookAround: {
            botOfLook: () => null,
            botOfTidyUp: () => null,
            get: () => ({ runs: [], suggestions: [], dismissals: [], tidyUp: { runs: [] } })
          },
          getExternalConversationSeam: () => ({ linkForSession: () => undefined }),
          botItems: {
            itemWrites: new BotItemWriteRevisions(),
            existingStore: async () => ({
              ...items,
              chatsHoldingItems: async (...args: Parameters<typeof items.chatsHoldingItems>) => {
                const held = await items.chatsHoldingItems(...args)
                await onItemsRead?.()
                return held
              },
              openInChats: async (...args: Parameters<typeof items.openInChats>) => {
                const open = await items.openInChats(...args)
                await onOpenRead?.()
                return open
              }
            })
          },
          botChatOrganization: chats.organization
        },
        host: {
          requireStore: () => ({
            getFolderWorkspaces: () => [{ id: HOME_FOLDER_ID, folderPath: '/tmp/bots/finish-bot' }],
            getBots: () => [bot],
            getBotsIncludingPending: () => [bot]
          })
        },
        orchestration: { getExistingOrchestrationDb: () => d, getOrchestrationDb: () => d },
        chatHost: { ensureStructuredAgentSessionHost: async () => {} },
        chats: {
          chatTabPeople: () => ['owner'],
          chatTabPersonOf: () => 'owner' as const,
          teammateChatTabSessionIds: () => new Set<string>(),
          captureStructuredAgentSessionPresentation: () => ({ raw: null, saved: [] }),
          currentLocalStructuredSessionPresentation: () => null,
          retireStructuredAgentSessionTabFromSnapshot: vi.fn(),
          removeCapturedStructuredSessionSavedTabs: vi.fn()
        },
        tabClose: { closeChatTabs: async () => ({ hostList: true }) },
        commands: { automations: { list: () => [] } }
      }
    })
    const place = (id: OrcaSessionId) => sessionTabPlaceCheck(readAgentSessionRecordStore()!)(id)
    const setRule = (folderId: string, closeRule: BotChatFolderCloseRule) =>
      chats.organization.setFolderCloseRule(bot.id, folderId, closeRule)
    const move = (id: OrcaSessionId, folderId: string | null) =>
      chats.organization.move(bot.id, id, folderId)
    /** Files the chats in a new folder with `closeRule`; returns its id. */
    const file = async (closeRule: BotChatFolderCloseRule, ...ids: OrcaSessionId[]) => {
      const folderId = await chats.organization.createFolder(bot.id, 'Folder')
      await setRule(folderId, closeRule)
      for (const id of ids) {
        await move(id, folderId)
      }
      return folderId
    }
    const closeable = (id: OrcaSessionId, why: 'task' | 'quiet') =>
      closeableBotChat(runtime, r.host, bot, readAgentSessionRecordStore()!, id, why)
    const backgroundChat = async (id: OrcaSessionId) => {
      if (id !== TASK_CHAT) {
        expect(await attachChat(r.host, id, `thread-${id}`)).toMatchObject({ ok: true })
      }
      await r.host.tabs.setSessionTabVisibility(id, false, undefined, { background: true })
    }
    return {
      r,
      store,
      bot,
      runtime,
      place,
      file,
      move,
      setRule,
      closeable,
      backgroundChat,
      advance: (ms: number) => (clock += ms),
      now: () => clock,
      controls: chats.controls,
      onItemsRead: (fn: (() => unknown) | undefined) => {
        onItemsRead = fn
      },
      onOpenRead: (fn: (() => unknown) | undefined) => {
        onOpenRead = fn
      }
    }
  }

  it('keeps a chat moved into a never folder while its close reads its items, also before the move lands', async () => {
    const { store, bot, runtime, place, file, move, backgroundChat, now, onItemsRead } =
      await setup()
    await backgroundChat(TASK_CHAT)
    addDoneItem(store, bot.id, TASK_CHAT, 'Ship PR', now())
    const never = await file({ mode: 'never' })
    // The close admitted the chat before this read; the move lands before it closes.
    onItemsRead(() => move(TASK_CHAT, never))
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(false)

    onItemsRead(undefined)
    await move(TASK_CHAT, null)
    let moved: Promise<void> | undefined
    onItemsRead(() => {
      moved = move(TASK_CHAT, never)
    })
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(false)
    await moved
    expect(place(TASK_CHAT)).toBe('background')

    onItemsRead(undefined)
    await move(TASK_CHAT, null)
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(true)
    expect(place(TASK_CHAT)).toBe('closed')
  })

  it('closes nothing in any pass while the folders cannot be read', async () => {
    const { store, bot, runtime, place, file, backgroundChat, advance, now, controls } =
      await setup()
    await backgroundChat(TASK_CHAT)
    addDoneItem(store, bot.id, TASK_CHAT, 'Ship PR', now())
    controls.crashesOn = () => true
    await expect(file({ mode: 'never' }, TASK_CHAT)).rejects.toThrow()
    advance(QUIET_BOT_CHAT_CLOSE_MS + 60_000)
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(false)
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'quiet')).toBe(false)
    expect(await closeFinishedBotChatsOnStart(runtime)).toBe(0)
    expect(await closeQuietBotChats(runtime, now())).toBe(0)
    expect(place(TASK_CHAT)).toBe('background')
  })

  it('keeps a 30-day folder’s finished task chat past day 8 in every pass, and closes it after 30 days', async () => {
    const { store, bot, runtime, place, file, closeable, backgroundChat, advance, now } =
      await setup()
    await backgroundChat(TASK_CHAT)
    addDoneItem(store, bot.id, TASK_CHAT, 'Ship PR', now())
    await file({ mode: 'days', days: 30 }, TASK_CHAT)

    // Its own rule turns off the close when its task finishes.
    expect(closeable(TASK_CHAT, 'task')).toBeNull()
    expect(closeable(TASK_CHAT, 'quiet')).toMatchObject({ quietMs: 30 * DAY })
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(false)
    advance(8 * DAY)
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'quiet')).toBe(false)
    expect(await closeFinishedBotChatsOnStart(runtime)).toBe(0)
    expect(await closeQuietBotChats(runtime, now())).toBe(0)
    expect(place(TASK_CHAT)).toBe('background')

    advance(23 * DAY)
    expect(await closeFinishedBotChatsOnStart(runtime)).toBe(1)
    expect(place(TASK_CHAT)).toBe('closed')
  })

  it.each(['daily', 'host-start'] as const)(
    'closes a 2-day folder’s quiet chat on day 3 in the %s pass, which the default keeps for 7',
    async (pass) => {
      const { runtime, place, file, backgroundChat, advance, now } = await setup()
      const sweep = () =>
        pass === 'daily'
          ? closeQuietBotChats(runtime, now())
          : closeFinishedBotChatsOnStart(runtime)
      await backgroundChat(BG_TASK_CHAT)
      await file({ mode: 'days', days: 2 }, BG_TASK_CHAT)
      advance(DAY)
      expect(await sweep()).toBe(0)
      advance(2 * DAY)
      expect(await sweep()).toBe(1)
      expect(place(BG_TASK_CHAT)).toBe('closed')
    }
  )

  it('keeps a never folder’s chats through every close and spends no slot of either pass on them', async () => {
    const { store, bot, runtime, place, file, move, closeable, backgroundChat, advance, now } =
      await setup()
    await backgroundChat(TASK_CHAT)
    addDoneItem(store, bot.id, TASK_CHAT, 'Ship PR', now())
    const never = await file({ mode: 'never' }, TASK_CHAT)
    expect(closeable(TASK_CHAT, 'task')).toBeNull()
    expect(closeable(TASK_CHAT, 'quiet')).toBeNull()
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(false)

    const kept = newerChats(3)
    for (const id of kept) {
      await backgroundChat(id)
      await move(id, never)
    }
    await backgroundChat(BG_TASK_CHAT)
    advance(QUIET_BOT_CHAT_CLOSE_MS + 60_000)
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'quiet')).toBe(false)
    expect(await closeQuietBotChats(runtime, now(), undefined, kept.length)).toBe(1)
    expect(place(BG_TASK_CHAT)).toBe('closed')
    expect(await closeFinishedBotChatsOnStart(runtime)).toBe(0)
    expect([TASK_CHAT, ...kept].map(place)).toEqual([TASK_CHAT, ...kept].map(() => 'background'))
  })

  it('spends no slot of the host-start pass on a never folder’s chats', async () => {
    const { store, bot, runtime, place, file, backgroundChat, advance, now } = await setup()
    await backgroundChat(TASK_CHAT)
    addDoneItem(store, bot.id, TASK_CHAT, 'Ship PR', now())
    advance(60_000)
    const kept = newerChats(200)
    for (const id of kept) {
      await backgroundChat(id)
      addDoneItem(store, bot.id, id, 'Ship PR', now())
    }
    await file({ mode: 'never' }, ...kept)

    expect(await closeFinishedBotChatsOnStart(runtime)).toBe(1)
    expect(place(TASK_CHAT)).toBe('closed')
    expect(place(kept[0])).toBe('background')
  })

  it('keeps the stock rules for a folder that inherits', async () => {
    const { store, bot, runtime, place, file, backgroundChat, advance, now } = await setup()
    await backgroundChat(TASK_CHAT)
    addDoneItem(store, bot.id, TASK_CHAT, 'Ship PR', now())
    await backgroundChat(BG_TASK_CHAT)
    await file({ mode: 'inherit' }, TASK_CHAT, BG_TASK_CHAT)

    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(true)
    advance(3 * DAY)
    expect(await closeQuietBotChats(runtime, now())).toBe(0)
    advance(4 * DAY + 60_000)
    expect(await closeQuietBotChats(runtime, now())).toBe(1)
    expect(place(BG_TASK_CHAT)).toBe('closed')
  })

  it('holds a folder rule set while a close reads the chat’s items', async () => {
    const { store, bot, runtime, place, file, setRule, backgroundChat, advance, now, ...hooks } =
      await setup()
    await backgroundChat(TASK_CHAT)
    addDoneItem(store, bot.id, TASK_CHAT, 'Ship PR', now())
    const folderId = await file({ mode: 'inherit' }, TASK_CHAT)
    hooks.onItemsRead(() => setRule(folderId, { mode: 'days', days: 30 }))
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'task')).toBe(false)
    hooks.onItemsRead(undefined)

    await setRule(folderId, { mode: 'inherit' })
    advance(8 * DAY)
    hooks.onOpenRead(() => setRule(folderId, { mode: 'never' }))
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'quiet')).toBe(false)
    await setRule(folderId, { mode: 'inherit' })
    hooks.onOpenRead(() => setRule(folderId, { mode: 'days', days: 30 }))
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'quiet')).toBe(false)
    expect(place(TASK_CHAT)).toBe('background')

    hooks.onOpenRead(undefined)
    await setRule(folderId, { mode: 'inherit' })
    expect(await closeFinishedBotChat(runtime, bot.id, TASK_CHAT, 'quiet')).toBe(true)
  })
})
