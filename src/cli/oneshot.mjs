// 한 번 내고 끝나는 길 (#386): --line, --report sessions, --report trace, --report daily·monthly. bin 에서 그대로 옮겼다.
// 필요한 모듈은 고른 길 안에서만 불러온다. 화면·표식·수집 모듈을 정적으로 불러오지 않는다.
import { t } from '../i18n.mjs';
import { debug } from '../log.mjs';
import { stripControl } from '../text.mjs';

// --line: 세션 화면·프로세스 목록 없이 장부 캐시만 읽어 한 줄을 내고 끝낸다. 실패해도 tmux 에 오류를 남기지 않게 0 으로 끝낸다.
export async function runLine({ line, opt, userNoColor }) {
  const { collectLine, formatLine, PENDING } = await import('../line.mjs');
  const { flushCache } = await import('../cache.mjs');
  let text = PENDING;
  try {
    // AITOP_LINE_MS: 시간 상한(ms). 테스트에서 캐시 없는 첫 실행을 흉내 낼 때 쓴다.
    const capMs = Number(process.env.AITOP_LINE_MS) > 0 ? Number(process.env.AITOP_LINE_MS) : undefined;
    const v = await collectLine({ capMs });
    if (v) text = formatLine({ ...v, budgetDay: opt.budgetDay }, { mode: line.mode, noColor: userNoColor, width: line.width, colorBlind: opt.colorBlind });
    flushCache();
  } catch (e) {
    debug('aitop', 'line failed', e);
  }
  await new Promise((resolve) => process.stdout.write(text + '\n', resolve));
  process.exit(0);
}

// --report: 날짜별 사용량 표(또는 --json)를 내고 끝낸다. 실시간 화면·세션 목록은 읽지 않고 장부만 읽는다.
// --report monthly 는 월별 보관함(monthly.mjs)과 장부를 합친다.
// 처음 실행은 30일치(monthly 는 1년치) 기록을 읽으므로 stderr 가 터미널이면 진행률을 보이고, 시간 상한(AITOP_REPORT_MS, 기본 120초)을 넘으면 읽은 만큼 낸다.
// --report sessions: 기간 안 세션별 한 줄과 요약 카드. 진행률·시간 상한은 daily 와 같다. --md 는 Markdown, --json 은 JSON.
// now: 리포트의 기준 시각 (#394). 주지 않으면 지금.
export async function runSessions({ args, report, VERSION, now = Date.now() }) {
  const { collectSessions, buildSessions, formatSessions, sessionsMarkdown, sessionsJson } = await import('../sessions-report.mjs');
  const { progressWriter, MAX_DAYS } = await import('../report.mjs');
  const { flushCache } = await import('../cache.mjs');
  const json = args.has('--json');
  if (json && report.md) {
    process.stderr.write(`aitop: ${t('opt.mdJson')}\n`);
    process.exit(2);
  }
  if (report.capped) process.stderr.write(`aitop: ${t('sessions.capped', { n: MAX_DAYS })}\n`);
  const progress = progressWriter();
  const maxMs = Number(process.env.AITOP_REPORT_MS) > 0 ? Number(process.env.AITOP_REPORT_MS) : undefined;
  const got = await collectSessions({ since: report.since, now, maxMs, onProgress: progress.update });
  progress.done();
  flushCache();
  if (got.partial && json) process.stderr.write(`aitop: ${t('report.partial')}\n`);
  const r = buildSessions(got.books, { since: report.since, now, extra: got.extra, agy: got.agy, plan: report.plan });
  const cols = process.stdout.isTTY ? process.stdout.columns : Number(process.env.COLUMNS) || 0;
  const opts = { partial: got.partial, prompts: report.prompts };
  const text = json ? JSON.stringify(sessionsJson(r, VERSION, opts), null, 2) : report.md ? sessionsMarkdown(r, opts) : formatSessions(r, { ...opts, cols });
  process.stdout.on('error', (err) => process.exit(err.code === 'EPIPE' ? 0 : 1));
  await new Promise((resolve) => process.stdout.write(text + '\n', resolve));
  process.exit(0);
}

