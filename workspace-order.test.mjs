import test from 'node:test'
import assert from 'node:assert/strict'
import { orderWorkspacesBySession, WorkspaceOrderController } from './workspace-order.js'

const workspace = (id, path = `/projects/${id}`, sessionIds = [id]) => ({ id, path, sessionIds })
const summary = (sessionId, updatedAt, extra = {}) => ({ sessionId, updatedAt, blank: false, ...extra })
function fixture(rows, sessions, fail = () => false) {
  let order = rows.map(row => row.id), calls = 0
  const registry = {
    archivedSessionIds: [],
    list: () => order.map(id => rows.find(row => row.id === id)),
    async insertBefore(id, anchor) {
      if (fail(++calls)) throw new Error('storage unavailable')
      const without = order.filter(value => value !== id)
      const at = anchor === undefined ? without.length : without.indexOf(anchor)
      order = [...without.slice(0, at), id, ...without.slice(at)]
      return order
    },
  }
  return { registry, controller: new WorkspaceOrderController(registry, async () => sessions), order: () => order, setOrder: value => { order = value } }
}

test('newest valid user sessions win; equal ranks and empty workspaces stay stable', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => workspace(id))
  const sessions = [summary('a', 10), summary('b', 20), summary('c', 20), summary('d', 99, { blank: true }), summary('e', 100, { origin: 'subagent' }), summary('f', 101)]
  assert.deepEqual(orderWorkspacesBySession(rows, sessions, ['f']), ['b', 'c', 'a', 'd', 'e', 'f'])
})

test('nested project aggregates descendants and only reorders sibling slots', () => {
  const rows = [workspace('p', '/p', []), workspace('other', '/other'), workspace('old', '/p/old'), workspace('new', '/p/new')]
  assert.deepEqual(orderWorkspacesBySession(rows, [summary('other', 50), summary('old', 1), summary('new', 100)], [], true), ['p', 'other', 'new', 'old'])
})

test('default mode globally sorts nested workspaces by their own sessions', () => {
  const rows = [workspace('p', '/p', []), workspace('other', '/other'), workspace('child', '/p/child')]
  assert.deepEqual(orderWorkspacesBySession(rows, [summary('other', 50), summary('child', 100)]), ['child', 'other', 'p'])
})

test('path matching is boundary-aware and supports Windows paths', () => {
  const rows = [workspace('p', 'C:\\work', []), workspace('false-child', 'C:\\workspace'), workspace('child', 'C:\\work\\nested')]
  assert.deepEqual(orderWorkspacesBySession(rows, [summary('false-child', 3), summary('child', 5)], [], true), ['p', 'false-child', 'child'])
})

test('reorder persists and undo restores exactly the initial sequence', async () => {
  const f = fixture(['a', 'b', 'c'].map(id => workspace(id)), [summary('a', 1), summary('b', 2), summary('c', 3)])
  const result = await f.controller.execute({ action: 'reorder' })
  assert.equal(result.status, 'reordered')
  assert.deepEqual(f.order(), ['c', 'b', 'a'])
  assert.equal((await f.controller.execute({ action: 'undo', token: result.token })).status, 'undone')
  assert.deepEqual(f.order(), ['a', 'b', 'c'])
  assert.equal((await f.controller.execute({ action: 'undo', token: result.token })).status, 'conflict')
})

test('undo does not overwrite subsequent manual drag or membership change', async () => {
  const f = fixture(['a', 'b', 'c'].map(id => workspace(id)), [summary('a', 1), summary('b', 2), summary('c', 3)])
  const result = await f.controller.execute({ action: 'reorder' })
  f.setOrder(['b', 'c', 'a'])
  assert.equal((await f.controller.execute({ action: 'undo', token: result.token })).status, 'conflict')
  assert.deepEqual(f.order(), ['b', 'c', 'a'])
})

test('unchanged reorder avoids writes', async () => {
  const f = fixture([workspace('a'), workspace('b')], [summary('a', 2), summary('b', 1)], () => true)
  assert.equal((await f.controller.execute({ action: 'reorder' })).status, 'unchanged')
})

test('failure after committed moves restores original order', async () => {
  const f = fixture(['a', 'b', 'c'].map(id => workspace(id)), [summary('a', 1), summary('b', 2), summary('c', 3)], call => call === 2)
  const result = await f.controller.execute({ action: 'reorder' })
  assert.equal(result.status, 'failed')
  assert.equal(result.recovery, 'restored')
  assert.deepEqual(f.order(), ['a', 'b', 'c'])
})

test('rollback failure reports the actual partial order', async () => {
  const f = fixture(['a', 'b', 'c'].map(id => workspace(id)), [summary('a', 1), summary('b', 2), summary('c', 3)], call => call >= 2)
  const result = await f.controller.execute({ action: 'reorder' })
  assert.equal(result.status, 'failed')
  assert.equal(result.recovery, 'partial')
  assert.deepEqual(result.workspaceIds, f.order())
})

test('interleaved foreign mutation is not rolled back', async () => {
  const f = fixture(['a', 'b', 'c'].map(id => workspace(id)), [summary('a', 1), summary('b', 2), summary('c', 3)])
  const insert = f.registry.insertBefore
  f.registry.insertBefore = async (...args) => { await insert(...args); f.setOrder(['b', 'c', 'a']) }
  const result = await f.controller.execute({ action: 'reorder' })
  assert.equal(result.status, 'conflict')
  assert.equal(result.recovery, 'partial')
  assert.deepEqual(f.order(), ['b', 'c', 'a'])
})

test('invalid requests and cancelled reads do not mutate', async () => {
  const f = fixture([workspace('a'), workspace('b')], [summary('a', 1), summary('b', 2)])
  for (const request of [null, [], {}, { action: 'undo', token: 1 }]) assert.equal((await f.controller.execute(request)).status, 'failed')
  const abort = new AbortController(); abort.abort()
  assert.equal((await f.controller.execute({ action: 'reorder' }, abort.signal)).status, 'failed')
  assert.deepEqual(f.order(), ['a', 'b'])
})
