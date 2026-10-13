const crypto = require('node:crypto');

// Authored and frozen before executing any search against this corpus.
// All policies, names, and values below are fictional evaluation material.
// Each entry: topic, title, body, natural question, paraphrase, short query.
const entries = [
  ['office', '회의실 예약 취소', '예약자가 회의실을 사용하지 못하면 시작 30분 전까지 사내 달력에서 일정을 삭제한다. 취소한 시간은 다른 구성원이 즉시 예약할 수 있다. 시설팀에 별도 메일을 보낼 필요는 없다.', '회의실 예약을 취소하려면 어떻게 하나요?', '잡아 둔 회의 공간을 안 쓰게 됐는데 어디서 해제하지?', '회의실 예약 취소'],
  ['office', '회의실 방문객 출입', '외부 방문객과 회의할 때는 하루 전까지 안내 데스크에 방문자 이름과 도착 시간을 등록한다. 손님은 로비에서 방문증을 받고 담당자와 함께 이동한다.', '회의실에 방문객을 초대하려면 무엇을 해야 하나요?', '외부 손님이 사무실 회의에 참석할 때 출입 절차 좀 알려줘.', '방문객 회의 출입'],
  ['library', '도서 대출 연장', '시민 독서실의 책은 대출 기간이 끝나기 전에 한 번 연장할 수 있다. 다른 이용자가 예약한 책은 연장할 수 없다. 연장 신청은 내 서재의 대출 목록에서 한다.', '빌린 책의 대출 기간은 어떻게 연장하나요?', '책 반납일을 미룰 수 있는 조건이 뭐야?', '도서 대출 연장 조건'],
  ['library', '도서 희망 신청', '독서실에 없는 책은 자료 신청 메뉴에서 제목과 저자를 입력해 신청한다. 신청자는 한 달에 두 권까지 요청할 수 있다. 입고 결과는 신청 내역에 표시된다.', '독서실에 없는 책을 신청하려면 어떻게 하나요?', '비치되지 않은 책을 구매해 달라고 요청할 수 있어?', '희망 도서 신청'],
  ['travel', '자전거 운반 예약', '달맞이 관광열차는 접이식 자전거를 전용 가방에 넣으면 일반 수하물로 받는다. 접히지 않는 자전거는 출발 이틀 전까지 자전거 보관 칸을 예약해야 한다.', '접히지 않는 자전거는 열차에 어떻게 싣나요?', '기차 여행에 큰 자전거를 가져가려면 미리 신청해야 해?', '열차 자전거 보관 예약'],
  ['travel', '관광열차 좌석 변경', '달맞이 관광열차 좌석은 출발 하루 전까지 예약 내역에서 바꿀 수 있다. 좌석을 바꿔도 자전거 보관 칸 예약은 유지된다. 단체 예약의 좌석 변경은 담당 창구에서 처리한다.', '관광열차 좌석을 바꾸려면 어디서 변경하나요?', '기차 자리만 바꾸면 자전거 보관 신청도 다시 해야 돼?', '관광열차 좌석 변경'],
  ['cooking', '통밀 반죽 휴지', '통밀 팬케이크 반죽은 섞은 뒤 20분 동안 둔다. 밀기울이 수분을 흡수하면 질감이 부드러워진다. 휴지 뒤 반죽이 너무 되면 우유를 한 숟가락씩 더한다.', '통밀 팬케이크 반죽은 왜 잠시 두어야 하나요?', '팬케이크를 섞자마자 굽지 않고 기다리는 이유가 뭐야?', '통밀 반죽 휴지'],
  ['cooking', '팬케이크 뒤집는 시점', '팬케이크 표면에 작은 기포가 생기고 가장자리가 마르면 한 번 뒤집는다. 뒤집은 뒤 주걱으로 누르면 납작해지므로 누르지 않는다. 불이 너무 세면 겉만 빨리 갈색이 된다.', '팬케이크를 언제 뒤집어야 하나요?', '팬케이크가 뒤집을 만큼 익었는지 어떻게 알아봐?', '팬케이크 기포 뒤집기'],
  ['garden', '실내 화분 물주기', '스킨답서스 화분은 흙 표면 아래 2센티미터가 말랐을 때 물을 준다. 달력의 요일보다 흙 상태를 기준으로 한다. 받침에 고인 물은 버리고 배수 구멍을 확인한다.', '스킨답서스 화분에 물은 언제 주나요?', '실내 식물에 매주 같은 날 물을 주면 될까?', '스킨답서스 물주기 흙'],
  ['garden', '실내 화분 빛 조절', '스킨답서스는 밝은 간접광에서 잘 자란다. 한쪽으로 기울면 화분 방향을 조금씩 돌린다. 강한 한낮의 직사광선이 계속 닿는 창가는 얇은 커튼으로 빛을 거른다.', '스킨답서스가 한쪽으로 기울면 어떻게 하나요?', '화분의 잎이 창문 쪽으로만 자라는데 위치를 바꿔야 할까?', '스킨답서스 간접광 방향'],
  ['craft', '재봉 시접 표시', '파우치를 만들 때 완성선 바깥으로 1센티미터 시접을 둔다. 모서리를 둥글게 자른 부분도 같은 폭을 유지한다. 재단선과 박음선을 다른 색으로 표시하면 혼동을 줄일 수 있다.', '파우치를 만들 때 시접은 어떻게 표시하나요?', '천을 자르는 선과 바느질하는 선 사이에 얼마를 남겨?', '파우치 시접 폭'],
  ['craft', '재봉 실 장력 점검', '박음질 아래쪽에 실이 뭉치면 윗실이 실걸이를 순서대로 통과했는지 확인한다. 시험용 천에 짧게 박아 위아래 실이 중간에서 맞물리는지 본다. 천을 억지로 당기지 않는다.', '재봉할 때 아래쪽 실이 뭉치면 무엇을 확인하나요?', '바느질 뒷면에 실이 엉키는 문제를 점검하고 싶어.', '재봉 아래 실 뭉침'],
  ['files', '삭제한 공유 문서 복원', '팀 드라이브의 삭제한 문서는 휴지통에서 14일 동안 복원할 수 있다. 복원하면 원래 폴더로 돌아간다. 휴지통을 비운 뒤에는 이 메뉴에서 복구할 수 없다.', '지운 공유 문서를 어떻게 복원하나요?', '팀 드라이브에서 실수로 없앤 파일을 되찾을 수 있어?', '공유 문서 휴지통 복원'],
  ['files', '공유 문서 이전 버전', '문서 내용을 덮어쓴 경우 버전 기록에서 원하는 저장 시점을 연다. 이전 버전으로 복원하기 전에 현재 내용을 사본으로 남길 수 있다. 파일을 삭제한 경우에는 휴지통을 사용한다.', '덮어쓴 문서의 이전 내용은 어디서 찾나요?', '파일은 그대로 있는데 어제 작성한 내용으로 되돌리고 싶어.', '문서 버전 기록'],
  ['photo', '사진의 움직임 표현', '폭포를 부드럽게 흐르는 선으로 표현하려면 삼각대에 카메라를 고정하고 느린 셔터를 사용한다. 밝은 낮에는 빛을 줄이는 필터가 도움이 된다. 움직이는 물과 정지한 바위를 함께 담는다.', '폭포의 물을 부드럽게 촬영하려면 어떻게 하나요?', '사진에서 흐르는 물이 실처럼 보이게 찍는 방법은?', '폭포 느린 셔터'],
  ['photo', '사진의 흔들림 줄이기', '움직이는 반려동물을 선명하게 담으려면 짧은 셔터 시간을 우선한다. 연속 자동 초점과 연속 촬영으로 움직임을 따라간다. 실내가 어두우면 감도를 올려 셔터가 느려지지 않게 한다.', '움직이는 반려동물 사진이 흐리면 어떻게 하나요?', '뛰어다니는 고양이를 또렷하게 찍고 싶어.', '반려동물 짧은 셔터'],
  ['schedule', '집중 시간 일정', '개인 집중 시간은 공유 달력에 바쁨으로 표시한다. 긴급한 문제가 아니라면 동료는 이 시간대를 피해서 회의를 제안한다. 매일 같은 시간에 고정할 필요는 없다.', '집중 시간은 달력에 어떻게 표시하나요?', '업무에 몰입할 시간을 확보해서 회의 초대를 줄이고 싶어.', '집중 시간 바쁨 표시'],
  ['schedule', '반복 일정 일부 수정', '정기 모임의 한 회차만 바꾸려면 해당 일정만 수정 옵션을 선택한다. 모든 일정을 수정하면 이후 반복 회차도 함께 바뀐다. 예외로 이동한 회차의 참석자에게는 변경 알림이 간다.', '정기 일정 중 하루만 바꾸려면 어떻게 하나요?', '매주 하는 모임의 이번 주 시간만 옮기고 싶어.', '반복 일정 한 회차 변경'],
  ['writing', '회의록의 결정 사항', '회의록은 논의 배경보다 결정 사항, 담당자, 완료 예정일을 먼저 기록한다. 보류한 안건은 미결 항목에 남긴다. 다음 회의에서는 미결 항목의 상태부터 확인한다.', '회의록에는 어떤 내용을 먼저 기록하나요?', '회의 후 누가 무엇을 언제까지 할지 빠뜨리지 않고 정리하려고 해.', '회의록 결정 담당자 기한'],
  ['writing', '회의 자료 사전 공유', '검토할 회의 자료는 모임 전날 오후까지 공유한다. 참석자는 문서에 질문을 남기고 작성자는 공통 질문을 모아 설명한다. 자료의 결론과 필요한 결정은 첫 쪽에 둔다.', '회의 자료는 언제 공유하나요?', '회의 전에 읽어 볼 문서를 보내는 마감이 궁금해.', '회의 자료 전날 공유'],
  ['membership', '동아리 활동 일시 중지', '모래별 독서 모임은 두 달까지 활동을 쉬었다가 돌아올 수 있다. 활동 중지 중에는 자리만 유지되고 책 꾸러미는 발송하지 않는다. 복귀할 달을 운영자에게 알려야 한다.', '독서 모임 활동을 잠시 쉬려면 어떻게 하나요?', '동아리를 탈퇴하지 않고 두 달만 쉬어도 돼?', '모래별 활동 중지'],
  ['membership', '동아리 탈퇴와 자료', '모래별 독서 모임을 탈퇴하면 다음 달부터 회원 명단에서 제외된다. 공개 독서 기록은 그대로 남지만 회원 전용 자료실에는 접근할 수 없다. 탈퇴 전 자신의 메모를 내려받을 수 있다.', '독서 모임을 탈퇴하면 메모는 어떻게 되나요?', '독서 동아리를 완전히 그만둘 때 자료실을 계속 볼 수 있어?', '모래별 탈퇴 자료실'],
  ['hardware', '무선 키보드 연결 초기화', '루프 키보드가 다른 기기와 계속 연결되면 연결 슬롯 버튼을 5초 동안 누른다. 표시등이 빠르게 깜박이면 새 기기의 블루투스 설정에서 등록한다. 초기화한 슬롯의 이전 연결만 지워진다.', '무선 키보드를 새 기기에 연결하려면 어떻게 하나요?', '키보드가 예전 노트북만 찾아서 태블릿에 붙지 않아.', '루프 키보드 연결 슬롯'],
  ['hardware', '무선 키보드 입력 언어', '루프 키보드의 글자 배열이 화면과 다르면 운영체제의 입력 언어와 키보드 레이아웃을 확인한다. 연결 슬롯을 초기화해도 입력 언어는 바뀌지 않는다. 기기마다 레이아웃을 따로 설정한다.', '키보드에서 누른 글자와 화면이 다르면 어떻게 하나요?', '무선 키보드는 연결됐는데 기호가 엉뚱하게 입력돼.', '키보드 입력 언어 레이아웃'],
  ['spreadsheet', 'Keeping headings visible', 'Freeze the first row to keep column headings visible while scrolling down a worksheet. Freezing a row changes the view only; it does not prevent edits. To keep a left-hand identifier visible, freeze the first column as well.', 'How can I keep column headings visible while scrolling?', 'The labels disappear when I move down a long spreadsheet. What should I do?', 'freeze spreadsheet headings'],
  ['spreadsheet', 'Protecting formulas', 'Lock formula cells and protect the worksheet to reduce accidental edits. Leave data entry cells unlocked before protection is enabled. A frozen row remains editable unless cell protection is applied.', 'How do I stop people accidentally overwriting formulas?', 'I want colleagues to enter data without changing the calculations.', 'protect formula cells'],
  ['presentation', 'Presenter notes on a second display', 'Use presenter view to show speaking notes on your own screen while the audience sees only slides. Select the correct audience display before starting the show. Mirroring both displays will reveal the same content on both.', 'How can I see my notes without showing them to the audience?', 'I need private speaking prompts during a slide presentation.', 'presenter view private notes'],
  ['presentation', 'Printing slide handouts', 'Choose the handout layout when printing several slides on each sheet. The three-slide layout leaves ruled space for handwritten notes. Presenter notes use a separate print layout and are not added to ordinary handouts.', 'How do I print three slides per page with room for notes?', 'I want participants to have paper copies with space to write.', 'three slide handout printing'],
  ['backup', 'Restoring a single backup file', 'Open the backup browser, select a snapshot date, and locate the missing file. Restore it to a temporary folder before replacing a current copy. A full machine restore is unnecessary for one document.', 'How do I recover one file from a backup?', 'Can I get an older document back without replacing my entire computer?', 'single file backup restore'],
  ['backup', 'Excluding a temporary folder', 'Add the build cache directory to backup exclusions to avoid copying reproducible temporary files. Exclusions apply to future snapshots. Previously saved copies remain until their normal retention period ends.', 'How do I keep build caches out of future backups?', 'My backups contain disposable temporary files. Can I skip that folder?', 'backup folder exclusions'],
  ['versioning', 'Undoing a shared change', 'When an unwanted commit has already been shared, create a new commit that reverses its changes. This preserves the published history for collaborators. Review the resulting diff before recording the reversal.', 'How can I undo a change that collaborators already pulled?', 'A bad commit is on the shared branch. I need to reverse it without rewriting history.', 'reverse shared commit'],
  ['versioning', 'Saving unfinished work', 'Temporarily shelve tracked file changes before switching to another branch. Give the saved work a descriptive message. After returning to the original branch, apply the saved changes and resolve any overlap.', 'How do I save unfinished work before changing branches?', 'I need to switch tasks but my local edits are not ready for a commit.', 'shelve unfinished changes'],
  ['network', 'Guest wireless isolation', 'The guest wireless network allows internet access but blocks connections to office printers and internal storage. Use the staff wireless network to reach those devices. Guests can request a printout through reception.', 'Why can guests browse websites but not reach the office printer?', 'The visitor wireless connection works online, yet the shared drive is unavailable.', 'guest wireless internal devices'],
  ['network', 'Captive portal sign-in', 'A new guest device must finish the welcome-page sign-in before internet access is enabled. Open a plain browser page to display the portal if it does not appear automatically. A successful wireless connection alone is not sufficient.', 'Why am I connected to guest wireless but unable to open websites?', 'My laptop joined the visitor network but still asks me to sign in.', 'guest welcome page sign in'],
  ['app', 'Offline editing reconciliation', 'Lattice Notes stores offline edits locally until a connection returns. If the same paragraph changed elsewhere, both versions appear in the conflict review panel. Select or combine the text before marking the conflict resolved.', 'How does Lattice Notes handle conflicting offline edits?', 'What happens when two people change the same paragraph while one is disconnected?', 'offline paragraph conflict'],
  ['app', 'Offline attachment availability', 'Lattice Notes downloads attachments for offline use only after Keep on device is selected. Opening a note offline does not automatically make its linked files available. Download large attachments while connected.', 'How do I make attachments available offline in Lattice Notes?', 'The note opens without internet, but its attached files do not.', 'offline attachments keep on device'],
  ['music', 'Loop practice boundaries', 'Set the practice loop to start one beat before the difficult passage and end one beat after it. Begin slowly enough to play evenly. Increase speed only after several accurate repetitions.', 'How should I set a loop to practise a difficult passage?', 'I keep missing a short section of music and want to repeat it effectively.', 'music practice loop boundaries'],
  ['music', 'Changing the practice click', 'The metronome accent marks the first beat of each bar. Choose the time signature before adjusting tempo so the accent falls in the right place. Subdivision clicks can be enabled for uneven rhythms.', 'How do I make the metronome accent the first beat correctly?', 'The practice click groups beats wrong even though the speed is right.', 'metronome time signature accent'],
  ['photo-export', 'Photo export for small screens', 'For the club gallery, export photographs with a long edge of 1600 pixels and embed the sRGB color profile. Keep the original full-resolution file in the archive. The export copy can be compressed without changing the original.', 'What size should photos be for the club web gallery?', 'I need smaller pictures to share online while preserving my originals.', 'gallery export 1600 pixels'],
  ['photo-export', 'Photo export for editing', 'When sending an image for further editing, preserve layers in the working file and include linked assets. A flattened preview can accompany it for reference. Do not replace the editable original with the preview.', 'How do I send an image so another person can still edit its layers?', 'My colleague needs the editable design rather than just a flattened picture.', 'image editing layers export'],
  ['package', 'Package pickup at reception', 'Deliveries addressed to staff are logged by reception and placed in the numbered pickup cabinet. The recipient receives the cabinet number in a notification. Uncollected parcels are moved to storage after five working days.', 'Where do I pick up a parcel delivered to the office?', 'A courier delivered my package, but it is not on my desk.', 'reception parcel pickup cabinet'],
  ['package', 'Sending an outgoing package', 'Leave outgoing parcels on the dispatch shelf with a completed destination label. The courier collects that shelf at 15:30 on working days. Reception cannot send unlabeled packages.', 'When are outgoing packages collected?', 'I need to send a parcel from the office today. Where should I leave it?', 'outgoing dispatch shelf collection'],
  ['api', 'Pagination continuation', 'The reading-list endpoint returns a next_cursor when another page exists. Send that exact cursor with the next request and retain the original filters. Stop when next_cursor is absent; an empty list with a cursor is not the end.', 'When should a client stop requesting pages from the reading-list endpoint?', 'An API page contains no items but still has a continuation cursor. Is the list finished?', 'next_cursor pagination stop'],
  ['api', 'Pagination page size', 'The reading-list endpoint accepts page_size from 1 to 80. Omitting page_size selects 25 items. The response may contain fewer items when filters remove entries, even when more pages are available.', 'What is the maximum page_size for the reading-list endpoint?', 'Does getting fewer items than requested mean there are no more pages?', 'page_size maximum 80'],
  ['storage', 'Archive format migration', 'Cedar Archive version 3.2 reads both the older plain-text manifest and the newer structured manifest. Writing a new archive always creates the structured format. Existing archives are converted only when explicitly saved again.', 'Does Cedar Archive 3.2 automatically convert old archives?', 'Will merely opening an older archive rewrite its manifest?', 'Cedar Archive 3.2 migration'],
  ['storage', 'Archive extraction location', 'Cedar Archive extracts files into a new folder named after the archive by default. Select an explicit destination to use another folder. Existing files with the same name prompt for a conflict decision.', 'Where does Cedar Archive put extracted files by default?', 'If an extracted file already exists, will the archive tool silently overwrite it?', 'Cedar Archive extraction destination'],
  ['resources', 'Finding the equipment checklist', 'The workshop page links the equipment checklist from the Resources section at the bottom. The printed poster contains only the venue and schedule. The checklist lists tools participants should bring themselves.', 'Where can I find the workshop equipment checklist?', 'I found the event poster but cannot see which tools I need to bring.', 'workshop equipment checklist resources'],
  ['resources', 'Finding the session recording', 'The workshop recording is added to the Resources section two days after the event. Participants receive the viewing link by email. The equipment checklist is published before the workshop and does not contain the recording.', 'When will the workshop recording be available?', 'I missed the live session. How long until the video is shared?', 'workshop recording two days']
];

