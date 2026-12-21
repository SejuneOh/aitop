#!/usr/bin/env node
// --statusline (#332): Claude Code 상태줄이 응답마다 부르는 경로다. 설정·i18n·화면 모듈을 불러오기 전에 갈라 빨리 끝낸다.
// `--` 앞에는 --statusline 만 둔다 (다른 옵션은 statusline.mjs 가 사용법 오류로 알린다).
const rawArgs = process.argv.slice(2);
const slAt = rawArgs.indexOf('--statusline');
const dashAt = rawArgs.indexOf('--');
if (slAt >= 0 && (dashAt < 0 || slAt < dashAt)) {
  const { statusline } = await import('../src/statusline.mjs');
  process.stdout.on('error', () => process.exit(0));
  process.exit(await statusline(rawArgs.filter((_, i) => i !== slAt)));
}

const { readFileSync } = await import('node:fs');
const { COLOR_VALUES, configJson, configPath, configText, parseRemote, readConfigFile, resolveConfig, THEME_VALUES } = await import('../src/config.mjs');
const { langOption, pickLang, setLang, t } = await import('../src/i18n.mjs');
const { notifyOptions } = await import('../src/notify.mjs');
const { mask, setAmbiguous, stripControl } = await import('../src/text.mjs');
// 인자 해석과 모르는 옵션 알림은 cli/args.mjs, 옵션 목록은 cli/options.mjs 표 한 곳에 있다 (#386).
const { parseCli, unknownMessage } = await import('../src/cli/args.mjs');
const { pickMode } = await import('../src/cli/mode.mjs');
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// 언어는 다른 옵션의 오류 문구보다 먼저 정한다: --lang > AITOP_LANG > 설정 파일 lang > LC_ALL > LC_MESSAGES > LANG.
// 설정 파일의 문제 문구는 읽을 때 만들어지므로(처음엔 한국어) 언어가 한국어가 아니면 한 번 더 읽는다.
const langOpt = langOption(process.argv.slice(2));
const cfgPath = configPath();
let cfgFile = readConfigFile(cfgPath);
if (setLang(pickLang({ flag: langOpt.value, file: cfgFile.values.lang })) !== 'ko') cfgFile = readConfigFile(cfgPath);
if (langOpt.error) {
  process.stderr.write(`aitop: ${t(...langOpt.error)}\n`);
  process.exit(2);
}

// 나머지 옵션은 언어를 정한 뒤 해석한다 (notify·report 가 오류 문구를 t() 로 만든다).
const cliArgs = langOpt.rest;
const parsed = parseCli(cliArgs);
if (parsed.error) {
  process.stderr.write(`aitop: ${parsed.error}\n`);
  process.exit(2);
}
const { cli, budget, line, report, remote: remoteOpt, theme, color, args, helpAll, flag, notifyFlag, onWaitingFlag } = parsed;

// 옵션 > 환경 변수 > 설정 파일 > 기본값. 잘못된 --theme·--color 값은 아래에서 모르는 옵션으로 알린다.
const config = resolveConfig({ flags: { theme: THEME_VALUES.includes(theme) ? theme : undefined, color: COLOR_VALUES.includes(color) ? color : undefined, colorBlind: flag('color-blind'), bell: flag('bell'), showRequests: flag('show-requests'), all: flag('all'), debug: flag('debug'), skipFocused: flag('skip-focused'), notify: notifyFlag, onWaiting: onWaitingFlag, budgetDay: budget.value, lang: langOpt.value, remotes: remoteOpt.value }, file: cfgFile });
const opt = Object.fromEntries(Object.entries(config.values).map(([k, v]) => [k, v.value]));
// 색 깊이 (#456): none 은 NO_COLOR 와 같다. 24비트·256·16 은 AITOP_COLOR 로 화면 모듈(ui/theme.mjs)에 넘기고, auto(null)면 지워 자동 감지로 간다.
if (opt.color === 'none') process.env.NO_COLOR = '1';
else if (opt.color) process.env.AITOP_COLOR = opt.color;
else delete process.env.AITOP_COLOR;
// 사용자가 준 NO_COLOR(--color none 포함). 아래에서 파이프 출력이면 NO_COLOR 를 켜므로 그 전에 읽어 둔다 (tmux 의 #() 는 TTY 가 아니다).
const userNoColor = Boolean(process.env.NO_COLOR);
// 설정 가격(#457)은 캐시·장부를 읽기 전에 정한다. 가격 지문(PRICE_TAG)이 바뀌어 캐시 폴더와 월별 보관함이 설정 가격으로 다시 계산된다.
if (opt.prices) (await import('../src/pricing.mjs')).setCustomPrices(opt.prices);
// 알림은 설정 파일 값(onWaiting 은 권한 검사를 통과한 것만)을 깔고 명령줄 옵션이 덮는다.
const fromFile = (k) => (config.values[k].source === 'file' ? config.values[k].value : undefined);
const alerts = notifyOptions(cliArgs, { notify: fromFile('notify'), onWaiting: fromFile('onWaiting') });
// 화면 모듈과 표식 모듈은 불러올 때 테마·아이콘을 고르므로 그 전에 넘긴다.
// auto(값 null)면 지운다: --theme auto 가 물려받은 AITOP_THEME 를 덮고 COLORFGBG 자동 판별로 가게 한다.
if (opt.theme) process.env.AITOP_THEME = opt.theme;
else delete process.env.AITOP_THEME;
process.env.AITOP_COLOR_BLIND = opt.colorBlind ? '1' : '0';
if (config.values.icons.source === 'file') process.env.AITOP_ICONS = opt.icons;
// 폭이 모호한 기호를 2칸으로 셀지는 글자 폭 계산(text.mjs)이 쓴다. 화면 모듈은 그릴 때마다 이 값을 본다.
setAmbiguous(opt.ambiguous);
// 읽을 Claude·Codex 기록 폴더 목록. 기록을 읽는 모듈을 불러오기 전에 정한다 (#212).
const { setDataDirs } = await import('../src/sources/dirs.mjs');
// agyApp 은 정하지 않았으면(기본값) 넘기지 않아 AITOP_AGY_HOME 격리 규칙(antigravity.mjs findAgyRoots)을 그대로 따른다.
// cowork(#304)도 같다: 기본값이면 넘기지 않고 findCoworkRoots 가 AITOP_COWORK_HOME 과 저절로 찾기를 따른다.
const chosen = (k) => (config.values[k].source === 'default' ? undefined : opt[k]);
setDataDirs({ claude: opt.claudeDirs, codex: opt.codexHomes, agyApp: chosen('agyApp'), cowork: chosen('cowork') });
const { BRAND, userVarsSeq } = await import('../src/brand.mjs');
const { helpText } = await import('../src/help.mjs');
const { debug, initLog, logPath } = await import('../src/log.mjs');

