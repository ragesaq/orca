// A chat the tree lists only as a worker row must not be filed: it would sit in a folder that never shows it,
// and one hidden after it was filed must not break the folder's count or its delete.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  formatOrcaSessionAddress,
  type OrcaSessionId
} from '#shared/agent-session/identity/orca-session-address'
import { testOrcaSessionId } from '#shared/agent-session/identity/orca-session-address-test-fixture'
import {
  agentSessionConversationView,
  type AgentSessionConversationView
} from '#shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '#shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { botChatFolderRollup, botSidebarTiers } from '#shared/bots/sidebar/bot-sidebar-chat-folders'
import { folderWorkspaceKey } from '#shared/workspace/identity/workspace-scope'
import '../../runtime/orchestration/db/contract-constants'
import '../../runtime/orchestration/db/messages/mailbox-routing-page'
import '../../runtime/orchestration/db/dispatch-row-writer'
import '../../runtime/orchestration/db/attempt-outcome-projection'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { workerChatOrganization } from '../chat-organization/bot-chat-organization.test-fixture'
import { organizeBotChats, type BotChatOrganizeHost } from './bot-chat-organize'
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

const move = (chatId: OrcaSessionId, folderId: string | null) =>
  organizeBotChats(host, bot, { op: 'move', botId: bot.id, chatId, folderId })

it('refuses to move a hidden adopted worker or its cleared session anywhere, and files a listed one', async () => {
  const folder = await organization.organization.createFolder(bot.id, 'Reviews')
  // Filed before a Dispatch adopted it.
  await organization.organization.move(bot.id, WORKER, folder)
  const listed = (await readBotChatTree(treeHost, { botId: bot.id })).chats.map(
    (chat) => chat.chatId
  )
  expect(listed).toEqual(expect.arrayContaining([STARTER, LEAD]))
  for (const hidden of [WORKER, CLEARED, LEAF]) {
    expect(listed).not.toContain(hidden)
    for (const folderId of [folder, null]) {
      await expect(move(hidden, folderId)).rejects.toThrow('A worker’s chat can’t be moved.')
    }
  }
  expect(await organization.filed(bot.id)).toEqual({ [WORKER]: folder })

  // A worker stays listed for its own worker, so it can be filed.
  await move(LEAD, folder)
  const full = await readBotChatTree(treeHost, { botId: bot.id })
  expect(full.chats.find((chat) => chat.chatId === LEAD)?.folderId).toBe(folder)
  expect(full.chatFolders).toEqual([{ folderId: folder, name: 'Reviews', position: 0 }])
  const page = await readBotChatTree(treeHost, { botId: bot.id, chatId: LEAD })
  expect(page.chats.find((chat) => chat.chatId === LEAD)?.folderId).toBe(folder)
  expect(page).not.toHaveProperty('chatFolders')
})

const HIDDEN_LATER: [why: string, chatId: OrcaSessionId, hide: () => void][] = [
  ['its own worker’s chat is deleted', LEAD, () => (deletedChat = LEAF)],
  ['a worker is started in it', SOLO, () => dispatchInto(SOLO, STARTER)]
]

it.each(HIDDEN_LATER)(
  'takes a filed chat off its folder and search once %s, and still deletes the folder',
  async (_why, chatId, hide) => {
    const folder = await organization.organization.createFolder(bot.id, 'Reviews')
    const read = async () => {
      const tree = await readBotChatTree(treeHost, { botId: bot.id })
      const { root, folders } = botSidebarTiers(
        tree.chats.map((chat) => ({ chat, lines: [] })),
        tree.chatFolders ?? []
      )
      return {
        root: root.map((view) => view.chat.chatId),
        folders: folders.map(({ views }) => ({
          count: botChatFolderRollup(views, new Set()).count,
          listed: views.map((view) => view.chat.chatId).toSorted()
        }))
      }
    }
    await move(STARTER, folder)
    await move(chatId, folder)
    expect((await read()).folders).toEqual([{ count: 2, listed: [STARTER, chatId].toSorted() }])

    hide()
    const hidden = await read()
    expect(hidden.folders).toEqual([{ count: 1, listed: [STARTER] }])
    expect(hidden.root).not.toContain(chatId)
    await expect(move(chatId, null)).rejects.toThrow('can’t be moved')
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

    await organizeBotChats(host, bot, { op: 'folder.delete', botId: bot.id, folderId: folder })
    expect(await organization.filed(bot.id)).toEqual({})
    const after = await read()
    expect(after.folders).toEqual([])
    expect(after.root).toContain(STARTER)
    expect(after.root).not.toContain(chatId)
  }
)
