// The one prompt for a bot chat folder's name, for a new folder or a rename, over whatever screen opened it.
import React, { useState, useSyncExternalStore } from 'react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { BOT_CHAT_FOLDER_NAME_MAX, botChatFolderName } from '#shared/bots/chats/bot-chat-folders'
import {
  closeBotChatFolderNamePrompt,
  currentBotChatFolderNamePrompt,
  subscribeBotChatFolderNamePrompt,
  type BotChatFolderNamePrompt
} from './bot-chat-folders-client'

export default function BotChatFolderNameDialog(): React.JSX.Element | null {
  const prompt = useSyncExternalStore(
    subscribeBotChatFolderNamePrompt,
    currentBotChatFolderNamePrompt,
    currentBotChatFolderNamePrompt
  )
  return prompt ? <NameDialog key={promptKey(prompt)} prompt={prompt} /> : null
}

const keys = new WeakMap<BotChatFolderNamePrompt, number>()
let nextKey = 0
// Each prompt starts from its own name, so a canceled draft never shows in the next one.
function promptKey(prompt: BotChatFolderNamePrompt): number {
  let key = keys.get(prompt)
  if (key === undefined) {
    key = nextKey++
    keys.set(prompt, key)
  }
  return key
}

function NameDialog({ prompt }: { prompt: BotChatFolderNamePrompt }): React.JSX.Element {
  const t = useTranslate()
  const [value, setValue] = useState(prompt.initial)
  const name = botChatFolderName(value)
  const submit = (): void => {
    if (name === null) {
      return
    }
    closeBotChatFolderNamePrompt()
    prompt.onSubmit(name)
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : closeBotChatFolderNamePrompt())}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {prompt.kind === 'create'
              ? t('bots.chats.newFolderTitle', 'New chat folder')
              : t('bots.chats.renameFolderTitle', 'Rename folder')}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="bot-chat-folder-name">{t('bots.chats.folderName', 'Folder name')}</Label>
          <Input
            id="bot-chat-folder-name"
            autoFocus
            maxLength={BOT_CHAT_FOLDER_NAME_MAX}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submit()
              }
            }}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={closeBotChatFolderNamePrompt}>
            {t('bots.chats.folderCancel', 'Cancel')}
          </Button>
          <Button type="button" disabled={name === null} onClick={submit}>
            {prompt.kind === 'create'
              ? t('bots.chats.folderCreate', 'Create')
              : t('bots.chats.folderSave', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
