// 실행 중 테마 바꾸기 키 t (#389). 같은 프로세스에서 바꾼 화면이 새로 시작한 화면과 같은지는 color-screen.test.mjs 가 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { onKey } from '../src/keys.mjs';
import { footer } from '../src/ui/chrome.mjs';
import { t } from '../src/i18n.mjs';

const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '');
const sess = { id: 's1', status: 'idle', live: true, tool: 'claude', project: 'demo', cwd: '/w/demo', phase: { kind: 'idle' }, members: [], files: [{ path: '/w/demo/a.mjs', edits: [] }], artifacts: [{ id: 'a1', title: '보고서' }] };
const actWith = (calls) => ({ quit() {}, refresh() {}, move() {}, next() {}, keepVisible() {}, cycleTheme: () => calls.push('t') });

test('t 는 표·상세·목록·본문(diff·원본) 어디서나 act.cycleTheme 을 부른다 (#389)', () => {
  for (const focus of [null, 'detail', 'files', 'artifacts', 'diff', 'artifact']) {
    const calls = [];
    const view = { data: { sessions: [sess] }, selectedId: 's1', focus, filePath: '/w/demo/a.mjs', artifactId: 'a1', filter: '', tab: 'all' };
    onKey(view, 't', actWith(calls));
    assert.deepEqual(calls, ['t'], `focus=${focus}`);
    assert.equal(view.focus, focus, `focus=${focus}: 화면 깊이는 그대로`);
  }
});

test('도움말 모달과 검색 입력 중에는 t 를 테마 키로 받지 않는다 (#389)', () => {
  const calls = [];
  const help = { data: { sessions: [sess] }, help: true, focus: null, filter: '' };
  onKey(help, 't', actWith(calls));
  assert.equal(help.help, true);
  const searching = { data: { sessions: [sess] }, searching: true, focus: null, filter: '' };
  onKey(searching, 't', actWith(calls));
  assert.equal(searching.filter, 't', '검색어로 들어간다');
  assert.deepEqual(calls, []);
});

// 색약 여부와 NO_COLOR 는 import 때 정해지므로 자식 프로세스에서 돌린다.
function cycle(env) {
  const code = `const th = await import(${JSON.stringify(new URL('../src/ui/theme.mjs', import.meta.url).href)});
const out = [th.paletteName(th.THEME, th.COLOR_BLIND)];
for (let i = 0; i < 3; i++) {
  const r = th.cycleTheme();
  const name = th.paletteName(th.THEME, th.COLOR_BLIND);
  if (th.PALETTE !== th.PALETTES[name]) out.push('palette mismatch');
  out.push(r === null ? null : name);
}
console.log(JSON.stringify(out));`;
  const keep = ['PATH', 'SYSTEMROOT', 'SystemRoot'];
  const base = Object.fromEntries(keep.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]]));
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...base, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('t 순환: dark → light → contrast → dark, 색약 모드면 dark-cb → light-cb → contrast → dark-cb (#389)', () => {
  assert.deepEqual(cycle({ AITOP_THEME: 'dark', AITOP_COLOR_BLIND: '0' }), ['dark', 'light', 'contrast', 'dark']);
  assert.deepEqual(cycle({ AITOP_THEME: 'light', AITOP_COLOR_BLIND: '0' }), ['light', 'contrast', 'dark', 'light']);
  assert.deepEqual(cycle({ AITOP_THEME: 'dark', AITOP_COLOR_BLIND: '1' }), ['dark-cb', 'light-cb', 'contrast', 'dark-cb']);
  assert.deepEqual(cycle({ AITOP_THEME: 'contrast', AITOP_COLOR_BLIND: '1' }), ['contrast', 'dark-cb', 'light-cb', 'contrast']);
});

test('NO_COLOR 면 cycleTheme 은 아무것도 바꾸지 않고 null 이다 (#389)', () => {
  assert.deepEqual(cycle({ AITOP_THEME: 'dark', AITOP_COLOR_BLIND: '0', NO_COLOR: '1' }), ['dark', null, null, null]);
});

test('테마 토스트는 diff 화면 키 줄에도 보이고, 테마 칩은 view.theme 이 있을 때만 (#389)', () => {
  const now = Date.now();
  const base = { data: { sessions: [sess] }, selectedId: 's1', filter: '', showDetail: true };
  const diff = strip(footer({ ...base, focus: 'diff', toast: { key: 'foot.themeSet', vars: { v: 'light' }, until: now + 5000 } }, 140, 1, sess));
  assert.ok(diff.includes(t('foot.themeSet', { v: 'light' })), diff);
  const off = strip(footer({ ...base, focus: 'artifact', toast: { key: 'foot.themeNoColor', until: now + 5000 } }, 140, 1, sess));
  assert.ok(off.includes(t('foot.themeNoColor')), off);
  // 세션이 없는 표에서도 토스트가 보인다.
  const empty = strip(footer({ data: { sessions: [] }, filter: '', toast: { key: 'foot.themeSet', vars: { v: 'dark' }, until: now + 5000 } }, 140, 1, null));
  assert.ok(empty.includes(t('foot.themeSet', { v: 'dark' })), empty);
  const chip = t('foot.theme', { v: 'light' });
  assert.match(strip(footer({ ...base, theme: 'light' }, 260, 1, sess)), new RegExp(`\\[?t\\]? +${chip}`));
  assert.ok(!strip(footer(base, 260, 1, sess)).includes(chip), '--once·스냅숏(view.theme 없음)에는 없다');
});
