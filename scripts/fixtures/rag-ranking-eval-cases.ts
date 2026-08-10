const REQUIRED_SLICE_COUNTS = Object.freeze({
  'ko-ko': 30,
  'en-en': 20,
  'ko-en': 20,
  'en-ko': 20,
  exact: 10
});

const REQUIRED_PARTITION_SLICE_COUNTS = Object.freeze({
  development: Object.freeze({ 'ko-ko': 18, 'en-en': 12, 'ko-en': 12, 'en-ko': 12, exact: 6 }),
  validation: Object.freeze({ 'ko-ko': 6, 'en-en': 4, 'ko-en': 4, 'en-ko': 4, exact: 2 }),
  test: Object.freeze({ 'ko-ko': 6, 'en-en': 4, 'ko-en': 4, 'en-ko': 4, exact: 2 })
});

const SCENARIOS = [
  ['postgres-deadlock', 'PostgreSQL 교착 상태', 'PostgreSQL deadlock', '결제 저장 중 교착 상태를 줄이는 방법은?', 'How do we reduce deadlocks while saving payments?', '트랜잭션이 행을 잠그는 순서를 account 다음 ledger로 통일하고 실패 시 지수 백오프로 재시도한다.', 'Acquire row locks in the fixed order account then ledger, and retry failures with exponential backoff.', 'ledger 다음 account 순서로 잠그면 교착 상태가 사라진다.', 'Acquiring ledger before account eliminates the deadlock.', '장기 보관 결제 데이터는 월별 파티션으로 이동한다.', 'Archived payment rows are moved into monthly partitions.'],
  ['redis-stale-cache', 'Redis 오래된 캐시', 'Redis stale cache', '프로필 수정 뒤 오래된 캐시를 막으려면?', 'How do we prevent stale cache after a profile update?', '데이터베이스 커밋 뒤 profile 키를 삭제하고 다음 읽기에서 다시 채운다.', 'Delete the profile key after the database commit and repopulate it on the next read.', '데이터베이스 커밋 전에 캐시를 영구 보존한다.', 'Keep the cached value permanently before the database commit.', '프로필 이미지 캐시는 7일 TTL을 사용한다.', 'Profile image thumbnails use a seven-day TTL.'],
  ['kafka-duplicate', 'Kafka 중복 이벤트', 'Kafka duplicate events', '주문 소비자의 중복 처리를 어떻게 막나?', 'How should the order consumer prevent duplicate processing?', 'event_id를 멱등성 테이블의 고유 키로 저장한 뒤 비즈니스 변경을 같은 트랜잭션에서 처리한다.', 'Store event_id as a unique key in the idempotency table and apply the business change in the same transaction.', '오프셋을 먼저 커밋하면 모든 중복 처리가 보장된다.', 'Committing the offset first guarantees all duplicate handling.', '주문 토픽은 12개 파티션으로 운영한다.', 'The order topic is operated with twelve partitions.'],
  ['nginx-upload', 'Nginx 업로드 제한', 'Nginx upload limit', '대용량 업로드의 413 오류를 해결하려면?', 'How do we resolve 413 errors for large uploads?', '업로드 location의 client_max_body_size를 50m으로 올리고 Nginx 설정을 다시 로드한다.', 'Set client_max_body_size to 50m in the upload location and reload Nginx.', 'client_max_body_size를 1m으로 낮추면 대용량 업로드가 허용된다.', 'Lowering client_max_body_size to 1m permits large uploads.', '정적 파일 location에는 30일 캐시 헤더를 설정한다.', 'The static-file location uses a thirty-day cache header.'],
  ['node-memory', 'Node.js 메모리 부족', 'Node.js out of memory', '배치가 heap out of memory로 종료될 때 조치는?', 'What is the action when the batch exits with heap out of memory?', '스트리밍으로 레코드를 처리하고 임시 조치로 NODE_OPTIONS의 max-old-space-size를 4096으로 설정한다.', 'Process records as a stream and temporarily set max-old-space-size in NODE_OPTIONS to 4096.', '전체 레코드를 한 배열에 복사하면 메모리 사용량이 줄어든다.', 'Copying every record into one array reduces memory use.', '배치 로그는 완료 뒤 14일간 보관한다.', 'Batch logs are retained for fourteen days after completion.'],
  ['docker-disk', 'Docker 디스크 포화', 'Docker disk saturation', '빌드 호스트의 Docker 디스크가 찼을 때 안전한 조치는?', 'What is the safe action when Docker fills the build host disk?', '사용 중인 컨테이너를 확인한 뒤 미참조 빌드 캐시와 dangling 이미지만 정리한다.', 'Inspect running containers, then prune only unreferenced build cache and dangling images.', '실행 중인 컨테이너 볼륨을 모두 강제 삭제한다.', 'Force-delete every volume used by running containers.', '빌드 이미지는 배포 태그와 커밋 해시를 함께 기록한다.', 'Build images record both the release tag and commit hash.'],
  ['tls-renewal', 'TLS 인증서 갱신', 'TLS certificate renewal', '만료 임박 인증서를 무중단으로 교체하려면?', 'How do we replace an expiring certificate without downtime?', '새 인증서 체인을 검증하고 원자적으로 심볼릭 링크를 바꾼 뒤 서비스를 reload한다.', 'Validate the new certificate chain, atomically switch the symlink, and reload the service.', '개인 키만 먼저 삭제한 뒤 서비스가 자동 복구되기를 기다린다.', 'Delete only the private key first and wait for automatic recovery.', '인증서 만료 알림은 30일 전과 7일 전에 전송한다.', 'Certificate expiry alerts are sent thirty and seven days in advance.'],
  ['oauth-clock-skew', 'OAuth 시계 오차', 'OAuth clock skew', '정상 토큰이 아직 유효하지 않다고 거부될 때 확인할 것은?', 'What should be checked when a valid token is rejected as not yet valid?', '발급자와 검증 서버의 NTP 동기화를 확인하고 허용 clock skew를 60초로 제한한다.', 'Verify NTP synchronization on issuer and verifier, and cap allowed clock skew at sixty seconds.', '검증 서버 시간을 수동으로 하루 뒤로 변경한다.', 'Manually move the verifier clock one day forward.', 'OAuth 동의 화면에는 서비스 로고를 표시한다.', 'The OAuth consent screen displays the service logo.'],
  ['s3-signed-url', 'S3 서명 URL', 'S3 signed URL', '서명 URL이 즉시 만료됐다고 나오는 원인은?', 'What causes a signed URL to appear expired immediately?', '서명 서버의 UTC 시계와 자격 증명 만료를 확인하고 URL 만료를 15분으로 다시 발급한다.', 'Check the signing server UTC clock and credential expiry, then issue a new URL with a fifteen-minute lifetime.', 'URL의 만료 시간을 음수로 설정하면 접근 시간이 늘어난다.', 'A negative URL expiry extends its access window.', '버킷 수명 주기는 임시 파일을 24시간 뒤 삭제한다.', 'The bucket lifecycle deletes temporary files after twenty-four hours.'],
  ['kubernetes-probe', 'Kubernetes 준비성 검사', 'Kubernetes readiness probe', '배포 중 준비되지 않은 Pod로 트래픽이 가는 문제는?', 'How do we stop traffic reaching an unready Pod during deployment?', '실제 의존성을 확인하는 readinessProbe를 추가하고 성공 임계값 뒤에만 endpoint에 포함한다.', 'Add a readinessProbe that checks real dependencies and include the Pod in endpoints only after success.', 'livenessProbe를 제거하면 준비되지 않은 Pod가 즉시 준비 상태가 된다.', 'Removing the livenessProbe makes an unready Pod immediately ready.', 'Pod 로그 수집기는 stdout과 stderr를 별도 라벨로 저장한다.', 'The Pod log collector labels stdout and stderr separately.'],
  ['mysql-replica-lag', 'MySQL 복제 지연', 'MySQL replica lag', '읽기 직후 복제본에서 값이 안 보일 때 해결책은?', 'How do we handle a value missing from a replica immediately after a write?', '쓰기 세션의 후속 읽기는 GTID 동기화까지 기다리거나 짧은 기간 primary로 라우팅한다.', 'Wait for GTID synchronization or route the writing session to primary for a short read-after-write window.', '후속 읽기를 가장 지연된 replica로 고정한다.', 'Pin follow-up reads to the most delayed replica.', '분석용 replica는 야간 백업에도 사용한다.', 'The analytics replica is also used for nightly backups.'],
  ['dns-cutover', 'DNS 전환', 'DNS cutover', '서비스 IP 전환 시 DNS 캐시 영향을 줄이려면?', 'How do we reduce DNS cache impact during a service IP cutover?', '전환 하루 전에 TTL을 60초로 낮추고 새 주소 검증 후 레코드를 바꾼다.', 'Lower TTL to sixty seconds one day before cutover, validate the new address, then change the record.', '전환 순간 TTL을 7일로 올린 뒤 잘못된 주소를 게시한다.', 'Raise TTL to seven days at cutover and publish the old address.', '내부 DNS 영역은 팀별 소유자를 메타데이터로 기록한다.', 'The internal DNS zone records a team owner in metadata.'],
  ['rabbitmq-backlog', 'RabbitMQ 적체', 'RabbitMQ backlog', '소비자 장애 뒤 큐 적체를 안전하게 해소하려면?', 'How do we safely drain a queue backlog after a consumer outage?', '소비자 처리율과 오류율을 보며 인스턴스를 단계적으로 늘리고 prefetch를 50으로 제한한다.', 'Scale consumers gradually while watching throughput and errors, and cap prefetch at fifty.', 'prefetch를 무제한으로 하고 모든 메시지를 한 소비자에게 전달한다.', 'Use unlimited prefetch and deliver all messages to one consumer.', '큐 이름은 서비스와 이벤트 버전을 포함한다.', 'Queue names include the service and event version.'],
  ['elasticsearch-mapping', 'Elasticsearch 매핑 충돌', 'Elasticsearch mapping conflict', '문자열 필드의 매핑 충돌을 복구하는 절차는?', 'What is the recovery procedure for a string field mapping conflict?', '올바른 명시적 매핑으로 새 인덱스를 만들고 reindex한 뒤 alias를 원자적으로 전환한다.', 'Create a new index with an explicit correct mapping, reindex, then atomically switch the alias.', '기존 필드 타입을 인플레이스에서 강제로 변경한다.', 'Force-change the existing field type in place.', '검색 인덱스는 주별로 용량 추세를 기록한다.', 'Search index capacity trends are recorded weekly.'],
  ['git-lfs', 'Git LFS 누락', 'Git LFS missing object', '클론 뒤 LFS 포인터만 보일 때 해결 방법은?', 'How do we fix a clone that shows only Git LFS pointer files?', 'Git LFS를 설치한 뒤 lfs fetch와 lfs checkout을 실행해 실제 객체를 받는다.', 'Install Git LFS, then run lfs fetch and lfs checkout to retrieve real objects.', '포인터 파일의 oid 줄을 바이너리 내용으로 간주한다.', 'Treat the oid line in the pointer file as binary content.', '저장소의 일반 텍스트 문서는 LF 줄바꿈을 사용한다.', 'Plain text documents in the repository use LF endings.'],
  ['windows-path', 'Windows 긴 경로', 'Windows long path', 'Windows 빌드에서 경로가 너무 길다는 오류를 줄이려면?', 'How do we reduce path-too-long failures in a Windows build?', '작업 디렉터리를 짧게 옮기고 longPathsEnabled와 Git core.longpaths를 활성화한다.', 'Move the workspace to a shorter root and enable longPathsEnabled plus Git core.longpaths.', '모든 폴더 이름을 더 길게 중첩한다.', 'Nest the project under directories with longer names.', 'Windows 패키지는 zip과 portable 형식으로 배포한다.', 'Windows packages are distributed as zip and portable formats.'],
  ['python-encoding', 'Python 인코딩', 'Python encoding', '한글 CSV가 깨질 때 Python에서 어떻게 읽어야 하나?', 'How should Python read a CSV whose Korean text is garbled?', 'BOM이 있는 파일은 utf-8-sig로 열고 입력 인코딩을 샘플로 검증한다.', 'Open BOM-bearing files with utf-8-sig and verify the input encoding with a sample.', '항상 ascii로 디코딩하고 오류 문자를 버린다.', 'Always decode as ASCII and discard invalid characters.', 'CSV 출력의 열 순서는 스키마 버전으로 관리한다.', 'CSV output column order is managed by schema version.'],
  ['prometheus-cardinality', 'Prometheus 카디널리티', 'Prometheus cardinality', '메트릭 메모리가 급증할 때 우선 볼 것은?', 'What should we inspect first when metrics memory usage spikes?', 'user_id 같은 무제한 라벨을 제거하고 집계 가능한 낮은 카디널리티 라벨만 유지한다.', 'Remove unbounded labels such as user_id and keep only low-cardinality dimensions suitable for aggregation.', '모든 요청 URL 전체를 새 라벨 값으로 추가한다.', 'Add every full request URL as a new label value.', '대시보드 패널은 서비스별 오류 예산을 표시한다.', 'Dashboard panels show the error budget for each service.'],
  ['grafana-no-data', 'Grafana 데이터 없음', 'Grafana no data', '배포 표시 이후 패널만 No data가 될 때 확인할 것은?', 'What should we check when only panels after a deployment show No data?', '대시보드 변수의 새 service 라벨과 PromQL 필터가 실제 시계열 라벨과 일치하는지 확인한다.', 'Check that the dashboard variable and PromQL filter for the new service label match actual time-series labels.', '데이터 소스를 삭제하고 빈 패널을 정상으로 간주한다.', 'Delete the data source and treat empty panels as healthy.', 'Grafana 폴더 권한은 운영팀과 개발팀을 분리한다.', 'Grafana folder permissions separate operations and development teams.'],
  ['jwt-key-rotation', 'JWT 키 교체', 'JWT key rotation', 'JWT 서명 키를 세션 중단 없이 교체하려면?', 'How do we rotate a JWT signing key without interrupting sessions?', '새 kid로 서명을 시작하되 이전 공개 키를 최대 토큰 수명 동안 JWKS에 함께 유지한다.', 'Start signing with a new kid while retaining the old public key in JWKS for the maximum token lifetime.', '새 키 배포 즉시 이전 공개 키를 제거한다.', 'Remove the old public key immediately when the new key is deployed.', 'JWT payload에는 민감한 원문을 저장하지 않는다.', 'JWT payloads do not store raw sensitive values.'],
  ['cors-preflight', 'CORS 사전 요청', 'CORS preflight', '브라우저의 OPTIONS 요청이 403일 때 수정할 곳은?', 'Where should we fix a browser OPTIONS request returning 403?', '인증 필터보다 앞에서 허용 origin과 method를 검증하고 OPTIONS에는 인증 없이 CORS 헤더를 반환한다.', 'Validate allowed origins and methods before the auth filter, and return CORS headers for OPTIONS without authentication.', 'OPTIONS를 POST로 강제 변환해 인증 토큰을 제거한다.', 'Convert OPTIONS to POST and strip the authentication token.', 'API 응답 압축은 본문 크기 1KB 이상부터 적용한다.', 'API response compression starts for bodies larger than one kilobyte.'],
  ['sqlite-busy', 'SQLite database busy', 'SQLite database busy', '동시 쓰기에서 database is locked를 줄이려면?', 'How do we reduce database-is-locked errors during concurrent SQLite writes?', 'WAL 모드를 사용하고 busy_timeout을 설정하며 쓰기 트랜잭션을 짧게 유지한다.', 'Use WAL mode, set busy_timeout, and keep write transactions short.', '긴 쓰기 트랜잭션을 열린 채로 사용자 입력을 기다린다.', 'Keep a long write transaction open while waiting for user input.', 'SQLite 백업 파일은 생성 시간으로 이름을 붙인다.', 'SQLite backup files are named with their creation time.'],
  ['websocket-proxy', 'WebSocket 프록시', 'WebSocket proxy', '프록시 뒤 WebSocket 연결이 바로 닫힐 때 설정은?', 'Which setting fixes a WebSocket connection closing immediately behind a proxy?', 'HTTP/1.1과 Upgrade 및 Connection 헤더 전달을 활성화하고 read timeout을 늘린다.', 'Enable HTTP/1.1, forward Upgrade and Connection headers, and increase the read timeout.', 'Upgrade 헤더를 제거하고 모든 연결을 HTTP/1.0으로 내린다.', 'Remove the Upgrade header and downgrade every connection to HTTP/1.0.', 'WebSocket 메시지는 서버 시간과 연결 ID를 로깅한다.', 'WebSocket messages log server time and connection ID.'],
  ['smtp-rate-limit', 'SMTP 발송 제한', 'SMTP rate limit', '대량 메일에서 421 rate limit이 발생하면?', 'What should we do after SMTP returns a 421 rate limit during bulk mail?', 'Retry-After를 존중하는 지수 백오프 큐를 사용하고 도메인별 동시 발송 수를 제한한다.', 'Use an exponential-backoff queue that respects Retry-After and limit concurrency per recipient domain.', '즉시 무제한 병렬 재시도로 같은 메시지를 반복 전송한다.', 'Immediately retry the same message with unlimited parallelism.', '메일 템플릿은 발송 전 링크 유효성을 검사한다.', 'Email templates validate links before delivery.'],
  ['opentelemetry-context', 'OpenTelemetry 컨텍스트', 'OpenTelemetry context propagation', '비동기 작업에서 trace가 끊길 때 해결책은?', 'How do we fix a trace broken across asynchronous work?', '큐 메시지에 W3C traceparent를 주입하고 소비자에서 추출해 자식 span을 시작한다.', 'Inject W3C traceparent into the queue message, extract it in the consumer, and start a child span.', '각 소비자가 관련 없는 임의 trace ID를 생성한다.', 'Have every consumer generate an unrelated random trace ID.', '추적 샘플링 비율은 환경별 설정으로 관리한다.', 'Trace sampling ratios are configured per environment.'],
  ['ansible-idempotency', 'Ansible 멱등성', 'Ansible idempotency', '플레이북을 두 번 실행하면 서비스가 매번 재시작되는 문제는?', 'How do we stop a service restarting every time an Ansible playbook runs?', '템플릿 변경 작업에만 notify를 연결하고 handler에서 서비스를 재시작한다.', 'Attach notify only to the template change task and restart the service in a handler.', '모든 task에 changed_when true를 지정한다.', 'Set changed_when true on every task.', '인벤토리 그룹은 리전과 환경을 함께 표현한다.', 'Inventory groups encode both region and environment.'],
  ['terraform-drift', 'Terraform 드리프트', 'Terraform drift', '콘솔에서 바뀐 리소스 드리프트를 안전하게 반영하려면?', 'How do we safely reconcile resource drift introduced in the console?', 'refresh-only plan으로 차이를 검토하고 의도한 변경만 코드에 반영한 뒤 일반 plan을 적용한다.', 'Review differences with a refresh-only plan, encode only intended changes, then apply a normal plan.', '상태 파일을 삭제하고 모든 리소스를 즉시 재생성한다.', 'Delete the state file and immediately recreate all resources.', 'Terraform 모듈 버전은 릴리즈 태그로 고정한다.', 'Terraform module versions are pinned to release tags.'],
  ['react-hydration', 'React hydration 불일치', 'React hydration mismatch', '서버 렌더링 화면의 hydration mismatch 원인은?', 'What fixes a hydration mismatch in a server-rendered view?', '렌더 중 Date나 난수 같은 비결정 값을 제거하고 서버와 첫 클라이언트 렌더를 동일하게 만든다.', 'Remove nondeterministic values such as Date or random numbers during render so server and first client render match.', '서버와 클라이언트에서 서로 다른 난수를 의도적으로 출력한다.', 'Intentionally render different random values on server and client.', 'React 번들은 route 단위로 지연 로딩한다.', 'React bundles are lazy-loaded by route.'],
  ['electron-ipc', 'Electron IPC 검증', 'Electron IPC validation', '렌더러가 임의 파일 경로를 IPC로 보낼 때 보안 조치는?', 'What security control is needed when a renderer sends arbitrary file paths over IPC?', '메인 프로세스에서 스키마를 검증하고 허용 루트 아래의 정규화된 경로만 처리한다.', 'Validate the schema in the main process and accept only normalized paths under an allowed root.', 'nodeIntegration을 켜고 렌더러가 모든 경로를 직접 연다.', 'Enable nodeIntegration and let the renderer open every path directly.', 'IPC 채널 이름은 기능 영역 접두사를 사용한다.', 'IPC channel names use a feature-area prefix.'],
  ['onnx-threading', 'ONNX CPU 스레딩', 'ONNX CPU threading', 'CPU 추론이 동시 요청에서 오히려 느려질 때 조정은?', 'What should we tune when concurrent CPU inference becomes slower?', '요청별 intra-op 스레드를 줄이고 전역 동시 실행 수를 코어 수에 맞춰 제한한다.', 'Reduce intra-op threads per request and cap global concurrency to the available core count.', '각 요청이 모든 CPU 코어를 독점하도록 무제한 병렬 실행한다.', 'Run unlimited requests while each one monopolizes every CPU core.', 'ONNX 모델 파일은 해시를 검증한 뒤 로드한다.', 'ONNX model files are hash-verified before loading.']
];

