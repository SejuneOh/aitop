// 앱 기록의 재확인 간격을 쓰는 흔적의 나이로 늘리고, 쓰는 흔적이 없는 기록은 본 파일 stat 하나로 확인하는지 본다 (#385).
// 가짜 시계(mock.timers 의 Date)로 시간을 옮기고, 앱 폴더 경로에 대한 node:fs 호출을 센다 (agy-app-lag.test.mjs 와 같은 방법).
// 가짜 기록에는 단계(호출 시각)를 넣어, 수정 시각이 바뀌어도 호출 시각이 그대로라 나눠 읽은 장부와 한 번에 읽은 장부를 그대로 견준다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync, utimesSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { loadSqlite } from '../src/sqlite.mjs';
import * as fx from './agy-fixture.mjs';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'aitop-agy-ttl-')));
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

let counting = false;
const calls = [];
for (const name of ['openSync', 'readFileSync', 'readdirSync', 'statSync', 'existsSync', 'lstatSync']) {
  const orig = fs[name];
  fs[name] = function (p, ...rest) {
    const s = String(p?.href ?? p);
    if (counting && (s === app || s.startsWith(app + sep))) calls.push({ name, path: s });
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

const { collectAgyLedger, _test: ledgerTest } = await import('../src/sources/agy-ledger.mjs');
const { createBudget } = await import('../src/tail.mjs');
const { flushCache } = await import('../src/cache.mjs');

after(() => rmSync(base, { recursive: true, force: true }));

const noSqlite = !loadSqlite() && 'agy 기록을 immutable 로 열 수 없는 Node (22.15 미만)';
const conv = (id) => join(app, 'conversations', `${id}.db`);
// 수정 시각은 초 단위로 넣는다. utimesSync 에 소수 초를 주면 ns 로 바꾸며 반올림되어, statSync().mtimeMs 가 넣은 값과
// 1μs 쯤 달라질 수 있다 (1796094936342.999 를 넣고 .998 을 읽음). 그러면 "수정 시각을 그대로 되돌린" 시험이 실제로는 수정 시각을
// 바꾼 것이 되어 흔들렸다. 초 단위 값은 정확히 되돌아온다.
const setAt = (id, ms) => {
  const sec = Math.floor(ms / 1000);
  utimesSync(conv(id), sec, sec);
};

// 호출 하나를 더한다: 단계 하나(만든 시각 at)와 그 단계를 가리키는 사용량 줄.
function addCall(id, input, at) {
  fx.makeSteps(app, id, [fx.prompt('p', at)]);
  const db = new (loadSqlite().DatabaseSync)(conv(id));
  const step = db.prepare('select max(idx) n from steps').get().n;
  db.close();
  fx.makeConversation(app, id, [{ input, output: 1, step }]);
}

// 쓰는 흔적의 나이가 다른 기록들: 방금(2분 안), 30분 전(1시간 안), 5시간 전(24시간 안), 3일 전(그 밖), 7일 밖.
const now0 = Date.now();
const ages = { hot: 30_000, warm: 30 * 60_000, day: 5 * 3600_000 };
const colds = Array.from({ length: 10 }, (_, i) => `cold-${i}`);
const OLD = 'old-0';
const all = [...Object.keys(ages), ...colds];
if (loadSqlite()) {
  for (const [id, age] of Object.entries(ages)) {
    addCall(id, 10, now0 - age - 1000);
    setAt(id, now0 - age);
  }
  colds.forEach((id, i) => {
    addCall(id, 100 + i, now0 - 3 * 86400_000 - 1000);
    setAt(id, now0 - 3 * 86400_000);
  });
  addCall(OLD, 5, now0 - 8 * 86400_000 - 1000);
  setAt(OLD, now0 - 8 * 86400_000);
  fx.makeSummaries(cli, []);
  fx.makeSummaries(app, []);
}

const isDb = (x, id) => x.path === conv(id);
const statsOf = (c, id) => c.filter((x) => x.name === 'statSync' && isDb(x, id)).length;
const opensOf = (c, id) => c.filter((x) => x.name === 'openSync' && isDb(x, id)).length;
const total = (out) => out.days.flatMap((d) => Object.values(d)).reduce((a, x) => a + (x.tokens ?? 0), 0);
// 시간 한도가 남은 갱신. 가짜 시계는 갱신 중에 가지 않아 한도가 끝나지 않는다 (한도 없는 갱신과 달리 기록 나이의 TTL 을 쓴다).
const roomy = () => createBudget(24 * 1024 * 1024, 60_000);
// 시간 한도가 이미 끝난 갱신.
const past = () => ({ ...createBudget(24 * 1024 * 1024, 0), deadline: Date.now() - 60_000 });

// 캐시 없이 모두 읽고, 확인 시각을 지금으로 맞춘다 (처음 확인의 흩기를 없애 결정적으로 본다).
function fresh() {
  rmSync(process.env.XDG_CACHE_HOME, { recursive: true, force: true });
  ledgerTest.reset();
  const out = collectAgyLedger({ budget: createBudget() });
  for (const id of all) ledgerTest.book(conv(id)).checkedAt = Date.now();
  return out;
}
const checkedAt = (id) => ledgerTest.book(conv(id)).checkedAt;
const clock = (t) => t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

test('앱 기록의 재확인 간격은 쓰는 흔적의 나이로 늘어난다 (2분 안 10초, 1시간 안 60초, 24시간 안 5분, 그 밖 10분)', { skip: noSqlite }, (t) => {
  clock(t);
  fresh();
  const t0 = Date.now();
  const step = (ms) => {
    t.mock.timers.tick(ms);
    collectAgyLedger({ budget: roomy() });
  };
  step(11_000);
  assert.equal(checkedAt('hot'), t0 + 11_000, '2분 안: 10초');
  for (const id of ['warm', 'day', colds[0]]) assert.equal(checkedAt(id), t0, `${id}: 아직`);
  step(50_000);
  assert.equal(checkedAt('warm'), t0 + 61_000, '1시간 안: 60초');
  for (const id of ['day', colds[0]]) assert.equal(checkedAt(id), t0, `${id}: 아직`);
  step(240_000);
  assert.equal(checkedAt('day'), t0 + 301_000, '24시간 안: 5분');
  assert.equal(checkedAt(colds[0]), t0, '그 밖: 아직');
  step(300_000);
  for (const id of colds) assert.equal(checkedAt(id), t0 + 601_000, `${id}: 10분`);
});

test('조용한 갱신에서 쓰는 흔적이 없는 기록은 본 파일 stat 하나로 확인하고 열지 않는다', { skip: noSqlite }, (t) => {
  clock(t);
  const want = total(fresh());
  t.mock.timers.tick(601_000);
  const before = ledgerTest.counts();
  const opens = ledgerTest.opens();
  const { value: out, calls: c } = count(() => collectAgyLedger({ budget: roomy() }));
  for (const id of all) {
    assert.equal(statsOf(c, id), 1, `${id}: stat 하나`);
    assert.equal(opensOf(c, id), 0, `${id}: 변경 카운터를 읽으려고 열지 않는다`);
    assert.equal(checkedAt(id), Date.now(), `${id}: 확인을 마쳤다`);
  }
  assert.equal(c.filter((x) => x.name === 'statSync' && x.path.endsWith('-wal')).length, 0, '-wal 도 stat 하지 않는다');
  assert.equal(ledgerTest.opens() - opens, 0);
  assert.equal(ledgerTest.counts().quick - before.quick, all.length);
  assert.equal(total(out), want);
});

test('-wal 이 생긴 기록은 다음 갱신에 변경 카운터까지 보는 전체 확인을 한다', { skip: noSqlite }, (t) => {
  clock(t);
  fresh();
  const id = colds[0];
  const wal = `${conv(id)}-wal`;
  writeFileSync(wal, '');
  t.after(() => rmSync(wal, { force: true }));
  t.mock.timers.tick(11_000);
  ledgerTest.relist();
  const { calls: c } = count(() => collectAgyLedger({ budget: roomy() }));
  // 서명이 바뀌어(-wal 이 더해짐) 다시 읽고, 읽은 뒤 본 파일 서명을 한 번 더 본다.
  assert.ok(opensOf(c, id) >= 1, '변경 카운터를 읽었다');
  assert.ok(c.some((x) => x.name === 'statSync' && x.path === wal), '-wal 을 stat 했다');
  assert.equal(checkedAt(id), Date.now());
  for (const other of colds.slice(1)) assert.equal(statsOf(c, other), 0, `${other}: 쓰는 흔적이 없어 아직`);
});

test('-wal 을 합치며 본 파일만 바뀐 쓰기(수정 시각 그대로)도 10초 안에 반영한다', { skip: noSqlite }, (t) => {
  clock(t);
  const want = total(fresh());
  const id = colds[1];
  const wal = `${conv(id)}-wal`;
  const mtime = statSync(conv(id)).mtimeMs;
  writeFileSync(wal, '');
  t.after(() => rmSync(wal, { force: true }));
  t.mock.timers.tick(11_000);
  ledgerTest.relist();
  collectAgyLedger({ budget: roomy() });
  // 합치기: -wal 이 사라지고 본 파일에 호출이 더해진다. 가장 나쁜 경우로 수정 시각을 그대로 둔다.
  rmSync(wal);
  addCall(id, 777, Date.now() - 1000);
  setAt(id, mtime);
  t.mock.timers.tick(11_000);
  // 목록을 다시 만들어 -wal 이 없는 것을 본다. 수정 시각은 3일 전이지만 -wal 을 본 지 2분이 안 되어 10초 간격이다.
  ledgerTest.relist();
  const { value: out, calls: c } = count(() => collectAgyLedger({ budget: roomy() }));
  assert.ok(opensOf(c, id) >= 1, '지난 서명에 -wal 이 있었으면 싼 확인을 하지 않는다');
  assert.equal(total(out), want + 777 + 1);
});

test('쓰는 중(-wal 이 있음)이면 수정 시각·크기가 그대로이고 변경 카운터만 바뀐 쓰기도 잡는다', { skip: noSqlite }, (t) => {
  clock(t);
  const want = total(fresh());
  const id = colds[2];
  const wal = `${conv(id)}-wal`;
  writeFileSync(wal, '');
  t.after(() => rmSync(wal, { force: true }));
  // -wal 의 수정 시각도 초 단위로 넣어 정확히 되돌린다 (setAt 과 같은 까닭).
  const walSec = Math.floor(Date.now() / 1000) - 5;
  utimesSync(wal, walSec, walSec);
  t.mock.timers.tick(11_000);
  ledgerTest.relist();
  collectAgyLedger({ budget: roomy() });
  const st = statSync(conv(id));
  const w = statSync(wal);
  rmSync(wal);
  addCall(id, 555, Date.now() - 1000);
  setAt(id, st.mtimeMs);
  writeFileSync(wal, '');
  utimesSync(wal, walSec, walSec);
  assert.equal(statSync(conv(id)).size, st.size, '크기가 그대로인 쓰기');
  assert.equal(statSync(conv(id)).mtimeMs, st.mtimeMs);
  assert.equal(statSync(wal).mtimeMs, w.mtimeMs);
  t.mock.timers.tick(11_000);
  const out = collectAgyLedger({ budget: roomy() });
  assert.equal(total(out), want + 555 + 1);
});

test('다시 켠 뒤 한도 없는 첫 호출은 바뀌지 않은 기록을 열지 않고 목록의 stat 하나로 확인하며, 바뀐 기록만 다시 읽는다', { skip: noSqlite }, (t) => {
  clock(t);
  const want = total(fresh());
  flushCache();
  addCall('warm', 333, Date.now() - 1000);
  setAt('warm', Date.now() - ages.warm + 1000);
  ledgerTest.reset();
  const opens = ledgerTest.opens();
  const { value: out, calls: c } = count(() => collectAgyLedger({ budget: createBudget() }));
  assert.equal(ledgerTest.opens() - opens, 1, '바뀐 기록 하나만 연다');
  for (const id of all) {
    // 바뀐 기록은 서명을 볼 때와 읽은 뒤에 변경 카운터를 읽는다.
    assert.equal(opensOf(c, id), id === 'warm' ? 2 : 0, `${id}: 변경 카운터 읽기`);
    // 바뀐 기록은 읽은 뒤 본 파일 서명을 한 번 더 본다.
    assert.equal(statsOf(c, id), id === 'warm' ? 2 : 1, `${id}: 목록의 stat 하나`);
  }
  assert.equal(total(out), want + 333 + 1);

  // 시간 한도가 끝난 갱신으로 다시 켜면 다 확인할 때까지 확인 전(unverified)이라 월별 보관함에 접지 않는다 (#362).
  flushCache();
  ledgerTest.reset();
  const b = past();
  const o2 = ledgerTest.opens();
  const r = collectAgyLedger({ budget: b });
  assert.equal(b.unverified, true);
  assert.equal(b.exhausted, false);
  assert.equal(total(r), want + 333 + 1);
  assert.equal(ledgerTest.opens() - o2, 0);
});

test('시간 한도가 끝난 갱신은 쓰는 중인 기록을 먼저 보고, 남는 몫을 기한이 가장 오래 지난 기록으로 채워 4개만 본다', { skip: noSqlite }, (t) => {
  clock(t);
  fresh();
  const t0 = Date.now();
  t.mock.timers.tick(601_000);
  const wal = `${conv('hot')}-wal`;
  writeFileSync(wal, '');
  t.after(() => rmSync(wal, { force: true }));
  ledgerTest.relist();
  const b = past();
  const { calls: c } = count(() => collectAgyLedger({ budget: b }));
  // 기한을 넘긴 정도: warm 541초(60초 간격), day 301초(5분), cold 1초(10분). 같으면 경로 순서.
  const want = ['hot', 'warm', 'day', colds[0]];
  for (const id of all) assert.equal(checkedAt(id) !== t0, want.includes(id), `${id}`);
  for (const id of colds.slice(1)) assert.equal(statsOf(c, id), 0, `${id}: 이번 몫 밖`);
  assert.equal(b.exhausted, false, '다 읽은 기록의 확인이 밀린 것은 읽기 한도 바닥이 아니다');
});

test('갱신마다 시간 한도가 이미 끝나 있어도 기한 지난 차가운 기록은 10분 남짓 안에 다시 확인한다', { skip: noSqlite }, (t) => {
  clock(t);
  fresh();
  const t0 = Date.now();
  while (Date.now() - t0 < 660_000) {
    t.mock.timers.tick(10_000);
    collectAgyLedger({ budget: past() });
  }
  for (const id of all) assert.ok(checkedAt(id) > t0, `${id}: 다시 확인했다`);
  for (const id of colds) assert.ok(checkedAt(id) >= t0 + 600_000, `${id}: 10분 간격보다 일찍 보지는 않는다`);
});

test('7일 밖의 옛 기록은 이번 실행에서 다시 stat 했으면 10분이 지나기 전에는 다시 보지 않는다', { skip: noSqlite }, (t) => {
  clock(t);
  fresh();
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(31_000);
    const { value: out, calls: c } = count(() => collectAgyLedger({ budget: roomy() }));
    assert.equal(statsOf(c, OLD), 0, `갱신 ${i + 1}`);
    assert.ok(!out.paths.includes(conv(OLD)));
  }
  t.mock.timers.tick(601_000);
  const { calls: c } = count(() => collectAgyLedger({ budget: roomy() }));
  assert.equal(statsOf(c, OLD), 1, '10분이 지나면 다시 본다');
});

test('끝까지 읽을 때 수정 시각이 2초 안이던 서명은 다시 켠 뒤에도 싼 확인으로 끝내지 않는다 (캐시에 본 때를 남긴다)', { skip: noSqlite }, (t) => {
  clock(t);
  const id = 'fresh-0';
  t.after(() => rmSync(conv(id), { force: true }));
  addCall(id, 7, Date.now() - 2000);
  setAt(id, Date.now());
  fresh();
  flushCache();
  ledgerTest.reset();
  t.mock.timers.tick(60_000);
  const { calls: c } = count(() => collectAgyLedger({ budget: createBudget() }));
  assert.ok(opensOf(c, id) >= 1, '같은 시각 안의 쓰기를 놓치지 않게 변경 카운터를 본다');
  for (const x of colds) assert.equal(opensOf(c, x), 0, `${x}: 싼 확인`);
});

test('한도 있는 갱신을 이어 가며 쌓은 합계(days·slots)는 한도 없이 처음부터 읽은 결과와 같다', { skip: noSqlite }, (t) => {
  clock(t);
  const before = total(fresh());
  let out;
  for (let i = 0; i < 80; i++) {
    t.mock.timers.tick(10_000);
    // 몇 갱신마다 기록이 바뀐다: 방금 쓴 기록, -wal 을 두고 쓰는 기록, 오래 조용하다 다시 쓰인 기록.
    if (i === 3) {
      addCall('hot', 1000, Date.now() - 500);
      setAt('hot', Date.now());
    }
    if (i === 8) writeFileSync(`${conv('day')}-wal`, '');
    if (i === 9) addCall('day', 2000, Date.now() - 500);
    if (i === 20) {
      rmSync(`${conv('day')}-wal`);
      addCall('day', 3000, Date.now() - 500);
    }
    if (i === 30) {
      addCall(colds[3], 4000, Date.now() - 500);
      setAt(colds[3], Date.now());
    }
    out = collectAgyLedger({ budget: i % 3 ? past() : roomy() });
  }
  rmSync(process.env.XDG_CACHE_HOME, { recursive: true, force: true });
  ledgerTest.reset();
  const whole = collectAgyLedger({ budget: createBudget() });
  assert.deepEqual(out.paths, whole.paths);
  assert.deepEqual(out.days, whole.days);
  assert.deepEqual(out.slots, whole.slots);
  assert.equal(total(out), before + 1000 + 2000 + 3000 + 4000 + 4);
});
