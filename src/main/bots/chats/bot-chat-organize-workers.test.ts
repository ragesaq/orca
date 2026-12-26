// A chat the tree lists only as a worker row, because a Dispatch was placed in it, takes no pin.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  formatOrcaSessionAddress,
  type OrcaSessionId
} from '../../../shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address-test-fixture'
import {
  agentSessionConversationView,
  type AgentSessionConversationView
} from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { groupBotWorkspacesByChat } from '../../../shared/bots/sidebar/bot-sidebar-chat-groups'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import '../../runtime/orchestration/db/contract-constants'
import '../../runtime/orchestration/db/messages/mailbox-routing-page'
import '../../runtime/orchestration/db/dispatch-row-writer'
import '../../runtime/orchestration/db/attempt-outcome-projection'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { workerChatOrganization } from '../chat-organization/bot-chat-organization.test-fixture'
import { setBotChatPin, type BotChatOrganizeHost } from './bot-chat-organize'
import { searchBotChats } from './bot-chat-search-host'
import { makeTestBot } from '../core/bot.test-fixture'
import { readBotChatInputs } from '../chat-tree/bot-chat-tree-base'
import {
  readBotChatTree,
  readBotChatTreeParts,
  type BotChatTreeHost
} from '../chat-tree/bot-chat-tree-host'
import { createBotChatTreeIndex } from '../chat-tree/bot-chat-tree-index'

const STARTER = testOrcaSessionId('starter-chat')
const WORKER = testOrcaSessionId('adopted-worker')
const CLEARED = testOrcaSessionId('adopted-worker-cleared')
const LEAD = testOrcaSessionId('worker-with-its-own-worker')
const LEAF = testOrcaSessionId('worker-of-the-lead')
const SOLO = testOrcaSessionId('chat-without-workers')

const bot = makeTestBot()
const home = folderWorkspaceKey(bot.folderWorkspaceId)

let dir: string
let db: OrchestrationDb
let organization: ReturnType<typeof workerChatOrganization>
let treeHost: BotChatTreeHost
let host: BotChatOrganizeHost
let index: ReturnType<typeof createBotChatTreeIndex>
let deletedChat: OrcaSessionId | null

beforeEach(() => {
  deletedChat = null
  dir = mkdtempSync(join(tmpdir(), 'orca-organize-workers-'))
  db = new OrchestrationDb(join(dir, 'orchestration.db'))
  dispatchInto(WORKER, STARTER)
  dispatchInto(LEAD, STARTER)
  dispatchInto(LEAF, LEAD)
  const records = new Map<string, AgentSessionConversationView>(
    [STARTER, WORKER, CLEARED, LEAD, LEAF, SOLO].map((sessionId, at) => [
      sessionId,
      record(sessionId, at, sessionId === WORKER ? CLEARED : undefined)
    ])
  )
  const store = {
    getRecord: (id: string) => records.get(id) ?? null,
    listRecords: () => [...records.values()]
  }
  treeHost = {
    bots: () => [bot],
    externalConversations: () => [],
    chatTabs: async () => [],
    statusRows: () => [],
    automations: () => [],
    automationRuns: () => new Map(),
    recordedWorkers: async () => [],
    sessionRecords: async () => store,
    db: () => db,
    dispatchWorkers: async () => [],
    backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null }
  }
  index = createBotChatTreeIndex({
    bots: () => [bot],
    records: () => store,
    db: () => db,
    backgroundRuns: treeHost.backgroundRuns,
    inputs: (entry) => readBotChatInputs(treeHost, entry),
    changed: () => {}
  })
  organization = workerChatOrganization(join(dir, 'bot-chats.sqlite'))
  const chatDeleted = (sessionId: string) => sessionId === deletedChat
  treeHost = { ...treeHost, chatDeleted, chatOrganization: organization.organization }
  host = {
    base: async () => index.base(bot),
    chatDeleted,
    organization: organization.organization
  }
})