function partitionFor(index, count) {
  const developmentCount = Math.round(count * 0.6);
  const validationCount = Math.round(count * 0.2);
  if (index < developmentCount) return 'development';
  if (index < developmentCount + validationCount) return 'validation';
  return 'test';
}

function wikiDoc(pathValue, title, bodyMarkdown) {
  return { layer: 'wiki', type: 'guide', path: pathValue, title, bodyMarkdown: `# ${title}\n\n${bodyMarkdown}\n` };
}

function buildScenarioCase(slice, index, scenario) {
  const [slug, koTitle, enTitle, koQuery, enQuery, koAnswer, enAnswer, koOpposite, enOpposite, koAdjacent, enAdjacent] = scenario;
  const queryLanguage = slice === 'en-en' || slice === 'en-ko' ? 'en' : 'ko';
  const docLanguage = slice === 'ko-ko' || slice === 'en-ko' ? 'ko' : 'en';
  const scope = { 'ko-ko': 'Hanul', 'en-en': 'Boreal', 'ko-en': 'Aurora', 'en-ko': 'Nuri' }[slice];
  const baseQuery = queryLanguage === 'ko' ? koQuery : enQuery;
  const query = queryLanguage === 'ko' ? `${scope} 서비스에서 ${baseQuery}` : `For the ${scope} service, ${baseQuery}`;
  const title = docLanguage === 'ko' ? koTitle : enTitle;
  const answer = docLanguage === 'ko' ? koAnswer : enAnswer;
  const opposite = docLanguage === 'ko' ? koOpposite : enOpposite;
  const adjacent = docLanguage === 'ko' ? koAdjacent : enAdjacent;
  const prefix = `wiki/eval/${slice}/${String(index + 1).padStart(2, '0')}-${slug}`;
  const directPath = `${prefix}-direct.md`;
  const supportPath = `${prefix}-support.md`;
  const oppositePath = `${prefix}-hard-opposite.md`;
  const adjacentPath = `${prefix}-hard-adjacent.md`;
  const docs = [
    wikiDoc(
      directPath,
      docLanguage === 'ko' ? `${scope} ${title} 해결 절차` : `${scope} ${title} resolution`,
      docLanguage === 'ko'
        ? `${scope} 서비스의 검증된 해결 절차다. ${answer}`
        : `Verified resolution for the ${scope} service. ${answer}`
    ),
    wikiDoc(
      supportPath,
      docLanguage === 'ko' ? `${scope} ${title} 실행 참고` : `${scope} ${title} runbook note`,
      docLanguage === 'ko'
        ? `${scope} 서비스 실행 참고 사항이다. ${answer}`
        : `Supporting runbook note for the ${scope} service. ${answer}`
    ),
    wikiDoc(
      oppositePath,
      docLanguage === 'ko' ? `${scope} ${title} 폐기된 접근` : `${scope} ${title} rejected approach`,
      docLanguage === 'ko'
        ? `${scope} 서비스에서 따르면 안 되는 폐기된 지침이다. ${opposite}`
        : `Rejected guidance for the ${scope} service that must not be followed. ${opposite}`
    ),
    wikiDoc(
      adjacentPath,
      docLanguage === 'ko' ? `${scope} ${title} 인접 운영` : `${scope} ${title} adjacent operations`,
      docLanguage === 'ko'
        ? `${scope} 서비스의 같은 주제를 다루지만 이 장애의 답은 아니다. ${adjacent}`
        : `This note covers the same ${scope} system but does not answer the incident. ${adjacent}`
    )
  ];
  return {
    docs,
    testCase: {
      id: `${slice}-${String(index + 1).padStart(2, '0')}-${slug}`,
      slice,
      partition: partitionFor(index, REQUIRED_SLICE_COUNTS[slice]),
      query,
      expectedPaths: [directPath],
      relevanceByPath: { [directPath]: 2, [supportPath]: 1, [oppositePath]: 0, [adjacentPath]: 0 },
      hardNegativePaths: [oppositePath, adjacentPath]
    }
  };
}