// --report trace <세션>: 세션 하나의 호출 트리 (trace.mjs). 장부·캐시·실시간 tracker 없이 기록 파일만 한 번 읽는다. Codex·agy 는 미지원으로 알린다.
// now: 끝난 기록인지 가를 기준 시각 (#394). 주지 않으면 지금.
export async function runTrace({ args, report, VERSION, now = Date.now() }) {
  const { findTrace, readTrace, build, formatTrace, traceMarkdown, traceJson, candidatesText, STALE_MS } = await import('../trace.mjs');
  const json = args.has('--json');
  if (json && report.md) {
    process.stderr.write(`aitop: ${t('opt.mdJson')}\n`);
    process.exit(2);
  }
  const query = stripControl(report.session);
  const found = await findTrace(report.session);
  if (found.error) {
    const head = t(found.error === 'many' ? 'trace.many' : 'trace.notFound', { query: JSON.stringify(query) });
    process.stderr.write(`aitop: ${head}\n${found.error === 'many' ? candidatesText(found.candidates) + '\n' : ''}`);
    process.exit(found.error === 'many' ? 2 : 1);
  }
  if (found.tool !== 'claude') {
    process.stderr.write(`aitop: ${t('trace.unsupported', { tool: found.tool === 'agy' ? 'Antigravity' : 'Codex' })}\n`);
    process.exit(1);
  }
  const { lines, subagents, mtime } = await readTrace(found.path, { showArgs: report.prompts });
  // 기록이 STALE_MS 넘게 바뀌지 않았으면 끝난 세션으로 본다 (결과 없는 도구를 진행 중으로 두지 않는다).
  const r = build(lines, { subagents, showArgs: report.prompts, ended: now - mtime > STALE_MS });
  const meta = { id: found.id, name: found.name };
  const cols = process.stdout.isTTY ? process.stdout.columns : Number(process.env.COLUMNS) || 0;
  const text = json ? JSON.stringify(traceJson(r, VERSION, meta), null, 2) : report.md ? traceMarkdown(r, meta) : formatTrace(r, meta, { cols });
  process.stdout.on('error', (err) => process.exit(err.code === 'EPIPE' ? 0 : 1));
  await new Promise((resolve) => process.stdout.write(text + '\n', resolve));
  process.exit(0);
}

// now: 리포트의 기준 시각 (#394). 주지 않으면 지금.
export async function runReport({ args, report, VERSION, now = Date.now() }) {
  const { buildMonthly, buildReport, collectMonthly, collectReport, fitReport, formatReport, PIPE_COLUMNS, progressWriter, reportJson, MAX_DAYS, MAX_MONTHS } = await import('../report.mjs');
  const { flushCache } = await import('../cache.mjs');
  const monthly = report.kind === 'monthly';
  if (report.capped) process.stderr.write(`aitop: ${monthly ? t('report.cappedMonths', { n: MAX_MONTHS }) : t('report.capped', { n: MAX_DAYS })}\n`);
  const progress = progressWriter();
  const maxMs = Number(process.env.AITOP_REPORT_MS) > 0 ? Number(process.env.AITOP_REPORT_MS) : undefined;
  // monthly: 보관함(monthly.json)과 장부를 합친다. 처음이면 1년치 기록을 한 번 읽어 보관함을 채운다.
  const got = monthly ? await collectMonthly({ maxMs, now, onProgress: progress.update }) : await collectReport({ days: report.days, maxMs, now, by: report.by, onProgress: progress.update });
  progress.done();
  flushCache();
  if (got.partial && args.has('--json')) process.stderr.write(`aitop: ${t('report.partial')}\n`);
  // --by project 표는 터미널 폭(터미널이 아니면 COLUMNS 를 export 한 경우에만 그 폭, 아니면 열 8개)에 맞춰 열을 줄이고 나머지를 하나로 합친다 (--json 은 다 낸다).
  const fit = report.by === 'project' && !args.has('--json');
  const cols = process.stdout.isTTY ? process.stdout.columns : Number(process.env.COLUMNS) || 0;
  const maxColumns = fit && !cols ? PIPE_COLUMNS : Infinity;
  let r = monthly ? buildMonthly(got.books, got.archive, { by: report.by, months: report.months, now, viewLo: got.viewLo, liveLo: got.liveLo, partial: got.partial, maxColumns }) : buildReport(got.books, { by: report.by, days: report.days, now, maxColumns });
  if (fit && cols) r = fitReport(r, cols);
  const text = args.has('--json') ? JSON.stringify(reportJson(r, VERSION, { partial: got.partial }), null, 2) : formatReport(r, { partial: got.partial });
  process.stdout.on('error', (err) => process.exit(err.code === 'EPIPE' ? 0 : 1));
  await new Promise((resolve) => process.stdout.write(text + '\n', resolve));
  process.exit(0);
}