// 실시간 화면에 들어간 뒤에는 restore 가 터미널을 되돌리고 훅을 끝낸다. 그 전에는 할 일이 없다.
let restore = () => {};
process.on('unhandledRejection', (reason) => {
  debug('aitop', 'unhandledRejection', reason);
  try {
    restore();
  } catch {}
  const why = reason instanceof Error ? reason.message : String(reason);
  process.stderr.write(`aitop: ${t('cli.unhandled', { why: stripControl(mask(why)).slice(0, 200) })}\n`);
  process.exit(1);
});

// --help 문구는 i18n.mjs 의 hsum.*(요약)와 hall.*(--help all) 블록을 help.mjs 의 helpText 가 이어 붙인다.
const HELP = () => helpText({ all: helpAll, logo: BRAND.logo, logPath: logPath(), configPath: config.path });

// 값이 빠진 --theme·--color, 잘못된 값, 모르는 옵션은 여기서 알리고 2 로 끝낸다.
const bad = unknownMessage({ args, theme, color });
if (bad) {
  process.stderr.write(bad);
  process.exit(2);
}
// 어느 길로 갈지는 cli/mode.mjs 가 고른다. 화면 모듈은 고른 길 안에서만 불러온다.
const mode = pickMode({ args, line, report, tty: Boolean(process.stdout.isTTY) });
if (mode === 'help') {
  console.log(HELP());
  process.exit(0);
}
if (mode === 'version') {
  console.log(VERSION);
  process.exit(0);
}
if (mode === 'printConfig') {
  console.log(args.has('--json') ? JSON.stringify(configJson(config), null, 2) : configText(config));
  process.exit(0);
}

// 디버그 로그는 켰을 때만 파일을 만든다. --help·--version·--print-config 처럼 바로 끝나는 경우에는 만들지 않는다.
const log = initLog({ enabled: opt.debug, version: VERSION });
if (opt.debug && !log.on) process.stderr.write(`aitop: ${t('cli.logOff', { path: log.path })}\n`);

// --line, --report sessions·trace·daily·monthly 는 cli/oneshot.mjs 가 내고 끝낸다 (#386).
if (['line', 'sessions', 'trace', 'report'].includes(mode)) {
  const oneshot = await import('../src/cli/oneshot.mjs');
  if (mode === 'line') await oneshot.runLine({ line, opt, userNoColor });
  if (mode === 'sessions') await oneshot.runSessions({ args, report, VERSION });
  if (mode === 'trace') await oneshot.runTrace({ args, report, VERSION });
  if (mode === 'report') await oneshot.runReport({ args, report, VERSION });
}

// 파이프나 파일로 받을 때는 색 코드를 넣지 않는다. 화면 모듈이 불러올 때 NO_COLOR 를 읽으므로 그 전에 정한다.
const forced = process.env.FORCE_COLOR != null && !['', '0', 'false'].includes(process.env.FORCE_COLOR);
if (!process.stdout.isTTY && !forced && !process.env.NO_COLOR) process.env.NO_COLOR = '1';

// 받는 쪽(| head 등)이 먼저 닫으면 조용히 끝낸다.
process.stdout.on('error', (err) => process.exit(err.code === 'EPIPE' ? 0 : 1));
// 다 쓴 뒤에 끝낸다 (파이프로 넘길 때 64KB 넘는 출력이 잘리지 않게).
const printAndExit = async (text) => {
  await new Promise((resolve) => process.stdout.write(text + '\n', resolve));
  process.exit(0);
};

