// Security: an agent's own CLI must not change the owner's chat folders. A rule or a move decides when Orca
// closes a chat, so an agent could close the owner's chats early or keep its own open for good.
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '#shared/bots/core/bot.test-fixture'
import { CLI_AGENT_CALLER_CLIENT_CAPABILITY } from '#shared/remote-runtime/cli-agent-caller-capability'
import { BotChatOrganizationHost } from '../../../../../bots/chat-organization/bot-chat-organization-host'
import { asStub, testChatId } from '../../../../../bots/chats/bot-finished-chat-close.test-fixture'
import type { BotChatTreeIndex } from '../../../../../bots/chat-tree/bot-chat-tree-index'
import { OrcaRuntimeService } from '../../../../orca-runtime'
import { DESKTOP_RPC_CALLER, LOCAL_CLI_RPC_CALLER } from '../../../callers/rpc-caller-identity'
import type { RpcDispatchStreamingOptions } from '../../../dispatch/dispatcher-stream-options'
import { RpcDispatcher } from '../../../dispatcher'
import { BOT_METHODS } from '../../bots'

const bot = makeTestBot({ id: 'bot-1' })
const chatId = testChatId(1)
const folderId = 'folder-1'
const OPS = [
  { op: 'folder.create', name: 'Reviews' },
  { op: 'folder.rename', folderId, name: 'Reviews' },
  { op: 'folder.reorder', folderIds: [folderId] },
  { op: 'folder.setCloseRule', folderId, closeRule: { mode: 'days', days: 1 } },
  { op: 'folder.delete', folderId },
  { op: 'move', chatId, folderId }
] as const

const paired = {
  clientKind: 'runtime',
  pairedDeviceId: 'device-1',
  callerScope: { kind: 'runtime-paired', grants: [] }
} as const
const AGENT_CLI = 'Only your owner changes chat folders, in Orca.'

afterEach(() => {
  vi.restoreAllMocks()
})

it.each<[string, RpcDispatchStreamingOptions, string | null]>([
  ['the local CLI', { caller: LOCAL_CLI_RPC_CALLER }, AGENT_CLI],
  [
    'the CLI over a pairing',
    { ...paired, clientCapabilities: [CLI_AGENT_CALLER_CLIENT_CAPABILITY] },
    AGENT_CLI
  ],
  ['a desktop window', { caller: DESKTOP_RPC_CALLER }, null],
  ['a paired desktop', paired, null],
  [
    'a phone',
    { clientKind: 'mobile', pairedDeviceId: 'phone-1', callerScope: { kind: 'mobile' } },
    "Method 'bots.chats.organize' is not available to mobile clients"
  ],
  [
    'a teammate',
    {
      ...paired,
      callerScope: { kind: 'bot-share', botId: bot.id, accountId: 'acct-2', workspaceTier: true }
    },
    "Method 'bots.chats.organize' is not available to a shared agent's teammates"
  ]
])('bots.chats.organize from %s', async (_caller, transport, refusal) => {
  const runtime = new OrcaRuntimeService(null)
  vi.spyOn(runtime.parts.bots.records, 'list').mockReturnValue([bot])
  vi.spyOn(runtime.parts.bots.records, 'assertEnabled').mockReturnValue()
  vi.spyOn(runtime.parts.chatHost, 'ensureStructuredAgentSessionHost').mockResolvedValue(asStub({}))
  const listed = { chatId, origin: 'side', lastActiveAt: 1, closed: false, home: false }
  Object.assign(runtime.parts.bots, {
    botChatTreeIndex: asStub<BotChatTreeIndex>({
      base: async () => ({
        chats: new Map([[chatId, listed]]),
        placement: { dispatches: () => [] },
        rootOf: (id: string) => id
      })
    })
  })
  const written: string[] = []
  const write = async (): Promise<void> => {
    written.push('write')
  }
  const store = BotChatOrganizationHost.prototype
  vi.spyOn(store, 'createFolder').mockImplementation(() => write().then(() => folderId))
  for (const op of [
    'renameFolder',
    'reorderFolders',
    'setFolderCloseRule',
    'deleteFolder',
    'move'
  ] as const) {
    vi.spyOn(store, op).mockImplementation(write)
  }
  const dispatcher = new RpcDispatcher({ runtime, methods: BOT_METHODS })
  for (const op of OPS) {
    written.length = 0
    const response = await dispatcher.dispatch(
      { id: 'r1', authToken: 't', method: 'bots.chats.organize', params: { botId: bot.id, ...op } },
      transport
    )
    expect([op.op, response.ok ? null : response.error.message]).toEqual([op.op, refusal])
    expect(written).toHaveLength(refusal ? 0 : 1)
  }
})
