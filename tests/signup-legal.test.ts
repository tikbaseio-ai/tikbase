import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('signup links to the terms and privacy pages, and both routes exist', () => {
  const signup = read('client/src/pages/signup.tsx');
  assert.match(signup, /href="#\/terms"/);
  assert.match(signup, /href="#\/privacy"/);
  const app = read('client/src/App.tsx');
  assert.match(app, /path="\/terms"/);
  assert.match(app, /path="\/privacy"/);
});
