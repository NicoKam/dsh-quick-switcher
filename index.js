import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

// Local directory bundles do not inherit the installation's node_modules.
// Resolve shared Host libraries from the running DSH anchor, never from PATH
// or a hardcoded Desktop archive. No profile files or core modules are changed.
const require = createRequire(import.meta.url)
const loadDshModule = async name => {
  // DSH_INSTALL_DIR is supplied to agent shell tools, not guaranteed in the
  // Desktop Host process. Electron's resourcesPath identifies its own install.
  const anchors = [process.env.DSH_INSTALL_DIR,
    process.versions.electron && process.resourcesPath ? join(process.resourcesPath, 'app.asar', 'dsh') : undefined,
  ].filter(Boolean)
  let lastError
  for (const anchor of [...anchors, undefined]) {
    try {
      const resolved = require.resolve(name, anchor ? { paths: [anchor] } : undefined)
      return await import(pathToFileURL(resolved).href)
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error
      lastError = error
    }
  }
  throw lastError
}
const { TypertRemoteService, principalOf } = await loadDshModule('@deepseek-ai/dsh-typert-protocol')
const { defineTool } = await loadDshModule('@deepseek-ai/dsh-tools')
import { WorkspaceOrderController, WORKSPACE_ORDER_DESCRIPTOR } from './workspace-order.js'

export const inject = ['tools', 'typert', 'workspaceRegistry', 'sessionController']

/** The UI and agent tool share this owner-only, one-shot operation. */
export class QuickSwitcherWorkspaceOrder extends TypertRemoteService {
  static inject = ['workspaceRegistry', 'sessionController']

  constructor(ctx) {
    super(ctx, 'quickSwitcherWorkspaceOrder')
    this.controller = new WorkspaceOrderController(ctx.workspaceRegistry, async signal => {
      const value = await ctx.sessionController.list({}, signal ?? new AbortController().signal)
      return value.items
    })
  }

  execute(request, signal) {
    // A global Remote grant does not imply permission to mutate every workspace.
    // Only the Host owner (or trusted in-process tool caller) may run this operation.
    if (principalOf(this.ctx.invocation) !== undefined) {
      return Promise.resolve({ ok: false, status: 'failed', workspaceIds: [], error: 'Only the Host owner may reorder workspaces.' })
    }
    return this.controller.execute(request, signal ?? this.ctx.invocation?.signal)
  }
}

export function apply(ctx) {
  ctx.typert.register({
    package: '@nicokam/dsh-quick-switcher', face: 'host', schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: [WORKSPACE_ORDER_DESCRIPTOR],
  })
  ctx.plugin(QuickSwitcherWorkspaceOrder)
  ctx.inject(['quickSwitcherWorkspaceOrder'], ctx => {
    ctx.tools.register(defineTool({
      name: 'quick_switcher_workspace_order',
      description: 'Reorder registered workspaces once by their newest nonblank, unarchived user session update. Default: globally rank each workspace by its own sessions. With tree true, sort only siblings and aggregate descendant activity. Return an undo token; undo refuses if the order changed afterwards. Changes persist; ordering uses sequential public writes, with recovery reported on failure.',
      parameters: {
        action: { type: 'string', enum: ['reorder', 'undo'], required: true },
        token: { type: 'string', description: 'Required for undo: the token returned by reorder.' },
        tree: { type: 'boolean', description: 'Optional, default false. Preserve tree sibling ordering and aggregate descendant activity when true.' },
      },
      output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      execute: (args, exec) => ctx.quickSwitcherWorkspaceOrder.execute(args, exec.signal),
    }))
  })
}
