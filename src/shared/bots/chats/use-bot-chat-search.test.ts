// @vitest-environment happy-dom
import * as React from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BotChatSearchResult } from './bot-chat-search'
import type { BotChatTreeChat, BotChatTreeWorker } from '../chat-tree/bot-chat-tree'
import { BOT_CHAT_SEARCH_DEBOUNCE_MS, createBotChatSearchHook } from './use-bot-chat-search'

const useBotChatSearch = createBotChatSearchHook(React)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const worker = (key: string): BotChatTreeWorker => ({
  key,
  title: key,
  state: 'done',
  startedAt: 1
})

const chat = (facts: Partial<BotChatTreeChat> = {}): BotChatTreeChat => ({
  chatId: 'side',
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

/** The hit for one unchanged query as the listed chat changes under it. */
async function searchedHit(answered: BotChatTreeChat, listed: BotChatTreeChat) {
  const ask = vi.fn(async (): Promise<BotChatSearchResult> => ({
    chats: [answered],
    matches: [{ chatId: answered.chatId, workerKeys: ['worker:old'] }],
    more: 0
  }))
  const { result, rerender } = renderHook(
    (chats: readonly BotChatTreeChat[]) => useBotChatSearch(ask, chats, 'old'),
    { initialProps: [listed] }
  )
  await act(() => vi.advanceTimersByTimeAsync(BOT_CHAT_SEARCH_DEBOUNCE_MS))
  return {
    ask,
    hit: () => result.current?.hits[0],
    list: (next: BotChatTreeChat) => rerender([next])
  }
}

it('shows a pin and its removal on a hit without asking again, keeping the workers that matched', async () => {
  // The answer carries the older worker that matched; the list only draws its newest.
  const answered = chat({ finished: [worker('worker:old')], finishedTotal: 9 })
  const listed = chat({ finished: [worker('worker:new')], finishedTotal: 9 })
  const { ask, hit, list } = await searchedHit(answered, listed)
  expect(hit()?.chat.pinned).toBeUndefined()

  list({ ...listed, pinned: true })
  expect(hit()?.chat.pinned).toBe(true)
  list(listed)
  expect(hit()?.chat.pinned).toBeUndefined()

  expect(hit()?.chat.finished).toEqual(answered.finished)
  expect(hit()?.matches).toEqual(new Set(['worker:old']))
  expect(ask).toHaveBeenCalledTimes(1)
})

it('clears a pin the answer still carries', async () => {
  const { hit } = await searchedHit(chat({ pinned: true }), chat())
  expect(hit()?.chat.pinned).toBeUndefined()
})
