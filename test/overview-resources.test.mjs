// #478 Overview 패널 3 컴퓨터 리소스: 56x15 모양(NO_COLOR 스냅숏), 줄 폭, 높이 맞추기, 빈 데이터·표본 없음·첫 표본(cpu null)·공유(shared > 1), 영어.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { width } from '../src/text.mjs';
import { setLang } from '../src/i18n.mjs';
import { NO_COLOR } from '../src/ui/theme.mjs';
import { resourcesPanel, resourcesMeta, topSessions, agentCounts, fmtBytes } from '../src/ui/overview/resources.mjs';

after(() => setLang('ko'));

const root = fileURLToPath(new URL('..', import.meta.url));
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const NOW = Date.UTC(2026, 11, 18, 6, 0, 0);
// eslint-disable-next-line no-control-regex
const plain = (l) => l.replace(/\x1b\[[0-9;]*m/g, '');

// 고정 데이터: 2분(120 표본) 이력, 세션 5개(하나는 첫 표본이라 cpu null, 둘은 같은 Codex 프로세스), 원격·종료·pid 없는 세션은 빠진다.
function fixture() {
  const history = Array.from({ length: 120 }, (_, i) => ({ t: NOW - (119 - i) * 1000, cpu: i < 60 ? 0.2 : i < 100 ? 0.45 : 0.9, mem: 0.35 }));
  const r = (cpu, rss, shared = 1) => ({ cpu, rss, procs: 3, shared, at: NOW });
  return {
    sys: { t: NOW, cpu: 0.32, mem: { used: 10.8 * GB, total: 31 * GB }, rx: 18 * 1024, tx: 2 * 1024, cores: 8, caps: { net: true } },
    history,
    method: 'proc',
    wsl: true,
    self: { pid: 4502, cpu: 2, rss: 88 * MB },
    sessions: [
      { tool: 'claude', name: 'release-notes', live: true, pid: 4388, resources: r(9, 480 * MB) },
      { tool: 'claude', name: 'docs-cleanup', live: true, pid: 4120, resources: r(18.4, 612 * MB) },
      { tool: 'codex', name: 'api-refactor', live: true, pid: 5001, resources: r(4, 300 * MB, 2) },
      { tool: 'codex', name: 'app-task', live: true, pid: 5001, resources: r(4, 300 * MB, 2) },
      { tool: 'claude', name: 'fix-login', live: true, pid: 4415, resources: r(null, 455 * MB) },
      { tool: 'claude', name: 'remote-one', live: true, pid: 4120, host: 'box', resources: r(99, GB) },
      { tool: 'claude', name: 'old', live: false, pid: null },
      { tool: 'cowork', name: 'desktop', live: true, pid: null },
    ],
  };
}

const EXPECT_56x15 = [
  'CPU [###.......] 32% 8코어  RAM [###.......] 35% 10.8G  ',
  'CPU                                           ⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿',
  '2분  ⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿',
  'RAM  ⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤⣤',
  '망 ↓18KB/s ↑2KB/s  에이전트 4 (cla 3 · cdx 1)           ',
  '── 세션별 상위 ──────────────────────────────── CPU 순 ─',
  '세션                             PID   CPU 메모리       ',
  'docs-cleanup                    4120   18%   612M       ',
  'release-notes                   4388    9%   480M       ',
  'api-refactor                    5001    4%   300M  공유2',
  'app-task                        5001    4%   300M  공유2',
  'fix-login                       4415     -   455M       ',
  '(aitop)                         4502    2%    88M       ',
  '                                                        ',
  '위 줄은 PC 전체, 세션별 칸은 에이전트 프로세스 기준     ',
];

// NO_COLOR 는 불러올 때 정해지므로 자식 프로세스에서 그린다.
function renderChild(env, w = 56, h = 15, lang = 'ko') {
  const script = `
    const { setLang } = await import(${JSON.stringify(pathToFileURL(root + 'src/i18n.mjs').href)});
    setLang(${JSON.stringify(lang)});
    const { resourcesPanel } = await import(${JSON.stringify(pathToFileURL(root + 'src/ui/overview/resources.mjs').href)});
    process.stdout.write(JSON.stringify(resourcesPanel(${JSON.stringify(fixture())}, ${w}, ${h})));`;
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(root + 'test/lang-ko.mjs').href, '--input-type=module', '-e', script], { env: { ...process.env, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('56x15 NO_COLOR 스냅숏: 첫 줄, CPU·RAM 그래프, 망·에이전트, 세션별 상위(CPU 순, 첫 표본 -, 공유2, aitop 마지막), 설명', () => {
  const lines = renderChild({ NO_COLOR: '1', AITOP_AMBIGUOUS: 'narrow' });
  assert.ok(lines.every((l) => !l.includes('\x1b[')), '색 코드 없음');
  assert.deepEqual(lines.map(plain), EXPECT_56x15);
});

test('색이 있을 때도 같은 글자 (게이지 기호만 다르다), 줄 폭은 56', { skip: NO_COLOR }, () => {
  const lines = resourcesPanel(fixture(), 56, 15);
  assert.equal(lines.length, 15);
  for (const l of lines) assert.equal(width(plain(l)), 56);
  assert.match(plain(lines[0]), /^CPU ▕███░░░░░░░▏ 32% 8코어 {2}RAM ▕███░░░░░░░▏ 35% 10\.8G/);
  assert.deepEqual(lines.slice(1).map(plain), EXPECT_56x15.slice(1));
});

test('줄 폭은 어떤 크기에서도 w 와 같고 줄 수는 h 이하', () => {
  for (const w of [1, 8, 20, 30, 40, 56, 80, 120]) {
    for (const h of [0, 1, 2, 3, 5, 8, 12, 15, 24]) {
      for (const data of [fixture(), {}, null, { ...fixture(), method: null }, { ...fixture(), history: [] }]) {
        const lines = resourcesPanel(data, w, h);
        assert.ok(lines.length <= h, `${w}x${h}`);
        for (const l of lines) assert.equal(width(plain(l)), w, `${w}x${h}: ${plain(l)}`);
      }
    }
  }
});

test('좁으면 PID → 공유 칸 순으로 빼고, 첫 줄은 게이지를 줄인다', () => {
  assert.ok(resourcesPanel(fixture(), 40, 15).map(plain).some((l) => /\bPID\b/.test(l)), '40칸은 PID 있음');
  const p34 = resourcesPanel(fixture(), 34, 15).map(plain);
  assert.ok(!p34.some((l) => /\bPID\b/.test(l)), 'PID 없음');
  assert.ok(p34.some((l) => l.includes('공유2')));
  const p26 = resourcesPanel(fixture(), 26, 15).map(plain);
  assert.ok(!p26.some((l) => l.includes('공유2')));
  assert.ok(p26.some((l) => l.startsWith('docs-cleanup')));
  assert.match(p26[0], /CPU .*32%.*RAM .*35%/);
});

test('높이가 모자라면 빈 줄 → 설명 → CPU 둘째 줄 → RAM → CPU 그래프 순으로 빼고 세션 줄은 남긴다', () => {
  const p = (h) => resourcesPanel(fixture(), 56, h).map(plain);
  assert.ok(!p(14).includes(' '.repeat(56)), '빈 줄 먼저');
  assert.ok(p(14).some((l) => l.startsWith('위 줄은')));
  const h9 = p(9);
  assert.ok(!h9.some((l) => l.startsWith('위 줄은')));
  assert.ok(h9.some((l) => l.startsWith('docs-cleanup')));
  assert.ok(h9.some((l) => l.startsWith('(aitop)')), 'aitop 자신은 마지막 줄로 남는다');
  const h6 = p(6);
  assert.ok(!h6.some((l) => l.startsWith('RAM ')), '그래프 없음');
  assert.match(h6[0], /^CPU [▕[]/);
  assert.deepEqual([h6[1].slice(0, 2), h6.at(-1).slice(0, 7)], ['망 ', '(aitop)']);
  assert.equal(p(1).length, 1);
  assert.deepEqual(resourcesPanel(fixture(), 56, 0), []);
  // opts.rows 로 세션 줄 수를 줄인다 (aitop 자신은 따로).
  const r2 = resourcesPanel(fixture(), 56, 15, { rows: 2 }).map(plain);
  assert.deepEqual(r2.filter((l) => /^(docs|release|api|app|fix)/.test(l)).map((l) => l.split(' ')[0]), ['docs-cleanup', 'release-notes']);
});

test('빈 데이터: 수집기·세션·이력이 없어도 깨지지 않고 숫자는 -', { skip: NO_COLOR }, () => {
  const lines = resourcesPanel({ method: 'proc' }, 56, 15).map(plain);
  assert.match(lines[0], /^CPU ▕░+▏ - {2}RAM ▕░+▏ -/);
  assert.match(lines[1], /^망 ↓- ↑- {2}에이전트 0/);
  assert.ok(lines.some((l) => l.startsWith('실행 중인 에이전트 세션 없음')));
  assert.ok(!lines.some((l) => l.startsWith('세션 ')), '머리줄 없음');
  for (const d of [undefined, null, {}]) assert.ok(resourcesPanel(d, 56, 15).length > 0);
  // 네트워크를 못 읽는 OS
  const nonet = resourcesPanel({ ...fixture(), sys: { ...fixture().sys, rx: null, tx: null, caps: { net: false } } }, 56, 15).map(plain);
  assert.ok(nonet.some((l) => l.startsWith('망 -  에이전트 4')));
});

test('표본 없음(method null): 세션별 칸에 지원 안 함 한 줄, aitop 자신도 없다', () => {
  const lines = resourcesPanel({ ...fixture(), method: null }, 56, 15).map(plain);
  const i = lines.findIndex((l) => l.startsWith('── 세션별 상위'));
  assert.ok(i > 0);
  assert.ok(!lines[i].includes('CPU 순'));
  assert.match(lines[i + 1], /^세션별 CPU·메모리: 이 OS 는 지원 안 함/);
  assert.ok(!lines.some((l) => l.startsWith('(aitop)') || l.startsWith('docs-cleanup')));
  // PC 전체 줄과 에이전트 수는 그대로
  assert.match(lines[0], /32%/);
  assert.ok(lines.some((l) => l.includes('에이전트 4')));
});

test('이력이 없으면 그래프 줄을 그리지 않는다 (지어내지 않는다)', () => {
  const lines = resourcesPanel({ ...fixture(), history: undefined }, 56, 15).map(plain);
  assert.match(lines[1], /^망 /);
  assert.ok(!lines.some((l) => /^(RAM|CPU) {2}/.test(l)));
});

test('첫 표본(cpu null)은 - 로 맨 뒤, 공유(shared > 1)는 공유N, 표본이 아직 없는 세션도 -', () => {
  const rows = topSessions(fixture().sessions);
  assert.deepEqual(rows.map((r) => r.name), ['docs-cleanup', 'release-notes', 'api-refactor', 'app-task', 'fix-login']);
  const d = fixture();
  d.sessions.push({ tool: 'gemini', name: 'gem', live: true, pid: 777 });
  const lines = resourcesPanel(d, 56, 20).map(plain);
  assert.match(lines.find((l) => l.startsWith('fix-login')), /4415 {5}- {3}455M/);
  assert.match(lines.find((l) => l.startsWith('gem ')), /777 {5}- {6}- {7}$/);
  assert.equal(lines.filter((l) => l.endsWith('공유2')).length, 2);
});

test('에이전트 수는 서로 다른 pid 수 (도구별), 원격·종료·pid 없는 세션은 빠진다', () => {
  assert.deepEqual(agentCounts(fixture().sessions), { total: 4, tools: [{ tool: 'claude', n: 3 }, { tool: 'codex', n: 1 }] });
  assert.deepEqual(agentCounts(undefined), { total: 0, tools: [] });
  assert.equal(fmtBytes(88 * MB), '88M');
  assert.equal(fmtBytes(1.25 * GB), '1.3G');
  assert.equal(fmtBytes(null), '-');
});

test('보조 정보: WSL · 1초, WSL 이 아니면 1초', () => {
  assert.equal(resourcesMeta(fixture()).map((x) => x.t).join(''), 'WSL · 1초');
  assert.equal(resourcesMeta({}).map((x) => x.t).join(''), '1초');
});

test('English: 같은 배치, 영어 문구', () => {
  setLang('en');
  try {
    const lines = resourcesPanel(fixture(), 56, 15).map(plain);
    assert.match(lines[0], /8 cores {2}RAM/);
    assert.match(lines[4], /^Net ↓18KB\/s ↑2KB\/s {2}Agents 4 \(cla 3 · cdx 1\)/);
    assert.match(lines[5], /Top sessions .* by CPU/);
    assert.match(lines[6], /^Session +PID +CPU +Mem/);
    assert.ok(lines.some((l) => l.endsWith('x2')));
    assert.match(lines.at(-1), /^Lines above: whole PC/);
    assert.equal(resourcesMeta({ wsl: true }).map((x) => x.t).join(''), 'WSL · 1s');
    assert.match(resourcesPanel({ method: null }, 56, 15).map(plain).join('\n'), /not supported on this OS/);
  } finally {
    setLang('ko');
  }
});
