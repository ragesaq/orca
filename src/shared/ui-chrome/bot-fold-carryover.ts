import {
  BOT_CHAT_FOLDS_MAX,
  botChatFoldPrefix,
  normalizeBotChatFolds,
  type BotChatFold
} from '../bots/bot-chat-tree'
import { persistedUIValuesEqual } from '../collections/persisted-ui-equality'
import { getLineageGroupKey } from '../sidebar-list/sections/group-keys'
import {
  MAIN_WINDOW_KEY,
  claimItemIdentity,
  type BotWindowClaim,
  type ClaimItemIdentity,
  type WindowClaim
} from '../window-ownership/window-claims'
import type { TransferReason } from '../window-ownership/window-ownership-contracts'

export type BotFoldTarget = Pick<BotWindowClaim, 'hostId' | 'botId' | 'homeWorkspaceKey'>

export type BotFoldStateSlice = {
  readonly collapsedGroups?: readonly string[]
  readonly botChatFolds?: Readonly<Record<string, BotChatFold>>
  readonly botChatFolderFolds?: Readonly<Record<string, BotChatFold>>
}

export type BotFoldMove = {
  readonly bot: BotFoldTarget
  readonly fromWindowKey: string
  readonly toWindowKey: string
}

export type BotFoldCarryOverEntry = {
  readonly bot: BotFoldTarget
  readonly source: BotFoldStateSlice
}

export type BotFoldCarryOverResult = {
  readonly collapsedGroups: string[]
  readonly botChatFolds: Record<string, BotChatFold>
  readonly botChatFolderFolds: Record<string, BotChatFold>
  readonly changed: boolean
}

export function botRowCollapseKey(bot: Pick<BotFoldTarget, 'homeWorkspaceKey'>): string {
  return getLineageGroupKey(bot.homeWorkspaceKey)
}

function dedupeStrings(values: readonly string[] | undefined): string[] {
  if (!values || values.length === 0) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value)
      out.push(value)
    }
  }
  return out
}

function sameFoldEntries(
  left: readonly [string, BotChatFold][],
  right: readonly [string, BotChatFold][]
): boolean {
  if (left.length !== right.length) {
    return false
  }
  const rightMap = new Map(right)
  return left.every(([key, value]) => rightMap.get(key) === value)
}

/** Each moved bot's entries of one fold map (chat or folder folds, both keyed by the bot's prefix) taken
 *  from its source, unrelated keys left alone. */
function carryBotFoldEntries(
  target: Readonly<Record<string, BotChatFold>> | undefined,
  moves: readonly BotFoldCarryOverEntry[],
  sourceFolds: (source: BotFoldStateSlice) => Readonly<Record<string, BotChatFold>> | undefined
): { folds: Record<string, BotChatFold>; changed: boolean } {
  const initial = normalizeBotChatFolds(target)
  let entries = Object.entries(initial)
  let moved = false
  for (const { bot, source } of moves) {
    const prefix = botChatFoldPrefix(bot.hostId, bot.botId)
    const sourceEntries = Object.entries(normalizeBotChatFolds(sourceFolds(source))).filter(
      ([key]) => key.startsWith(prefix)
    )
    const currentEntries = entries.filter(([key]) => key.startsWith(prefix))
    if (!sameFoldEntries(currentEntries, sourceEntries)) {
      entries = entries.filter(([key]) => !key.startsWith(prefix)).concat(sourceEntries)
      moved = true
    }
  }
  const folds = moved ? Object.fromEntries(entries.slice(-BOT_CHAT_FOLDS_MAX)) : initial
  return { folds, changed: !persistedUIValuesEqual(initial, folds) }
}

/** Carry each moved bot's row collapse bit, chat folds and folder folds from its source window onto
 *  target without disturbing unrelated keys. */