function buildExactCase(index) {
  const cveNumber = 41001 + (index * 10);
  const target = `CVE-2026-${cveNumber}`;
  const nearMiss = `CVE-2026-${cveNumber + 1}`;
  const prefix = `wiki/eval/exact/${String(index + 1).padStart(2, '0')}-${target.toLowerCase()}`;
  const directPath = `${prefix}-direct.md`;
  const supportPath = `${prefix}-support.md`;
  const sameIdNonAnswerPath = `${prefix}-hard-inventory.md`;
  const nearMissPath = `${prefix}-hard-near-miss.md`;
  const query = `${target} 취약점의 실제 완화 절차는?`;
  return {
    docs: [
      wikiDoc(directPath, `${target} remediation`, `${target}의 검증된 완화 절차는 보안 패치 ${index + 7}.4.${index + 1} 이상을 설치하고 서비스를 재시작한 뒤 버전을 확인하는 것이다.`),
      wikiDoc(supportPath, `${target} advisory`, `${target} 영향 시스템은 패치 창에 등록하고 패치 뒤 취약 버전이 남지 않았는지 스캔한다.`),
      wikiDoc(sameIdNonAnswerPath, `${target} inventory`, `${target} 자산 목록과 담당 팀만 기록한 문서다. 완화 또는 패치 절차는 포함하지 않는다.`),
      wikiDoc(nearMissPath, `${nearMiss} remediation`, `${nearMiss}의 완화 절차는 플러그인 ${index + 2}.9를 제거하는 것이다. ${target}에는 적용하지 않는다.`)
    ],
    testCase: {
      id: `exact-${String(index + 1).padStart(2, '0')}-${target.toLowerCase()}`,
      slice: 'exact',
      partition: partitionFor(index, REQUIRED_SLICE_COUNTS.exact),
      query,
      expectedPaths: [directPath],
      requiredIdentifiers: [target],
      relevanceByPath: { [directPath]: 2, [supportPath]: 1, [sameIdNonAnswerPath]: 0, [nearMissPath]: 0 },
      hardNegativePaths: [sameIdNonAnswerPath, nearMissPath]
    }
  };
}

