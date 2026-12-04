// 실행 모드 고르기 (#386). 해석한 인자만 보고 어느 길로 갈지 정하는 순수 함수다. 모듈을 불러오지 않는다.
// 순서가 곧 우선순위다: help > version > printConfig > line > sessions > trace > report > doctor > once > live.
// args: 남은 인자 Set, line: lineOption 결과, report: reportOption 결과, tty: stdout 이 터미널인지 (아니거나 주지 않으면 once).
export function pickMode({ args, line = {}, report = {}, tty = false }) {
  if (args.has('-h') || args.has('--help')) return 'help';
  if (args.has('-v') || args.has('--version')) return 'version';
  if (args.has('--print-config')) return 'printConfig';
  if (line.mode) return 'line';
  if (report.kind === 'sessions') return 'sessions';
  if (report.kind === 'trace') return 'trace';
  if (report.kind) return 'report';
  if (args.has('--doctor')) return 'doctor';
  if (args.has('--once') || args.has('--json') || !tty) return 'once';
  return 'live';
}