export function applyBotFoldsCarryOver(
  target: BotFoldStateSlice,
  moves: readonly BotFoldCarryOverEntry[]
): BotFoldCarryOverResult {
  let nextCollapsed = dedupeStrings(target.collapsedGroups)
  if (moves.length === 0) {
    return {
      collapsedGroups: nextCollapsed,
      botChatFolds: normalizeBotChatFolds(target.botChatFolds),
      botChatFolderFolds: normalizeBotChatFolds(target.botChatFolderFolds),
      changed: false
    }
  }
  const collapsedSet = new Set(nextCollapsed)
  for (const { bot, source } of moves) {
    const rowKey = botRowCollapseKey(bot)
    const shouldCollapse = source.collapsedGroups?.includes(rowKey) === true
    if (shouldCollapse && !collapsedSet.has(rowKey)) {
      collapsedSet.add(rowKey)
      nextCollapsed.push(rowKey)
    } else if (!shouldCollapse && collapsedSet.has(rowKey)) {
      collapsedSet.delete(rowKey)
      nextCollapsed = nextCollapsed.filter((key) => key !== rowKey)
    }
  }
  const chats = carryBotFoldEntries(target.botChatFolds, moves, (source) => source.botChatFolds)
  const folders = carryBotFoldEntries(
    target.botChatFolderFolds,
    moves,
    (source) => source.botChatFolderFolds
  )
  return {
    collapsedGroups: nextCollapsed,
    botChatFolds: chats.folds,
    botChatFolderFolds: folders.folds,
    changed:
      !persistedUIValuesEqual(target.collapsedGroups ?? [], nextCollapsed) ||
      chats.changed ||
      folders.changed
  }
}

/** Extract only the chat fold entries belonging to bot claims (used when upgrading pre-isolation window restore records). */
export function pickBotChatFoldsForClaims(
  sourceChatFolds: Readonly<Record<string, BotChatFold>> | undefined,
  claims: readonly WindowClaim[]
): Record<string, BotChatFold> {
  const prefixes: string[] = []
  for (const claim of claims) {
    if (claim.kind === 'bot') {
      prefixes.push(botChatFoldPrefix(claim.hostId, claim.botId))
    }
  }
  if (prefixes.length === 0) {
    return {}
  }
  const normalized = normalizeBotChatFolds(sourceChatFolds)
  const picked = Object.entries(normalized).filter(([key]) =>
    prefixes.some((prefix) => key.startsWith(prefix))
  )
  return Object.fromEntries(picked.slice(-BOT_CHAT_FOLDS_MAX))
}

/** Diff previous and next window claim tables to find every bot whose owning window changed. */
export function collectMovedBotClaims(
  prevClaimsByWindow: ReadonlyMap<string, readonly WindowClaim[]>,
  prevClaimByItem: ReadonlyMap<ClaimItemIdentity, string>,
  nextClaimsByWindow: ReadonlyMap<string, readonly WindowClaim[]>,
  nextClaimByItem: ReadonlyMap<ClaimItemIdentity, string>,
  reason: TransferReason
): BotFoldMove[] {
  if (reason === 'item-gone') {
    return []
  }
  const moves: BotFoldMove[] = []
  for (const [toWindowKey, claims] of nextClaimsByWindow) {
    for (const claim of claims) {
      if (claim.kind !== 'bot') {
        continue
      }
      const fromWindowKey = prevClaimByItem.get(claimItemIdentity(claim)) ?? MAIN_WINDOW_KEY
      if (fromWindowKey !== toWindowKey) {
        moves.push({ bot: claim, fromWindowKey, toWindowKey })
      }
    }
  }
  for (const [fromWindowKey, claims] of prevClaimsByWindow) {
    for (const claim of claims) {
      if (claim.kind !== 'bot') {
        continue
      }
      if (!nextClaimByItem.has(claimItemIdentity(claim))) {
        moves.push({ bot: claim, fromWindowKey, toWindowKey: MAIN_WINDOW_KEY })
      }
    }
  }
  return moves
}
