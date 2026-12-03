// 기호 스냅숏(test/glyph-meaning.test.mjs)용 고정 화면. NO_COLOR 는 import 때 굳으므로 자식 프로세스로 돌린다.
// 환경 변수 NO_COLOR, AITOP_AMBIGUOUS 를 그대로 따르고, 화면 글을 JSON 한 덩어리로 낸다.
process.env.TZ = 'UTC';
const { setLang } = await import('../src/i18n.mjs');
const { render } = await import('../src/ui.mjs');
const { setNow, gauge } = await import('../src/ui/draw.mjs');
const { summaryLines } = await import('../src/ui/detail.mjs');

setLang('ko');
const at = Date.parse('2026-10-30T05:00:00Z');
// 그릴 때 시계를 다시 읽으므로 지금 시각을 고정한다.
Date.now = () => at;
setNow(at);
const strip = (x) => x.replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
const text = (segs) => segs.map((x) => x.t).join('').trimEnd();

// 모든 상태 + 컨텍스트 59/60/84/85/100% + 고정 + 비용 상위 + 팀원 실행 중(경과 시간).
const sess = (id, status, kind, used, cost, extra = {}) => ({
  tool: 'claude', id, name: id, cwd: `/w/${id.startsWith('w') ? 'web' : 'app'}`, project: id.startsWith('w') ? 'web' : 'app', model: 'claude-opus-5-5',
  status, live: status !== 'ended', phase: { kind }, startedAt: at - 3_600_000, updatedAt: at - 60_000, lastActivityAt: at - 60_000,
  tokens: { total: 1000 }, cost, context: { used, window: 1000 }, members: [], events: [], ...extra,
});
const member = { id: 'm', name: 'Explore', task: '코드 찾기', model: 'claude-haiku-5-5', status: 'busy', started: true, phase: { kind: 'think' }, tokens: 1200, cost: 0.01, startedAt: at - 192_000, lastActivityAt: at - 10_000 };
const sessions = [
  sess('wait', 'waiting', 'waiting', 590, 1),
  sess('unseen', 'idle', 'unseen', 600, 2, { unseen: true }),
  sess('busy', 'busy', 'tool', 840, 30, { phase: { kind: 'tool', args: { what: 'Bash' } }, members: [member] }),
  sess('idle', 'idle', 'idle', 850, 3),
  sess('stop', 'idle', 'stopped', 1000, 40, { phase: { kind: 'stopped', msg: 'stopApi' } }),
  sess('live', 'live', 'idle', 100, 0.5, { tool: 'gemini' }),
  sess('old', 'ended', 'ended', 50, 0.1),
];
const view = (extra = {}) => ({ data: { sessions, usage: null, errors: [], at }, selectedId: 'idle', showDetail: false, frame: 0, pins: ['idle'], ...extra });

// 표 배치(열 폭·순서·키 줄)가 바뀌어도 기호가 같으면 같은 결과가 나오도록 기호 자리만 뽑는다.
const lines = render(view(), 140, 16).map(strip);
const names = sessions.map((x) => x.name);
const rowOf = (name) => lines.find((l) => new RegExp(`\\s(\\S )?${name}\\s`).test(l) && /^.\S /.test(l));
const rows = Object.fromEntries(names.map((name) => {
  const l = rowOf(name) ?? '';
  return [name, {
    status: l[1],
    pin: l.match(new RegExp(`(\\S) ${name}\\s`))?.[1] ?? null,
    hot: l.match(/(\S)\$\d/)?.[1] ?? null,
    ctx: l.match(/\s(\S*\d+%)/)?.[1] ?? null,
  }];
}));
const out = {
  // 헤더 상태 수 자리: 기호 · 수 · 이름.
  header: [...lines[0].matchAll(/(\S+) (\d+(?:\.\d+k)?) (응답 대기|멈춤|작업 중|확인 전|지시 대기|tok)/g)].map((m) => m.slice(1).join(' ')),
  rows,
  // 상태 칸(행의 앞 두 칸) 밖에 ! 나 ~ 가 선 세션 행. 비어 있어야 한다.
  stray: names.map(rowOf).filter((l) => l && /[!~]/.test(l.slice(2))),
  elapsed: lines.map((l) => l.match(/(\S)\d+m\d+s/)?.[0]).filter(Boolean),
  group: render(view({ group: 'project' }), 140, 20).map(strip).filter((l) => /^ {2}\S /.test(l)).map((l) => l.trim().split(' ')[0]),
  gauge: Object.fromEntries([0, 590, 600, 840, 850, 1000].map((u) => [u, text(gauge(u, 1000, 10))])),
  ctx: text(summaryLines({ ...sessions[4], context: { used: 920, window: 1000 } }, 120, 0, {})[1]).match(/ctx \S+/)?.[0],
};
console.log(JSON.stringify(out));