const distractors = [
  ['회의실 이름', '동쪽 회의실은 솔방울, 서쪽 회의실은 바람개비라는 이름을 사용한다. 위치 표지판은 복도 천장에 설치되어 있다.'],
  ['사무실 안내 데스크', '안내 데스크는 평일 오전 8시부터 오후 6시까지 운영한다. 분실물은 안내 데스크 뒤 보관함에서 관리한다.'],
  ['독서실 층별 안내', '1층에는 잡지와 신문, 2층에는 일반 도서, 3층에는 조용한 열람 공간이 있다. 음료는 1층 휴게 공간에서만 마신다.'],
  ['책갈피 만들기', '남은 도화지를 길게 잘라 책갈피를 만든다. 책을 손상시키지 않도록 두꺼운 장식은 끝부분에만 붙인다.'],
  ['관광열차 정차역', '달맞이 관광열차는 숲역, 강변역, 언덕역 순서로 정차한다. 강변역에서는 사진 촬영을 위해 15분 동안 머문다.'],
  ['자전거 보관소 위치', '사무실 자전거 보관소는 지하 1층 서쪽 출입구 옆에 있다. 개인 잠금장치를 가져와 프레임과 거치대를 함께 잠근다.'],
  ['팬케이크 토핑', '구운 팬케이크에 잘게 자른 과일과 요구르트를 곁들인다. 토핑은 먹기 직전에 올려 표면이 지나치게 젖지 않게 한다.'],
  ['주방 저울 보관', '주방 저울 위에 물건을 올린 채 보관하지 않는다. 표면을 닦은 뒤 완전히 말리고 평평한 선반에 둔다.'],
  ['화분 이름표', '화분 이름표에는 식물 이름과 분갈이한 날짜를 적는다. 물에 지워지지 않는 펜을 사용하고 줄기에 묶지 않는다.'],
  ['원예 도구 정리', '작은 삽과 가위는 사용한 뒤 흙을 털고 말린다. 공용 도구는 표시한 서랍에 종류별로 모아 둔다.'],
  ['천 조각 분류', '남은 천 조각은 섬유 종류와 두께에 따라 나누어 보관한다. 작은 조각은 아플리케와 시험 박음질에 사용할 수 있다.'],
  ['재봉 바늘 교체', '재봉 바늘 끝이 휘거나 무뎌지면 전원을 끈 뒤 교체한다. 천의 두께에 맞는 바늘을 선택하고 고정 나사를 확인한다.'],
  ['폴더 이름 규칙', '팀 폴더 이름은 연도, 프로젝트 이름 순으로 적는다. 같은 이름을 반복한 새 폴더를 만들기 전에 기존 폴더를 확인한다.'],
  ['파일 미리 보기', '팀 드라이브의 미리 보기는 파일을 내려받지 않고 내용을 읽는 기능이다. 지원하지 않는 형식은 기본 아이콘으로 표시한다.'],
  ['카메라 가방 정리', '무거운 렌즈는 가방 가운데 넣고 작은 액세서리는 별도 주머니에 둔다. 이동하기 전에 지퍼가 모두 닫혔는지 확인한다.'],
  ['사진 모임 일정', '사진 모임은 매월 셋째 토요일에 열린다. 우천 시에는 야외 촬영 대신 실내에서 작품을 함께 감상한다.'],
  ['달력 색상 범례', '공유 달력에서 파랑은 팀 행사, 초록은 교육, 회색은 건물 점검을 나타낸다. 색상만으로 중요도를 구분하지 않는다.'],
  ['시간대 표시 설정', '출장 중에는 달력에 현지 시간대와 사무실 시간대를 함께 표시할 수 있다. 일정의 실제 시각은 바뀌지 않는다.'],
  ['문서 제목 규칙', '회의 자료 제목에는 주제와 날짜를 포함한다. 최종이라는 단어를 여러 번 덧붙이는 대신 버전 기록으로 변경을 관리한다.'],
  ['발표 순서 추첨', '모임의 짧은 발표는 시작 전에 이름표를 뽑아 순서를 정한다. 발표를 바꾸고 싶으면 진행자에게 미리 알려 준다.'],
  ['동아리 책 선정', '모래별 독서 모임은 회원이 추천한 후보 세 권을 두고 투표한다. 동점일 때는 지난달에 다루지 않은 장르를 먼저 선택한다.'],
  ['동아리 장소 안내', '모래별 독서 모임은 문화센터 작은방에서 열린다. 건물 입구에서 오른쪽 계단을 올라가면 안내 표지판이 보인다.'],
  ['키보드 청소', '키보드 전원을 끈 다음 부드러운 솔로 먼지를 턴다. 액체를 키 사이에 직접 뿌리지 않는다.'],
  ['노트북 거치대', '거치대의 높이를 조정한 뒤 양쪽 받침이 같은 위치에 걸렸는지 확인한다. 접을 때는 노트북을 먼저 내려놓는다.'],
  ['Spreadsheet tab colors', 'Color worksheet tabs by reporting period. Tab colors are visual labels and do not change formulas or permissions. Keep a legend on the overview sheet.'],
  ['Spreadsheet print margins', 'Preview the page before printing a wide worksheet. Adjust orientation and margins so columns remain legible. Scaling too aggressively can make text difficult to read.'],
  ['Slide theme fonts', 'Choose one heading font and one body font for the shared slide template. Check that both fonts are available on the presentation computer.'],
  ['Slide image credits', 'Record image credits in the source notes as pictures are added. The final credits slide should point to the original source of each reused image.'],
  ['Backup status indicator', 'The backup dashboard shows the time of the last completed snapshot. A running upload is not yet a completed snapshot. Check the details pane for skipped files.'],
  ['External drive labels', 'Label portable drives with an inventory number and return location. Store the cable in the same case. The label should not contain an account password.'],
  ['Commit message style', 'Write a short subject describing the change, followed by a reason when needed. Group unrelated changes into separate commits to make later review easier.'],
  ['Branch naming guide', 'Use a short topic name for a development branch. Delete stale local branches only after confirming that their changes have been retained elsewhere.'],
  ['Wireless access point locations', 'Access points are mounted above the corridor ceiling panels. Report weak coverage with the room name and time of day to help the facilities team compare reports.'],
  ['Printer paper trays', 'Tray one holds ordinary paper and tray two holds letterhead. Select the tray in the print dialog before sending the job. Refill paper below the marked line.'],
  ['Note color labels', 'Lattice Notes allows a color label on each notebook. Labels help visual organization and do not affect sharing or synchronization.'],
  ['Note export names', 'Exported notebooks use the notebook title and export date in the archive name. A copy with the same name receives an incrementing suffix.'],
  ['Practice room booking', 'Music practice rooms can be booked in forty-minute slots. Leave five minutes at the end to put chairs and stands back in place.'],
  ['Music stand storage', 'Fold the desk of a music stand before lowering its pole. Place stored stands upright in the rack so the feet do not block the doorway.'],
  ['Gallery caption format', 'A club gallery caption includes the photograph title and photographer name. Location is optional. Keep captions concise so they fit on small screens.'],
  ['Gallery submission date', 'Pictures for the seasonal club gallery are accepted until the final Friday of the month. The selection meeting takes place the following week.'],
  ['Reception lost property', 'Items found in meeting rooms are recorded at reception with a description and discovery date. Owners should describe the item before collecting it.'],
  ['Packing material reuse', 'Clean boxes and paper padding can be reused for internal shipments. Remove old destination labels to avoid confusion during dispatch.'],
  ['Reading-list sort order', 'The reading-list endpoint sorts by saved time unless a supported sort parameter is provided. Use a stable sort order while continuing through pages.'],
  ['Reading-list display titles', 'An item title is shown as entered by the reader. Empty titles are displayed using the source domain. The display title does not determine the item identifier.'],
  ['Archive icon colors', 'Cedar Archive uses a blue icon for unopened archives and a gray icon for recently extracted entries. Icon colors can be disabled in appearance settings.'],
  ['Archive comment field', 'An optional comment describes why an archive was created. The comment is stored with the archive and is visible to anyone who opens it.'],
  ['Workshop refreshments', 'Tea and water are available in the workshop foyer. Keep drinks away from the equipment tables. Reusable cups can be placed on the marked tray.'],
  ['Workshop feedback', 'The workshop feedback form asks which activities were useful and what should change next time. The organizer reads the responses before planning the next event.']
];

