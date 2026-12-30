// Race: a search answer outlives a move made under the same query. A stale folder would show the chat where
// the owner took it out, and the next drag would file it by that wrong place.
import { expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from '../chat-tree/bot-chat-tree'
import { inListedFolders } from './use-bot-chat-search'

const worker = (key: string): BotChatTreeWorker => ({
  key,
  title: key,
  state: 'done',
  startedAt: 1
})

const chat = (chatId: string, facts: Partial<BotChatTreeChat> = {}): BotChatTreeChat => ({
  chatId,
  title: 'Sprint',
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

it('puts each hit in the folder its chat is in now, and keeps the rest of the answer', () => {
  // The answer carries the older workers that matched; the list draws only its newest.
  const answered = (chatId: string) => ({
    chat: chat(chatId, { folderId: 'folder_old', finished: [worker('worker:old')] }),
    matches: new Set(['worker:old'])
  })
  const hits = inListedFolders(
    [answered('moved'), answered('taken-out'), answered('unlisted')],
    [
      chat('moved', { folderId: 'folder_new', finished: [worker('worker:new')] }),
      chat('taken-out', { finished: [worker('worker:new')] })
    ]
  )
  expect(hits.map((hit) => [hit.chat.chatId, hit.chat.folderId])).toEqual([
    ['moved', 'folder_new'],
    ['taken-out', undefined],
    ['unlisted', 'folder_old']
  ])
  for (const hit of hits) {
    expect(hit.chat.finished.map(({ key }) => key)).toEqual(['worker:old'])
    expect(hit.matches).toEqual(new Set(['worker:old']))
  }
})