afterEach(async () => {
  index.dispose()
  await organization.dispose()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A settled Dispatch of `creator`, placed in the home chat `worker`. */
function dispatchInto(worker: OrcaSessionId, creator: OrcaSessionId): void {
  const dispatch = db.dispatches.createDispatchContext({
    taskId: db.tasks.createTask({ runId: 'run_legacy_local', spec: worker }).id,
    assigneeHandle: formatOrcaSessionAddress(worker),
    creator: { kind: 'session', orcaSessionId: creator },
    maxDepth: Number.MAX_SAFE_INTEGER
  })
  db.db
    .prepare(
      "INSERT INTO worker_dispatches (dispatch_id, state, worktree_id) VALUES (?, 'stopped', ?)"
    )
    .run(dispatch.id, home)
  db.dispatchCompletion.failDispatch(dispatch.id, 'stopped')
}

function record(
  sessionId: OrcaSessionId,
  at: number,
  cleared?: OrcaSessionId
): AgentSessionConversationView {
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId }))
  return agentSessionConversationView({
    ...base,
    conversationName: sessionId,
    lastTurn: { prompt: 'Run', reply: 'Done', at, state: 'settled' },
    location: { ...base.location, workspaceId: home },
    ...(cleared
      ? {
          conversationCommand: {
            command: 'clear',
            phase: 'committed',
            state: 'completed',
            callerKey: sessionId,
            operationId: 'clear-worker',
            replacementSessionId: cleared
          }
        }
      : {})
  })
}

const pins = () => organization.pins(bot.id)

it('refuses to pin a hidden adopted worker or its cleared session, and still removes a kept pin', async () => {
  const listed = (await readBotChatTree(treeHost, { botId: bot.id })).chats.map(
    (chat) => chat.chatId
  )
  expect(listed).toEqual(expect.arrayContaining([STARTER, LEAD]))
  for (const hidden of [WORKER, CLEARED, LEAF]) {
    expect(listed).not.toContain(hidden)
    await expect(setBotChatPin(host, bot, hidden, true)).rejects.toThrow(
      'A worker’s chat can’t be pinned.'
    )
  }
  expect(await pins()).toEqual([])

  for (const chatId of [WORKER, CLEARED]) {
    await organization.organization.setPinned(bot.id, WORKER, true, 1)
    await expect(setBotChatPin(host, bot, chatId, true)).rejects.toThrow()
    expect(await pins()).toEqual([WORKER])
    expect(await setBotChatPin(host, bot, chatId, false)).toEqual({
      chatId: WORKER,
      pinned: false
    })
    expect(await pins()).toEqual([])
  }
})

it('pins the starter and a worker that stays listed for its own worker', async () => {
  for (const chatId of [STARTER, LEAD]) {
    expect(await setBotChatPin(host, bot, chatId, true)).toEqual({ chatId, pinned: true })
  }
  expect(await pins()).toEqual([STARTER, LEAD])
})

const HIDDEN_LATER: [why: string, chatId: OrcaSessionId, hide: () => void][] = [
  ['its own worker’s chat is deleted', LEAD, () => (deletedChat = LEAF)],
  ['a worker is started in it', SOLO, () => dispatchInto(SOLO, STARTER)]
]

it.each(HIDDEN_LATER)(
  'takes a pinned chat off every list once %s, and still unpins it',
  async (_why, chatId, hide) => {
    const read = () => readBotChatTree(treeHost, { botId: bot.id })
    const sidebar = async () =>
      groupBotWorkspacesByChat((await read()).chats, [], {}).flatMap(({ chat }) =>
        chat.origin === 'home' ? [] : [chat.chatId]
      )
    await setBotChatPin(host, bot, STARTER, true)
    await setBotChatPin(host, bot, chatId, true)
    expect((await sidebar()).toSorted()).toEqual([STARTER, chatId].toSorted())

    hide()
    expect(await sidebar()).toEqual([STARTER])
    expect((await read()).chats.map((chat) => chat.chatId)).not.toContain(chatId)
    const found = await searchBotChats(
      {
        bots: () => [bot],
        treeParts: () => readBotChatTreeParts(treeHost, { botId: bot.id }),
        contentMatches: async () => [],
        dispatchWorkers: async () => []
      },
      { botId: bot.id, query: chatId }
    )
    expect(found.chats.map((chat) => chat.chatId)).toEqual([STARTER])

    // The pin itself stays, so nothing closes the chat, until it is unpinned.
    expect(await pins()).toEqual([STARTER, chatId])
    expect(organization.organization.keepsOpen(bot.id, [chatId])).toBe(true)
    await expect(setBotChatPin(host, bot, chatId, true)).rejects.toThrow('can’t be pinned')
    expect(await setBotChatPin(host, bot, chatId, false)).toEqual({ chatId, pinned: false })
    expect(await pins()).toEqual([STARTER])
    expect(organization.organization.keepsOpen(bot.id, [chatId])).toBe(false)
  }
)
