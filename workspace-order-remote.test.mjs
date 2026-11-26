import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import * as WorkspaceOrderProtocol from './workspace-order-protocol.js';
import { WORKSPACE_ORDER_DESCRIPTOR, parseWorkspaceOrderRequest } from './workspace-order-protocol.js';
import { WorkspaceOrderController } from './workspace-order.js';

// Run using the installed Electron runtime: ordinary Node cannot resolve ASAR.
// This is the real installed Client Remote/registry, not a reimplementation or UI renderer.
const require = createRequire(import.meta.url);
assert.ok(process.env.DSH_INSTALL_DIR, 'Run from DSH with DSH_INSTALL_DIR set.');
const installed = async name => import(pathToFileURL(require.resolve(name, { paths: [process.env.DSH_INSTALL_DIR] })).href);
const { Context } = await installed('@deepseek-ai/cordis');
const registryPlugin = await installed('@deepseek-ai/dsh-typert-registry/client');
const gatewayPlugin = await installed('@deepseek-ai/dsh-api-gateway/client');
const { TypertGatewayService } = await installed('@deepseek-ai/dsh-api-gateway');
const { TypertRemoteService } = await installed('@deepseek-ai/dsh-typert-protocol');

test('Desktop Host imports plugin without agent-shell installation variables', () => {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.DSH_INSTALL_DIR;
  const url = new URL('./index.js', import.meta.url).href;
  const output = execFileSync(process.execPath, ['-e', `import(${JSON.stringify(url)}).then(m=>{if(!m.inject.includes('typert'))throw Error('missing plugin');console.log('cold import ok')}).catch(e=>{console.error(e);process.exitCode=1})`], {env, encoding:'utf8', timeout:10000});
  assert.match(output, /cold import ok/);
});

async function fixture(t, respond = () => ({ ok: true, status: 'unchanged', workspaceIds: [] })) {
  const ctx = new Context();
  const calls = [];
  ctx.provide('connection');
  ctx.set('connection', {
    interactions: 'none', isLoopback: true,
    generation: { getSnapshot: () => undefined },
    openWebSocket() { throw new Error('No socket should open for an isolated unary invocation.'); },
    rpc: {
      open() { throw new Error('No stream is used by workspace reorder.'); },
      async call(path, endpoint, payload, signal) {
        signal.throwIfAborted();
        // Simulate a JSON wire, not a shared object reference.
        const wire = JSON.parse(JSON.stringify(payload));
        calls.push({ path, endpoint, payload: wire });
        const value = await respond(wire.args.request);
        return { ok: true, value: JSON.parse(JSON.stringify(value)) };
      },
    },
  });
  const registry = ctx.plugin(registryPlugin);
  await registry;
  const gateway = ctx.plugin(gatewayPlugin);
  await gateway;
  const disposers = [];
  t.after(async () => {
    for (const dispose of disposers.reverse()) await dispose();
    await gateway.dispose();
    await registry.dispose();
  });
  const mount = async descriptor => {
    const dispose = await ctx.remote.$mount({ package: '@nicokam/dsh-quick-switcher', descriptors: [descriptor] });
    disposers.push(dispose);
    return ctx.remote.quickSwitcherWorkspaceOrder.execute;
  };
  return { ctx, calls, mount };
}

function registryWithOrder(ids) {
  let current = ids.slice();
  const records = new Map(ids.map(id => [id, { id, path: `/projects/${id}`, sessionIds: [`s-${id}`] }]));
  return {
    archivedSessionIds: [],
    list: () => current.map(id => records.get(id)),
    async insertBefore(id, anchor) {
      assert.ok(current.includes(id));
      assert.ok(anchor === undefined || current.includes(anchor));
      current = current.filter(item => item !== id);
      current.splice(anchor === undefined ? current.length : current.indexOf(anchor), 0, id);
      return current.slice();
    },
  };
}

test('installed Client Remote reproduces historical src-json mount failure', async t => {
  const app = await fixture(t);
  const legacy = { ...WORKSPACE_ORDER_DESCRIPTOR,
    parameters: WORKSPACE_ORDER_DESCRIPTOR.parameters.map(parameter => ({ ...parameter, codec: { mode: 'src-json' } })),
    result: { mode: 'src-json' },
  };
  await assert.rejects(app.mount(legacy), /quickSwitcherWorkspaceOrder\/execute.*request.*has no strict codec/);
  assert.equal(app.calls.length, 0);
  assert.equal(app.ctx.get('remote.quickSwitcherWorkspaceOrder'), undefined);
});

