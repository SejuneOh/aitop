// 옵션 표 (#386): 표에서 만든 KNOWN·제안 후보가 예전에 bin 에 손으로 적던 배열과 같고, --help 문구와 짝이 맞는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KNOWN, OPTION_TABLE, SUGGEST } from '../src/cli/options.mjs';
import { HELP_ALL, HELP_SUMMARY, helpText } from '../src/help.mjs';
import { t } from '../src/i18n.mjs';
import { notifyOptions, VALUE_OPTS } from '../src/notify.mjs';
import { budgetDayOption, remoteOption } from '../src/config.mjs';
import { langOption } from '../src/i18n.mjs';
import { lineOption } from '../src/line.mjs';
import { reportOption } from '../src/report.mjs';
import { parseCli } from '../src/cli/args.mjs';
import { suggest } from '../src/suggest.mjs';

// 옮기기 전 bin/aitop.mjs 의 KNOWN·OPTIONS 그대로.
const OLD_KNOWN = ['-h', '--help', '-v', '--version', '--once', '--all', '--json', '--doctor', '--bell', '--show-requests', '--print-config', '--no-bell', '--no-all', '--no-show-requests', '--debug', '--no-debug', '--color-blind', '--no-color-blind'];
const OLD_OPTIONS = [...OLD_KNOWN.filter((o) => o.startsWith('--')), '--theme', '--lang', '--notify', '--no-notify', '--on-waiting', '--no-on-waiting', '--budget-day', '--no-budget-day', '--line', '--line-width', '--report', '--by', '--days', '--months', '--since', '--plan', '--md', '--show-prompts', '--remote', '--no-remote', '--statusline'];

// 표로 옮긴 뒤 끝에 더한 옵션 (#428). 예전 순서는 그대로 앞에 둔다.
const ADDED = ['--skip-focused', '--no-skip-focused'];
// 값을 받는 옵션이라 KNOWN 에는 없고 제안 후보에만 끝에 더한다 (#456).
const ADDED_VALUE = ['--color'];

test('표에서 만든 KNOWN 과 제안 후보가 예전 배열과 같다 (순서 포함)', () => {
  assert.deepEqual([...KNOWN], [...OLD_KNOWN, ...ADDED]);
  assert.deepEqual(SUGGEST, [...OLD_OPTIONS, ...ADDED, ...ADDED_VALUE]);
});

test('표의 행: 이름은 겹치지 않고, 값·꺼내는 곳은 정해진 값만', () => {
  assert.equal(new Set(OPTION_TABLE.map((o) => o.name)).size, OPTION_TABLE.length);
  for (const o of OPTION_TABLE) {
    assert.match(o.name, /^--[a-z][a-z-]*$/, o.name);
    assert.ok([null, 'required', 'optional'].includes(o.value), o.name);
    assert.ok(['bin', 'lang', 'notify', 'budget', 'line', 'report', 'remote', 'theme', 'color', 'statusline'].includes(o.by), o.name);
    if (o.short) assert.match(o.short, /^-[a-z]$/, o.name);
  }
});

// 표와 --help 의 짝: 표의 모든 긴 옵션은 --help all 에 나오고, --help all·요약에 적힌 --옵션은 모두 표에 있다.
// claude --resume 처럼 다른 프로그램의 옵션은 뺀다.
const FOREIGN = ['--resume'];
const text = (all, lang) => helpText({ all, logo: 'L', logPath: 'P', configPath: 'C', lang });
const dashed = (s) => new Set(s.match(/--[a-z][a-z-]*/g));
// 옵션 이름이 다른 옵션의 일부가 아니라 그 이름 그대로 나오는지 (--all 이 --no-all 로, --line 이 --line-width 로 통과하지 않게).
const mentions = (s, name) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(s);

test('표의 모든 긴 옵션이 --help all 에 나오고, 도움말의 --옵션은 모두 표에 있다 (ko·en)', () => {
  for (const lang of ['ko', 'en']) {
    const all = text(true, lang);
    for (const o of OPTION_TABLE) assert.ok(mentions(all, o.name), `${lang} ${o.name}`);
    for (const full of [true, false]) {
      for (const o of dashed(text(full, lang))) assert.ok(SUGGEST.includes(o) || FOREIGN.includes(o), `${lang} ${full ? 'all' : 'summary'} ${o}`);
    }
  }
});

test('표의 help·summary 블록은 짜임(HELP_ALL·HELP_SUMMARY)에 있고 그 옵션을 적는다 (ko·en)', () => {
  const allKeys = HELP_ALL.flat();
  const sumKeys = HELP_SUMMARY.flat();
  for (const o of OPTION_TABLE) {
    if (o.help) assert.ok(allKeys.includes(o.help), `${o.name} ${o.help}`);
    if (o.summary) assert.ok(sumKeys.includes(o.summary), `${o.name} ${o.summary}`);
    for (const lang of ['ko', 'en']) {
      if (o.help) assert.ok(mentions(t(o.help, null, { lang }), o.name), `${lang} ${o.name} ${o.help}`);
      if (o.summary) assert.ok(mentions(t(o.summary, null, { lang }), o.name), `${lang} ${o.name} ${o.summary}`);
    }
  }
});

