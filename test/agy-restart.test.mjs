// 다시 켰을 때 Antigravity 앱 기록을 모두 다시 열지 않는지 본다 (#362).
// 장부 캐시에 끝까지 읽은 서명과 앱 폴더 목록(수정 시각·크기)을 남기고, 다시 켜면 서명이 같은 기록은 열지 않고 확인을 마친다.
// WSL 의 /mnt/c 처럼 기록 열기가 느린 것을 흉내 내려고, 앱 폴더 기록을 immutable 로 여는 데 시간을 들인다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, mkdirSync, realpathSync, rmSync, utimesSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const N = 150;
// 앱 기록 하나를 여는 데 드는 시간 (ms). N 개를 모두 열면 --line 의 시간 상한(1.5초)을 넘는다.
const OPEN_MS = 20;
const base = realpathSync(mkdtempSync(join(tmpdir(), 'aitop-agy-restart-')));
const home = join(base, 'home');
const cli = join(home, '.gemini', 'antigravity-cli');
const app = join(home, '.gemini', 'antigravity');
for (const d of [cli, app]) mkdirSync(join(d, 'conversations'), { recursive: true });
process.env.AITOP_AGY_HOME = cli;
process.env.AITOP_AGY_APP_HOME = app;
process.env.XDG_CACHE_HOME = join(base, 'cache');
process.env.CLAUDE_CONFIG_DIR = join(base, 'claude-empty');
process.env.CODEX_HOME = join(base, 'codex-missing');
process.env.GEMINI_HOME = join(base, 'gemini-missing');
process.env.AITOP_COWORK_HOME = 'off';

// 앱 폴더 기록을 immutable(file: 주소)로 열 때만 OPEN_MS 를 쓴다. 가짜 기록을 만드는 쪽(보통 경로)은 느리게 하지 않는다.
const appUrl = pathToFileURL(app).href;
let slow = false;
const realGet = process.getBuiltinModule;
process.getBuiltinModule = function (name, ...rest) {
  const m = realGet.call(this, name, ...rest);
  if (name !== 'node:sqlite' || !m?.DatabaseSync) return m;
  class SlowDb extends m.DatabaseSync {
    constructor(p, ...more) {
      if (slow && String(p).startsWith(appUrl + '/')) {
        const end = Date.now() + OPEN_MS;
        while (Date.now() < end);
      }
      super(p, ...more);
    }
  }
  return { ...m, DatabaseSync: SlowDb };
};

// 앱 폴더 안 경로에 대한 파일 조회를 센다 (agy-app-lag.test.mjs 와 같은 방법).
// statMs 를 주면 앱 폴더 .db 의 stat 마다 그만큼 쓴다 (/mnt/c 의 느린 stat).
let counting = false;
let statMs = 0;
const calls = [];
for (const name of ['openSync', 'readFileSync', 'readdirSync', 'statSync', 'existsSync', 'lstatSync']) {
  const orig = fs[name];
  fs[name] = function (p, ...rest) {
    const s = String(p?.href ?? p);
    const inApp = s === app || s.startsWith(app + sep);
    if (counting && inApp) calls.push({ name, path: s });
    if (statMs && name === 'statSync' && inApp && s.endsWith('.db')) {
      const end = Date.now() + statMs;
      while (Date.now() < end);
    }
    return orig.call(this, p, ...rest);
  };
}
syncBuiltinESMExports();
function count(fn) {
  calls.length = 0;
  counting = true;
  try {
    return { value: fn(), calls: [...calls] };
  } finally {
    counting = false;
  }
}

const { loadSqlite } = await import('../src/sqlite.mjs');
const fx = await import('./agy-fixture.mjs');
const { collectAgyLedger, _test: ledgerTest } = await import('../src/sources/agy-ledger.mjs');
const { createBudget } = await import('../src/tail.mjs');
const { flushCache, CACHE_DIR, CACHE_ROOT } = await import('../src/cache.mjs');
const { collectLedger, _test: claudeLedger } = await import('../src/sources/claude-ledger.mjs');
const { collectLine, CAP_MS } = await import('../src/line.mjs');
const { APP_TTL_MS } = await import('../src/sources/antigravity.mjs');

after(() => rmSync(base, { recursive: true, force: true }));

