// A bot's Tasks tier: which chats it takes, its order, what its folded header says, and where its fold
// is kept (this viewer's own, per window, carried with a bot that moves to another window).
import { describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import { omitPairingLocalUiFields } from '../remote-runtime/pairing/pairing-local-ui-fields'
import { applyBotFoldsCarryOver, type BotFoldTarget } from '../ui-chrome/bot-fold-carryover'
import { partitionSecondaryUIUpdates } from '../ui-chrome/window-chrome-ui-state'
import { folderWorkspaceKey } from '../workspace/identity/workspace-scope'
import type { BotChatTreeChat, BotChatTreeWorker } from './bot-chat-tree'
import {
  BOT_TASKS_FOLDER_ID,
  botChatFolderFoldKey,
  botChatFolderOpen,
  botChatFolderPeek,
  botChatFolderRollup,
  botSidebarTiers,
  botWorkingWorkspaceIds
} from './bot-sidebar-chat-folders'

const chat = (chatId: string, facts: Partial<BotChatTreeChat> = {}): BotChatTreeChat => ({
  chatId,
  title: chatId,
  origin: 'side',
  live: 'idle',
  lastActiveAt: 1,
  unread: false,
  closed: false,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  ...facts
})
const view = (c: BotChatTreeChat, lines: string[] = []) => ({
  chat: c,
  lines: lines.map((id) => ({ id }))
})
const worker = (state: BotChatTreeWorker['state']): BotChatTreeWorker => ({
  key: `w-${state}`,
  title: 'Worker',
  state,
  startedAt: 1
})
const ids = (views: readonly { chat: BotChatTreeChat }[]) => views.map((v) => v.chat.chatId)

describe('bot sidebar Tasks', () => {
  it('takes the chats mail opened, pinned first in each tier, and leaves a bot without any flat', () => {
    const views = [
      view(chat('home', { origin: 'home', openedByMail: true })),
      view(chat('mine')),
      view(chat('task-a', { openedByMail: true })),
      view(chat('pinned-mine', { pinned: true })),
      view(chat('task-b', { openedByMail: true })),
      view(chat('pinned-task', { openedByMail: true, pinned: true }))
    ]
    const tiers = botSidebarTiers(views)
    expect(ids(tiers.root)).toEqual(['home', 'pinned-mine', 'mine'])
    expect(ids(tiers.tasks)).toEqual(['pinned-task', 'task-a', 'task-b'])
    expect(ids(botChatFolderPeek(tiers.tasks))).toEqual(['pinned-task'])

    const flat = views.map((v) => view({ ...v.chat, openedByMail: undefined }))
    expect(botSidebarTiers(flat)).toEqual({ root: botSidebarTiers(flat).root, tasks: [] })
    expect(ids(botSidebarTiers(flat).root)).toEqual([
      'home',
      'pinned-mine',
      'pinned-task',
      'mine',
      'task-a',
      'task-b'
    ])
  })

  it('spins its folded header while anything inside works, and counts each waiting chat once', () => {
    const quiet = [
      view(chat('idle')),
      view(chat('waits-on-worker', { running: [worker('needs-you')], runningTotal: 1 }))
    ]
    expect(botChatFolderRollup(quiet, new Set())).toEqual({ count: 2, active: false, waiting: 1 })
    const working = (c: BotChatTreeChat, lines: string[] = []) =>
      botChatFolderRollup([...quiet, view(c, lines)], new Set(['live-line'])).active
    expect(working(chat('replying', { live: 'replying' }))).toBe(true)
    expect(working(chat('worker', { running: [worker('running')], runningTotal: 1 }))).toBe(true)
    // A running worker past the read's page still works.
    expect(working(chat('unshown', { runningTotal: 1 }))).toBe(true)
    expect(working(chat('live-workspace'), ['live-line'])).toBe(true)
    expect(working(chat('settled'), ['done-line'])).toBe(false)

    // An older chat counts as much as a recent one: the rollup reads every chat in the folder.
    const both = chat('both', {
      live: 'needs-you',
      running: [worker('needs-you')],
      runningTotal: 1
    })
    expect(botChatFolderRollup([...quiet, view(both)], new Set()).waiting).toBe(2)
  })

  it('spins only for work, not for a worker or line that waits on the owner', () => {
    const rollup = (c: BotChatTreeChat, lines: string[], lineLive: [string, 0 | 1][] = []) =>
      botChatFolderRollup([view(c, lines)], botWorkingWorkspaceIds([c], new Map(lineLive)))
    const on = (state: BotChatTreeWorker['state']) => ({ ...worker(state), worktreeId: 'wt-w' })
    const waits = chat('waits', { running: [on('needs-you')], runningTotal: 1 })
    expect(rollup(waits, ['wt-w'])).toEqual({ count: 1, active: false, waiting: 1 })
    expect(rollup(chat('asks'), ['wt-p'], [['wt-p', 0]]).active).toBe(false)
    expect(rollup(chat('line'), ['wt-r'], [['wt-r', 1]]).active).toBe(true)
    const runs = chat('runs', { running: [on('running')], runningTotal: 1 })
    expect(rollup(runs, ['wt-w']).active).toBe(true)
  })

  it('keeps the Tasks fold folded until opened, per window, off paired hosts, and with a moved bot', () => {
    expect(botChatFolderOpen(undefined)).toBe(false)
    expect(botChatFolderOpen('open')).toBe(true)
    const mine = botChatFolderFoldKey('local', 'bot-1', BOT_TASKS_FOLDER_ID)
    const other = botChatFolderFoldKey('local', 'bot-2', BOT_TASKS_FOLDER_ID)

    expect(omitPairingLocalUiFields({ botChatFolderFolds: { [mine]: 'open' } })).toEqual({})
    const split = partitionSecondaryUIUpdates({ botChatFolderFolds: { [mine]: 'open' } })
    expect(split).toEqual({ perWindow: { botChatFolderFolds: { [mine]: 'open' } }, shared: {} })

    const bot: BotFoldTarget = {
      hostId: LOCAL_EXECUTION_HOST_ID,
      botId: 'bot-1',
      homeWorkspaceKey: folderWorkspaceKey('fw-bot-1')
    }
    const moved = applyBotFoldsCarryOver({ botChatFolderFolds: { [other]: 'open' } }, [
      { bot, source: { botChatFolderFolds: { [mine]: 'open', [other]: 'folded' } } }
    ])
    expect(moved.botChatFolderFolds).toEqual({ [other]: 'open', [mine]: 'open' })
    expect(moved.changed).toBe(true)
  })
})
