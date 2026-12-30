// One of the owner's folders in a bot's sidebar chats: its header and, while open, its rows. The whole of it
// takes a dropped chat, so an empty folder does too.
import type React from 'react'
import type { Bot } from '#shared/bot-types'
import { BotChatDropZone } from '../BotSidebarChatDnd'
import type {
  BotSidebarChatFolders,
  BotSidebarChatFolderTier
} from '../use-bot-sidebar-chat-folders'
import { BotSidebarChatFolderHeader } from './BotSidebarChatFolderHeader'

export function BotSidebarChatFolderSection({
  bot,
  tier: { folder, open, rollup },
  tiers,
  children
}: {
  bot: Bot
  tier: BotSidebarChatFolderTier
  tiers: Pick<BotSidebarChatFolders, 'toggle' | 'headerRef' | 'bodyRef'>
  children: React.ReactNode
}): React.JSX.Element {
  const { folderId } = folder
  return (
    <BotChatDropZone folderId={folderId}>
      <BotSidebarChatFolderHeader
        bot={bot}
        folder={folder}
        rollup={rollup}
        open={open}
        onToggle={() => tiers.toggle(folderId, open)}
        headerRef={tiers.headerRef(folderId)}
      />
      {open ? (
        <div ref={tiers.bodyRef(folderId)} className="contents">
          {children}
        </div>
      ) : null}
    </BotChatDropZone>
  )
}