test('shared strict descriptor mounts and roundtrips reorder and undo through installed Remote', async t => {
  const registry = registryWithOrder(['older', 'newer']);
  const controller = new WorkspaceOrderController(registry, async () => [
    { sessionId: 's-older', blank: false, updatedAt: 1 },
    { sessionId: 's-newer', blank: false, updatedAt: 20 },
  ]);
  const app = await fixture(t, request => controller.execute(parseWorkspaceOrderRequest(request)));
  const execute = await app.mount(WORKSPACE_ORDER_DESCRIPTOR);
  assert.equal(WORKSPACE_ORDER_DESCRIPTOR.parameters[0].codec.mode, 'strict');
  assert.equal(WORKSPACE_ORDER_DESCRIPTOR.result.mode, 'strict');
  assert.equal(typeof WORKSPACE_ORDER_DESCRIPTOR.result.decode, 'function');
  const reordered = await execute({ action: 'reorder', tree: false });
  assert.equal(reordered.ok, true);
  assert.equal(reordered.value.status, 'reordered');
  assert.deepEqual(reordered.value.workspaceIds, ['newer', 'older']);
  assert.equal(typeof reordered.value.token, 'string');
  const undone = await execute({ action: 'undo', token: reordered.value.token });
  assert.equal(undone.ok, true);
  assert.equal(undone.value.status, 'undone');
  assert.deepEqual(registry.list().map(row => row.id), ['older', 'newer']);
  assert.deepEqual(app.calls[0], { path: '/api', endpoint: 'quickSwitcherWorkspaceOrder/execute', payload: { args: { request: { action: 'reorder', tree: false } } } });
  assert.equal(app.calls[1].payload.args.request.token, reordered.value.token);
});

test('actual Client binder requires dynamic namespace injection; plugin scope roundtrips and disposes', async t => {
  const clientSource = readFileSync(new URL('./client-source.js', import.meta.url), 'utf8');
  const begin = clientSource.indexOf('    function bindWorkspaceOrderRemote(');
  const end = clientSource.indexOf('    // Own only feedback', begin);
  assert.ok(begin >= 0 && end > begin);
  const binderContext = vm.createContext({ WorkspaceOrderProtocol });
  vm.runInContext(clientSource.slice(begin, end) + '\nglobalThis.bind = bindWorkspaceOrderRemote;', binderContext);
  const registry = registryWithOrder(['older', 'newer']);
  const controller = new WorkspaceOrderController(registry, async () => [
    { sessionId: 's-older', blank: false, updatedAt: 1 },
    { sessionId: 's-newer', blank: false, updatedAt: 20 },
  ]);
  const app = await fixture(t, request => controller.execute(parseWorkspaceOrderRequest(request)));
  let pluginCtx, mountReady, execute;
  const fiber = app.ctx.plugin({
    name: 'workspace-order-scoped-regression', inject: ['remote'],
    apply(owner) {
      pluginCtx = owner;
      mountReady = owner.remote.$mount({ package: '@nicokam/dsh-quick-switcher', descriptors: [WORKSPACE_ORDER_DESCRIPTOR] });
      // Exercise the production helper against a real constrained Cordis Context,
      // including asynchronous injection while the namespace is still absent.
      execute = binderContext.bind(owner, mountReady, () => 'Workspace order service unavailable');
    },
  });
  t.after(async () => { await fiber.dispose(); });
  await fiber;
  assert.notEqual(pluginCtx, app.ctx, 'regression must use a real plugin Context, never the privileged root');
  const disposeMount = await mountReady;
  // Declaring remote alone is insufficient: the generated namespace is a distinct service.
  assert.throws(() => pluginCtx.remote.quickSwitcherWorkspaceOrder.execute,
    /cannot get property "?remote\.quickSwitcherWorkspaceOrder"? without inject/i);
  assert.equal(app.calls.length, 0, 'un-injected access fails before transport');
  const reordered = await execute({ action: 'reorder', tree: false });
  assert.equal(reordered.ok, true);
  assert.equal(reordered.value.status, 'reordered');
  assert.deepEqual(reordered.value.workspaceIds, ['newer', 'older']);
  const undone = await execute({ action: 'undo', token: reordered.value.token });
  assert.equal(undone.ok, true);
  assert.equal(undone.value.status, 'undone');
  assert.deepEqual(registry.list().map(row => row.id), ['older', 'newer']);
  assert.equal(app.calls.length, 2);
  await disposeMount();
  const callCount = app.calls.length;
  await assert.rejects(execute({ action: 'reorder' }), /Workspace order service unavailable/);
  assert.equal(app.calls.length, callCount, 'namespace unmount must retire the injected executor before transport');
  assert.equal(app.ctx.get('remote.quickSwitcherWorkspaceOrder'), undefined);
  await fiber.dispose();
  await assert.rejects(execute({ action: 'reorder' }), /Workspace order service unavailable/);
  assert.equal(app.calls.length, callCount, 'plugin teardown must leave no callable executor');
});

