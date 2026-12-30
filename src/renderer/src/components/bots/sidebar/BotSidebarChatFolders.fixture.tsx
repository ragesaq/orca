import { defineFixture } from '@/component-fixtures/component-fixture'
import type { BotChatTreeChat } from '#shared/bots/chat-tree/bot-chat-tree'
import type { BotChatFolder } from '#shared/bots/chats/bot-chat-folders'
import { chat, clickText, fixtureFor, HOUR, NOW, worker } from './rows/bot-sidebar-entry-fixture'

const home = chat('home', 'Home Chat', 'home', {}, { tab: true, lastActiveAt: NOW - 30 * 60_000 })
const topLevel = [
  chat('release-checklist', 'Release checklist', 'side', {}, { tab: true }),
  chat('upload-test', 'Fix the flaky upload test', 'side', {}, { tab: true })
]

const FOLDERS: BotChatFolder[] = [
  {
    folderId: 'folder-reviews',
    name: 'Reviews',
    position: 0,
    closeRule: { mode: 'days', days: 3 }
  },
  { folderId: 'folder-releases', name: 'Releases', position: 1, closeRule: { mode: 'never' } },
  { folderId: 'folder-ideas', name: 'Ideas', position: 2 }
]

/** Reviews has one replying, one waiting, one unread, one with a worker and two old ones; Releases one
 *  quiet chat; Ideas none. */
function filedChats(): BotChatTreeChat[] {
  const filed = (
    folderId: string,
    chatId: string,
    title: string,
    extra: Partial<BotChatTreeChat> = {}
  ) => chat(chatId, title, 'side', {}, { tab: true, folderId, ...extra })
  const settled = (chatId: string, title: string, days: number) =>
    filed('folder-reviews', chatId, title, { lastActiveAt: NOW - days * 24 * HOUR })
  return [
    filed('folder-reviews', 'review-replying', 'Review the sync PR', { live: 'replying' }),
    filed('folder-reviews', 'review-waiting', 'Approve the schema change?', { live: 'needs-you' }),
    filed('folder-reviews', 'review-unread', 'Style guide pass', { unread: true }),
    chat(
      'review-worker',
      'Port the parser fixes',
      'side',
      { running: [worker('parser-port', 'running')] },
      { tab: true, folderId: 'folder-reviews' }
    ),
    settled('review-old-1', 'Relay docs check', 3),
    settled('review-old-2', 'Dictation retry check', 4),
    filed('folder-releases', 'release-notes', 'Draft the 1.4 notes')
  ]
}

const chats = [home, ...topLevel, ...filedChats()]

/** The same chats on a host without folders: one flat list. */
export const withoutFolders = fixtureFor(chats.map(({ folderId: _none, ...rest }) => rest))

/** The owner's folders, open: Reviews (3 days), Releases (never auto-closes) and an empty Ideas. */
export const customFoldersOpen = fixtureFor(chats, {}, false, undefined, FOLDERS)

/** Reviews folded: its header is bold (unread), spins, counts the waiting chat and shows its rule. */
export const customFolderFolded = defineFixture({
  ...customFoldersOpen,
  interact: async (frame) => {
    await clickText(frame, 'Reviews')
  }
})

/** Reviews' ⋯: rename, its auto-close rule (3 days checked) and delete. */
export const customFolderMenu = defineFixture({
  ...customFoldersOpen,
  interact: async (frame) => {
    // Waits for the read to land: folds Reviews and opens it again.
    await clickText(frame, 'Reviews')
    await clickText(frame, 'Reviews')
    const trigger = frame.querySelector<HTMLButtonElement>('[aria-label="Folder actions"]')
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 200))
    const sub = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes('Auto-close')
    )
    sub?.focus()
    sub?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
})

/** A filed chat's ⋯ › Move to folder: top level, each folder (Reviews checked) and a new one. */
export const chatMoveMenu = defineFixture({
  ...customFoldersOpen,
  interact: async (frame) => {
    await clickText(frame, 'Reviews')
    await clickText(frame, 'Reviews')
    const row = [...frame.querySelectorAll<HTMLElement>('[data-bot-sidebar-chat]')].find((each) =>
      each.textContent?.includes('Style guide pass')
    )
    const trigger = row?.parentElement?.querySelector<HTMLButtonElement>(
      '[aria-label="Chat actions"]'
    )
    trigger?.focus()
    trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 200))
    const sub = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.includes('Move to folder')
    )
    sub?.focus()
    sub?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
})