// 알림은 실시간 화면에서만 동작한다.
if ((cli.notify || cli.onWaiting) && (args.has('--once') || args.has('--json') || args.has('--doctor') || !process.stdout.isTTY)) {
  process.stderr.write(`aitop: ${t('cli.notifyLiveOnly')}\n`);
}

const { checkTools, colorCheck, doctorText, toolsJson } = await import('../src/doctor.mjs');
if (mode === 'doctor') {
  // 진단은 한 번 돌고 끝나므로 Windows 의 첫 PowerShell CIM 호출을 더 오래 기다린다 (procs.mjs WIN_DOCTOR_TIMEOUT_MS).
  const { setFirstScanTimeout, WIN_DOCTOR_TIMEOUT_MS } = await import('../src/procs.mjs');
  setFirstScanTimeout(WIN_DOCTOR_TIMEOUT_MS);
  const { limitsCheck } = await import('../src/limits.mjs');
  const result = { ...checkTools(), color: colorCheck({ noColor: userNoColor }), config: configJson(config), log: { on: log.on, path: log.path }, remotes: (opt.remotes ?? []).map((n) => parseRemote(n)?.name).filter(Boolean), limits: limitsCheck() };
  await printAndExit(args.has('--json') ? JSON.stringify({ version: VERSION, ...result, tools: toolsJson(result.tools) }, null, 2) : doctorText(result, VERSION));
}

// 설정 파일의 onWaiting 을 받지 않았으면 실행할 때도 알린다 (--doctor·--print-config 에는 problems 로 보인다).
if (cfgFile.onWaitingIgnored && !cli.onWaiting) process.stderr.write(`aitop: ${cfgFile.onWaitingIgnored}\n`);

const { collect } = await import('../src/collect.mjs');
const { render, pipeLines, filterSessions, animating } = await import('../src/ui.mjs');
const { NO_COLOR, THEME, cycleTheme } = await import('../src/ui/theme.mjs');
const { arrange } = await import('../src/order.mjs');
const { frameTimer } = await import('../src/frames.mjs');
const { flushCache } = await import('../src/cache.mjs');
const { toJson } = await import('../src/json.mjs');
const { createSummaryWriter, summarize, writeSummary } = await import('../src/summary.mjs');
const { createAttention, updateAttention, markSeen, markUnseen, nextAttention, windowTitle, createWaitWatch, takeNewlyWaiting, attentionCounts, createEventWatch, takeEvents } = await import('../src/attention.mjs');
const { applyNotifyToggle, createNotifier, createNotifyToggle, fireKind, notifyExplicitOff, notifyHintDue } = await import('../src/notify.mjs');
const { onKey, fixFocus } = await import('../src/keys.mjs');
const { admit, createLoading, latchReady } = await import('../src/loading.mjs');
const { osc52, resumeCmd } = await import('../src/resume.mjs');
const { whereAction, focusAction, keepAlerts } = await import('../src/where.mjs');
const { firstRunDue, markFirstRun } = await import('../src/hints.mjs');
const { finishProf, noteDraw, prof, profPath, recordTick, startProf, timed } = await import('../src/prof.mjs');
const { createProcStat, wantsResources } = await import('../src/procstat.mjs');
// 세션별 CPU·메모리 (#459). 실시간 화면은 그 값을 보이는 화면이 있을 때만(wantsResources), --json 은 수집 전후 두 표본으로 잰다.
const procStat = createProcStat();

// --remote (#308): 원격을 켰을 때만 remote.mjs 를 불러온다 (--report·--line 은 위에서 이미 끝났다).
// 폴러가 뒤에서 원격마다 aitop --json 을 부르고, refresh 가 그 마지막 결과를 로컬 세션 뒤에 붙인다.
let poller = null;
let mergeRemote = null;
if (opt.remotes?.length) {
  const remote = await import('../src/remote.mjs');
  poller = remote.createRemotePoller(remote.remoteTargets(opt.remotes));
  mergeRemote = remote.mergeRemote;
}