const built = [];
for (const slice of ['ko-ko', 'en-en', 'ko-en', 'en-ko']) {
  for (let index = 0; index < REQUIRED_SLICE_COUNTS[slice]; index += 1) {
    built.push(buildScenarioCase(slice, index, SCENARIOS[index]));
  }
}
for (let index = 0; index < REQUIRED_SLICE_COUNTS.exact; index += 1) {
  built.push(buildExactCase(index));
}

const seedDocs = built.flatMap((row) => row.docs);
const cases = built.map((row) => row.testCase);

function assertRankingFixture(docs, testCases) {
  if (!Array.isArray(docs) || !Array.isArray(testCases)) throw new Error('ranking fixture must contain arrays');
  if (testCases.length !== 100) throw new Error(`ranking fixture requires 100 cases, got ${testCases.length}`);
  const docPaths = new Set(docs.map((doc) => String(doc.path || '')));
  if (docPaths.size !== docs.length) throw new Error('ranking fixture document paths must be unique');
  const caseIds = new Set();
  const hardNegativePaths = new Set();
  for (const testCase of testCases) {
    if (caseIds.has(testCase.id)) throw new Error(`duplicate ranking case id: ${testCase.id}`);
    caseIds.add(testCase.id);
    if (!['development', 'validation', 'test'].includes(testCase.partition)) throw new Error(`invalid partition: ${testCase.id}`);
    const relevanceEntries = Object.entries(testCase.relevanceByPath || {});
    if (!relevanceEntries.some(([, relevance]) => Number(relevance) === 2)) throw new Error(`missing direct relevance: ${testCase.id}`);
    if ((testCase.hardNegativePaths || []).length < 2) throw new Error(`missing hard negatives: ${testCase.id}`);
    for (const [pathValue] of relevanceEntries) {
      if (!docPaths.has(pathValue)) throw new Error(`missing fixture document: ${pathValue}`);
    }
    for (const pathValue of testCase.hardNegativePaths) {
      if (Number(testCase.relevanceByPath[pathValue]) !== 0) throw new Error(`hard negative must have relevance 0: ${pathValue}`);
      hardNegativePaths.add(pathValue);
    }
  }
  if (hardNegativePaths.size < 200) throw new Error(`ranking fixture requires 200 unique hard negatives, got ${hardNegativePaths.size}`);
  for (const [slice, requiredCount] of Object.entries(REQUIRED_SLICE_COUNTS)) {
    const actual = testCases.filter((testCase) => testCase.slice === slice).length;
    if (actual !== requiredCount) throw new Error(`slice ${slice} requires ${requiredCount} cases, got ${actual}`);
  }
  for (const [partition, sliceCounts] of Object.entries(REQUIRED_PARTITION_SLICE_COUNTS)) {
    for (const [slice, requiredCount] of Object.entries(sliceCounts)) {
      const actual = testCases.filter((testCase) => testCase.partition === partition && testCase.slice === slice).length;
      if (actual !== requiredCount) throw new Error(`${partition}/${slice} requires ${requiredCount} cases, got ${actual}`);
    }
  }
  return true;
}

assertRankingFixture(seedDocs, cases);

module.exports = {
  REQUIRED_SLICE_COUNTS,
  REQUIRED_PARTITION_SLICE_COUNTS,
  seedDocs,
  cases,
  assertRankingFixture
};