test('strict request facade rejects invalid input before installed Remote transport', async t => {
  const app = await fixture(t);
  const rawExecute = await app.mount(WORKSPACE_ORDER_DESCRIPTOR);
  // DSH Client Remote validates strict codec presence, not input values. The
  // plugin facade must invoke its shared parser before crossing the transport.
  const requestSchema = WORKSPACE_ORDER_DESCRIPTOR.parameters[0].codec.create();
  const execute = async request => rawExecute(requestSchema.parse(request));
  for (const request of [null, {}, { action: 'delete' }, { action: 'reorder', tree: 'yes' }, { action: 'undo', token: 42 }, { action: 'reorder', unexpected: true }]) {
    await assert.rejects(execute(request));
  }
  assert.equal(app.calls.length, 0);
  await assert.rejects(rawExecute(), /expected 1 argument/);
  assert.equal(app.calls.length, 0);
  const reply = await execute({ action: 'reorder', tree: true });
  assert.equal(reply.ok, true);
  assert.equal(app.calls.length, 1);
});

test('installed Host Gateway registers strict codecs and rejects malformed requests before business invocation', async t => {
  const ctx = new Context();
  const registry = ctx.plugin(registryPlugin);
  await registry;
  let invocations = 0;
  class TestWorkspaceOrderService extends TypertRemoteService {
    constructor(owner) { super(owner, 'quickSwitcherWorkspaceOrder'); }
    execute() { invocations++; return { ok: true, status: 'unchanged', workspaceIds: ['a'] }; }
  }
  const service = ctx.plugin(TestWorkspaceOrderService);
  await service;
  const disposeContribution = ctx.typert.register({
    package: '@nicokam/dsh-quick-switcher', face: 'host', schemas: [],
    model: { services: [], events: [], objects: [] }, invocations: [WORKSPACE_ORDER_DESCRIPTOR],
  });
  // Direct Host gateway invocation does not require HTTP/server transports.
  let gateway;
  const gatewayFiber = ctx.plugin({ inject: ['typert', 'quickSwitcherWorkspaceOrder'], apply(owner) {
    gateway = new TypertGatewayService(owner, { websocketHeartbeatIntervalMs: 1000, streamInboxBytes: 1024, websocketCompression: 'none' });
  } });
  await gatewayFiber;
  const peer = { id: 'strict-regression-owner', ctx, principal: { kind: 'owner' }, signal: new AbortController().signal, interactions: 'none', async dispose() {} };
  t.after(async () => { await gatewayFiber.dispose(); await disposeContribution(); await service.dispose(); await registry.dispose(); });
  const invoke = request => gateway.invoke({ namespace: 'quickSwitcherWorkspaceOrder', method: 'execute', args: { request }, peer });
  for (const request of [{ action: 'reorder', tree: 'invalid' }, { action: 'undo' }, { action: 'reorder', extra: true }]) {
    await assert.rejects(invoke(request), error => error.code === 'gateway/input-invalid');
  }
  assert.equal(invocations, 0);
  const result = await invoke({ action: 'reorder', tree: false });
  assert.deepEqual(result, { ok: true, status: 'unchanged', workspaceIds: ['a'] });
  assert.equal(invocations, 1);
  const descriptor = ctx.typert.local.get('quickSwitcherWorkspaceOrder/execute');
  assert.deepEqual(descriptor.result.create().parse(result), result);
  assert.throws(() => descriptor.result.create().parse({ ok: true, status: 'unchanged', workspaceIds: [42] }));
});

test('installed result decode rejects invalid transport payloads rather than accepting them', async t => {
  const app = await fixture(t, () => ({ ok: true, status: 'reordered', workspaceIds: [42], token: 'receipt' }));
  const execute = await app.mount(WORKSPACE_ORDER_DESCRIPTOR);
  const reply = await execute({ action: 'reorder' });
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, 'gateway/internal');
  assert.match(reply.error.message, /quickSwitcherWorkspaceOrder\/execute/);
  assert.equal(app.calls.length, 1);
});