// 요청 전체 보기는 기본으로 꺼 둔다. 켜지 않으면 상세 패널에도 --json 에도 나가지 않는다.
const showRequests = opt.showRequests;
// settings: 도움말(?)에 보이는 지금 설정 값.
const settings = { budgetDay: opt.budgetDay, notify: Boolean(alerts.notify), events: alerts.events, onWaiting: Boolean(alerts.onWaiting), skipFocused: opt.skipFocused, debug: log.on, configPath: config.path };
const view = { showRequests, budgetDay: opt.budgetDay, hideIdleTools: opt.hideIdleTools, settings, data: null, selectedId: null, showDetail: 'auto', detailBy: { narrow: null, normal: null, wide: null }, showEnded: opt.all, frame: 0, filter: '', searching: false, help: false, period: false, focus: null, filePath: null, diffScroll: 0, tab: 'now', costMode: 'api', sort: 'default', group: 'none', pins: [] };
const once = mode === 'once';
// ready: 시작할 때 세션 기록을 다 읽었는지 (loading.mjs). 그 전에는 비용·컨텍스트 정렬과 ▲ 를 고정한다. 한 번에 다 읽는 --once·--json 은 처음부터 준비 완료다.
view.ready = once;
const loading = createLoading();
// 실시간 화면에서 한 번 갱신할 때 읽는 기록 양과 시간. 큰 기록은 여러 번에 나눠 읽어서 키 입력이 막히지 않게 한다.
// AITOP_TICK_BYTES: 테스트에서 캐시 없는 긴 로딩을 흉내 낼 때 쓴다.
const TICK_BUDGET = Number(process.env.AITOP_TICK_BYTES) > 0 ? Number(process.env.AITOP_TICK_BYTES) : 24 * 1024 * 1024;
const TICK_MS = 60;
// 덜 읽은 기록이 있으면 1초를 기다리지 않고 이만큼 쉰 뒤 이어 읽는다 (그 사이 키 입력과 그리기가 돈다).
const CATCH_UP_MS = 15;
// 처음 읽는 동안은 캐시를 자주 저장해, 도중에 끝내도 읽은 만큼은 남게 한다.
const LOADING_FLUSH_MS = 3000;
// 7일 장부 (#462): 실시간 화면은 갱신 안에서 읽지 않고, 갱신 사이 빈 때에 시간 한도(20ms)씩 나눠 읽는다 (ledger-run.mjs).
// 갱신은 마지막으로 계산된 값을 쓴다. 한 조각의 읽기 바이트 한도는 예전 갱신 안의 장부 몫(세션 한도의 1/3)과 같다.
const { createLedgerRunner } = await import('../src/ledger-run.mjs');
const ledgerRun = once ? null : createLedgerRunner({ bytes: TICK_BUDGET / 3, onError: (err) => debug('aitop', 'usage', err) });
const ledgerUsage = () => ledgerRun.usage;

const attention = createAttention();
let tools = null;
// --bell · --notify · --on-waiting: 실시간 화면에서만, 첫 갱신에서 이미 응답 대기인 세션은 알리지 않는다.
const bell = opt.bell;
const waitWatch = createWaitWatch();
// 실시간 화면에서는 알림이 꺼져 있어도 알리미를 둔다. a 키로 데스크톱 알림을 이번 실행에만 켤 수 있게 (#294).
const notifier = !once ? createNotifier(alerts) : null;
// 켜기 힌트는 설정 파일이나 --no-notify 로 직접 끄지 않았을 때만 띄운다.
// --notify 로 켰어도 알림 도구가 없으면 키 줄·도움말에 꺼짐으로 보인다 (알리미에 desk 가 없다).
const notifyToggle = createNotifyToggle({ on: alerts.notify, explicitOff: notifyExplicitOff(config.values.notify, alerts.notify), available: once || Boolean(notifier?.desk) });
settings.notify = notifyToggle.on;
if (!once) view.notify = notifyToggle.on;
// 테마 칩(#389)은 실시간 화면에서 색이 켜져 있을 때만 보인다.
if (!once && !NO_COLOR) view.theme = THEME;
// 끝남(done)·context 경고는 켠 경우에만 센다 (#204). 벨은 늘 응답 대기만 울린다.
const eventKinds = alerts.events.filter((k) => k !== 'waiting');
const eventWatch = notifier && eventKinds.length ? createEventWatch({ doneMs: opt.doneMinutes * 60_000 }) : null;

// throttle: 주기 갱신(tick)에서만 참이다. 로딩 중에는 loading.mjs 의 admit 이 허락할 때만 화면 데이터를 바꾼다.
// 알림(벨·--notify·--on-waiting)은 화면에 올리지 않은 갱신에서도 그대로 돈다. 돌려주는 값은 화면 데이터를 바꿨는지.
function refreshNow({ throttle = false } = {}) {
  const data = collect({ showEnded: view.showEnded, selectedId: view.selectedId, budgetBytes: once ? Infinity : TICK_BUDGET, budgetMs: once ? Infinity : TICK_MS, prof: prof.on, tabs: !once, ledger: ledgerRun ? ledgerUsage : null });
  if (ledgerRun?.error) data.errors.push(`usage: ${ledgerRun.error.message}`);
  if (prof.on) profRun.data = data;
  // 원격 결과를 붙인다. 새로 붙은 원격의 세션은 응답 대기 알림의 기준선으로만 넣는다 (remote.mjs mergeRemote).
  if (poller) timed('remote', () => mergeRemote(data, poller, waitWatch));
  if (!once && wantsResources(view)) sampleResources(data.sessions);
  // 준비 완료를 먼저 정해, 처음 고르는 세션도 이번 갱신의 정렬을 따르게 한다.
  if (!once) latchReady(loading, data.sessionsMore);
  if (!data.sessions.some((s) => s.id === view.selectedId)) {
    view.selectedId = arrange(data.sessions, { ...view, ready: once || loading.ready }).sessions[0]?.id ?? null;
    view.focus = null;
    view.tab = 'now';
  }
  updateAttention(attention, data.sessions, view.selectedId);
  // 화면 상태(확인 전 표시, 도구 점검 결과)는 수집 결과에 섞지 않고 view 에 따로 둔다. 그릴 때 덧씌운다 (#394, ui.mjs render).
  const unseen = new Set(attention.unseen);
  // 도구별 점검은 기록 폴더를 훑으므로 30초에 한 번만 한다.
  if (!tools || Date.now() - tools.at > 30_000) tools = { at: Date.now(), result: timed('tools', checkTools) };
  if (!once && (bell || notifier)) {
    const fresh = takeNewlyWaiting(waitWatch, data.sessions);
    if (fresh.length && bell) process.stdout.write('\x07');
    if (alerts.events.includes('waiting')) notifier?.fire(fresh);
  }
  if (!once && loading.ready) firstRunToast();
  // 알림이 꺼진 채로 응답 대기 세션이 처음 보이면 키 줄에 켜기 힌트를 한 번 띄운다 (기록을 다 읽은 뒤).
  // 도움말·검색 중에는 키 줄이 힌트를 그리지 않으므로 닫힐 때까지 미룬다. 첫 실행 토스트가 떠 있는 동안도 미룬다.
  if (!once && loading.ready && notifyHintDue(notifyToggle, data.sessions, { visible: !view.help && !view.period && !view.searching && !firstRunShowing() })) toast('foot.notifyHint', HINT_MS);
  if (eventWatch) {
    const evs = takeEvents(eventWatch, data.sessions, { ready: loading.ready });
    // 끝남은 보고 있는 Zellij pane 이면 데스크톱 알림만 뺀다 (#428). 훅은 그대로 돈다.
    for (const kind of eventKinds) fireKind(notifier, evs.filter((e) => e.kind === kind).map((e) => e.session), kind, { skipFocused: settings.skipFocused, keep: keepAlerts });
  }
  lastMore = data.more;
  if (!once) {
    const shown = admit(loading, data);
    if (throttle && !shown) return false;
    view.ready = loading.ready;
  }
  view.data = data;
  view.unseen = unseen;
  view.tools = tools.result;
  if (view.filter) keepSelectionVisible();
  fixFocus(view);
  return true;
}
let lastMore = false;

