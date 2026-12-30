// A bot chat row's menu, the same from its ⋯ and a right-click, in the Chats tab and the sidebar:
// Open, Move to folder where the host keeps folders, then Delete chat (stopping it when it runs), off with
// the reason while it can't go. The live Home, where the agent's mail and connectors land, has no Delete.
import type React from 'react'
import { ArrowUpRight, Check, Ellipsis, FolderInput, FolderPlus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import { useMemberChatReason } from '@/lib/bots/use-bot-member-limit'
import { cn } from '@/lib/class-names'
import {
  useDeleteOrcaChat,
  useOrcaChatDeleteHostReason
} from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import type { Bot } from '#shared/bot-types'
import { botChatOffersDelete, type BotChatTreeChat } from '#shared/bots/chat-tree/bot-chat-tree'
import { botChatFolderOf } from '#shared/bots/sidebar/bot-sidebar-chat-folders'
import {
  botChatOffersMove,
  moveBotChatToFolder,
  newBotChatFolder,
  readBotChatFolders
} from '../chats/bot-chat-folders-client'

type MenuKind = 'dropdown' | 'context'

function BotChatMenuItems({
  bot,
  chat,
  kind,
  onOpen
}: {
  bot: Bot
  chat: BotChatTreeChat
  kind: MenuKind
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const deleteChat = useDeleteOrcaChat()
  const hostReason = useOrcaChatDeleteHostReason(bot.hostId)
  const memberReason = useMemberChatReason(bot, chat.chatId)
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  const label = t('bots.chats.delete', 'Delete chat')
  return (
    <>
      <Item onSelect={onOpen}>
        <ArrowUpRight className="size-3.5" />
        {t('bots.chats.open', 'Open')}
      </Item>
      {botChatOffersMove(bot, chat) ? <MoveToFolder bot={bot} chat={chat} kind={kind} /> : null}
      {botChatOffersDelete(chat) ? (
        <>
          <Separator />
          <DeleteItem
            label={label}
            reason={memberReason ?? hostReason}
            kind={kind}
            onDelete={() => void deleteChat({ hostId: bot.hostId, sessionId: chat.chatId })}
          />
        </>
      ) : null}
    </>
  )
}

/** Top level and each folder, the chat's own checked, then a new folder to file it in. */
function MoveToFolder({
  bot,
  chat,
  kind
}: {
  bot: Bot
  chat: BotChatTreeChat
  kind: MenuKind
}): React.JSX.Element {
  const t = useTranslate()
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  const Sub = kind === 'context' ? ContextMenuSub : DropdownMenuSub
  const SubTrigger = kind === 'context' ? ContextMenuSubTrigger : DropdownMenuSubTrigger
  const SubContent = kind === 'context' ? ContextMenuSubContent : DropdownMenuSubContent
  const folders = readBotChatFolders(bot)
  const current = botChatFolderOf(chat, new Set(folders.map((folder) => folder.folderId)))
  const folderChoices = [
    { folderId: null, name: t('bots.chats.moveToTop', 'Top level') },
    ...folders.map((folder) => ({ folderId: folder.folderId, name: folder.name }))
  ]
  return (
    <Sub>
      <SubTrigger>
        <FolderInput className="size-3.5" />
        {t('bots.chats.moveToFolder', 'Move to folder')}
      </SubTrigger>
      <SubContent className="w-48">
        {folderChoices.map(({ folderId, name }) => (
          <Item
            key={folderId ?? ''}
            disabled={folderId === current}
            onSelect={() => void moveBotChatToFolder(bot, chat.chatId, folderId)}
          >
            {folderId === current ? (
              <Check className="size-3.5" />
            ) : (
              <span aria-hidden className="size-3.5" />
            )}
            <span className="min-w-0 truncate">{name}</span>
          </Item>
        ))}
        <Separator />
        <Item onSelect={() => newBotChatFolder(bot, chat.chatId)}>
          <FolderPlus className="size-3.5" />
          {t('bots.chats.newFolder', 'New folder…')}
        </Item>
      </SubContent>
    </Sub>
  )
}

function DeleteItem({
  label,
  reason,
  kind,
  onDelete
}: {
  label: string
  reason: string | null
  kind: MenuKind
  onDelete: () => void
}): React.JSX.Element {
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side={kind === 'context' ? 'right' : 'left'}
      render={(blocked) => (
        <Item variant="destructive" {...blocked} onSelect={reason ? undefined : onDelete}>
          <Trash2 className="size-3.5" />
          {label}
        </Item>
      )}
    />
  )
}

/** Whether the row offers the menu: a terminal-only run has no chat to delete. */
export function botChatHasMenu(chat: BotChatTreeChat): boolean {
  return !chat.run
}

/** Right-click on the row opens the menu. */
export function BotChatContextMenu({
  bot,
  chat,
  onOpen,
  children
}: {
  bot: Bot
  chat: BotChatTreeChat
  onOpen: () => void
  children: React.ReactElement
}): React.JSX.Element {
  if (!botChatHasMenu(chat)) {
    return children
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <BotChatMenuItems bot={bot} chat={chat} kind="context" onOpen={onOpen} />
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The row's ⋯, shown on hover, focus or while open; rows using it carry `group/bot-chat`. */
export function BotChatMoreButton({
  bot,
  chat,
  onOpen,
  className
}: {
  bot: Bot
  chat: BotChatTreeChat
  onOpen: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!botChatHasMenu(chat)) {
    return null
  }
  return (
    <DropdownMenu modal={false}>
      {/* Shown on hover, focus or while open. */}
      <span
        data-chat-menu=""
        className={cn(
          'opacity-0 group-hover/bot-chat:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100',
          className
        )}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost-on-accent"
            size="icon-xs"
            aria-label={t('bots.chats.actions', 'Chat actions')}
            // Positioned, so it sits over a row's own full-size button.
            className="relative"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </span>
      {/* React bubbles portal events to the row, which would open the chat on a menu pick. */}
      <DropdownMenuContent
        align="end"
        className="w-44"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <BotChatMenuItems bot={bot} chat={chat} kind="dropdown" onOpen={onOpen} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