const pathFor = i => `wiki/generalization/note-${String(i + 1).padStart(3, '0')}.md`;
const docs: any[] = entries.map(([topic, title, body], i) => ({
  id: `holdout-${i + 1}`, title, path: pathFor(i), body_markdown: `# ${title}\n\n${body}`, summary: '', type: 'concept',
  category: 'concepts', tags: [], status: 'active', metadata: { evaluationTopic: topic }
}));
distractors.forEach(([title, body], i) => docs.push({ id: `holdout-${entries.length + i + 1}`, title, path: pathFor(entries.length + i),
  body_markdown: `# ${title}\n\n${body}`, summary: '', type: 'concept', category: 'concepts', tags: [], status: 'active' }));
const cases: any[] = entries.flatMap(([topic, title, body, natural, paraphrase, short], i) => [natural, paraphrase, short].map((query, variant) => ({
  id: `general-${String(i + 1).padStart(2, '0')}-${variant + 1}`,
  slice: i < 24 ? 'ko-ko' : 'en-en', style: ['natural', 'paraphrase', 'keywords'][variant], topic, query,
  expectedPaths: [pathFor(i)], nearNegativePaths: [pathFor(i % 2 ? i - 1 : i + 1)]
})));
const cross: Array<[number, string]> = [
  [0, 'How can I cancel a room reservation I no longer need?'],
  [3, 'Can I ask the library to purchase a book it does not have?'],
  [6, 'Why should wholemeal pancake batter rest before cooking?'],
  [13, 'How can I recover the text of a document before it was overwritten?'],
  [16, 'How should focused work time appear in the shared calendar?'],
  [23, 'My wireless keyboard types the wrong symbols although it is connected.'],
  [24, '표를 아래로 스크롤해도 맨 위의 열 이름을 계속 보고 싶어.'],
  [27, '발표 슬라이드를 한 장에 세 개씩 메모 공간과 함께 인쇄하려면?'],
  [28, '전체 컴퓨터를 되돌리지 않고 백업에서 파일 하나만 꺼내려면?'],
  [30, '동료가 이미 받은 커밋을 이력 삭제 없이 취소하고 싶어.'],
  [36, '연주에서 어려운 구간을 반복 연습할 때 시작과 끝은 어떻게 정하나요?'],
  [47, '워크숍 녹화 영상은 행사가 끝나고 언제 볼 수 있나요?']
];
cross.forEach(([i, query], n) => cases.push({ id: `cross-${n + 1}`, slice: i < 24 ? 'en-ko' : 'ko-en', style: 'cross-language', topic: entries[i][0], query, expectedPaths: [pathFor(i)], nearNegativePaths: [pathFor(i % 2 ? i - 1 : i + 1)] }));
const invariantQueries: Array<[number, string]> = [
  [24, 'how can i keep column headings visible while scrolling'],
  [28, 'how do i recover one file from a backup'],
  [30, 'how can i undo a change that collaborators already pulled'],
  [34, 'how does lattice notes handle conflicting offline edits'],
  [35, 'how do i make attachments available offline in lattice notes'],
  [44, 'does cedar archive 3.2 automatically convert old archives'],
  [46, 'where can i find the workshop equipment checklist'],
  [42, 'when should a client stop requesting pages from the reading-list endpoint']
];
invariantQueries.forEach(([i, query], n) => [query, query.toUpperCase(), query.replace(/\b[a-z]/g, c => c.toUpperCase())].forEach((text, variant) => cases.push({
  id: `case-${n + 1}-${variant + 1}`, slice: 'invariance', style: ['lowercase', 'uppercase', 'titlecase'][variant], pair: `case-${n + 1}`, topic: entries[i][0], query: text, expectedPaths: [pathFor(i)], nearNegativePaths: [pathFor(i % 2 ? i - 1 : i + 1)]
})));
const wordingQueries: Array<[number, string]> = [
  [44, 'Cedar Archive 3.2 automatically converts old archives?'],
  [44, 'For Cedar Archive 3.2, are old archives automatically converted?'],
  [34, 'Lattice Notes conflicting offline edits'],
  [34, 'In Lattice Notes, what happens to conflicting offline edits?'],
  [13, '삭제하지는 않았고 덮어쓴 문서를 되돌리는 방법이 궁금해.'],
  [34, 'How can two offline edits be combined without losing either version?'],
  [42, 'What does "next_cursor" mean when a page is empty?'],
  [42, 'next_cursor가 있는데 목록은 비어 있으면 어떻게 하나요?'],
  [0, '"회의실" 예약은 어떻게 취소하나요?'],
  [6, '통밀 반죽을 바로 굽지 않는 이유 좀 설명해 줄래요?'],
  [8, '스킨답서스에게 물을 줄 때 흙은 어떻게 확인하나요?'],
  [15, '고양이 사진을 선명하게 찍으려면 어떻게 해야 하나요?']
];
wordingQueries.forEach(([i, query], n) => cases.push({ id: `stress-${n + 1}`, slice: 'stress', style: 'wording', topic: entries[i][0], query, expectedPaths: [pathFor(i)], nearNegativePaths: [pathFor(i % 2 ? i - 1 : i + 1)] }));
const absentCases = [
  '내일 식당 점심 메뉴는 무엇인가요?',
  '사내 수영장 개장 시간은 언제인가요?',
  '새로 주문한 모니터 배송 추적 번호를 알려줘.',
  'What is the serial number of my telescope?',
  'Who won the company chess tournament last year?',
  'What is the exact price of the annual parking permit?'
].map((query, i) => ({ id: `absent-${i + 1}`, slice: 'absent', style: 'no-answer', query, expectedPaths: [] }));
const payload = { docs, cases, absentCases };
module.exports = { ...payload, sha256: crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