// 세션별 CPU·메모리 표본 한 번 (#459). 실패해도 화면 갱신은 막지 않는다.
function sampleResources(sessions) {
  try {
    timed('resources', () => {
      procStat.sample(sessions);
      procStat.attach(sessions);
    });
  } catch (err) {
    debug('aitop', 'resources', err);
  }
}

// AITOP_PROF (#372): 갱신 한 번의 시간을 잰다. 주기 갱신은 그리기까지 끝난 tick() 끝에서, 키가 부른 갱신은 바로 한 줄 쓴다.
const profRun = { start: 0, refreshMs: 0, shown: false, data: null };
// syncMs: 이 갱신이 루프를 막은 시간. 주기 갱신은 그리기까지 넣고, 키 갱신은 refresh 까지 (그리기는 다음 줄로 간다).
function refresh(o = {}) {
  if (!prof.on) return refreshNow(o);
  profRun.start = performance.now();
  profRun.data = null;
  const shown = refreshNow(o);
  profRun.refreshMs = performance.now() - profRun.start;
  profRun.shown = shown;
  if (!o.throttle) writeProf('key');
  return shown;
}
function writeProf(cause, syncMs = profRun.refreshMs) {
  if (!prof.on) return;
  const d = profRun.data;
  // 장부는 갱신 밖에서 읽으므로 (#462) 그 시간은 이 줄의 usage 에만 들고 syncMs 에는 들지 않는다 (막힘은 루프 지연 lag 에 보인다).
  // 읽은 바이트·남은 한도는 마지막 조각의 것이다.
  const budgets = ledgerRun?.budget ? { ...d?.prof?.budgets, usage: ledgerRun.budget } : d?.prof?.budgets;
  recordTick({ start: profRun.start, cause, ready: loading.ready, more: d?.more, shown: profRun.shown, sessions: d?.sessions.length ?? 0, syncMs, refreshMs: profRun.refreshMs, collectMs: d?.prof?.ms ?? 0, budgets });
}

// 키 줄 왼쪽에 잠깐 보이는 알림 (y 복사 결과, 알림 켜기 힌트). ms 가 지나면 지운다.
const TOAST_MS = 2000;
const HINT_MS = 10_000;
let toastTimer = null;
function toast(key, ms = TOAST_MS, vars) {
  view.toast = { key, until: Date.now() + ms, ...(vars ? { vars } : {}) };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    view.toast = null;
    draw();
  }, ms);
}

// 첫 실행 토스트 (#375): 캐시 루트의 hints.json 에 본 적 있음 표시가 없으면 실시간 화면에서 한 번, 화면을 막지 않는 한 줄로.
// 도움말·검색 중에는 키 줄이 토스트를 그리지 않으므로 닫힐 때까지 미룬다. 띄우는 순간 파일에 적는다.
let firstRun = null;
function firstRunToast() {
  if (firstRun === null) firstRun = firstRunDue() ? 'due' : 'done';
  if (firstRun !== 'due' || view.help || view.period || view.searching) return;
  firstRun = 'done';
  markFirstRun();
  toast('foot.firstRun', HINT_MS);
}
const firstRunShowing = () => view.toast?.key === 'foot.firstRun' && Date.now() < view.toast.until;

