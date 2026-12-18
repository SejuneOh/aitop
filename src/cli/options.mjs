// 명령줄 옵션 표 한 곳 (#386). 다른 모듈을 불러오지 않는 순수 데이터다.
// bin 의 KNOWN(값 없는 옵션)과 오타 제안 후보(SUGGEST), --help 문구의 블록 짝이 이 표에서 나온다.
//
// 행: { name, short?, value, by, group, help, summary }
//   value: null(값 없음) | 'required'(값을 받음) | 'optional'(--x 또는 --x=<값>)
//   by: 이 옵션을 꺼내는 곳. bin(바로 Set 으로 봄), lang(i18n langOption), notify(notifyOptions), budget(budgetDayOption),
//       line(lineOption), report(reportOption), remote(remoteOption), theme·color(cli/args.mjs), statusline(bin 맨 앞 빠른 길)
//   group: 사람이 읽는 묶음 이름. 코드에서는 쓰지 않는다 (표를 훑을 때 비슷한 옵션을 알아보기 위한 설명용)
//   help: --help all 에서 이 옵션을 설명하는 블록의 i18n 키, summary: --help 요약의 블록 키. 없으면 null.
//
// 행 순서는 예전 OPTIONS 배열 순서와 같아야 한다. 오타 제안은 같은 거리면 앞 후보를 고르므로
// 순서가 바뀌면 제안이 달라진다 (예: --hell 이 --help 대신 --bell).
export const OPTION_TABLE = [
  { name: '--help', short: '-h', value: null, by: 'bin', group: 'basic', help: null, summary: 'hsum.foot' },
  { name: '--version', short: '-v', value: null, by: 'bin', group: 'basic', help: 'hall.version', summary: null },
  { name: '--once', value: null, by: 'bin', group: 'basic', help: 'hall.once', summary: 'hsum.once' },
  { name: '--all', value: null, by: 'bin', group: 'basic', help: 'hall.all', summary: 'hsum.once' },
  { name: '--json', value: null, by: 'bin', group: 'basic', help: 'hall.json', summary: 'hsum.json' },
  { name: '--doctor', value: null, by: 'bin', group: 'basic', help: 'hall.doctor', summary: 'hsum.doctor' },
  { name: '--bell', value: null, by: 'bin', group: 'alert', help: 'hall.bell', summary: 'hsum.notify' },
  { name: '--show-requests', value: null, by: 'bin', group: 'data', help: 'hall.showRequests', summary: null },
  { name: '--print-config', value: null, by: 'bin', group: 'basic', help: 'hall.printConfig', summary: null },
  { name: '--no-bell', value: null, by: 'bin', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--no-all', value: null, by: 'bin', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--no-show-requests', value: null, by: 'bin', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--debug', value: null, by: 'bin', group: 'data', help: 'hall.debug', summary: null },
  { name: '--no-debug', value: null, by: 'bin', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--color-blind', value: null, by: 'bin', group: 'look', help: 'hall.colorBlind', summary: null },
  { name: '--no-color-blind', value: null, by: 'bin', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--theme', value: 'required', by: 'theme', group: 'look', help: 'hall.theme', summary: 'hsum.theme' },
  { name: '--lang', value: 'required', by: 'lang', group: 'look', help: 'hall.lang', summary: 'hsum.lang' },
  { name: '--notify', value: 'optional', by: 'notify', group: 'alert', help: 'hall.notify', summary: 'hsum.notify' },
  { name: '--no-notify', value: null, by: 'notify', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--on-waiting', value: 'required', by: 'notify', group: 'alert', help: 'hall.onWaiting', summary: null },
  { name: '--no-on-waiting', value: null, by: 'notify', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--budget-day', value: 'required', by: 'budget', group: 'budget', help: 'hall.budgetDay', summary: 'hsum.budgetDay' },
  { name: '--no-budget-day', value: null, by: 'budget', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--line', value: 'optional', by: 'line', group: 'line', help: 'hall.line', summary: 'hsum.line' },
  { name: '--line-width', value: 'required', by: 'line', group: 'line', help: 'hall.line', summary: null },
  { name: '--report', value: 'required', by: 'report', group: 'report', help: 'hall.report', summary: 'hsum.report' },
  { name: '--by', value: 'required', by: 'report', group: 'report', help: 'hall.report', summary: null },
  { name: '--days', value: 'required', by: 'report', group: 'report', help: 'hall.report', summary: null },
  { name: '--months', value: 'required', by: 'report', group: 'report', help: 'hall.report', summary: null },
  { name: '--since', value: 'required', by: 'report', group: 'report', help: 'hall.report', summary: null },
  { name: '--plan', value: 'required', by: 'report', group: 'report', help: 'hall.report', summary: null },
  { name: '--md', value: null, by: 'report', group: 'report', help: 'hall.report', summary: null },
  { name: '--show-prompts', value: null, by: 'report', group: 'report', help: 'hall.report', summary: null },
  { name: '--remote', value: 'required', by: 'remote', group: 'remote', help: 'hall.remote', summary: 'hsum.remote' },
  { name: '--no-remote', value: null, by: 'remote', group: 'off', help: 'hall.noFlags', summary: null },
  { name: '--statusline', value: null, by: 'statusline', group: 'line', help: 'hall.statusline', summary: null },
  { name: '--skip-focused', value: null, by: 'bin', group: 'alert', help: 'hall.skipFocused', summary: null },
  { name: '--no-skip-focused', value: null, by: 'bin', group: 'off', help: 'hall.noFlags', summary: null },
  // 맨 뒤에 둔다: 앞에 두면 같은 거리의 오타 제안이 바뀐다 (위 설명).
  { name: '--color', value: 'required', by: 'color', group: 'look', help: 'hall.color', summary: null },
];

// bin 이 Set 으로 바로 보는 값 없는 옵션 (짧은 이름 포함). 다른 모듈이 먼저 꺼내는 옵션은 들어가지 않는다.
export const KNOWN = new Set(OPTION_TABLE.filter((o) => o.by === 'bin' && o.value == null).flatMap((o) => (o.short ? [o.short, o.name] : [o.name])));

// 잘못 친 옵션에 제안할 후보: 표의 긴 이름 전부, 표 순서대로.
export const SUGGEST = OPTION_TABLE.map((o) => o.name);
