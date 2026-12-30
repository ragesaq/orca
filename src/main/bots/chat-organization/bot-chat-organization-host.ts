// The main side of the owner's chat folders: writes go to the bots DB worker, and a copy of what it
// committed answers the synchronous last check before Orca closes a chat. While that copy is unread,
// in doubt or being written, every chat it covers stays open.
import type { BotChatFolder, BotChatFolderCloseRule } from '#shared/bots/chats/bot-chat-folders'
import { errorMessage } from '#shared/errors/error-message'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { generateId } from '../../runtime/orchestration/db/generated-id'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { botItemsFileExists } from '../items/bot-items-input'
import {
  botChatAutoClosePolicyOf,
  KEEP_BOT_CHAT_OPEN,
  type BotChatAutoClosePolicy
} from './bot-chat-auto-close'
import {
  BotChatFolderRefused,
  botChatOrganizationFile,
  type BotChatOrganizationRemote
} from './bot-chat-organization-ops'
import type { BotChatOrganization } from './bot-chat-organization-store'

/** One bot's folders in sidebar order, and the folder each filed chat is in, by /clear root. */
export type BotChatFiling = {
  folders: BotChatFolder[]
  folderIdByChat: ReadonlyMap<string, string>
}

const NOTHING_FILED: BotChatFiling = { folders: [], folderIdByChat: new Map() }

type Profile = {
  path: string
  remote: BotChatOrganizationRemote
  /** Each bot's filing as last committed; null until read, and after a write whose outcome is unknown. */
  committed: Map<string, BotChatFiling> | null
  loading: Promise<void> | null
  /** Writes sent and not yet answered, by bot. */
  writing: Map<string, number>
  /** A write was sent, so the file may appear at any time and only the worker can say what it holds. */
  sentWrite: boolean
}

const filingOf = ({ folders, placements }: BotChatOrganization): BotChatFiling => ({
  folders,
  folderIdByChat: new Map(placements.map(({ chatId, folderId }) => [chatId, folderId]))
})

export class BotChatOrganizationHost {
  private readonly profiles = new Map<string, Profile>()

  constructor(
    private readonly db: Pick<BotsDbWorkerClient, 'chatOrganization'>,
    /** The served profile's file; a profile switch changes it. */
    private readonly file = () => botChatOrganizationFile(getProfileUserDataPath())
  ) {}

  /** Reads the folders when they are not in memory. Never rejects: unread, `autoClosePolicy` keeps every chat. */
  async ready(): Promise<void> {
    await this.load(this.profile()).catch((error: unknown) =>
      console.warn('[bots] could not read chat folders:', errorMessage(error))
    )
  }

  /** The rule for the chat any of `ids` names; kept open while its folder is unread or being written. */
  autoClosePolicy(botId: string, ids: readonly string[]): BotChatAutoClosePolicy {
    const { committed, writing } = this.profile()
    if (committed === null || writing.has(botId)) {
      return KEEP_BOT_CHAT_OPEN
    }
    const { folders, folderIdByChat } = committed.get(botId) ?? NOTHING_FILED
    return botChatAutoClosePolicyOf(
      ids.flatMap((id) => {
        const folderId = folderIdByChat.get(id)
        return folders.find((folder) => folder.folderId === folderId)?.closeRule ?? []
      })
    )
  }

  /** The bot's folders and filed chats, for a chats read; none when they can't be read. */
  async filing(botId: string): Promise<BotChatFiling> {
    await this.ready()
    return this.profile().committed?.get(botId) ?? NOTHING_FILED
  }

  // Each write resolves once the worker committed it; a refused one throws `BotChatFolderRefused`.
  /** Files the chat in a folder, or at the top level (null). */
  async move(botId: string, chatId: string, folderId: string | null): Promise<void> {
    await this.write(botId, (remote) => remote.move(botId, chatId, folderId))
  }

  async createFolder(botId: string, name: string): Promise<string> {
    const folderId = generateId('folder')
    await this.write(botId, (remote) => remote.createFolder(botId, folderId, name))
    return folderId
  }

  async renameFolder(botId: string, folderId: string, name: string): Promise<void> {
    await this.write(botId, (remote) => remote.renameFolder(botId, folderId, name))
  }

  async reorderFolders(botId: string, folderIds: readonly string[]): Promise<void> {
    await this.write(botId, (remote) => remote.reorderFolders(botId, folderIds))
  }

  async setFolderCloseRule(
    botId: string,
    folderId: string,
    closeRule: BotChatFolderCloseRule
  ): Promise<void> {
    await this.write(botId, (remote) => remote.setFolderCloseRule(botId, folderId, closeRule))
  }

  async deleteFolder(botId: string, folderId: string): Promise<void> {
    await this.write(botId, (remote) => remote.deleteFolder(botId, folderId))
  }

  /** A deleted bot's rows; never rejects. Rows a failure leaves name a bot nothing lists. */
  async forgetBot(botId: string): Promise<void> {
    try {
      const profile = this.profile()
      await this.load(profile)
      if (profile.committed?.has(botId) || profile.writing.has(botId)) {
        await this.write(botId, (remote) => remote.forgetBot(botId))
      }
    } catch (error) {
      console.warn('[bots] could not remove a deleted bot’s chat folders:', errorMessage(error))
    }
  }

  private profile(): Profile {
    const path = this.file()
    let profile = this.profiles.get(path)
    if (!profile) {
      profile = {
        path,
        remote: this.db.chatOrganization(path),
        committed: null,
        loading: null,
        writing: new Map(),
        sentWrite: false
      }
      this.profiles.set(path, profile)
    }
    return profile
  }

  private load(profile: Profile): Promise<void> {
    if (profile.committed) {
      return Promise.resolve()
    }
    profile.loading ??= this.readAll(profile).finally(() => {
      profile.loading = null
    })
    return profile.loading
  }

  private async readAll(profile: Profile): Promise<void> {
    // An owner who never made a folder gets no file and no worker.
    const all =
      profile.sentWrite || (await botItemsFileExists(profile.path))
        ? await profile.remote.all()
        : []
    profile.committed = new Map(all.map((entry) => [entry.botId, filingOf(entry)]))
  }

  /** The worker answers in the order asked, so the last answer is what the file holds. */
  private async write(
    botId: string,
    send: (remote: BotChatOrganizationRemote) => Promise<BotChatOrganization>
  ): Promise<void> {
    const profile = this.profile()
    profile.writing.set(botId, (profile.writing.get(botId) ?? 0) + 1)
    try {
      await this.load(profile)
      profile.sentWrite = true
      const committed = await send(profile.remote).catch((error: unknown) => {
        // It may still have landed: read the file again before trusting the copy.
        profile.committed = null
        throw error
      })
      profile.committed?.set(botId, filingOf(committed))
      if (committed.refused !== undefined) {
        throw new BotChatFolderRefused(committed.refused)
      }
    } finally {
      const left = (profile.writing.get(botId) ?? 1) - 1
      if (left > 0) {
        profile.writing.set(botId, left)
      } else {
        profile.writing.delete(botId)
      }
    }
  }
}
