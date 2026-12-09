// 기간 보기 r (#392): 최근 7일의 날짜별 비용·토큰과 도구별 몫. 도움말과 같은 모달 상자로 머리 줄과 키 줄 사이를 덮는다.
// 새로 읽지 않는다. 수집 결과의 usage.books(claude-ledger.mjs collectLedger)를 리포트의 buildReport 에 그대로 넣으므로
// aitop --report --days 7 과 같은 셈이다. 비용은 리포트처럼 API 정가 환산으로 고정한다 (c 를 따르지 않는다).
// 줄은 리포트와 같이 오늘이 위. Gemini CLI 는 장부가 없어 들지 않는다 (헤더 7일과 같은 범위).
import { fmtTokens, pad, width } from '../text.mjs';
import { PALETTE } from './theme.mjs';
import { box, levelBar, rule } from './draw.mjs';
import { glyphs } from './glyphs.mjs';
import { progressStep } from './table.mjs';
import { buildReport, fitReport, OTHERS } from '../report.mjs';
import { money } from '../line.mjs';
import { t } from '../i18n.mjs';

export const PERIOD_DAYS = 7;

// 기간 보기의 숫자. --report --days 7 (도구별)과 같은 함수다.
export const periodReport = (books, now) => buildReport(books ?? [], { by: 'tool', days: PERIOD_DAYS, now });

// 칸 글: 리포트와 같은 '1.2M $3.40', 값이 없으면 '-'. 가격표에 없는 모델만 있어 비용이 0 이면 비용 자리도 '-'.
const cellText = (x) => (x && (x.tokens > 0 || x.cost > 0) ? `${fmtTokens(Math.round(x.tokens))} ${x.unpriced && !(x.cost > 0) ? '-' : money(x.cost)}` : '-');
const toolColor = (c) => PALETTE.tools?.[c] ?? PALETTE.muted;
const colName = (c) => (c === OTHERS ? t('report.others') : c);

// 오른쪽 맞춤한 칸 하나를 색 조각으로: 토큰은 muted, 비용은 money, 빈 칸 '-' 는 subtle.
function cellSegs(s, w, bold = false) {
  const text = pad(s, w, 'right');
  if (s === '-') return [{ t: text, fg: PALETTE.subtle }];
  const cut = text.lastIndexOf(' ');
  return [{ t: text.slice(0, cut + 1), fg: PALETTE.muted, bold }, { t: text.slice(cut + 1), fg: PALETTE.money, bold }];
}

