import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';

// Run with DSH's Electron runtime: ordinary Node cannot read Desktop's ASAR.
const require = createRequire(import.meta.url);
const anchor = process.env.DSH_INSTALL_DIR;
assert.ok(anchor, 'Run this contract test inside DSH with DSH_INSTALL_DIR');
const themeDir = dirname(require.resolve('@deepseek-ai/dsh-client-ui-theme/package.json', { paths: [anchor] }));
const theme = readFileSync(join(themeDir, 'src/styles/design-platform.css'), 'utf8');
const client = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
const indicator = client.slice(client.indexOf("h('span', { className: 'qsr-dot'"), client.indexOf("h('span', { className: 'dqs-copy'", client.indexOf("h('span', { className: 'qsr-dot'")));

test('every indicator color token is declared by both installed palettes', () => {
  assert.ok(indicator.length > 0, 'Indicator render block must exist');
  const tokens = new Set([...indicator.matchAll(/var\((--dsw-[\w-]+)/g)].map(match => match[1]));
  assert.ok(tokens.has('--dsw-alias-state-warn-primary'));
  const palettes = {
    light: [...theme.matchAll(/(?:^|\n)body\s*\{([^}]+)\}/g)].map(match => match[1]).join('\n'),
    dark: [...theme.matchAll(/body\[data-ds-dark-theme\]\s*\{([^}]+)\}/g)].map(match => match[1]).join('\n'),
  };
  for (const [name, palette] of Object.entries(palettes)) {
    assert.ok(palette, `${name} palette block must exist`);
    for (const token of tokens) {
      assert.match(palette, new RegExp(`${token}\\s*:`), `${token} must exist in the ${name} palette`);
    }
  }
  assert.ok(indicator.includes('var(--dsw-alias-state-warn-primary, var(--dsw-alias-state-idle-primary))'), 'Missing warning colors must not silently erase the dot');
});
