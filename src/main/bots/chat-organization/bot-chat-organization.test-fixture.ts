// Chat folders through the bots DB worker's real client, queue and handler, on a real file.
import { inProcessWorker } from '../../worker-threads/in-process-worker.test-fixture'
import { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { closeBotsDbStores, handleBotsDbRequest } from '../db-worker/bots-db-worker-entry'
import type { BotsDbWorkerRequest } from '../db-worker/bots-db-worker-protocol'
import { BotChatOrganizationHost } from './bot-chat-organization-host'

export function workerChatOrganization(file: string, timeoutMs?: number) {
  const { factory, controls } = inProcessWorker<BotsDbWorkerRequest>((request) =>
    handleBotsDbRequest(request)
  )
  const client = new BotsDbWorkerClient(factory, timeoutMs)
  const organization = new BotChatOrganizationHost(client, () => file)
  return {
    organization,
    /** The folder id of each filed chat. */
    filed: async (botId: string) =>
      Object.fromEntries((await organization.filing(botId)).folderIdByChat),
    controls,
    /** Windows can't remove the folder while the file is open, and a call already posted would reopen it. */
    dispose: async () => {
      client.dispose()
      await new Promise((resolve) => setImmediate(resolve))
      closeBotsDbStores()
    }
  }
}