const noSqlite = !loadSqlite() && 'agy 기록을 immutable 로 열 수 없는 Node (22.15 미만)';
const now = Date.now();
const ids = Array.from({ length: N }, (_, i) => `rs-${String(i).padStart(4, '0')}`);
const conv = (id) => join(app, 'conversations', `${id}.db`);
// 7일 밖의 옛 기록 (목록 캐시에는 남고 장부에는 없다).
const olds = Array.from({ length: 20 }, (_, i) => `old-${String(i).padStart(2, '0')}`);
const oldAt = now / 1000 - 8 * 86400;
// 수정 시각을 한 5분 칸 안에 고정한다 (agy-app-lag.test.mjs 와 같은 까닭).
const fixedAt = (Math.floor(now / 300_000) * 300_000 - 600_000 + 60_000) / 1000;
const pin = (id) => utimesSync(conv(id), fixedAt, fixedAt);
if (loadSqlite()) {
  ids.forEach((id, i) => fx.makeConversation(app, id, [{ input: i + 1, output: 1 }]));
  ids.forEach(pin);
  for (const id of olds) {
    fx.makeConversation(app, id, [{ input: 1, output: 1 }]);
    utimesSync(conv(id), oldAt, oldAt);
  }
  fx.makeSummaries(cli, []);
  fx.makeSummaries(app, ids.map((id, i) => ({ id, title: id, modified: fx.ts(now - 3600_000 - i * 1000), ws: ['file:///w/app'] })));
}

const dbStats = (c) => c.filter((x) => x.name === 'statSync' && x.path.endsWith('.db')).length;
const total = (out) => out.days.flatMap((d) => Object.values(d)).reduce((a, x) => a + (x.tokens ?? 0), 0);
// 시간 한도가 1분 전에 끝난 갱신 (agy-app-lag.test.mjs 의 past 와 같다).
const past = () => ({ ...createBudget(24 * 1024 * 1024, 0), deadline: Date.now() - 60_000 });
// 실시간 화면의 장부 몫과 비슷한 한도 (1초).
const screen = () => createBudget(24 * 1024 * 1024, 1000);

// 한도 없이 모두 읽고 캐시에 남긴 뒤, 다시 켠 것처럼 메모리를 비운다.
function warm() {
  slow = false;
  statMs = 0;
  ledgerTest.reset();
  const out = collectAgyLedger({ budget: createBudget() });
  flushCache();
  ledgerTest.reset();
  slow = true;
  return out;
}

after(() => ((slow = false), (statMs = 0)));
// 갱신 하나가 월별 보관함 접기를 막는지 (claude-ledger.mjs collectLedger 의 조건).
const blocksFold = (b) => Boolean(b.exhausted || b.unverified);
const settledCount = () => ids.filter((id) => ledgerTest.book(conv(id))?.checkedAt != null).length;

test('다시 켰을 때 바뀌지 않은 앱 기록은 열지 않고 첫 갱신에 확인을 마친다 (#362)', { skip: noSqlite }, () => {
  const want = total(warm());
  assert.equal(want, (N * (N + 1)) / 2 + N);
  const opens = ledgerTest.opens();
  const b = screen();
  const { value: out, calls: c } = count(() => collectAgyLedger({ budget: b }));
  assert.equal(ledgerTest.opens() - opens, 0, '서명이 같은 기록은 열지 않는다');
  assert.equal(out.unlisted, 0, '목록은 캐시에서 불러와 미루는 이름이 없다');
  assert.equal(out.unsettled, 0, '첫 갱신에 모두 확인을 마친다');
  assert.equal(blocksFold(b), false);
  assert.equal(out.pending, 0);
  assert.equal(total(out), want);
  // 기록마다 서명 확인의 stat 하나와 옛 기록 다시 보기만 한다 (목록 stat·장부 캐시를 불러올 때의 stat 이 없다).
  assert.ok(dbStats(c) <= N + olds.length + 8, `앱 폴더 .db stat ${dbStats(c)}회`);
});

