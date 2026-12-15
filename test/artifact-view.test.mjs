// 아티팩트 원본을 터미널에서 보기 (#307).
// 원본 찾기 순서(로컬 파일 → 기록의 마지막 Write 본문 → 원본 없음), 심볼릭 링크·폴더·큰 파일, Write 뒤 Edit·edits 경고,
// html 을 글로 바꾸기(script·style 제거, 표, 목록, 엔티티, data URI 크기, 제어 문자, 깨진 html), 키 이동(v·Enter·Esc), 좁은 폭을 본다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadArtifactSource, readLocal, SOURCE_MAX } from '../src/sources/artifact-source.mjs';
import { htmlToBlocks, mdToBlocks, renderBlocks, artifactScreen, fmtBytes, tokens } from '../src/ui/artifact-view.mjs';
import { onKey, fixFocus, KEY } from '../src/keys.mjs';
import { render } from '../src/ui.mjs';
import { helpContext, keysLine } from '../src/help.mjs';
import { width } from '../src/text.mjs';
import { segsWidth } from '../src/ui/draw.mjs';

const dir = mkdtempSync(join(tmpdir(), 'aitop-307-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '').replace(/\x1b\]8;;[^\x1b]*\x1b\\/g, '');
const ts = (m) => new Date(Date.parse('2026-11-20T03:00:00Z') + m * 60_000).toISOString();
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

// 기록 줄: 도구 호출과 결과.
const call = (id, name, input, m) => ({ type: 'assistant', timestamp: ts(m), message: { id: `m-${id}`, model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, r, m) => ({ type: 'user', timestamp: ts(m), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: r });
const publish = (id, path, seq, m, input = {}) => [call(id, 'Artifact', { file_path: path, ...input }, m), result(id, { url: 'https://claude.ai/artifact/abc307', title: '보고서', artifact_id: 'art-307', path, seq, version: `1-${seq}` }, m + 1)];
const write = (id, path, content, m, type = 'create') => [call(id, 'Write', { file_path: path, content }, m), result(id, { type, filePath: path, content, structuredPatch: [] }, m + 1)];
const edit = (id, path, m) => [call(id, 'Edit', { file_path: path, old_string: 'a', new_string: 'b' }, m), result(id, { filePath: path, oldString: 'a', newString: 'b', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }] }, m + 1)];

const ART = { id: 'art-307', title: '보고서', url: 'https://claude.ai/artifact/abc307', from: 1, to: 2, at: Date.now(), audience: 'owner', edits: false };

function logFile(name, rows) {
  const p = join(dir, name);
  writeFileSync(p, jsonl(rows));
  return p;
}

test('출처 순서: 로컬 파일이 있으면 그것을 읽는다', () => {
  const html = join(dir, 'local.html');
  writeFileSync(html, '<h1>로컬 본문</h1>');
  const log = logFile('a.jsonl', [...write('w1', html, '<h1>기록 본문</h1>', 1), ...publish('p1', html, 1, 3)]);
  const d = loadArtifactSource({ logs: [log] }, ART);
  assert.equal(d.kind, 'local');
  assert.equal(d.path, html);
  assert.match(d.text, /로컬 본문/);
  assert.equal(d.changed, false);
});

test('출처 순서: 로컬 파일이 지워졌으면 같은 세션 기록에서 게시 전 마지막 Write 본문 (서브에이전트 기록 포함)', () => {
  const html = join(dir, 'gone.html');
  const main = logFile('b.jsonl', [...write('w1', html, '<p>첫 본문</p>', 1), ...publish('p1', html, 1, 3)]);
  const sub = logFile('b-sub.jsonl', [...write('w2', html, '<p>마지막 본문</p>', 2, 'update')]);
  const d = loadArtifactSource({ logs: [main, sub] }, ART);
  assert.equal(d.kind, 'record');
  assert.match(d.text, /마지막 본문/);
  assert.equal(d.changed, false);
});

test('출처 순서: 파일도 Write 본문도 없으면 원본 없음', () => {
  const html = join(dir, 'nothing.html');
  const log = logFile('c.jsonl', publish('p1', html, 1, 1));
  const d = loadArtifactSource({ logs: [log] }, ART);
  assert.equal(d.kind, 'none');
  assert.equal(d.path, html);
  // 기록 자체가 없거나 다른 아티팩트만 있으면 경로도 모른다.
  assert.equal(loadArtifactSource({ logs: [join(dir, 'no-such.jsonl')] }, ART).kind, 'none');
  assert.equal(loadArtifactSource({ logs: [log] }, { ...ART, id: 'other' }).path, null);
});

test('Write 뒤에 같은 경로의 Edit 이나 Artifact edits 가 있었으면 게시본과 다를 수 있다고 알린다', () => {
  const html = join(dir, 'edited.html');
  const viaEdit = logFile('d1.jsonl', [...write('w1', html, '<p>x</p>', 1), ...edit('e1', html, 3), ...publish('p1', html, 1, 5)]);
  assert.equal(loadArtifactSource({ logs: [viaEdit] }, ART).changed, true);
  const viaEdits = logFile('d2.jsonl', [...write('w1', html, '<p>x</p>', 1), ...publish('p1', html, 1, 3), ...publish('p2', html, 2, 5, { action: 'publish', edits: [{ old_str: 'x', new_str: 'y' }] })]);
  const d = loadArtifactSource({ logs: [viaEdits] }, ART);
  assert.equal(d.kind, 'record');
  assert.equal(d.changed, true);
  // Edit 이 Write 보다 앞이면 경고하지 않는다.
  const before = logFile('d3.jsonl', [...edit('e1', html, 1), ...write('w1', html, '<p>x</p>', 3), ...publish('p1', html, 1, 5)]);
  assert.equal(loadArtifactSource({ logs: [before] }, ART).changed, false);
});

test('로컬 파일: 심볼릭 링크와 폴더는 읽지 않고 기록 본문으로 넘어간다', { skip: process.platform === 'win32' && 'Windows 는 심볼릭 링크 권한이 없을 수 있다' }, () => {
  const target = join(dir, 'secret.txt');
  writeFileSync(target, 'SECRET-TARGET-307');
  const link = join(dir, 'link.html');
  symlinkSync(target, link);
  assert.equal(readLocal(link), null);
  const log = logFile('e.jsonl', [...write('w1', link, '<p>기록에서 온 본문</p>', 1), ...publish('p1', link, 1, 3)]);
  const d = loadArtifactSource({ logs: [log] }, ART);
  assert.equal(d.kind, 'record');
  assert.doesNotMatch(d.text, /SECRET-TARGET/);
});

test('로컬 파일: 폴더·상대 경로는 읽지 않는다', () => {
  const folder = join(dir, 'folder.html');
  mkdirSync(folder);
  assert.equal(readLocal(folder), null);
  assert.equal(readLocal('relative/page.html'), null);
  const log = logFile('f.jsonl', publish('p1', folder, 1, 1));
  assert.equal(loadArtifactSource({ logs: [log] }, ART).kind, 'none');
});

test('로컬 파일: 상한보다 크면 앞부분만 읽고 잘렸다고 표시한다', () => {
  const big = join(dir, 'big.html');
  writeFileSync(big, Buffer.alloc(SOURCE_MAX + 1000, 'a'));
  const r = readLocal(big);
  assert.equal(r.cut, true);
  assert.equal(r.text.length, SOURCE_MAX);
  const small = readLocal(big, 10);
  assert.equal(small.text, 'aaaaaaaaaa');
  const doc = { kind: 'local', path: big, text: '<p>x</p>', cut: true, changed: false };
  const out = artifactScreen(doc, ART, 100, 20, {}).map(strip).join('\n');
  assert.match(out, /앞 2\.0MB만/);
});

test('html → 글: script·style·template·주석은 버리고 제목·문단·목록·표·코드·인용을 남긴다', () => {
  const html = `<!doctype html><html><head><title>문서 제목</title><style>body{color:red}</style><script>alert("SCRIPT-307")</script></head>
  <body><!-- COMMENT-307 --><template><p>TEMPLATE-307</p></template>
  <h1>큰 제목</h1><p>첫 <b>문단</b> &amp; 엔티티 &lt;tag&gt; &#x41;&#66; &nbsp;끝</p>
  <ul><li>하나</li><li>둘<ol><li>안쪽</li></ol></li></ul>
  <table><tr><th>이름</th><th>값</th></tr><tr><td>가</td><td>1</td></tr><tr><td>나나나</td><td>22</td></tr></table>
  <pre><code>const a = 1;
  if (a) b();</code></pre>
  <blockquote><p>인용 글</p></blockquote>
  <p><a href="https://claude.ai/artifact/x1">클로드</a> <a href="https://example.com/page">바깥</a> <a href="javascript:alert(1)">나쁜</a></p>
  </body></html>`;
  const doc = htmlToBlocks(html);
  assert.equal(doc.title, '문서 제목');
  const lines = renderBlocks(doc.blocks, 60).map((l) => l.map((x) => x.t).join(''));
  const text = lines.join('\n');
  for (const bad of ['SCRIPT-307', 'COMMENT-307', 'TEMPLATE-307', 'color:red', 'javascript']) assert.ok(!text.includes(bad), bad);
  assert.match(text, /^# 큰 제목$/m);
  assert.match(text, /첫 문단 & 엔티티 <tag> AB +끝/);
  assert.match(text, /^• 하나$/m);
  assert.match(text, /^• 둘$/m);
  assert.match(text, /^ {2}1\. 안쪽$/m);
  // 표: 칸 너비를 맞추고 머리 아래 가로줄.
  assert.match(text, /^이름 {3}│ 값$/m);
  assert.match(text, /^─+$/m);
  assert.match(text, /^나나나 │ 22$/m);
  assert.match(text, /│ const a = 1;/);
  assert.match(text, /│ 인용 글/);
  // claude.ai 링크는 글만(그리는 곳이 OSC 8 로 감싼다), 그 밖의 https 는 주소를 붙이고, https 가 아니면 글만.
  assert.match(text, /클로드 바깥 <https:\/\/example\.com\/page> 나쁜/);
  const claude = doc.blocks.flatMap((b) => b.runs ?? []).find((r) => r.t === '클로드');
  assert.equal(claude.link, 'https://claude.ai/artifact/x1');
  assert.ok(!doc.blocks.flatMap((b) => b.runs ?? []).some((r) => r.link && !r.link.startsWith('https://claude.ai/')));
});

test('html → 글: data URI 이미지는 크기만, 제어 문자·ESC 주입은 지운다', () => {
  const b64 = Buffer.alloc(120 * 1024, 1).toString('base64');
  const html = `<p>그림 <img src="data:image/png;base64,${b64}"> 끝</p><p>나쁜\x1b[31m빨강\x1b]8;;https://evil\x07 &#27;[2J &#x9b;1m 글</p><p><img src="https://x.test/a.png" alt="설명"></p>`;
  const lines = renderBlocks(htmlToBlocks(html).blocks, 80).map((l) => l.map((x) => x.t).join(''));
  const text = lines.join('\n');
  assert.match(text, /그림 \[이미지 120KB\] 끝/);
  assert.ok(!text.includes(b64.slice(0, 40)));
  assert.ok(!/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text), '제어 문자가 남지 않는다');
  assert.match(text, /\[이미지: 설명\]/);
  assert.equal(fmtBytes(1536), '1.5KB');
});

test('html → 글: 닫히지 않은 태그·깨진 html 도 멈추지 않고 글을 남긴다', () => {
  for (const html of ['<p>열린 문단<b>굵게', '<table><tr><td>칸', '<script>끝없는 스크립트', '<pre>코드', '<!-- 끝없는 주석', '< 3 > 2 <a href="x', '<ul><li>a<li>b</ul></li></ol>']) {
    const doc = htmlToBlocks(html);
    const lines = renderBlocks(doc.blocks, 40);
    assert.ok(Array.isArray(lines));
  }
  const text = renderBlocks(htmlToBlocks('<p>열린 문단<b>굵게').blocks, 40).map((l) => l.map((x) => x.t).join('')).join('\n');
  assert.match(text, /열린 문단굵게/);
  assert.equal(renderBlocks(htmlToBlocks('<script>끝없는 스크립트').blocks, 40).length, 0);
  assert.match(renderBlocks(htmlToBlocks('< 3 > 2').blocks, 40)[0].map((x) => x.t).join(''), /< 3 > 2/);
});

test('md → 글: 제목·목록·코드 블록·표', () => {
  const doc = mdToBlocks('# 제목\n\n문단 **굵게** `code`\n\n- 하나\n  - 안쪽\n\n```\nx = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
  const text = renderBlocks(doc.blocks, 60).map((l) => l.map((x) => x.t).join('')).join('\n');
  assert.equal(doc.title, '제목');
  assert.match(text, /^# 제목$/m);
  assert.match(text, /문단 굵게 code/);
  assert.match(text, /^• 하나$/m);
  assert.match(text, /^ {2}• 안쪽$/m);
  assert.match(text, /│ x = 1/);
  assert.match(text, /^a │ b$/m);
});

// ── 키와 화면 ──
const HTML = `<h1>제목 하나</h1>${Array.from({ length: 80 }, (_, i) => `<p>문단 ${i + 1} 한글과 English 가 섞인 긴 글입니다 ${'가나다 '.repeat(6)}</p>`).join('')}`;
const arts = [ART, { ...ART, id: 'art-2', title: '두 번째', from: 1, to: 1 }];
const session = (extra = {}) => ({ tool: 'claude', id: 's1', name: 'demo', cwd: '/work/demo', status: 'busy', live: true, phase: { kind: 'think' }, updatedAt: Date.now(), tokens: { total: 10 }, context: {}, members: [], events: [], files: [], artifacts: arts, logs: [], ...extra });
const mkView = (s = session(), extra = {}) => ({ data: { sessions: [s], usage: null, errors: [], at: Date.now() }, selectedId: s.id, showDetail: true, frame: 0, focus: null, ...extra });

test('키: v 로 아티팩트 목록, ↑↓ 로 고르고 Enter 로 원본, Esc 로 한 단계씩 돌아온다', () => {
  const view = mkView();
  const opened = [];
  const act = { loadArtifact: (s, a) => (opened.push(a.id), { kind: 'local', path: '/tmp/x.html', text: HTML, cut: false, changed: false }), quit() {}, move() {}, refresh() {} };
  onKey(view, 'v', act);
  assert.equal(view.focus, 'artifacts');
  assert.equal(view.artifactId, 'art-307');
  assert.equal(helpContext(view), 'artifacts');
  onKey(view, KEY.down, act);
  assert.equal(view.artifactId, 'art-2');
  onKey(view, KEY.up, act);
  onKey(view, KEY.enter, act);
  assert.deepEqual(opened, ['art-307'], '원본은 Enter 때만 찾는다');
  assert.equal(view.focus, 'artifact');
  // 원본 화면은 모달: 세션 이동·정렬 키는 먹지 않는다.
  onKey(view, 's', act);
  assert.equal(view.sort, undefined);
  onKey(view, KEY.pageDown, act);
  assert.ok(view.artScroll > 0);
  onKey(view, KEY.home, act);
  assert.equal(view.artScroll, 0);
  onKey(view, KEY.end, act);
  render(view, 100, 30);
  assert.ok(Number.isFinite(view.artScroll) && view.artScroll > 0, '끝은 그릴 때 본문 길이에 맞춘다');
  onKey(view, ']', act);
  assert.equal(view.artifactId, 'art-2');
  assert.deepEqual(opened, ['art-307', 'art-2']);
  onKey(view, KEY.esc, act);
  assert.equal(view.focus, 'artifacts');
  assert.equal(view.artDoc, null);
  // 목록에서 Esc 는 한 단계 밖인 상세로, 한 번 더 누르면 표로 (#374).
  onKey(view, KEY.esc, act);
  assert.deepEqual([view.focus, view.section], ['detail', 'artifacts']);
  onKey(view, KEY.esc, act);
  assert.equal(view.focus, null);
  // 아티팩트가 없는 세션에서는 v 가 아무것도 하지 않는다.
  const empty = mkView(session({ artifacts: [] }));
  onKey(empty, 'v', act);
  assert.equal(empty.focus, null);
});

test('목록 초점: 고른 줄에 ▸, 가로줄 끝 v 안내는 목록 밖에서만, 갱신 뒤 사라진 아티팩트는 첫 것으로', () => {
  const view = mkView();
  let out = render(view, 120, 34).map(strip).join('\n');
  assert.match(out, /── 아티팩트 2 ─+ v ─/);
  assert.match(out, /v\s+아티팩트/);
  onKey(view, 'v', {});
  onKey(view, KEY.down, {});
  out = render(view, 120, 34).map(strip).join('\n');
  assert.match(out, /▸두 번째/);
  assert.doesNotMatch(out, /── 아티팩트 2 ─+ v ─/);
  assert.match(out, /⏎\s+원본 보기/);
  view.data.sessions[0].artifacts = [ART];
  fixFocus(view);
  assert.equal(view.artifactId, 'art-307');
  // 아티팩트가 모두 없어지면 한 단계 위인 상세로 (#374).
  view.data.sessions[0].artifacts = [];
  fixFocus(view);
  assert.equal(view.focus, 'detail');
});

test('원본 화면: 머리에 제목 · 버전 · 출처 · 경고, 좁은 폭·한글 폭에서도 줄이 넘치지 않는다', () => {
  for (const [W, H] of [[120, 30], [80, 24], [60, 20], [40, 16]]) {
    const view = mkView(session(), { focus: 'artifact', artifactId: 'art-307', artDoc: { kind: 'record', path: '/tmp/aitop/보고서.html', text: HTML, cut: false, changed: true }, artScroll: 0 });
    const lines = render(view, W, H);
    assert.equal(lines.length, H);
    for (const l of lines) assert.equal(width(strip(l)), W, `${W}열`);
    const out = lines.map(strip).join('\n');
    assert.match(out, /보고서/);
    assert.match(out, /기록 본문/);
    assert.match(out, /게시본과 다를 수 있음/);
    assert.match(out, /# 제목 하나/);
    if (W >= 80) assert.match(out, /보고서 · v2 · 기록 본문 · ! 게시본과 다를 수 있음/);
    assert.match(out, /Esc\s+목록으로/);
  }
  const none = mkView(session(), { focus: 'artifact', artifactId: 'art-307', artDoc: { kind: 'none', path: null, text: '', cut: false, changed: false } });
  assert.match(render(none, 80, 20).map(strip).join('\n'), /원본 없음 \(임시 파일이 지워졌고/);
});

test('원본 화면: NO_COLOR 와 같은 평문에서도 글이 그대로 읽히고, 링크는 claude.ai 만 OSC 8', async () => {
  const { _setLinks } = await import('../src/ui/theme.mjs');
  const prev = _setLinks(true);
  try {
    const html = '<p><a href="https://claude.ai/artifact/x1">클로드</a> <a href="https://example.com/">바깥</a></p>';
    const view = mkView(session(), { focus: 'artifact', artifactId: 'art-307', artDoc: { kind: 'local', path: '/tmp/a.html', text: html, cut: false, changed: false } });
    const raw = render(view, 100, 20).join('\n');
    const links = [...raw.matchAll(/\x1b\]8;;([^\x1b]*)\x1b\\/g)].map((m) => m[1]).filter(Boolean);
    assert.deepEqual(links, ['https://claude.ai/artifact/x1']);
  } finally {
    _setLinks(prev);
  }
});

test('도움말·키 줄에 새 화면과 키가 있다', () => {
  assert.match(keysLine('detail'), /v 아티팩트/);
  assert.match(keysLine('artifacts'), /Enter 원본 보기/);
  assert.match(keysLine('artifact'), /Home\/End 처음·끝/);
  assert.match(keysLine('artifact', 'en'), /Home\/End top\/bottom/);
  assert.ok(segsWidth([{ t: keysLine('artifact') }]) > 0);
});

// 길이 n 과 8n 의 입력을 번갈아 3번씩 재고 각각 가장 짧은 한 번 부르기당 시간의 비율을 본다 (#429).
// 벽시계 절대값(예전 1초)은 시험 여러 벌이 함께 도는 부하에서 흔들렸다. 벽시계 비율도 부하 중에는 긴 쪽이 더 자주 밀려나
// 27~34 까지 튀어서, 비율은 이 프로세스의 CPU 시간(process.cpuUsage)으로 잰다. 다른 프로세스에 밀린 시간은 들지 않는다.
// Windows 의 CPU 시간은 약 15.6ms 단위라 표본이 작으면 크게 어긋난다 (15ms 표본에서 비율 27 이 나왔다).
// 그래서 입력마다 되풀이 횟수를 따로 맞춰 작은 입력·큰 입력 모두 한 표본이 SAMPLE_MS 안팎이 되게 한다.
// 길이에 비례하면 약 8~11, 제곱이면 50~66 이라 그 사이 32 를 기준으로 둔다. 너무 느린 경우는 한 번 부르기당 10초 상한으로 따로 잡는다.
const GROW = 8;
const RATIO_MAX = 32;
const CAP_MS = 10_000;
const SAMPLE_MS = 200;
const cpuMs = (c) => (c.user + c.system) / 1000;
function growth(fn, small, big, label, rounds = 3) {
  // input 을 k 번 부른 CPU 시간. 벽시계로 한 번 부르기당 상한을 본다.
  const sample = (input, k) => {
    const started = performance.now();
    const cpu0 = process.cpuUsage();
    for (let i = 0; i < k; i++) fn(input);
    const cpu = cpuMs(process.cpuUsage(cpu0));
    const per = (performance.now() - started) / k;
    assert.ok(per < CAP_MS, `${label} ${input.length}자 한 번에 ${per.toFixed(0)}ms (상한 ${CAP_MS}ms)`);
    return cpu;
  };
  // 표본이 SAMPLE_MS / 4 를 넘을 때까지 k 를 두 배로 늘리고 (몸풀기를 겸한다), 그 값으로 SAMPLE_MS 에 맞는 k 를 정한다.
  const reps = (input) => {
    for (let k = 1; ; k *= 2) {
      const cpu = sample(input, k);
      if (cpu >= SAMPLE_MS / 4 || k >= 65_536) return Math.max(k, Math.ceil((k * SAMPLE_MS) / Math.max(cpu, 1)));
    }
  };
  const ks = [reps(small), reps(big)];
  const best = [Infinity, Infinity];
  for (let round = 0; round < rounds; round++) {
    for (const [i, input] of [small, big].entries()) best[i] = Math.min(best[i], sample(input, ks[i]) / ks[i]);
  }
  return { ratio: best[1] / Math.max(best[0], 0.001), small: best[0], big: best[1], ks: ks.join('·') };
}

test('html → 글: 닫히지 않은 <b 가 많은 2MB 입력도 길이에 비례해 끝난다 (따옴표 안의 > 는 태그 끝이 아니다)', () => {
  const N = 256 * 1024;
  const fill = (p, len) => p.repeat(Math.ceil(len / p.length));
  // 닫힌 따옴표 쌍이 많은 것, 따옴표가 섞인 것, 닫히지 않은 따옴표, 열린 태그. 각각 끝에 '>' 가 없는 것과 끝에만 있는 것.
  const make = [
    ...['<a "x" ', `<a '" `, '<a "', 'x<b '].flatMap((p) => [(len) => fill(p, len), (len) => fill(p, len) + '>']),
    (len) => fill('<!x', len),
    (len) => fill('<title>', len),
    (len) => fill('a<', len),
  ];
  // 이 측정 방법이 제곱 시간을 잡는지 먼저 확인한다: 일부러 제곱인 함수는 비율 기준을 넘어야 한다.
  const quad = (s) => {
    const m = s.length >> 7;
    let x = 0;
    for (let i = 0; i < m; i++) for (let j = i; j < m; j++) x = (x + s.charCodeAt(j)) | 0;
    return x;
  };
  const q = growth(quad, 'x'.repeat(N), 'x'.repeat(GROW * N), '제곱 함수');
  assert.ok(q.ratio > RATIO_MAX, `제곱 함수 비율 ${q.ratio.toFixed(1)} (${q.small.toFixed(1)}ms → ${q.big.toFixed(1)}ms, ${q.ks}번씩) 가 ${RATIO_MAX} 를 넘어야 한다`);
  for (const mk of make) {
    const small = mk(N);
    const r = growth(htmlToBlocks, small, mk(GROW * N), small.slice(0, 4));
    assert.ok(r.ratio < RATIO_MAX, `${small.slice(0, 4)}… ${N}자 ${r.small.toFixed(1)}ms → ${GROW}배 ${r.big.toFixed(1)}ms (CPU, ${r.ks}번씩), 비율 ${r.ratio.toFixed(1)} (기준 ${RATIO_MAX})`);
  }
  const text = renderBlocks(htmlToBlocks('<p title="a>b">글</p><p>x <b 열린 태그 <i "끝').blocks, 40).map((l) => l.map((x) => x.t).join('')).join('\n');
  assert.match(text, /^글$/m);
  assert.match(text, /x <b 열린 태그/);
});

test('html → 글: 실패한 따옴표 걸음을 기억해도 태그를 나누는 결과는 예전 정규식과 같다 (무작위 짧은 입력)', () => {
  const OLD = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|(<)/g;
  // 예전 정규식으로 나눈 조각. 이어진 글 조각은 하나로 묶는다 (tokens 와 같은 모양).
  const old = (s) => {
    const out = [];
    for (const m of s.matchAll(OLD)) {
      const text = m[4] ?? m[5];
      if (text != null && out.length && out.at(-1)[3] != null) out.at(-1)[3] += text;
      else out.push(text != null ? [undefined, undefined, undefined, text] : [m[1], m[2], m[3]]);
    }
    return out;
  };
  const parts = ['<a', '<b ', ' ', '"', "'", '>', 'x', '<', '</a'];
  let seed = 307;
  const rnd = (k) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % k);
  for (let k = 0; k < 3000; k++) {
    const s = Array.from({ length: 1 + rnd(24) }, () => parts[rnd(parts.length)]).join('');
    assert.deepEqual([...tokens(s)], old(s), JSON.stringify(s));
  }
});

test('html → 글: 소문자로 바꾸면 길이가 바뀌는 글자(İ) 뒤에서도 제목 위치가 맞다', () => {
  assert.equal(htmlToBlocks(`${'İ'.repeat(40)}<html><head><TITLE>제목 307</TITLE ></head><p>본문</p>`).title, '제목 307');
  assert.equal(htmlToBlocks('<title>닫힘 없음').title, null);
});
