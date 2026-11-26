// Browser-safe, shared Host/Client boundary contract. No installation imports.
const object = (value, label) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value;
};
export function parseWorkspaceOrderRequest(value) {
  const request = object(value, 'Workspace order request');
  if (!['reorder', 'undo'].includes(request.action)) throw new TypeError('action must be reorder or undo');
  if (request.tree !== undefined && typeof request.tree !== 'boolean') throw new TypeError('tree must be a boolean');
  if (request.token !== undefined && (typeof request.token !== 'string' || !request.token)) throw new TypeError('token must be a nonempty string');
  if (request.action === 'undo' && !request.token) throw new TypeError('undo requires a token');
  if (Object.keys(request).some(key => !['action', 'tree', 'token'].includes(key))) throw new TypeError('Unknown workspace order request field');
  return { action: request.action, ...(request.tree === undefined ? {} : { tree: request.tree }), ...(request.token === undefined ? {} : { token: request.token }) };
}
export function parseWorkspaceOrderResult(value) {
  const result = object(value, 'Workspace order result');
  const statuses = ['reordered', 'unchanged', 'undone', 'conflict', 'failed'];
  if (typeof result.ok !== 'boolean' || !statuses.includes(result.status)) throw new TypeError('Invalid workspace order result status');
  if (result.ok !== ['reordered', 'unchanged', 'undone'].includes(result.status)) throw new TypeError('Inconsistent workspace order success status');
  if (!Array.isArray(result.workspaceIds) || result.workspaceIds.some(id => typeof id !== 'string')) throw new TypeError('workspaceIds must be an array of strings');
  if (result.token !== undefined && (typeof result.token !== 'string' || !result.token)) throw new TypeError('Invalid undo token');
  if (result.status === 'reordered' && !result.token) throw new TypeError('Reordered result requires an undo token');
  if (result.error !== undefined && typeof result.error !== 'string') throw new TypeError('Invalid error text');
  if (result.recovery !== undefined && !['restored', 'partial'].includes(result.recovery)) throw new TypeError('Invalid recovery status');
  return { ok: result.ok, status: result.status, workspaceIds: [...result.workspaceIds],
    ...(result.token === undefined ? {} : { token: result.token }),
    ...(result.error === undefined ? {} : { error: result.error }),
    ...(result.recovery === undefined ? {} : { recovery: result.recovery }) };
}
export const WORKSPACE_ORDER_DESCRIPTOR = {
  id: '@nicokam/dsh-quick-switcher#quickSwitcherWorkspaceOrder.execute',
  service: 'quickSwitcherWorkspaceOrder', namespace: 'quickSwitcherWorkspaceOrder',
  method: 'execute', invocation: { kind: 'direct' },
  parameters: [{ name: 'request', wire: 'request', source: 'json', codec: {
    mode: 'strict', typeSymbol: '@nicokam/dsh-quick-switcher.WorkspaceOrderRequest',
    create: () => ({ parse: parseWorkspaceOrderRequest }),
  } }],
  result: {
    mode: 'strict', typeSymbol: '@nicokam/dsh-quick-switcher.WorkspaceOrderResult',
    create: () => ({ parse: parseWorkspaceOrderResult }), decode: parseWorkspaceOrderResult,
  },
};
