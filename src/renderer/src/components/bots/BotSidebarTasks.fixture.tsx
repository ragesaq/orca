import { defineFixture } from '../../component-fixtures/component-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { chat, clickText, fixtureFor, HOUR, NOW, worker } from './bot-sidebar-entry-fixture'

const home = chat('home', 'Home Chat', 'home', {}, { tab: true, lastActiveAt: NOW - 30 * 60_000 })
const mine = [
  chat('pinned-mine', 'Release checklist', 'side', {}, { pinned: true }),
  chat('mine', 'Fix the flaky upload test', 'side', {}, { tab: true })
]

/** Chats other agents' mail opened: one replying, one waiting on you, one pinned, two a few days old. */
function taskChats(): BotChatTreeChat[] {
  const task = (chatId: string, title: string, extra: Partial<BotChatTreeChat> = {}) =>
    chat(chatId, title, 'side', {}, { tab: true, openedByMail: true, ...extra })
  const settled = (chatId: string, title: string, days: number) =>
    task(chatId, title, { lastActiveAt: NOW - days * 24 * HOUR })
  return [
    task('task-replying', 'Review the install guide', { live: 'replying' }),
    task('task-waiting', 'Which retry limit should relay use?', { live: 'needs-you' }),
    task('task-pinned', 'Weekly docs sweep', { pinned: true }),
    chat(
      'task-worker',
      'Port the parser fixes',
      'side',
      { running: [worker('parser-port', 'running')] },
      { tab: true, openedByMail: true }
    ),
    settled('task-old-1', 'Relay docs C6 check', 3),
    settled('task-old-2', 'Dictation retry C4 check', 4)
  ]
}

/** A bot no other agent has mailed lists as before: no Tasks header. */
export const noTasks = fixtureFor([home, ...mine])

/** Tasks folded: its header spins and counts the waiting chat; the pinned task peeks under it. */
export const tasksFolded = fixtureFor([home, ...mine, ...taskChats()])

/** Tasks opened: its chats under the header, pinned first, the old ones behind their own toggle. */
export const tasksOpen = defineFixture({
  ...tasksFolded,
  interact: async (frame) => {
    await clickText(frame, 'Tasks')
  }
})