// 상자 안 줄 목록. inner: 안쪽 폭, rows: 안쪽 줄 수 (높이가 모자라면 안내 줄 → 도구별 몫 순으로 뺀다).
export function periodLines(usage, now, inner, rows) {
  const r = periodReport(usage?.books, now);
  const today = t('period.today');
  const dayLabel = (d, i) => (i === 0 ? `${d.slice(5)} ${today}` : d.slice(5));
  // 날짜 칸 폭은 '10-30 오늘' 과 머리글·합계 중 긴 쪽. 열이 넘치면 리포트처럼 뒤 열을 (others) 로 접는다.
  const fr = fitReport(r, inner - 2);
  const head = [t('report.date'), ...fr.columns.map(colName), t('report.total')];
  const body = fr.rows.map((x, i) => [dayLabel(x.date, i), ...fr.columns.map((c) => cellText(x.items[c])), cellText(x)]);
  const foot = [t('report.total'), ...fr.columns.map((c) => cellText(fr.total.items[c])), cellText(fr.total)];
  const all = [head, ...body, foot];
  const w = head.map((_, i) => Math.max(...all.map((row) => width(row[i]))));
  const tableW = 1 + w.reduce((a, n) => a + n, 0) + 2 * (w.length - 1);
  // 날짜별 막대: 남는 폭이 20칸 이상이면 가로 막대(가장 큰 날 = 가득, 최대 40칸), 7~19칸이면 한 칸 높이 막대, 그보다 좁으면 뺀다.
  const room = inner - tableW - 3;
  const costs = fr.rows.map((x) => x.cost);
  const maxDay = Math.max(0, ...costs);
  const P = glyphs().progress;
  const barW = Math.min(40, room);
  const bars =
    room >= 20
      ? costs.map((c) => (c > 0 && maxDay > 0 ? { t: P.fill.repeat(Math.max(1, Math.round((c / maxDay) * barW))), fg: PALETTE.subtle } : { t: '·', fg: PALETTE.faint }))
      : room >= 7
        ? levelBar(costs)
        : null;
  const G = glyphs().rule;
  const ruleLine = [{ t: ' ' + w.map((n) => G.repeat(n)).join('  '), fg: PALETTE.faint }];
  const headLine = [{ t: ' ' }, ...head.flatMap((s, i) => [...(i ? [{ t: '  ' }] : []), { t: pad(s, w[i], i === 0 ? 'left' : 'right'), fg: i > 0 && i <= fr.columns.length ? toolColor(fr.columns[i - 1]) : PALETTE.muted, bold: true }])];
  const rowLine = (row, k, bold = false) => [
    { t: ' ' },
    { t: pad(row[0], w[0]), fg: k === 0 ? PALETTE.text : PALETTE.subtle, bold: bold || k === 0 },
    ...row.slice(1).flatMap((s, i) => [{ t: '  ' }, ...cellSegs(s, w[i + 1], bold || i === row.length - 2)]),
    ...(bars && k != null ? [{ t: '   ' }, bars[k]] : []),
  ];
  // 1줄: 기간 · 기준. 장부를 아직 읽는 중이면 헤더와 같은 진행률을 붙인다 (숫자는 그대로 보인다).
  const loading = usage?.loading != null ? [{ t: ` · ${t('hdr.loading')} ${progressStep(usage.loading)}%`, fg: PALETTE.caution }] : [];
  const core = [
    [{ t: ` ${r.from} ~ ${r.to}`, fg: PALETTE.text }, { t: ` · ${t('period.basis')}`, fg: PALETTE.subtle }, ...loading],
    [],
    headLine,
    ruleLine,
    ...body.map((row, k) => rowLine(row, k)),
    ruleLine,
    rowLine(foot, null, true),
  ];
  // 도구별 몫: 7일 합계 비용 중 몫. 열을 접지 않은 원래 도구 목록으로 센다.
  const tot = r.total.cost;
  const nameW = Math.max(0, ...r.columns.map((c) => width(c)));
  const shareW = Math.max(6, Math.min(30, inner - nameW - 24));
  const shares = r.columns.map((c) => {
    const x = r.total.items[c];
    const p = tot > 0 ? x.cost / tot : 0;
    const full = p > 0 ? Math.max(1, Math.round(p * shareW)) : 0;
    return [
      { t: ` ${pad(c, nameW)}  `, fg: toolColor(c), bold: true },
      { t: P.fill.repeat(full), fg: toolColor(c) },
      { t: P.empty.repeat(shareW - full), fg: PALETTE.faint },
      { t: `  ${pad(Math.round(p * 100) + '%', 4, 'right')}  `, fg: PALETTE.muted },
      { t: pad(money(x.cost), 7, 'right'), fg: PALETTE.money },
    ];
  });
  const shareBlock = r.columns.length ? [[], rule([{ t: t('period.share'), fg: PALETTE.muted, bold: true }], null, inner), ...shares] : [];
  // 안내: 값이 없으면 리포트의 빈 기간 문구, 가격표에 없는 모델이 끼면 리포트의 unpriced 문구, 끝에 범위 안내.
  // 높이가 모자라면 뒤(범위 안내)부터 뺀다.
  const notes = [...(r.columns.length ? [] : [t('report.empty')]), ...(r.unpriced ? [t('report.unpriced')] : []), t('period.note')].map((s) => [{ t: ` ${s}`, fg: PALETTE.subtle }]);
  const withShare = core.length + shareBlock.length <= rows;
  const lines = [...core, ...(withShare ? shareBlock : [])];
  const fit = Math.min(notes.length, rows - lines.length - 1);
  if (fit > 0) lines.push([], ...notes.slice(0, fit));
  return { lines, report: r };
}

// 줄이 넘치면 scroll 만큼 내려 보이고, 아래에 남은 줄이 있으면 마지막 줄에 알린다 (도움말과 같은 모양).
function windowOf(lines, n, scroll) {
  const part = lines.slice(scroll, scroll + n);
  const left = lines.length - scroll - n;
  return left > 0 ? [...part.slice(0, n - 1), [{ t: t('help.more', { n: left + 1 }), fg: PALETTE.subtle, italic: true }]] : part;
}

// 기간 보기 상자 (H 줄). 스크롤 끝과 한 쪽 줄 수를 view.periodMax·view.periodPage 에 남긴다 (keys.mjs 가 쓴다).
export function periodScreen(view, W, H) {
  const rows = H - 2;
  // 날짜 창은 장부를 센 시각(usage.now)으로 잡는다. data.at 은 수집을 마친 시각이라 그 사이 자정을 넘기면 헤더 7일과 하루 어긋난다.
  const u = view.data?.usage;
  const { lines } = periodLines(u, u?.now ?? view.data?.at ?? Date.now(), W - 4, rows);
  const max = Math.max(0, lines.length - rows);
  const scroll = Math.min(max, Math.max(0, view.periodScroll ?? 0));
  view.periodMax = max;
  view.periodPage = Math.max(1, rows - 1);
  view.periodScroll = scroll;
  return box(t('period.title'), W, H, null, windowOf(lines, rows, scroll), 0, PALETTE.focus);
}