function select(id) {
  if (id !== view.selectedId) {
    // 목록·본문에 들어가 있었으면 새 세션의 상세(깊이 1)로, 상세에 있었으면 그대로 둔다 (#374).
    if (view.focus && view.focus !== 'detail') {
      view.focus = 'detail';
      view.artDoc = null;
    }
    view.tab = 'now';
  }
  view.selectedId = id;
  markSeen(attention, id);
}

if (once) {
  // --once·--json 은 모든 원격이 끝날 때(원격마다 최대 20초)까지 기다린 뒤 낸다.
  if (poller) await poller.pollAll();
  // --json 의 세션별 CPU·메모리 (#459): 수집 전에 CPU 시간을 받아 두고, 수집이 끝난 뒤 한 번 더 재 그 사이 평균을 낸다 (기다리지 않는다).
  const jsonOut = args.has('--json');
  if (jsonOut) procStat.prime();
  refresh();
  if (jsonOut) {
    await procStat.settle();
    procStat.sample(view.data.sessions, { force: true });
    await procStat.settle();
    procStat.attach(view.data.sessions);
  }
  flushCache();
  // --line 이 작업 중 수를 낼 수 있게 요약을 남긴다 (summary.mjs).
  // 원격 세션(#308)은 --line 이 다루지 않으므로 요약에 넣지 않는다.
  writeSummary(summarize(view.data.sessions.filter((s) => !s.host)));
  const size = (v) => (Number(v) > 0 ? Math.floor(Number(v)) : 0);
  const W = process.stdout.columns || size(process.env.COLUMNS) || 140;
  const H = process.stdout.rows || size(process.env.LINES) || 40;
  // 터미널이 아니면(파이프·파일) 높이 맞춤 빈 줄과 쓸 수 없는 키 안내를 빼고 내용만 낸다 (#292).
  const screen = () => (process.stdout.isTTY ? render(view, W, H) : pipeLines(render(view, W, H)));
  await printAndExit(args.has('--json') ? JSON.stringify(toJson(view.data, VERSION, { showRequests, budgetDay: opt.budgetDay, tools: view.tools, resources: procStat.method }), null, 2) : screen().join('\n'));
}

const out = process.stdout;
const stdin = process.stdin;
// 모니터 m (#441, #448): 실시간 화면에서만. 열려 있을 때만 PC CPU·RAM·네트워크를 재고, 시계를 위해 1초마다 다시 그린다. 닫혀 있으면 재지 않는다.
const { createSysStat } = await import('../src/sysstat.mjs');
const { createMonitorSampler, clockRedraw, monitorTimer } = await import('../src/monitor.mjs');
const sampler = createMonitorSampler({ stat: createSysStat() });
view.monitorKey = true;
if (process.platform === 'linux') {
  const { isWsl } = await import('../src/notify.mjs');
  view.wsl = isWsl();
}
const monTimer = monitorTimer({ onFrame: () => draw() });
// 메뉴 탭 (#489): 실시간 화면에서만 켠다 (--once·파이프 출력은 위에서 이미 끝나 탭 줄이 없다). 켤 때마다 세션 탭부터 (저장하지 않음).
// 설정 layout 은 쓰지 않는다 (--doctor 가 쓰지 않는 설정이라고 알린다).
const { screenOf } = await import('../src/ui/route.mjs');
const { createSelfStat, createSysHistory } = await import('../src/reshistory.mjs');
view.tabs = true;
view.menu = 'sessions';
// 리소스 탭의 PC 표본 이력(메모리에만, 상한 있는 링버퍼)과 aitop 자신. 리소스 탭이 보일 때만 잰다.
const sysHistory = createSysHistory();
const selfStat = createSelfStat();
let last = '';
let lastTitle = '';
// 스피너처럼 움직이는 표시가 있을 때만 120ms 마다 다시 그린다. 없으면 데이터 갱신·키 입력·창 크기 변경 때만 그린다.
const frames = frameTimer({
  ms: 120,
  animating: () => animating(view),
  onFrame: () => {
    view.frame++;
    draw();
  },
});

function draw() {
  frames.sync();
  // 모니터 위에 도움말(?)이 열려 있으면 시계 타이머를 멈추고, 닫히면 다시 켠다.
  monTimer.sync(clockRedraw(view));
  if (view.monitor) view.sys = sampler.view();
  // 리소스 탭이 보이면 다음 갱신부터 PC·세션별 리소스를 잰다 (보이지 않으면 재지 않는다). 패널 값은 마지막 표본.
  view.wantResources = screenOf(view) === 'section' && view.menu === 'resources';
  if (view.wantResources) view.res = { sys: sampler.view().latest, history: sysHistory.list(), self: selfStat.latest(), method: procStat.method, wsl: view.wsl };
  // 키 처리가 지금 배치(layout.mjs)를 알 수 있게 마지막으로 그린 화면 크기를 남긴다.
  view.rows = out.rows;
  view.cols = out.columns;
  // AITOP_PROF: 시간만 재고 그리는 글은 건드리지 않는다 (켜도 화면이 같다).
  const r0 = prof.on ? performance.now() : 0;
  const frame = render(view, out.columns, out.rows).join('\r\n');
  const renderMs = prof.on ? performance.now() - r0 : 0;
  const title = windowTitle(shownSessions(), BRAND.tab);
  if (title !== lastTitle) {
    lastTitle = title;
    out.write(`\x1b]0;${title}\x07`);
    // WezTerm 탭 제목에서 읽을 수 있게 같은 수를 user var 로도 내보낸다.
    if (BRAND.userVars) out.write(userVarsSeq(attentionCounts(shownSessions())));
  }
  if (frame === last) {
    if (prof.on) noteDraw(renderMs, 0, 0);
    return;
  }
  last = frame;
  const text = '\x1b[?2026h\x1b[H' + frame + '\x1b[?2026l';
  const w0 = prof.on ? performance.now() : 0;
  out.write(text);
  if (prof.on) noteDraw(renderMs, performance.now() - w0, text.length);
}

