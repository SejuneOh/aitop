// npm test 가 쓰는 언어 고정. cmd.exe 에서는 'AITOP_LANG=ko node …' 꼴이 안 되므로 여기서 정한다.
// node --import 로 먼저 불러, 테스트 파일을 돌리는 자식 프로세스도 이 값을 물려받는다.
process.env.AITOP_LANG = 'ko';
// Claude Desktop Cowork 앱 폴더(#304, WSL 이면 /mnt/c 의 실제 앱 폴더)를 읽지 않게 한다. Cowork 를 보는 테스트는 가짜 폴더로 덮어쓴다.
process.env.AITOP_COWORK_HOME ??= 'off';
// 터미널 위치(#420)는 세션 pid 의 environ 에서 읽는다. 테스트 프로세스와 그 자식(세션 pid 로 쓰인다)이 개발자의 Zellij·tmux 값을
// 물려받지 않게 지운다. 위치를 보는 테스트는 where.mjs 의 _setEnvironReader 로 fixture 를 준다.
for (const k of ['ZELLIJ', 'ZELLIJ_SESSION_NAME', 'ZELLIJ_PANE_ID', 'HERDR_PANE_ID', 'TMUX', 'TMUX_PANE']) delete process.env[k];
// 색 깊이(#456)는 개발자 터미널(GNU screen, Terminal.app, 리눅스 콘솔)에 따라 자동으로 낮아진다. 화면 스냅숏이 24비트로 고정되게 정한다.
// 감지 규칙을 보는 테스트는 detectColorDepth 에 env 를 직접 넘기거나 자식 프로세스 env 를 덮어쓴다.
process.env.AITOP_COLOR ??= 'truecolor';