test('다시 켰을 때 다 확인하지 못해도 첫 갱신부터 집계 중이 아니고 캐시 값을 보이지만, 모두 확인할 때까지 월별 보관함에 접지 않는다 (#362)', { skip: noSqlite }, () => {
  const want = total(warm());
  rmSync(join(CACHE_ROOT, 'monthly.json'), { force: true });
  claudeLedger.resetFold();
  const opens = ledgerTest.opens();
  let b = past();
  const usage = collectLedger({ budget: b });
  assert.equal(usage.loading, null, '첫 갱신에 집계 중이 아니다');
  assert.equal(b.exhausted, false);
  assert.equal(b.unverified, true, '확인 전인 기록이 남았다');
  assert.ok(settledCount() < N);
  assert.equal(existsSync(join(CACHE_ROOT, 'monthly.json')), false, '확인 전에는 접지 않는다');
  let ticks = 1;
  let out;
  do {
    b = past();
    const r = count(() => collectAgyLedger({ budget: b }));
    out = r.value;
    ticks++;
    // 옛 기록 돌려 보기 4개, 장부 확인 4개(각 stat 두어 번), 여유 (#356 의 한도 유지).
    assert.ok(dbStats(r.calls) <= 4 + 4 * 2 + 4, `갱신 ${ticks}: 앱 폴더 .db stat ${dbStats(r.calls)}회`);
    assert.equal(out.unsettled, 0);
    assert.equal(b.exhausted, false);
    assert.equal(total(out), want);
  } while (b.unverified && ticks < N);
  assert.equal(settledCount(), N);
  assert.equal(ledgerTest.opens() - opens, 0, '서명이 같은 기록은 열지 않는다');
  // 모두 확인하면 접는다.
  b = past();
  collectLedger({ budget: b });
  assert.equal(blocksFold(b), false);
  assert.equal(existsSync(join(CACHE_ROOT, 'monthly.json')), true, '모두 확인한 뒤 접는다');
});

test('캐시에 서명이 없는(예전 형식) 앱 장부는 다시 켜도 집계 중이고, 읽을 때까지 접지 않는다 (#362)', { skip: noSqlite }, () => {
  warm();
  const p = conv(ids.at(-1));
  const file = join(CACHE_DIR, createHash('sha1').update(`agy-ledger2\0${p}`).digest('hex') + '.json');
  const c = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(c.sig, '캐시에 서명이 있다');
  delete c.sig;
  writeFileSync(file, JSON.stringify(c));
  let ticks = 0;
  let usage;
  do {
    const b = past();
    usage = collectLedger({ budget: b, fold: false });
    ticks++;
    if (ledgerTest.book(p).checkedAt == null) {
      assert.notEqual(usage.loading, null, `갱신 ${ticks}: 서명이 없는 장부를 읽기 전인데 집계 중이 아니다`);
      assert.equal(b.exhausted, true);
    }
  } while (ledgerTest.book(p).checkedAt == null && ticks < N);
  assert.ok(ledgerTest.book(p).checkedAt != null);
});

test('확인 전인 앱 장부가 남아 있으면 TTL 재확인이 첫 확인을 굶기지 않는다 (#362)', { skip: noSqlite }, () => {
  warm();
  for (let i = 0; i < 3; i++) collectAgyLedger({ budget: past() });
  const before = new Map(ids.map((id) => [id, ledgerTest.book(conv(id))?.checkedAt ?? null]));
  const was = [...before.values()].filter((x) => x != null).length;
  assert.ok(was >= 8 && was < N);
  ledgerTest.age(APP_TTL_MS);
  const aged = new Map(ids.map((id) => [id, ledgerTest.book(conv(id))?.checkedAt ?? null]));
  collectAgyLedger({ budget: past() });
  let rechecked = 0;
  let first = 0;
  for (const id of ids) {
    const prev = aged.get(id);
    const cur = ledgerTest.book(conv(id))?.checkedAt ?? null;
    if (prev != null && cur !== prev) rechecked++;
    if (prev == null && cur != null) first++;
  }
  assert.ok(rechecked <= 2, `TTL 재확인 ${rechecked}개`);
  assert.ok(first >= 4, `첫 확인 ${first}개`);
});

