import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { WORKSPACE_ORDER_DESCRIPTOR, parseWorkspaceOrderRequest, parseWorkspaceOrderResult } from './workspace-order-protocol.js';
const source = fs.readFileSync(new URL('./client-source.js', import.meta.url), 'utf8');
const storeCode = source.slice(source.indexOf('    function createStore('), source.indexOf('    const PREFERENCE_DEFAULTS'));
const actionCode = source.slice(source.indexOf('    function createWorkspaceOrderActions('), source.indexOf('    function WorkspaceOrderControls('));
const context = vm.createContext({});
vm.runInContext(storeCode + actionCode + '\nglobalThis.create = createWorkspaceOrderActions;', context);
const success = value => ({ ok: true, value: { ok: true, workspaceIds: ['a', 'b'], ...value } });

test('shared codec validates requests and results instead of bypassing Remote contract', () => {
  assert.equal(WORKSPACE_ORDER_DESCRIPTOR.parameters[0].codec.mode, 'strict');
  assert.equal(WORKSPACE_ORDER_DESCRIPTOR.result.mode, 'strict');
  assert.equal(WORKSPACE_ORDER_DESCRIPTOR.result.decode, parseWorkspaceOrderResult);
  assert.deepEqual(parseWorkspaceOrderRequest({action:'reorder',tree:true}), {action:'reorder',tree:true});
  assert.deepEqual(parseWorkspaceOrderRequest({action:'undo',token:'receipt'}), {action:'undo',token:'receipt'});
  for (const input of [null, [], {}, {action:'undo'}, {action:'reorder',tree:'true'}, {action:'reorder',extra:1}]) assert.throws(() => parseWorkspaceOrderRequest(input));
  assert.throws(() => parseWorkspaceOrderResult({ok:true,status:'reordered',workspaceIds:[]}));
  assert.throws(() => parseWorkspaceOrderResult({ok:true,status:'failed',workspaceIds:[]}));
  assert.ok(source.includes('WorkspaceOrderProtocol.parseWorkspaceOrderRequest(request)'));
});

test('footer entry opens a dialog without touching the native menu or settings', () => {
  assert.ok(source.includes("name: 'sidebar.footer.action', id: 'quick-switcher.workspace-order'"));
  assert.ok(source.includes("'aria-haspopup': 'dialog'"));
  assert.ok(source.includes("role: 'dialog', 'aria-modal': true"));
  const settings = source.slice(source.indexOf('    function SwitcherSettings('), source.indexOf('    const picker ='));
  assert.equal(settings.includes('WorkspaceOrderControls'), false);
  assert.ok(source.includes("window.removeEventListener('keydown', onKeyDown, true)"));
});

test('reorder receipt enables undo; unchanged keeps it; undo clears it', async () => {
  const calls = []; const replies = [success({ status: 'reordered', token: 'receipt' }), success({ status: 'unchanged' }), success({ status: 'undone' })];
  const app = context.create(async request => { calls.push(JSON.parse(JSON.stringify(request))); return replies.shift(); });
  assert.equal(await app.run(), true); assert.equal(app.store.getSnapshot().token, 'receipt');
  await app.run(); assert.equal(app.store.getSnapshot().token, 'receipt');
  await app.run('undo'); assert.deepEqual(calls[2], { action: 'undo', token: 'receipt' });
  assert.equal(app.store.getSnapshot().token, null);
  assert.equal(await app.run('undo'), false); assert.equal(calls.length, 3);
});
test('busy prevents duplicate writes; disposal suppresses late feedback', async () => {
  let resolve; let calls = 0;
  const app = context.create(() => { calls++; return new Promise(r => { resolve = r; }); });
  const pending = app.run(); assert.equal(app.store.getSnapshot().busy, true);
  assert.equal(await app.run(), false); assert.equal(calls, 1);
  app.dispose(); resolve(success({ status: 'reordered', token: 'x' }));
  assert.equal(await pending, false); assert.equal(app.store.getSnapshot().token, null);
});
test('business failure surfaces rollback and clears stale undo; carrier failure is visible', async () => {
  const app = context.create(async () => ({ ok: true, value: { ok: false, status: 'failed', recovery: 'partial', error: 'write failed' } }));
  assert.equal(await app.run(), false); assert.equal(app.store.getSnapshot().recovery, 'partial');
  const broken = context.create(async () => ({ ok: false, error: { message: 'owner required' } }));
  await broken.run(); assert.equal(broken.store.getSnapshot().error, 'owner required');
});
test('undo conflict never promises restoration', async () => {
  let calls = 0;
  const app = context.create(async () => ++calls === 1 ? success({ status: 'reordered', token: 'x' }) : { ok: true, value: { ok: false, status: 'conflict', error: 'changed' } });
  await app.run(); assert.equal(await app.run('undo'), false);
  assert.equal(app.store.getSnapshot().status, 'conflict'); assert.equal(app.store.getSnapshot().token, null);
});
