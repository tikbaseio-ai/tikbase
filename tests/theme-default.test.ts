import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDark, parseStored } from '../client/src/lib/theme-resolve';

test('theme: a new visitor (nothing stored) gets dark, on a light OS and a dark OS', () => {
  for (const stored of [null, undefined, '', 'garbage']) {
    const choice = parseStored(stored);
    assert.equal(choice, 'dark');
    assert.equal(isDark(choice, false), true);
    assert.equal(isDark(choice, true), true);
  }
});

test('theme: a stored light or dark choice is kept, whatever the OS says', () => {
  assert.equal(isDark(parseStored('light'), true), false);
  assert.equal(isDark(parseStored('light'), false), false);
  assert.equal(isDark(parseStored('dark'), false), true);
});

test('theme: an explicit "system" choice still follows the OS', () => {
  assert.equal(parseStored('system'), 'system');
  assert.equal(isDark('system', true), true);
  assert.equal(isDark('system', false), false);
});

test('index.html: dark is in the markup before any script, and the script only removes it', () => {
  const html = readFileSync(new URL('../client/index.html', import.meta.url), 'utf8');
  assert.match(html, /<html[^>]*class="dark"/);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  assert.match(script, /classList\.remove\('dark'\)/);
  assert.doesNotMatch(script, /classList\.add/);
  assert.match(html, /<meta name="theme-color" content="#09090b" \/>/);
});