function enterScreen() {
  // 창 제목을 저장해 두었다가 끝낼 때 되돌린다 (지원하지 않는 터미널은 무시한다).
  out.write('\x1b[22;0t\x1b[?1049h\x1b[?25l\x1b[2J');
  lastTitle = '';
  stdin.setRawMode(true);
  stdin.resume();
  last = '';
}

function leaveScreen() {
  out.write('\x1b[0m\x1b[?25h\x1b[?1049l\x1b[23;0t' + (BRAND.userVars ? userVarsSeq(null) : ''));
  if (stdin.isTTY) stdin.setRawMode(false);
}

// AITOP_PROF 요약 한 줄. 대체 화면에서 나온 뒤에 쓴다 (안에서 쓰면 화면이 깨진다). 두 번째부터는 아무것도 쓰지 않는다.
function endProf() {
  try {
    const text = finishProf({ t, clean: stripControl });
    if (text) process.stderr.write(`aitop: ${text}\n`);
  } catch {}
}

restore = () => {
  poller?.stop();
  notifier?.killAll();
  leaveScreen();
  endProf();
  flushCache();
};

function quit() {
  ledgerRun?.stop();
  poller?.stop();
  notifier?.killAll();
  leaveScreen();
  endProf();
  flushCache();
  process.exit(0);
}

// AITOP_PROF=<파일> (#372): 실시간 화면에서만 켠다 (--once·--json·--line·--report·파이프 출력은 위에서 이미 끝나 조용히 무시된다).
// 앞의 ~ 는 홈 폴더로 풀고, 상대 경로는 실행한 폴더 기준이다. 폴더는 만들지 않는다. 열 수 없으면 한 줄 알리고 측정만 끈다.
if (process.env.AITOP_PROF) {
  const { isWsl } = await import('../src/notify.mjs');
  const path = profPath(process.env.AITOP_PROF);
  const meta = { version: VERSION, node: process.versions.node, platform: process.platform, wsl: process.platform === 'linux' && isWsl(), tickBytes: TICK_BUDGET, tickMs: TICK_MS };
  const res = startProf(path, meta);
  if (!res.ok) process.stderr.write(`aitop: ${res.error === 'ENOTFILE' ? t('cli.profNotFile', { path: stripControl(path) }) : t('cli.profOff', { path: stripControl(path), code: res.error })}\n`);
}

enterScreen();
draw();
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
process.on('SIGHUP', quit);
process.on('SIGQUIT', quit);
process.on('SIGCONT', () => {
  enterScreen();
  draw();
});
process.on('uncaughtException', (err) => {
  debug('aitop', 'uncaughtException', err);
  poller?.stop();
  notifier?.killAll();
  leaveScreen();
  endProf();
  try {
    flushCache();
  } catch {}
  console.error(err);
  process.exit(1);
});
out.on('resize', () => {
  last = '';
  // 다음 프레임에 배치가 바뀐다. 포커스가 있으면 새 배치에서도 지킨다 (#373).
  view.rows = out.rows;
  view.cols = out.columns;
  fixFocus(view);
  out.write('\x1b[2J');
  draw();
});

// 확인 전 표시를 덧씌운 세션 목록 (화면에 보이는 그대로). 창 제목과 이동 순서가 쓴다.
function shownSessions() {
  return markUnseen(view.data?.sessions ?? [], view.unseen);
}

// 화면에 그린 순서 그대로 (정렬·묶기 반영). ↑↓ 와 n 이 이 순서를 따른다.
const visible = () => arrange(filterSessions(shownSessions(), view.filter), view).sessions;

function move(delta) {
  const list = visible();
  if (!list.length) return;
  const i = Math.max(0, list.findIndex((s) => s.id === view.selectedId));
  goTo(list[Math.min(list.length - 1, Math.max(0, i + delta))]);
}

function goTo(next) {
  if (!next) return;
  select(next.id);
  // 아직 본문을 읽지 않은 종료 세션을 고르면 다음 갱신을 기다리지 않고 바로 읽는다. 그 밖에는 전체 갱신 없이 화면만 바꾼다.
  if (next.lazy) return refresh();
  // 확인 전 표시는 다음 갱신을 기다리지 않고 바로 뗀다. 집합은 새로 만들어 넣는다 (markUnseen 의 기억).
  if (next.unseen) view.unseen = new Set([...view.unseen].filter((id) => id !== next.id));
}

