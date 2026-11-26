import { randomUUID } from 'node:crypto'

export { WORKSPACE_ORDER_DESCRIPTOR } from './workspace-order-protocol.js'

const same = (a, b) => a.length === b.length && a.every((id, i) => id === b[i])
const idsOf = registry => registry.list().map(workspace => workspace.id)
const canonicalPath = path => path.replaceAll('\\', '/').replace(/\/$/, '')

/** Stable sibling ordering, ranked by newest nonblank, unarchived user session in each subtree. */
export function orderWorkspacesBySession(workspaces, sessions, archivedSessionIds = [], tree = false) {
  const archived = new Set(archivedSessionIds)
  const summaries = new Map(sessions.map(session => [session.sessionId, session]))
  const paths = new Map(workspaces.map(workspace => [workspace.id, canonicalPath(workspace.path)]))
  const parents = new Map()
  for (const workspace of workspaces) {
    const path = paths.get(workspace.id)
    let parent
    for (const candidate of tree ? workspaces : []) {
      const ancestor = paths.get(candidate.id)
      if (candidate.id !== workspace.id && path.startsWith(ancestor + '/')
        && (parent === undefined || ancestor.length > paths.get(parent).length)) parent = candidate.id
    }
    parents.set(workspace.id, parent)
  }
  const children = new Map()
  const rank = new Map()
  for (const workspace of workspaces) {
    const parent = parents.get(workspace.id)
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent).push(workspace.id)
    let latest = -Infinity
    for (const id of workspace.sessionIds) {
      const session = summaries.get(id)
      if (session === undefined || session.blank || session.origin === 'subagent' || archived.has(id)) continue
      if (Number.isFinite(session.updatedAt)) latest = Math.max(latest, session.updatedAt)
    }
    rank.set(workspace.id, latest)
  }
  const subtreeRank = id => {
    let latest = rank.get(id)
    for (const child of children.get(id) ?? []) latest = Math.max(latest, subtreeRank(child))
    rank.set(id, latest)
    return latest
  }
  for (const root of children.get(undefined) ?? []) subtreeRank(root)
  for (const siblings of children.values()) siblings.sort((a, b) => {
    const left = rank.get(a), right = rank.get(b)
    return left === right ? 0 : left > right ? -1 : 1
  })
  // Reuse each sibling set's slots in the durable sequence. This does not reparent
  // anything or gratuitously flatten an existing interleaved registry layout.
  const offsets = new Map()
  return workspaces.map(workspace => {
    const parent = parents.get(workspace.id)
    const offset = offsets.get(parent) ?? 0
    offsets.set(parent, offset + 1)
    return children.get(parent)[offset]
  })
}

class OrderConflict extends Error {}

/** Public-API-only reorder engine. Writes are sequential, not an atomic core transaction. */
export class WorkspaceOrderController {
  constructor(registry, readSessions) {
    this.registry = registry
    this.readSessions = readSessions
    this.tail = Promise.resolve()
    this.undo = undefined
  }

  execute(request, signal) {
    const run = this.tail.then(() => this.run(request, signal))
    this.tail = run.catch(() => {})
    return run
  }

  async moveTo(target, state, signal) {
    for (let i = target.length - 1; i >= 0; i--) {
      signal?.throwIfAborted()
      if (!same(idsOf(this.registry), state.expected)) throw new OrderConflict('Workspace order changed during reordering.')
      const id = target[i], anchor = target[i + 1]
      const without = state.expected.filter(value => value !== id)
      const at = anchor === undefined ? without.length : without.indexOf(anchor)
      const next = [...without.slice(0, at), id, ...without.slice(at)]
      if (same(next, state.expected)) continue
      await this.registry.insertBefore(id, anchor)
      // If another caller changed the order, do not overwrite their work in recovery.
      state.expected = next
      if (!same(idsOf(this.registry), next)) throw new OrderConflict('Workspace order changed during reordering.')
    }
  }

  async run(request, signal) {
    const failed = (status, error, extras = {}) => ({ ok: false, status, workspaceIds: idsOf(this.registry), error, ...extras })
    if (request === null || typeof request !== 'object' || Array.isArray(request)
      || !['reorder', 'undo'].includes(request.action)
      || (request.token !== undefined && typeof request.token !== 'string')
      || (request.tree !== undefined && typeof request.tree !== 'boolean')) {
      return failed('failed', 'Expected action reorder or undo, and an optional string token.')
    }
    let before, target
    try {
      signal?.throwIfAborted()
      if (request.action === 'undo') {
        if (!this.undo || request.token !== this.undo.token) return failed('conflict', 'Undo has expired or the token is invalid.')
        before = idsOf(this.registry)
        if (!same(before, this.undo.after)) return failed('conflict', 'Workspace order changed after reordering; undo would overwrite that change.')
        target = this.undo.before
      } else {
        const sessions = await this.readSessions(signal)
        signal?.throwIfAborted()
        const workspaces = this.registry.list()
        before = workspaces.map(workspace => workspace.id)
        target = orderWorkspacesBySession(workspaces, sessions, this.registry.archivedSessionIds, request.tree === true)
        if (same(before, target)) return { ok: true, status: 'unchanged', workspaceIds: before }
      }
    } catch (error) {
      return failed('failed', error.message ?? String(error))
    }
    const state = { expected: before }
    try {
      await this.moveTo(target, state, signal)
      if (request.action === 'undo') {
        this.undo = undefined
        return { ok: true, status: 'undone', workspaceIds: target }
      }
      const token = randomUUID()
      this.undo = { token, before, after: target }
      return { ok: true, status: 'reordered', workspaceIds: target, token }
    } catch (error) {
      let recovery = 'partial'
      if (!(error instanceof OrderConflict) && same(idsOf(this.registry), state.expected)) {
        try {
          // Recovery intentionally ignores cancellation to settle our already committed moves.
          await this.moveTo(before, state)
          recovery = 'restored'
        } catch { /* Return the real partial order instead of claiming atomic success. */ }
      }
      return failed(error instanceof OrderConflict ? 'conflict' : 'failed', error.message ?? String(error), { recovery })
    }
  }
}
