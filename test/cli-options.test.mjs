// 옵션 표 (#386): 표에서 만든 KNOWN·제안 후보가 예전에 bin 에 손으로 적던 배열과 같다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KNOWN, OPTION_TABLE, SUGGEST } from '../src/cli/options.mjs';

// 옮기기 전 bin/aitop.mjs 의 KNOWN·OPTIONS 그대로.
const OLD_KNOWN = ['-h', '--help', '-v', '--version', '--once', '--all', '--json', '--doctor', '--bell', '--show-requests', '--print-config', '--no-bell', '--no-all', '--no-show-requests', '--debug', '--no-debug', '--color-blind', '--no-color-blind'];
const OLD_OPTIONS = [...OLD_KNOWN.filter((o) => o.startsWith('--')), '--theme', '--lang', '--notify', '--no-notify', '--on-waiting', '--no-on-waiting', '--budget-day', '--no-budget-day', '--line', '--line-width', '--report', '--by', '--days', '--months', '--since', '--plan', '--md', '--show-prompts', '--remote', '--no-remote', '--statusline'];

test('표에서 만든 KNOWN 과 제안 후보가 예전 배열과 같다 (순서 포함)', () => {
  assert.deepEqual([...KNOWN], OLD_KNOWN);
  assert.deepEqual(SUGGEST, OLD_OPTIONS);
});

test('표의 행: 이름은 겹치지 않고, 값·꺼내는 곳은 정해진 값만', () => {
  assert.equal(new Set(OPTION_TABLE.map((o) => o.name)).size, OPTION_TABLE.length);
  for (const o of OPTION_TABLE) {
    assert.match(o.name, /^--[a-z][a-z-]*$/, o.name);
    assert.ok([null, 'required', 'optional'].includes(o.value), o.name);
    assert.ok(['bin', 'lang', 'notify', 'budget', 'line', 'report', 'remote', 'theme', 'statusline'].includes(o.by), o.name);
    if (o.short) assert.match(o.short, /^-[a-z]$/, o.name);
  }
});