// 오타 하나(지우기·바꾸기·넣기·이웃 자리바꿈)마다 예전 후보 배열과 표의 후보가 같은 제안을 낸다.
// 바꾸기·넣기 글자는 그 옵션에 든 글자와 x 로 둔다 (다른 옵션과 같은 거리가 되는 오타는 대개 이 글자들에서 나온다. 전체 알파벳은 시험이 10초 걸린다).
test('모든 옵션의 한 글자 오타에서 예전 배열과 같은 제안을 낸다', () => {
  const typos = (w) => {
    const ABC = [...new Set(w + 'x')].join('');
    const out = new Set();
    for (let i = 0; i < w.length; i++) {
      out.add(w.slice(0, i) + w.slice(i + 1));
      if (i + 1 < w.length) out.add(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2));
      for (const c of ABC) out.add(w.slice(0, i) + c + w.slice(i + 1));
    }
    for (let i = 0; i <= w.length; i++) for (const c of ABC) out.add(w.slice(0, i) + c + w.slice(i));
    return out;
  };
  let n = 0;
  for (const o of OLD_OPTIONS) {
    for (const x of typos(o)) {
      if (!x.startsWith('-')) continue;
      assert.equal(suggest(x, SUGGEST), suggest(x, OLD_OPTIONS), x);
      n++;
    }
  }
  assert.ok(n > 5_000, `${n}`);
});

// 표의 value 칸이 실제로 꺼내는 모듈의 동작과 맞는지. 각 모듈에 옵션 하나만 넘겨 본다.
//   required: 값 없이 주면 오류, --x=값 은 꺼낸다. optional: 값 없이 줘도 오류 없이 꺼내고, --x=값 도 꺼낸다.
//   null: --x 는 꺼내고(다른 옵션과 함께 써야 하는 --md 처럼 오류가 날 수는 있다), --x=값 은 꺼내지 않고 남긴다.
// bin 이 보는 옵션은 KNOWN 에 이름만 있으므로 --x=값 은 모르는 옵션이 된다.
test('표의 value 칸이 꺼내는 모듈(by)의 동작과 맞는다', () => {
  const theme = (a) => {
    const p = parseCli(a);
    return { error: p.theme === '' ? 'missing' : undefined, rest: p.rest };
  };
  const color = (a) => {
    const p = parseCli(a);
    return { error: p.color === '' ? 'missing' : undefined, rest: p.rest };
  };
  const BY = { lang: langOption, notify: (a) => notifyOptions(a), budget: budgetDayOption, line: lineOption, report: reportOption, remote: remoteOption, theme, color };
  for (const o of OPTION_TABLE) {
    if (o.by === 'bin') {
      assert.equal(o.value, null, o.name);
      assert.ok(!KNOWN.has(`${o.name}=x`), o.name);
      continue;
    }
    if (o.by === 'statusline') continue;
    const take = BY[o.by];
    const bare = take([o.name]);
    const eq = take([`${o.name}=x`]);
    assert.deepEqual(bare.rest, [], `${o.name} 를 꺼낸다`);
    if (o.value === 'required') assert.ok(bare.error, `${o.name}: 값이 없으면 오류`);
    if (o.value === 'optional') assert.ok(!bare.error, `${o.name}: 값 없이도 된다`);
    if (o.value === null) assert.deepEqual(eq.rest, [`${o.name}=x`], `${o.name}=x 는 꺼내지 않는다`);
    else assert.deepEqual(eq.rest, [], `${o.name}=x 를 꺼낸다`);
  }
});

// 범위 밖으로 둔 다른 손 목록이 표와 어긋나지 않게: notify.mjs 의 VALUE_OPTS.
// report.mjs 의 trace 세션 찾기는 손 목록 대신 표의 값 옵션을 건너뛴다 (#395).
test('notify.mjs VALUE_OPTS 는 표의 theme 옵션과 같고, trace 세션 찾기는 표의 값 옵션을 건너뛴다', () => {
  const theme = OPTION_TABLE.filter((o) => o.by === 'theme').map((o) => o.name);
  assert.deepEqual(VALUE_OPTS, theme);
  const src = readFileSync(new URL('../src/report.mjs', import.meta.url), 'utf8');
  assert.match(src, /OPTION_TABLE\.filter\(\(o\) => o\.value === 'required'\)/);
  for (const o of OPTION_TABLE.filter((x) => x.value === 'required' && x.by !== 'report')) {
    assert.equal(reportOption(['--report', 'trace', o.name, 'v', 'abc']).session, 'abc', o.name);
  }
});
