// The Bots entry whose chat is being dragged, so the virtual list keeps that entry mounted and in place.
import { useSyncExternalStore } from 'react'

let draggingEntry: string | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setBotSidebarChatDragEntry(entryKey: string | null): void {
  if (draggingEntry === entryKey) {
    return
  }
  draggingEntry = entryKey
  for (const listener of listeners) {
    listener()
  }
}

/** Ends the drag only if this entry still owns it. */
export function clearBotSidebarChatDragEntry(entryKey: string): void {
  if (draggingEntry === entryKey) {
    setBotSidebarChatDragEntry(null)
  }
}

export function useBotSidebarChatDragEntry(): string | null {
  return useSyncExternalStore(subscribe, () => draggingEntry)
}
