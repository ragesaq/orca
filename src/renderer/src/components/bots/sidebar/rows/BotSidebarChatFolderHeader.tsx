// The header of one of the owner's folders in a bot's sidebar chats. Folded, it still says what is inside:
// how many chats, a bold name while one is unread, the spinner while anything there works, and how many
// wait on the owner. Its ⋯ renames it, sets its auto-close rule or deletes it.
import type React from 'react'
import {
  ChevronRight,
  Ellipsis,
  Folder,
  FolderOpen,
  Pencil,
  Timer,
  TimerOff,
  Trash2
} from 'lucide-react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '#shared/bot-types'
import type { BotChatFolder, BotChatFolderCloseRule } from '#shared/bots/chats/bot-chat-folders'
import type { BotChatFolderRollup } from '#shared/bots/sidebar/bot-sidebar-chat-folders'
import { BOT_ROW_END_CLASS_NAME } from './BotRowText'
import {
  askBotChatFolderName,
  botOffersChatFolders,
  deleteBotChatFolder,
  renameBotChatFolder,
  setBotChatFolderCloseRule
} from '../../chats/bot-chat-folders-client'

const END_TEXT = 'shrink-0 text-3xs whitespace-nowrap text-muted-foreground tabular-nums'
const RULE_DAYS = [1, 3, 7, 14, 30]

type Translate = ReturnType<typeof useTranslate>

/** What a folder's own rule does, for its badge and its header's spoken label; null when it inherits. */
function ruleText(t: Translate, rule: BotChatFolderCloseRule | undefined): string | null {
  if (rule?.mode === 'never') {
    return t('bots.chats.autoCloseNeverLabel', 'Never closes on its own')
  }
  if (rule?.mode === 'days') {
    return t('bots.chats.autoCloseDaysLabel', 'Closes after {{count}} quiet days', {
      count: rule.days,
      defaultValue_one: 'Closes after {{count}} quiet day'
    })
  }
  return null
}

function ruleValue(rule: BotChatFolderCloseRule | undefined): string {
  return rule?.mode === 'never' ? 'never' : rule?.mode === 'days' ? String(rule.days) : 'inherit'
}

function ruleOf(value: string): BotChatFolderCloseRule {
  return value === 'never'
    ? { mode: 'never' }
    : value === 'inherit'
      ? { mode: 'inherit' }
      : { mode: 'days', days: Number(value) }
}

export function BotSidebarChatFolderHeader({
  bot,
  folder,
  rollup,
  open,
  onToggle,
  headerRef
}: {
  bot: Bot
  folder: BotChatFolder
  rollup: BotChatFolderRollup
  open: boolean
  onToggle: () => void
  headerRef: React.Ref<HTMLButtonElement>
}): React.JSX.Element {
  const t = useTranslate()
  const { folderId, name, closeRule } = folder
  const rule = ruleText(t, closeRule)
  const label = [
    name,
    t('bots.chats.folderCount', '{{count}} chats', {
      count: rollup.count,
      defaultValue_one: '{{count}} chat'
    }),
    rollup.unread ? t('bots.chats.unread', 'Unread') : null,
    rollup.active ? t('bots.chats.folderWorking', 'Working') : null,
    rollup.waiting > 0
      ? t('bots.chats.needsYouCount', '{{count}} needs you', { count: rollup.waiting })
      : null,
    rule
  ]
    .filter(Boolean)
    .join(' · ')
  const offersMenu = botOffersChatFolders(bot)
  const Icon = open ? FolderOpen : Folder
  return (
    <div
      className={cn(
        'relative flex h-6 w-full min-w-0 items-center rounded-md worktree-sidebar-card-hover',
        BOT_ROW_END_CLASS_NAME.line,
        // Touch keeps the ⋯ on screen, so the text ends before it.
        offersMenu && 'not-can-hover:pr-7'
      )}
    >
      <button
        type="button"
        ref={headerRef}
        data-bot-chat-folder={folderId}
        aria-expanded={open}
        aria-label={label}
        className="flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md pl-1 text-xs text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={onToggle}
      >
        <ChevronRight aria-hidden className={cn('size-3 shrink-0', open && 'rotate-90')} />
        <Icon aria-hidden className="size-3 shrink-0" />
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-left text-foreground',
            rollup.unread && 'font-semibold'
          )}
        >
          {name}
        </span>
        {rollup.active ? <AgentWorkingSpinner size={7} /> : null}
        {rollup.waiting > 0 ? (
          <span aria-hidden className={cn(END_TEXT, 'flex items-center gap-1')}>
            <span className="block size-[7px] rounded-full bg-agent-question" />
            {rollup.waiting}
          </span>
        ) : null}
        {rule ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span aria-hidden data-bot-chat-folder-rule="" className={END_TEXT}>
                {closeRule?.mode === 'never' ? (
                  <TimerOff className="size-3" />
                ) : (
                  <Timer className="size-3" />
                )}
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">{rule}</TooltipContent>
          </Tooltip>
        ) : null}
        <span
          aria-hidden
          className={cn(END_TEXT, offersMenu && 'min-w-4 text-right row-end-active:opacity-0')}
        >
          {rollup.count}
        </span>
      </button>
      {offersMenu ? <BotSidebarChatFolderMenu bot={bot} folder={folder} /> : null}
    </div>
  )
}

function BotSidebarChatFolderMenu({
  bot,
  folder: { folderId, name, closeRule }
}: {
  bot: Bot
  folder: BotChatFolder
}): React.JSX.Element {
  const t = useTranslate()
  const current = ruleValue(closeRule)
  const days =
    closeRule?.mode === 'days' && !RULE_DAYS.includes(closeRule.days)
      ? [...RULE_DAYS, closeRule.days].toSorted((a, b) => a - b)
      : RULE_DAYS
  return (
    <DropdownMenu modal={false}>
      {/* Takes the count's place, its dots on the rows' right edge. */}
      <span className="absolute right-1.25 flex can-hover:opacity-0 row-end-active:opacity-100">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost-on-accent"
            size="icon-xs"
            aria-label={t('bots.chats.folderActions', 'Folder actions')}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem
          onSelect={() =>
            askBotChatFolderName({
              kind: 'rename',
              initial: name,
              onSubmit: (next) => void renameBotChatFolder(bot, folderId, next)
            })
          }
        >
          <Pencil className="size-3.5" />
          {t('bots.chats.renameFolder', 'Rename…')}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Timer className="size-3.5" />
            {t('bots.chats.autoClose', 'Auto-close')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            <DropdownMenuRadioGroup
              value={current}
              onValueChange={(value) =>
                void setBotChatFolderCloseRule(bot, folderId, ruleOf(value))
              }
            >
              <DropdownMenuRadioItem value="inherit">
                {t('bots.chats.autoCloseInherit', 'Default (7 days)')}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="never">
                {t('bots.chats.autoCloseNever', 'Never auto-close')}
              </DropdownMenuRadioItem>
              {days.map((count) => (
                <DropdownMenuRadioItem key={count} value={String(count)}>
                  {t('bots.chats.autoCloseDays', 'After {{count}} days', {
                    count,
                    defaultValue_one: 'After {{count}} day'
                  })}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => void deleteBotChatFolder(bot, folderId)}
        >
          <Trash2 className="size-3.5" />
          {t('bots.chats.deleteFolder', 'Delete folder')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
