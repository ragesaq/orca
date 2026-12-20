// The header of a bot's built-in Tasks in the sidebar: the chats other agents' mail opened, folded until
// opened. Folded, it still says what is inside: how many chats, the spinner while anything there works,
// and how many wait on the owner.
import type React from 'react'
import { ChevronRight } from 'lucide-react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotChatFolderRollup } from '../../../../shared/bots/bot-sidebar-chat-folders'
import { BotChatTaskIcon } from './BotChatOriginIcon'

const END_TEXT = 'shrink-0 text-3xs whitespace-nowrap text-muted-foreground tabular-nums'

export function BotSidebarTasksHeader({
  rollup,
  open,
  onToggle,
  headerRef
}: {
  rollup: BotChatFolderRollup
  open: boolean
  onToggle: () => void
  headerRef: React.Ref<HTMLButtonElement>
}): React.JSX.Element {
  const t = useTranslate()
  const name = t('bots.chats.tasksFolder', 'Tasks')
  const label = [
    name,
    t('bots.chats.tasksCount', '{{count}} chats', {
      count: rollup.count,
      defaultValue_one: '{{count}} chat'
    }),
    rollup.active ? t('bots.chats.tasksWorking', 'Working') : null,
    rollup.waiting > 0
      ? t('bots.chats.needsYouCount', '{{count}} needs you', { count: rollup.waiting })
      : null
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <button
      type="button"
      ref={headerRef}
      data-bot-chat-folder="tasks"
      aria-expanded={open}
      aria-label={label}
      className="flex h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-1 pl-1 text-xs text-muted-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      onClick={onToggle}
    >
      <ChevronRight aria-hidden className={cn('size-3 shrink-0', open && 'rotate-90')} />
      <BotChatTaskIcon aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left text-foreground">{name}</span>
      {rollup.active ? <AgentWorkingSpinner size={7} /> : null}
      {rollup.waiting > 0 ? (
        <span aria-hidden className={cn(END_TEXT, 'flex items-center gap-1')}>
          <span className="block size-[7px] rounded-full bg-agent-question" />
          {rollup.waiting}
        </span>
      ) : null}
      <span aria-hidden className={END_TEXT}>
        {rollup.count}
      </span>
    </button>
  )
}