test('확인 전인 앱 장부는 마지막으로 안 수정 시각이 늦은 것부터 확인한다 (#362)', { skip: noSqlite }, () => {
  // 경로 순서로는 맨 뒤인 기록이 가장 최근에 쓰였다.
  const id = ids.at(-1);
  const t = (Date.now() - 60_000) / 1000;
  utimesSync(conv(id), t, t);
  warm();
  collectAgyLedger({ budget: past() });
  assert.ok(ledgerTest.book(conv(id)).checkedAt != null, '가장 최근에 쓰인 기록을 첫 갱신에 확인했다');
  pin(id);
});

test('꺼져 있는 동안 바뀐 앱 기록은 다시 열어 읽고, 읽기 전에는 접지 않는다 (#362)', { skip: noSqlite }, () => {
  warm();
  // 확인 순서로 맨 뒤인 기록에 호출이 더해졌다.
  const id = ids.at(-1);
  slow = false;
  fx.makeConversation(app, id, [{ input: 100_000, output: 0 }]);
  // 같은 5분 칸 안에서 수정 시각을 1초 옮긴다. 다시 켠 뒤의 확인은 캐시 서명의 수정 시각·크기만 견준다 (#385).
  utimesSync(conv(id), fixedAt + 1, fixedAt + 1);
  slow = true;
  const opens = ledgerTest.opens();
  let ticks = 0;
  let out;
  let b;
  do {
    b = past();
    out = collectAgyLedger({ budget: b });
    ticks++;
    if (ledgerTest.book(conv(id))?.checkedAt == null) assert.equal(blocksFold(b), true, `갱신 ${ticks}: 바뀐 기록을 읽기 전인데 접을 수 있다`);
  } while ((blocksFold(b) || out.unsettled) && ticks < 3 * N);
  assert.equal(ledgerTest.opens() - opens, 1, '바뀐 기록 하나만 연다');
  assert.equal(total(out), (N * (N + 1)) / 2 + N + 100_000);

  // 읽은 서명도 캐시에 남아, 다시 켜면 그 기록도 열지 않는다.
  flushCache();
  ledgerTest.reset();
  const o2 = ledgerTest.opens();
  b = screen();
  out = collectAgyLedger({ budget: b });
  assert.equal(ledgerTest.opens() - o2, 0);
  assert.equal(out.unsettled, 0);
  assert.equal(total(out), (N * (N + 1)) / 2 + N + 100_000);
});

test('꺼져 있는 동안 -wal 없이 다시 쓰인 옛 기록은 목록 캐시의 수정 시각이 7일 밖이어도 다시 stat 해 찾고, 그전에는 접지 않는다 (#362)', { skip: noSqlite }, () => {
  const before = total(warm());
  const id = olds.at(-1);
  slow = false;
  fx.makeConversation(app, id, [{ input: 5000, output: 0 }]);
  pin(id);
  slow = true;
  let ticks = 0;
  let out;
  let b;
  do {
    b = past();
    out = collectAgyLedger({ budget: b });
    ticks++;
    if (!out.paths.includes(conv(id))) assert.equal(blocksFold(b), true, `갱신 ${ticks}: 다시 쓰인 옛 기록을 찾기 전인데 접을 수 있다`);
  } while ((blocksFold(b) || out.unsettled) && ticks < 3 * N);
  assert.ok(out.paths.includes(conv(id)));
  assert.equal(total(out), before + 1 + 1 + 5000);
  // 다음 테스트를 위해 다시 7일 밖으로 둔다.
  utimesSync(conv(id), oldAt, oldAt);
});

test('--line: 캐시가 있고 기록이 그대로면, stat 이 느려 시간 상한 안에 모두 확인하지 못해도 캐시 값으로 답한다 (#362)', { skip: noSqlite }, async () => {
  warm();
  // 앱 기록 하나의 서명 확인에 15ms: 150개를 모두 확인하면 2초가 넘어 상한(1.5초)을 넘는다.
  statMs = 15;
  const opens = ledgerTest.opens();
  const t0 = Date.now();
  const v = await collectLine({ capMs: CAP_MS });
  const ms = Date.now() - t0;
  statMs = 0;
  assert.notEqual(v, null, '집계 중이라 값을 내지 못했다');
  assert.ok(settledCount() < N, '모두 확인하지는 못했다');
  assert.ok(ms < CAP_MS + 1500, `${ms}ms`);
  assert.equal(ledgerTest.opens() - opens, 0);
});
