// The main side of the owner's chat pins: writes go to the bots DB worker, and a copy of what it
// committed answers the synchronous last check before Orca closes a chat. While that copy is unread,
// in doubt or being written, every chat it covers stays open.
import { errorMessage } from '../../../shared/errors/error-message'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { botItemsFileExists } from '../items/bot-items-input'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import {
  botChatOrganizationFile,
  type BotChatOrganizationRemote
} from './bot-chat-organization-ops'
import type { BotChatOrganization, BotChatPlacement } from './bot-chat-organization-store'

/** One bot's placed chats by /clear root. */
export type BotChatPlacements = ReadonlyMap<string, BotChatPlacement>

type Profile = {
  path: string
  remote: BotChatOrganizationRemote
  /** Each bot's organization as last committed; null until read, and after a write whose outcome is unknown. */
  committed: Map<string, BotChatPlacements> | null
  loading: Promise<void> | null
  /** Writes sent and not yet answered, by bot. */
  writing: Map<string, number>
  /** A write was sent, so the file may appear at any time and only the worker can say what it holds. */
  sentWrite: boolean
}

const placedOf = ({ placements }: BotChatOrganization): BotChatPlacements =>
  new Map(placements.map((entry) => [entry.sessionId, entry]))

export class BotChatOrganizationHost {
  private readonly profiles = new Map<string, Profile>()

  constructor(
    private readonly db: Pick<BotsDbWorkerClient, 'chatOrganization'>,
    /** The served profile's file; a profile switch changes it. */
    private readonly file = () => botChatOrganizationFile(getProfileUserDataPath())
  ) {}

  /** Reads the pins when they are not in memory. Never rejects: unread, `keepsOpen` holds every chat. */
  async ready(): Promise<void> {
    await this.load(this.profile()).catch((error: unknown) =>
      console.warn('[bots] could not read chat pins:', errorMessage(error))
    )
  }

  /** Whether an automatic close must leave the chat any of `ids` names. */
  keepsOpen(botId: string, ids: readonly string[]): boolean {
    const { committed, writing } = this.profile()
    return committed === null || writing.has(botId) || this.placed(botId, ids).some((e) => e.pinned)
  }

  /** What the owner set on the bot's chats, for a chats read; nothing when it can't be read. */
  async placements(botId: string): Promise<BotChatPlacements> {
    await this.ready()
    return this.profile().committed?.get(botId) ?? new Map()
  }

  /** Resolves once the worker committed it. */
  async setPinned(botId: string, sessionId: string, pinned: boolean, now: number): Promise<void> {
    await this.write(botId, (remote) => remote.setPinned(botId, sessionId, pinned, now))
  }

  /** A deleted bot's rows; never rejects. Rows a failure leaves name a bot nothing lists. */
  async forgetBot(botId: string): Promise<void> {
    const profile = this.profile()
    try {
      await this.load(profile)
      if (profile.committed?.get(botId)?.size || profile.writing.has(botId)) {
        await this.write(botId, (remote) => remote.forgetBot(botId))
      }
    } catch (error) {
      console.warn('[bots] removing a deleted bot chat pins failed', error)
    }
  }

  private placed(botId: string, ids: readonly string[]): BotChatPlacement[] {
    const placed = this.profile().committed?.get(botId)
    return ids.flatMap((id) => placed?.get(id) ?? [])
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
    // An owner who never pinned gets no file and no worker.
    const all =
      profile.sentWrite || (await botItemsFileExists(profile.path))
        ? await profile.remote.all()
        : []
    profile.committed = new Map(all.map((entry) => [entry.botId, placedOf(entry)]))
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
      profile.committed?.set(botId, placedOf(committed))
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
