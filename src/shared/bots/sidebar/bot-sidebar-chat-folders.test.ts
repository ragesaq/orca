// No chat may drop out of the sidebar's tiers, a folded header must not hide what its chats wait for, and a
// drop must file only the chat and tier it names.
import { expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from '../chat-tree/bot-chat-tree'
import {
  BOT_CHAT_ROOT_DROP_ID,
  botChatDragId,
  botChatDropId,
  botChatDropMove,
  botChatDropPick
} from '../chats/bot-chat-drop-target'
import {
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

it('lists every chat once, at the top level when its folder is gone, and empty folders too', () => {
  const folders = [
    { folderId: 'f-b', name: 'B', position: 1 },
    { folderId: 'f-a', name: 'A', position: 0 },
    { folderId: 'f-empty', name: 'Empty', position: 2 }
  ]
  const views = [
    view(chat('home', { origin: 'home', folderId: 'f-a' })),
    view(chat('mine')),
    view(chat('in-a', { folderId: 'f-a' })),
    view(chat('in-b', { folderId: 'f-b' })),
    // Its folder was deleted elsewhere since this read's folder list.
    view(chat('orphan', { folderId: 'f-gone' })),
    view(chat('also-in-a', { folderId: 'f-a' }))
  ]
  const tiers = botSidebarTiers(views, folders)
  expect(ids(tiers.root)).toEqual(['home', 'mine', 'orphan'])
  expect(tiers.folders.map((tier) => [tier.folder.folderId, ids(tier.views)])).toEqual([
    ['f-a', ['in-a', 'also-in-a']],
    ['f-b', ['in-b']],
    ['f-empty', []]
  ])
  expect(ids(botSidebarTiers(views, []).root)).toEqual(ids(views))
})

it('says on a folded header what is unread, works or waits inside, and spins only for work', () => {
  const rollup = (c: BotChatTreeChat, lines: string[] = [], lineLive: [string, 0 | 1][] = []) =>
    botChatFolderRollup(
      [view(chat('idle')), view(c, lines)],
      botWorkingWorkspaceIds([c], new Map(lineLive))
    )
  const quiet = { count: 2, active: false, waiting: 0, unread: false }
  const on = (state: BotChatTreeWorker['state']) => ({
    running: [{ ...worker(state), worktreeId: 'wt' }],
    runningTotal: 1
  })
  expect(rollup(chat('settled'), ['done-line'])).toEqual(quiet)
  expect(rollup(chat('unread', { unread: true }))).toEqual({ ...quiet, unread: true })
  expect(rollup(chat('replying', { live: 'replying' }))).toEqual({ ...quiet, active: true })
  expect(rollup(chat('worker', on('running')), ['wt'])).toEqual({ ...quiet, active: true })
  // A running worker past the read's page still works.
  expect(rollup(chat('unshown', { runningTotal: 1 }))).toEqual({ ...quiet, active: true })
  expect(rollup(chat('own-line'), ['wt-r'], [['wt-r', 1]])).toEqual({ ...quiet, active: true })
  expect(rollup(chat('own-line-asks'), ['wt-p'], [['wt-p', 0]])).toEqual(quiet)
  // A chat that waits with its worker counts once.
  expect(rollup(chat('waits', { live: 'needs-you', ...on('needs-you') }), ['wt'])).toEqual({
    ...quiet,
    waiting: 1
  })
})

it('files a dragged chat only into another tier, never Home or a run, folders winning over the top level', () => {
  const known = new Set(['f-a', 'f-b'])
  const root = botChatDropId(null)
  const folder = botChatDropId('f-a')
  const top = chat('top')
  const filed = chat('filed', { folderId: 'f-a' })
  expect(botChatDropMove(top, folder, known)).toStrictEqual({ folderId: 'f-a' })
  expect(botChatDropMove(filed, root, known)).toStrictEqual({ folderId: null })
  expect(botChatDropMove(filed, botChatDropId('f-b'), known)).toStrictEqual({ folderId: 'f-b' })
  // The tier it already lists in, no zone, or a folder this list doesn't show.
  expect(botChatDropMove(top, root, known)).toBeUndefined()
  expect(botChatDropMove(chat('orphan', { folderId: 'f-gone' }), root, known)).toBeUndefined()
  expect(botChatDropMove(filed, folder, known)).toBeUndefined()
  expect(botChatDropMove(top, botChatDragId('other'), known)).toBeUndefined()
  expect(botChatDropMove(top, null, known)).toBeUndefined()
  expect(botChatDropMove(top, botChatDropId('f-gone'), known)).toBeUndefined()
  for (const fixed of [
    chat('home', { origin: 'home' }),
    chat('mate', { homeOf: 'user-2' }),
    chat('run:a:1', { run: { automationId: 'a', runId: '1' } })
  ]) {
    expect(botChatDropMove(fixed, folder, known)).toBeUndefined()
  }
  expect(
    botChatDropPick([{ id: BOT_CHAT_ROOT_DROP_ID }, { id: folder }, { id: 'elsewhere' }])
  ).toEqual([{ id: folder }])
  expect(botChatDropPick([{ id: 'elsewhere' }, { id: root }])).toEqual([{ id: root }])
})
