// 명령줄 인자 해석 (#386). bin 이 --lang 을 꺼내고 언어를 정한 뒤 나머지 인자를 넘긴다.
// 값을 받는 옵션은 예전 순서 그대로 notify → budget → line → report → remote → theme 로 꺼내고, 남은 인자로 help all 과 켜고 끄는 옵션을 본다.
// 화면·표식·수집 모듈은 불러오지 않는다 (bin 이 테마·아이콘을 정하기 전에 불러도 되게).
import { budgetDayOption, COLOR_VALUES, remoteOption, THEME_VALUES } from '../config.mjs';
import { t } from '../i18n.mjs';
import { lineOption } from '../line.mjs';
import { notifyOptions } from '../notify.mjs';
import { reportOption } from '../report.mjs';
import { suggest } from '../suggest.mjs';
import { stripControl } from '../text.mjs';
import { KNOWN, SUGGEST } from './options.mjs';

// argv: --lang 을 뺀 인자. 첫 오류가 있으면 { error } 만 돌려준다 (bin 이 aitop: <error> 로 알리고 2 로 끝낸다).
export function parseCli(argv) {
  // --notify, --no-notify, --on-waiting, --no-on-waiting 은 notifyOptions 한 곳에서 해석한다. 여기서는 명령줄에서 준 값만 본다.
  const cli = notifyOptions(argv);
  if (cli.error) return { error: cli.error };
  // --budget-day <usd>, --budget-day=<usd>, --no-budget-day 는 budgetDayOption 이 꺼낸다.
  const budget = budgetDayOption(cli.rest);
  if (budget.error) return { error: budget.error };
  // --line, --line=tmux, --line-width <N> 은 lineOption 이 꺼낸다.
  const line = lineOption(budget.rest);
  if (line.error) return { error: line.error };
  // --report daily|monthly|sessions|trace <세션>, --by tool|model|project, --days <N>, --months <N>, --since, --plan, --md, --show-prompts 는 reportOption 이 꺼낸다.
  const report = reportOption(line.rest);
  if (report.error) return { error: report.error };
  // --remote <목록>, --remote=<목록>, --no-remote 는 remoteOption 이 꺼낸다 (#308). 잘못된 호스트 이름은 여기서 끝낸다.
  const remote = remoteOption(report.rest);
  if (remote.error) return { error: remote.error };
  // --theme light, --theme=light, --color 256, --color=256 (#456) 처럼 값을 받는 옵션은 따로 꺼낸다. 값이 빠지면 '' 이다.
  const left = remote.rest;
  let theme = null;
  let color = null;
  const rest = [];
  for (let i = 0; i < left.length; i++) {
    const m = /^--(theme|color)(?:=(.*))?$/.exec(left[i]);
    if (!m) {
      rest.push(left[i]);
      continue;
    }
    const v = m[2] ?? (left[i + 1]?.startsWith('-') ? '' : (left[++i] ?? ''));
    if (m[1] === 'theme') theme = v;
    else color = v;
  }
  // --help 는 요약, --help all · -h all · --help=all 은 전체 (#375). 바로 뒤의 all 하나만 꺼낸다 (aitop all 은 그대로 모르는 옵션).
  let helpAll = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--help=all') {
      rest[i] = '--help';
      helpAll = true;
    } else if ((rest[i] === '-h' || rest[i] === '--help') && rest[i + 1] === 'all') {
      rest.splice(i + 1, 1);
      helpAll = true;
    }
  }
  // --bell 과 --no-bell 처럼 켜고 끄는 옵션은 뒤에 준 쪽을 따른다. 둘 다 없으면 undefined.
  const flag = (name) => {
    const on = rest.lastIndexOf(`--${name}`);
    const off = rest.lastIndexOf(`--no-${name}`);
    return on < 0 && off < 0 ? undefined : on > off;
  };
  // notify 는 --notify 가 뒤에 오면 true, --no-notify 가 뒤에 오면 false, 둘 다 없으면 정하지 않은 것이다.
  // --notify=<종류> 로 종류를 정했으면 그 배열을 값으로 둔다 (--print-config 에 보이게).
  const notifyFlag = cli.notify ? (cli.eventsSet ? cli.events : true) : notifyOptions(argv, { notify: true }).notify ? undefined : false;
  // onWaiting 은 --on-waiting 이 뒤에 오면 그 명령, --no-on-waiting 이 뒤에 오면 null(끔), 둘 다 없으면 정하지 않은 것이다.
  const onWaitingFlag = cli.onWaiting ?? (notifyOptions(argv, { onWaiting: 'x' }).onWaiting === null ? null : undefined);
  return { cli, budget, line, report, remote, theme, color, rest, args: new Set(rest), helpAll, flag, notifyFlag, onWaitingFlag };
}

// 잘못된 --theme·--color 값과 모르는 옵션을 stderr 글로. 문제가 없으면 null.
// 모르는 옵션은 도움말 전체 대신 가까운 옵션 제안과 --help 안내 한 줄만 낸다 (#291).
export function unknownMessage({ args, theme, color = null }) {
  if (theme === '') return `aitop: ${t('cli.themeMissing')}\n`;
  if (color === '') return `aitop: ${t('cli.colorMissing')}\n`;
  const unknown = [...args].filter((a) => !KNOWN.has(a)).map((a) => {
    const near = a.startsWith('-') ? suggest(a, SUGGEST) : null;
    return near ? `${a} ${t('cli.didYouMean', { opt: near })}` : a;
  });
  if (theme != null && !THEME_VALUES.includes(theme)) {
    const near = suggest(theme, THEME_VALUES);
    unknown.push(`--theme ${theme} ${near ? t('cli.didYouMean', { opt: `--theme ${near}` }) : t('cli.themeValues')}`);
  }
  if (color != null && !COLOR_VALUES.includes(color)) {
    const near = suggest(color, COLOR_VALUES);
    unknown.push(`--color ${color} ${near ? t('cli.didYouMean', { opt: `--color ${near}` }) : t('cli.colorValues')}`);
  }
  if (!unknown.length) return null;
  return `aitop: ${t('cli.unknown', { opts: stripControl(unknown.join(', ')) })}\naitop: ${t('cli.seeHelp')}\n`;
}