function keepSelectionVisible() {
  const list = visible();
  if (list.length && !list.some((s) => s.id === view.selectedId)) select(list[0].id);
}

// y: 이어 여는 명령을 OSC 52 로 클립보드에 쓴다. 터미널이 아니면 아무것도 하지 않는다. 알림은 2초 보인다.
function copy(s) {
  if (!out.isTTY) return;
  const cmd = resumeCmd(s);
  if (cmd) out.write(osc52(cmd));
  toast(cmd ? 'foot.copied' : 'foot.copyNone');
}

// o: 고른 세션의 터미널 위치를 토스트로 보인다 (#420). 이 기기의 Zellij 세션이면 'zellij attach <세션>' 을 OSC 52 로 복사한다.
// Zellij 0.44.1 이상이고 이 기기의 attachable 세션이면 그 pane 으로 포커스만 옮긴다 (#427). 에이전트에는 아무것도 보내지 않는다.
// 앞의 누름이 진행 중이면 무시한다. 원격 세션은 토스트만.
function where(s) {
  const show = ({ key, vars, copy }) => {
    if (copy) out.write(osc52(copy));
    toast(key, TOAST_MS, vars);
  };
  const p = focusAction(s, { tty: out.isTTY });
  if (p === 'busy') return;
  if (!p) return show(whereAction(s, { tty: out.isTTY }));
  p.then((r) => {
    show(r);
    draw();
  });
}

// a: 데스크톱 알림을 이번 실행에만 켜고 끈다. 설정 파일은 바꾸지 않는다 (#294).
// 알릴 종류는 시작할 때 정한 값(설정 파일·--notify=<종류>, 없으면 waiting)을 그대로 쓴다.
function flipNotify() {
  const key = applyNotifyToggle(notifyToggle, notifier);
  view.notify = notifyToggle.on;
  settings.notify = notifyToggle.on;
  toast(key);
}

// t: 테마를 이번 실행에만 돌린다 (#389). 설정 파일은 바꾸지 않는다. 색이 꺼져 있으면 안내만 한다.
function flipTheme() {
  const name = cycleTheme();
  if (!name) return toast('foot.themeNoColor');
  view.theme = name;
  toast('foot.themeSet', TOAST_MS, { v: name });
}

stdin.setEncoding('utf8');
const act = {
  copy,
  where,
  toggleNotify: flipNotify,
  cycleTheme: flipTheme,
  quit,
  refresh,
  move,
  next: () => goTo(nextAttention(attention, visible(), view.selectedId)),
  keepVisible: keepSelectionVisible,
  // 모니터(#441): 연 순간 한 번 바로 잰다. 닫으면 재지 않는다 (시계 타이머는 draw 가 멈춘다).
  monitor: (open) => {
    if (open) sampleSys(true);
  },
  // 모니터에서 Enter: 그 세션을 고른다 (확인 전 표시도 뗀다).
  select: (id) => select(id),
  // 아티팩트 원본을 뒤에서 찾은 뒤 다시 그린다 (#307).
  redraw: () => draw(),
  // 키 줄에 잠깐 안내를 띄운다 (원격 세션의 아티팩트 원본 막힘, #308).
  notice: (key) => toast(key),
};

stdin.on('data', (key) => {
  onKey(view, key, act);
  draw();
});

// 모니터 수집 한 번. 실패해도 화면 갱신은 막지 않는다.
function sampleSys(force = false) {
  try {
    timed('sysstat', () => {
      if (!sampler.tick(view, { force })) return;
      if (!view.wantResources) return;
      sysHistory.push(sampler.view().latest);
      selfStat.sample();
    });
  } catch (err) {
    debug('aitop', 'sysstat', err);
  }
}

let lastFlush = 0;
// --line 용 요약. 시작 때 기록을 다 읽기 전(ready 전)에는 수가 덜 잡혔을 수 있어 쓰지 않는다.
const writeSummaryThrottled = createSummaryWriter();
function tick() {
  const shown = refresh({ throttle: true });
  sampleSys();
  if (loading.ready && view.data) writeSummaryThrottled(view.data.sessions.filter((s) => !s.host));
  const more = lastMore;
  // 7일 장부를 따라잡는 중('집계 중')에도 캐시를 자주 저장한다 (예전에는 장부 한도 소진이 more 에 들어 있었다).
  const settlingLedger = view.data?.usage?.loading != null;
  if (more || settlingLedger ? Date.now() - lastFlush > LOADING_FLUSH_MS : Date.now() - lastFlush > 15_000) {
    flushCache();
    lastFlush = Date.now();
  }
  if (shown) draw();
  // 측정 기록은 갱신·그리기가 끝난 뒤에 써서, 쓰는 시간이 잰 값에 섞이지 않게 한다.
  if (prof.on) writeProf('tick', performance.now() - profRun.start);
  setTimeout(tick, more ? CATCH_UP_MS : 1000);
}

// 장부 첫 조각은 첫 갱신 전에 돌아, 첫 화면부터 (집계 중이라도) 사용량 값이 있게 한다.
ledgerRun.start(0);
setTimeout(tick, 30);
// 원격은 화면에 들어간 뒤 뒤에서 부른다. 결과는 다음 갱신(1초 안)에 붙는다.
poller?.start();
