import { DatasetConfig } from '../types/jira';
import { autoDetectHeaderRow, autoMapColumns, detectDelimiter, parseDelimited } from './parser';

/**
 * Two realistic Jira exports representing 6 distinct services
 * identified by Issue Key prefix (PAY, AUTH, SRCH, APP, ORD, ADM).
 *
 * Designed so loading the sample lets you directly verify every recent fix:
 * 1. Cross-file duplicate key dedup (`PAY-103` appears in both part 1 & part 2 → keeps part 1, warns part 2 row 2).
 * 2. Repeated multi-value columns (`Labels` x3, `Components` x2, `Sprint` x2) merged with `, ` & deduped.
 * 3. `Unresolved` resolution values with `Open`, `In Progress`, and `QA Testing` (resolution-only rule).
 * 4. Waterfall step count accuracy (`Open + Duplicate` vs `Closed/Done + Duplicate`).
 * 5. Per-file `dateOrder` (`part1`: MDY, `part2`: DMY) + `ambiguous_date` & `mixed_date_order` warnings.
 * 6. English month-first dates (`Mar 15, 2026 2:30 PM`, `March 18 2026`, `Apr 02, 2026`) & 2-digit year (`26/03/15`).
 * 7. Clear gap between `진성률(전체 대비)` and `진성률(확정 건 기준)` due to open/review issues.
 *
 * Schedule design (2026-01 ~ 2026-06):
 * - Cross-month QA rounds preserved across PAY, AUTH, SRCH, APP, ORD, and ADM.
 */
const SAMPLE_HEADER =
  'Issue key\tCreated\tUpdated\tResolved\tIssue Type\tStatus\tResolution\tPriority\tLabels\tLabels\tLabels\tComponents\tComponents\tSprint\tSprint\tAssignee\tSummary';

const SAMPLE_PART1_TSV = `${SAMPLE_HEADER}
PAY-101\t2026-01-05\t2026-01-06\t2026-01-06\tBug\tClosed\tFixed\tHigh\tlogin\tcrash\tios\tpay\t\tS1\tS2\t김민수\t간편결제 카드 등록 시 3DS 인증 실패
PAY-102\t2026-01-07\t2026-01-08\t2026-01-08\tBug\tClosed\tDuplicate\tMedium\tdup\tdup\t\tpay\tauth\tS1\t\t이서연\t[중복] 간편결제 카드 등록 인증 오류
PAY-103\t2026-01-09\t2026-01-12\t2026-01-12\tBug\tDone\tFixed\tCritical\thotfix\tsettlement\thotfix\tpay\tbilling\tS1\tS2\t박지훈\t월말 정산 배치 금액 소수점 절사 오차
PAY-104\t2026-01-19\t2026-01-20\t2026-01-20\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tpay\t\tS2\t\t최유진\t영수증 부가세 표기 방식 문의
PAY-105\t2026-01-22\t2026-01-23\t2026-01-23\tBug\tClosed\tFixed\tHigh\tapi\tcard\t\tpay\t\tS2\t\t김민수\t법인카드 한도 초과 응답코드 오매핑
PAY-106\t2026-01-27\t2026-01-28\t2026-01-28\tBug\tClosed\tFixed\tCritical\tbilling\t\t\tpay\tbilling\tS2\tS3\t박지훈\t정기결제 갱신 시 이중 청구 방어 누락
PAY-107\t2026-02-02\t2026-02-03\t2026-02-03\tBug\tClosed\tCannot Reproduce\tLow\t정보부족\tios\t\tpay\t\tS3\t\t정우성\tiOS 구버전 결제창 간헐적 백지 현상
PAY-108\t2026-02-04\t2026-02-05\t2026-02-05\tBug\tClosed\tDuplicate\tMedium\t중복\t\t\tpay\t\tS3\t\t이서연\t간편결제 3DS 인증창 미노출 중복
PAY-109\t2026-02-06\t2026-02-09\t2026-02-09\tBug\tDone\tFixed\tHigh\tcoupon\t\t\tpay\t\tS3\t\t정우성\t부분취소 시 쿠폰 할인금액 미복구
PAY-110\t2026-02-20\t2026-02-23\t2026-02-23\tBug\tClosed\tFixed\tCritical\tcard\t\t\tpay\t\tS4\t\t김민수\t법인카드 일시불 결제 중복 승인 방어 누락
PAY-111\t2026-02-24\t2026-02-25\t2026-02-25\tQuestion\tClosed\tNot a Bug\tLow\t단순문의\t\t\tpay\t\tS4\t\t최유진\t정산 내역 엑셀 다운로드 컬럼 순서 문의
PAY-112\t2026-02-27\t2026-03-03\t\tBug\tClosed\t\tMedium\t\t\t\tpay\t\tS4\t\t박지훈\t해외결제 환율 적용 기준일 불일치
PAY-113\t2026-03-06\t2026-03-09\t2026-03-09\tBug\tClosed\tFixed\tHigh\tapi\t\t\tpay\t\tS5\t\t김민수\t현금영수증 발급 취소 API 타임아웃
PAY-114\t2026-03-09\t2026-03-10\t2026-03-10\tBug\tClosed\tDuplicate\tLow\tdup\t\t\tpay\t\tS5\t\t이서연\t부분취소 쿠폰 할인금액 미복구 중복 제보
PAY-115\t26/03/15\t2026-03-16\t2026-03-16\tBug\tDone\tFixed\tHigh\tcallback\tmobile\t\tpay\t\tS5\t\t정우성\t카카오페이 결제 완료 콜백 타임아웃
PAY-116\t15/03/2026\t17/03/2026\t17/03/2026\tBug\tClosed\tWon't Do\tLow\t보류\t\t\tpay\t\tS5\t\t최유진\t구버전 IE 영수증 인쇄 여백 깨짐
PAY-117\tMar 15, 2026 2:30 PM\tMar 16, 2026 5:00 PM\tMar 16, 2026 5:00 PM\tBug\tClosed\tFixed\tHigh\trefund\t\t\tpay\t\tS6\t\t김민수\t가상계좌 환불계좌 유효성 검증 누락
PAY-118\tMarch 18 2026\tMarch 20 2026\tMarch 20 2026\tBug\tClosed\tFixed\tCritical\tsettlement\t\t\tpay\tbilling\tS6\t\t박지훈\t정산 대사 파일 합계 금액 누락 오류
PAY-119\tApr 02, 2026\tApr 03, 2026\tApr 03, 2026\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tpay\t\tS6\t\t최유진\t주말 결제 건 월요일 정산 합산 문의
PAY-120\t2026-04-03\t2026-04-06\t2026-04-06\tBug\tClosed\tFixed\tHigh\t\t\t\tpay\t\tS7\t\t김민수\t삼성페이 재시도 시 주문번호 충돌
PAY-121\t2026-04-07\t2026-04-08\t2026-04-08\tBug\tClosed\tDuplicate\tLow\tdup\t\t\tpay\t\tS7\t\t이서연\t복합결제 취소 포인트 미반환
PAY-122\t2026-04-15\t2026-04-16\t\tBug\tOpen\tFixed\tMedium\t\t\t\tpay\t\tS7\t\t박지훈\t입금 대기 만료 주문 정산 제외 패치 확인
PAY-123\t2026-04-17\t2026-04-20\t2026-04-20\tBug\tDone\tFixed\tHigh\t\t\t\tpay\t\tS7\t\t정우성\t빌링키 재발급 시 기존 구독 연결 해제 오류
PAY-124\t2026-04-22\t2026-04-23\t\tBug\tIn Progress\tUnresolved\tHigh\t진성확인\t\t\tpay\t\tS8\t\t박지훈\t구독 자동결제 재시도 간격 중복 발송
PAY-125\t05/03/2026\t05/06/2026\t05/06/2026\tBug\tDone\tFixed\tCritical\tglobal\tvisa\t\tpay\t\tS8\tS9\t김민수\t해외 발행 VISA 카드 결제 승인 거부
PAY-126\t2026-05-06\t2026-05-07\t2026-05-07\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tpay\t\tS8\t\t최유진\t할부 수수료 부과 기준 안내 요청
PAY-127\t2026-05-08\t2026-05-11\t2026-05-11\tBug\tClosed\tFixed\tHigh\t\t\t\tpay\t\tS9\t\t정우성\t토스페이 결제 취소 API 재시도 로직 누락
PAY-128\t2026-05-27\t2026-05-28\t2026-05-28\tBug\tClosed\tCannot Reproduce\tLow\t재현불가\t\t\tpay\t\tS9\t\t이서연\t특정 안드로이드 기종 키패드 가림
PAY-129\t2026-05-29\t2026-06-01\t2026-06-01\tBug\tClosed\tFixed\tHigh\t\t\t\tpay\t\tS9\tS10\t박지훈\t대량 정산 리포트 생성 시 타임아웃
PAY-130\t2026-06-02\t2026-06-04\t2026-06-04\tBug\tClosed\tDuplicate\tMedium\t\t\t\tpay\t\tS10\t\t이서연\t결제 버튼 연타 시 중복 주문 생성
PAY-131\t2026-06-04\t2026-06-05\t2026-06-05\tBug\tClosed\tFixed\tCritical\t\t\t\tpay\t\tS10\t\t김민수\t부분환불 영수증 PDF 총액 불일치
PAY-132\t2026-06-10\t2026-06-11\t2026-06-11\tBug\tDone\tFixed\tMedium\t\t\t\tpay\t\tS10\t\t박지훈\t세금계산서 역발행 이메일 발송 실패
PAY-133\t2026-06-12\t2026-06-15\t2026-06-15\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tpay\t\tS10\t\t최유진\t현금영수증 자진발급 번호 안내 문의
PAY-134\t2026-06-19\t2026-06-22\t2026-06-22\tBug\tClosed\tFixed\tHigh\t\t\t\tpay\t\tS11\t\t김민수\t간편결제 비밀번호 재설정 오류
PAY-135\t2026-06-22\t2026-06-23\t2026-06-23\tBug\tClosed\tDuplicate\tLow\tdup\t\t\tpay\t\tS11\t\t이서연\t간편결제 카드 등록 시 3DS 인증 실패
PAY-136\t2026-06-25\t2026-06-26\t2026-06-26\tBug\tDone\tFixed\tHigh\t\t\t\tpay\t\tS11\t\t박지훈\t해외결제 취소 환차손 계산 오차
PAY-137\t2026-06-26\t2026-06-27\t\tBug\tQA Testing\tUnresolved\tHigh\tunresolved-check\t\t\tpay\t\tS11\t\t박지훈\t신규 간편결제 본인확인 모듈 QA 검증 중
AUTH-201\t2026-01-06\t2026-01-07\t2026-01-07\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS1\t\t한지민\tSSO 로그인 리다이렉트 루프 발생
AUTH-202\t2026-01-07\t2026-01-08\t2026-01-08\tBug\tClosed\tDuplicate\tMedium\t중복\t\t\tauth\t\tS1\t\t한지민\tSSO 리다이렉트 무한반복
AUTH-203\t2026-01-09\t2026-01-12\t2026-01-12\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tauth\t\tS1\t\t강동원\t비밀번호 만료 안내 팝업 미노출
AUTH-204\t2026-01-19\t2026-01-20\t2026-01-20\tBug\tDone\tFixed\tCritical\t\t\t\tauth\toauth\tS2\t\t윤아영\t카카오 OAuth 신규가입 닉네임 특수문자 오류
AUTH-205\t2026-01-21\t2026-01-22\t2026-01-22\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS2\t\t한지민\t휴면 해제 시 2FA 토큰 검증 누락
AUTH-206\t2026-01-23\t2026-01-26\t2026-01-26\tBug\tClosed\tInvalid\tLow\tqa오탐\t\t\tauth\t\tS2\t\t강동원\t테스트 계정 2차 인증 우회 오탐
AUTH-207\t2026-02-11\t2026-02-12\t2026-02-12\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS3\t\t한지민\t리프레시 토큰 만료 시 자동 로그아웃 누락
AUTH-208\t2026-02-13\t2026-02-13\t2026-02-13\tBug\tClosed\tCannot Reproduce\tLow\t재현불가\t\t\tauth\t\tS3\t\t윤아영\t구형 태블릿 생체인증 팝업 지연
AUTH-209\t2026-02-19\t2026-02-20\t2026-02-20\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS4\t\t강동원\t휴대폰 본인인증 재전송 카운트 오류
AUTH-210\t2026-02-20\t2026-02-20\t2026-02-20\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tauth\t\tS4\t\t한지민\t중복 로그인 허용 정책 확인 요청
AUTH-211\t2026-03-03\t2026-03-04\t2026-03-04\tBug\tClosed\tFixed\tCritical\t결함확정\t\t\tauth\t\tS5\t\t한지민\t탈퇴 회원 동일 이메일 재가입 차단 오류
AUTH-212\t2026-03-05\t2026-03-06\t2026-03-06\tBug\tClosed\tDuplicate\tMedium\tdup\t\t\tauth\t\tS5\t\t강동원\t본인인증 SMS 재전송 타이머 오류
AUTH-213\t2026-03-25\t2026-03-26\t2026-03-26\tBug\tClosed\tWon't Do\tLow\t보류\t\t\tauth\t\tS6\t\t강동원\t사내 VPN 접속 시 CAPTCHA 빈도 조정
AUTH-214\t2026-03-27\t2026-03-30\t2026-03-30\tBug\tDone\tFixed\tHigh\t\t\t\tauth\t\tS6\t\t윤아영\t네이버 간편로그인 세션 타임아웃 오류
AUTH-215\t2026-03-31\t2026-04-01\t2026-04-01\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS6\tS7\t한지민\t비밀번호 연속 오류 잠금 해제 지연
AUTH-216\t2026-04-03\t2026-04-06\t2026-04-06\tBug\tClosed\tNot a Bug\tLow\t단순문의\t\t\tauth\t\tS7\t\t강동원\t소셜 계정 이메일 변경 불가 정책 문의
AUTH-217\t2026-04-09\t2026-04-10\t2026-04-10\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS7\t\t한지민\t권한 회수 후 API 토큰 즉시 무효화 누락
AUTH-218\t2026-04-13\t2026-04-14\t2026-04-14\tBug\tClosed\tDuplicate\tMedium\t중복\t\t\tauth\t\tS7\t\t윤아영\t권한 삭제 후 토큰 유지 현상
AUTH-219\t2026-04-15\t2026-04-16\t\tBug\tClosed\t\tMedium\t\t\t\tauth\t\tS8\t\t강동원\t비밀번호 재설정 메일 스팸함 분류 헤더 오류
AUTH-220\t2026-04-17\t2026-04-20\t\tBug\tIn Progress\tUnresolved\tHigh\t\t\t\tauth\toauth\tS8\t\t윤아영\tApple 로그인 이메일 비공개 계정 매핑 오류
AUTH-221\t2026-05-06\t2026-05-07\t2026-05-07\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS8\t\t한지민\t동일 기기 멀티계정 전환 시 캐시 잔존
AUTH-222\t2026-05-08\t2026-05-11\t2026-05-11\tBug\tClosed\tInvalid\tLow\tqa오탐\t\t\tauth\t\tS9\t\t강동원\tQA 테스트 계정 접근권한 미부여 이슈
AUTH-223\t2026-05-18\t2026-05-19\t2026-05-19\tBug\tDone\tFixed\tMedium\t\t\t\tauth\t\tS9\t\t윤아영\tMFA 백업코드 사용 후 미소모 버그
AUTH-224\t2026-05-21\t2026-05-22\t2026-05-22\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS9\t\t한지민\tPASS 인증 콜백 상태값 검증 누락
AUTH-225\t2026-05-27\t2026-05-28\t2026-05-28\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tauth\t\tS9\t\t강동원\t생체인증 미지원 기기 대체 수단 문의
AUTH-226\t2026-06-08\t2026-06-09\t2026-06-09\tBug\tClosed\tFixed\tCritical\t\t\t\tauth\t\tS10\t\t윤아영\tOIDC 서명키 로테이션 시 인증 전체 실패
AUTH-227\t2026-06-11\t2026-06-12\t2026-06-12\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tauth\t\tS10\t\t강동원\t신규 기기 로그인 알림 메일 1회성 발송 확인
AUTH-228\t2026-06-15\t2026-06-16\t2026-06-16\tBug\tClosed\tFixed\tHigh\t\t\t\tauth\t\tS11\t\t윤아영\t세션 만료 후 재로그인 리다이렉트 누락
AUTH-229\t2026-06-17\t2026-06-18\t\tBug\tOpen\tDuplicate\tMedium\tdup\t\t\tauth\t\tS11\t\t한지민\tSSO 로그인 리다이렉트 루프 발생
SRCH-301\t2026-01-12\t2026-01-13\t2026-01-13\tBug\tClosed\tFixed\tHigh\t\t\t\tsearch\t\tS1\t\t오세훈\t초성 검색 시 ㄱ 결과 누락 및 지연
SRCH-302\t2026-01-15\t2026-01-16\t2026-01-16\tBug\tClosed\tDuplicate\tLow\tdup\t\t\tsearch\t\tS1\t\t오세훈\t초성 검색 누락 중복
SRCH-303\t2026-01-20\t2026-01-21\t2026-01-21\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tsearch\t\tS2\t\t서현진\t신규 상품 부스팅 가중치 정상 동작 확인
SRCH-304\t2026-01-23\t2026-01-26\t2026-01-26\tBug\tDone\tFixed\tHigh\t\t\t\tsearch\t\tS2\t\t오세훈\t동의어 사전 반영 지연으로 결과 0건
SRCH-305\t2026-02-02\t2026-02-03\t2026-02-03\tBug\tClosed\tFixed\tHigh\t\t\t\tsearch\t\tS3\t\t오세훈\t브랜드 다중 선택 시 AND 조건 오작동
SRCH-306\t2026-02-05\t2026-02-06\t2026-02-06\tBug\tClosed\tDuplicate\tMedium\tdup\t\t\tsearch\t\tS3\t\t서현진\t브랜드 필터 다중선택 오류
SRCH-307\t2026-02-09\t2026-02-10\t2026-02-10\tBug\tClosed\tInvalid\tLow\tinvalid\t\t\tsearch\t\tS3\t\t서현진\tQA 환경 더미 데이터 추천 노출 오류
SRCH-308\t2026-02-12\t2026-02-13\t2026-02-13\tBug\tDone\tFixed\tHigh\t\t\t\tsearch\t\tS3\t\t오세훈\t인기 검색어 캐시 만료 시 빈 목록 노출
SRCH-309\t2026-03-09\t2026-03-10\t2026-03-10\tBug\tDone\tFixed\tHigh\t\t\t\tsearch\t\tS5\t\t오세훈\t최근 본 상품 중복 추천 제거 누락
SRCH-310\t2026-03-12\t2026-03-13\t2026-03-13\tBug\tClosed\tCannot Reproduce\tMedium\t재현불가\t\t\tsearch\t\tS5\t\t서현진\t특정 브라우저 가격 필터 초기화 현상
SRCH-311\t2026-03-17\t2026-03-18\t2026-03-18\tBug\tClosed\tFixed\tHigh\t\t\t\tsearch\t\tS6\t\t오세훈\t오타 교정 사전 업데이트 누락
SRCH-312\t2026-03-20\t2026-03-23\t2026-03-23\tBug\tClosed\tFixed\tMedium\t\t\t\tsearch\t\tS6\t\t서현진\t자동완성 한글 자소 분리 매칭 실패
SRCH-313\t2026-04-02\t2026-04-03\t2026-04-03\tBug\tClosed\tFixed\tCritical\t\t\t\tsearch\tindex\tS7\t\t오세훈\t야간 증분 색인 배치 메모리 누수
SRCH-314\t2026-04-06\t2026-04-07\t2026-04-07\tBug\tClosed\tInvalid\tLow\t테스트오류\t\t\tsearch\t\tS7\t\t서현진\t부하테스트 트래픽 섞임으로 CTR 왜곡
SRCH-315\t2026-04-08\t2026-04-09\t2026-04-09\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tsearch\t\tS7\t\t오세훈\t품절 상품 하단 정렬 기준 확인
SRCH-316\t2026-04-27\t2026-04-28\t2026-04-28\tBug\tDone\tFixed\tMedium\t\t\t\tsearch\t\tS8\t\t오세훈\t비회원 추천 API 응답 지연
SRCH-317\t2026-04-29\t2026-04-30\t\tBug\tOpen\tUnresolved\tMedium\t\t\t\tsearch\t\tS8\t\t서현진\t카테고리 Depth 3 선택 시 배지 미표시
SRCH-318\t2026-05-04\t2026-05-06\t2026-05-06\tBug\tClosed\tFixed\tHigh\t\t\t\tsearch\t\tS8\t\t오세훈\t가격 범위 필터 최댓값 입력 초기화
SRCH-319\t2026-05-07\t2026-05-08\t2026-05-08\tBug\tClosed\tFixed\tHigh\t\t\t\tsearch\t\tS9\t\t오세훈\t한영 전환 오타 보정 실패
SRCH-320\t2026-05-14\t2026-05-15\t2026-05-15\tBug\tClosed\tDuplicate\tMedium\t중복\t\t\tsearch\t\tS9\t\t서현진\t한영키 오타검색 오류
SRCH-321\t2026-05-18\t2026-05-19\t2026-05-19\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tsearch\t\tS9\t\t오세훈\t금칙어 포함 상품 미노출 정책 확인
SRCH-322\t2026-05-21\t2026-05-22\t2026-05-22\tBug\tDone\tFixed\tHigh\t\t\t\tsearch\t\tS9\t\t오세훈\t유사 상품 추천 중복 제거 누락
SRCH-323\t2026-06-09\t2026-06-10\t2026-06-10\tBug\tDone\tFixed\tHigh\t\t\t\tsearch\t\tS10\t\t오세훈\t개인화 추천 모델 배포 롤백 이슈
SRCH-324\t2026-06-12\t2026-06-15\t2026-06-15\tBug\tClosed\tFixed\tMedium\t\t\t\tsearch\t\tS10\t\t서현진\t연관 검색어 중복 공백 표시
SRCH-325\t2026-06-16\t2026-06-17\t2026-06-17\tBug\tClosed\tDuplicate\tLow\tdup\t\t\tsearch\t\tS11\t\t오세훈\t초성 검색 결과 누락 재발
SRCH-326\t2026-06-19\t2026-06-22\t2026-06-22\tBug\tClosed\tFixed\tHigh\t\t\t\tsearch\t\tS11\t\t서현진\t모바일 음성검색 쿼리 인코딩 오류`;

const SAMPLE_PART2_TSV = `${SAMPLE_HEADER}
PAY-103\t2026-01-09\t2026-01-14\t2026-01-14\tBug\tClosed\tDuplicate\tCritical\t중복스냅샷\t\t\tpay\t\tS1\t\t박지훈\t[중복스냅샷] 월말 정산 배치 금액 소수점 절사 오차
APP-401\t2026-01-08\t2026-01-09\t2026-01-09\tBug\tClosed\tFixed\tHigh\tios\tpush\t\tapp\t\tS1\t\t송중기\tiOS 19 포그라운드 푸시 배지 미갱신
APP-402\t2026-01-12\t2026-01-13\t2026-01-13\tBug\tClosed\tDuplicate\tMedium\tdup\t\t\tapp\t\tS1\t\t송중기\t푸시 배지 카운트 미갱신
APP-403\t2026-01-14\t2026-01-15\t2026-01-15\tBug\tClosed\tFixed\tHigh\tdeeplink\t\t\tapp\t\tS2\t\t김태리\t외부 딥링크 진입 시 뒤로가기 앱 종료
APP-404\t2026-01-16\t2026-01-19\t2026-01-19\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tapp\t\tS2\t\t송중기\t스플래시 화면 대기시간 안내 문의
APP-405\t2026-01-29\t2026-01-30\t2026-01-30\tBug\tDone\tFixed\tCritical\twebview\tcrash\tandroid\tapp\twebview\tS2\tS3\t송중기\t웹뷰 파일 업로드 시 앱 크래시
APP-406\t2026-02-02\t2026-02-03\t2026-02-03\tBug\tClosed\tWon't Do\tLow\t보류\t\t\tapp\t\tS3\t\t김태리\t폴더블 펼침 화면 폰트 미세 정렬
APP-407\t2026-02-04\t2026-02-05\t2026-02-05\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tapp\t\tS3\t\t송중기\t다크모드 시스템 설정 연동 문의
APP-408\t2026-02-23\t2026-02-24\t2026-02-24\tBug\tClosed\tFixed\tHigh\t\t\t\tapp\t\tS4\t\t김태리\t안드로이드 백그라운드 알림 수신 지연
APP-409\t2026-02-26\t2026-02-27\t2026-02-27\tBug\tClosed\tDuplicate\tMedium\tdup\t\t\tapp\t\tS4\t\t송중기\t딥링크 파라미터 누락
APP-410\t05/03/2026\t08/03/2026\t08/03/2026\tBug\tClosed\tFixed\tHigh\tcache\t\t\tapp\t\tS5\t\t김태리\t이미지 캐시 누적 용량 초과로 느려짐
APP-411\t16/03/2026\t17/03/2026\t17/03/2026\tBug\tClosed\tCannot Reproduce\tLow\t재현불가\t\t\tapp\t\tS5\t\t김태리\t특정 통신사 환경 웹뷰 로딩 실패
APP-412\t18/03/2026\t19/03/2026\t19/03/2026\tBug\tClosed\tDuplicate\tMedium\tdup\t\t\tapp\t\tS5\t\t송중기\t이미지 캐시 용량 미정리 중복
APP-413\t2026-03-20\t2026-03-23\t2026-03-23\tBug\tDone\tFixed\tHigh\t\t\t\tapp\t\tS6\t\t김태리\t태블릿 가로모드 바텀시트 잘림
APP-414\t2026-04-13\t2026-04-14\t2026-04-14\tBug\tClosed\tFixed\tHigh\t\t\t\tapp\t\tS7\t\t김태리\tQR 스캔 후 플래시 미소등 오류
APP-415\t2026-04-16\t2026-04-17\t2026-04-17\tBug\tClosed\tInvalid\tLow\tqa오탐\t\t\tapp\t\tS7\t\t김태리\t에뮬레이터 카메라 회전 오류
APP-416\t2026-04-20\t2026-04-21\t2026-04-21\tBug\tDone\tFixed\tHigh\t\t\t\tapp\t\tS8\t\t송중기\t야간 방해금지 시간대 알림 발송 버그
APP-417\t2026-04-22\t2026-04-23\t2026-04-23\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tapp\t\tS8\t\t송중기\t카메라 권한 거부 시 안내 팝업 확인
APP-418\t2026-05-26\t2026-05-27\t2026-05-27\tBug\tClosed\tFixed\tMedium\t\t\t\tapp\t\tS9\t\t김태리\t안드로이드 예측 뒤로가기 제스처 오류
APP-419\t2026-05-28\t2026-05-29\t2026-05-29\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tapp\t\tS9\t\t송중기\t노치 영역 안전 여백 확대 문의
APP-420\t2026-06-01\t2026-06-02\t\tBug\tIn Progress\tUnresolved\tHigh\t\t\t\tapp\t\tS10\t\t김태리\tFCM 토큰 갱신 실패 로그 확인
APP-421\t2026-06-04\t2026-06-05\t2026-06-05\tBug\tDone\tFixed\tHigh\t\t\t\tapp\t\tS10\t\t송중기\t위젯 데이터 갱신 주기 누락
APP-422\t2026-06-11\t2026-06-12\t2026-06-12\tBug\tClosed\tFixed\tHigh\t\t\t\tapp\t\tS10\t\t송중기\tiOS 19 웹뷰 쿠키 동기화 누락
APP-423\t2026-06-15\t2026-06-16\t2026-06-16\tBug\tClosed\tDuplicate\tMedium\tduplicate\t\t\tapp\t\tS11\t\t송중기\t웹뷰 로그인 쿠키 풀림 중복
APP-424\t2026-06-18\t2026-06-19\t\tBug\tClosed\t\tMedium\t\t\t\tapp\t\tS11\t\t김태리\t연속 촬영 시 메모리 릭 강제종료
APP-425\t2026-06-19\t2026-06-22\t2026-06-22\tBug\tClosed\tFixed\tHigh\t\t\t\tapp\t\tS11\t\t송중기\t공유하기 시트 썸네일 미노출
APP-426\t2026-06-23\t2026-06-24\t2026-06-24\tBug\tDone\tFixed\tMedium\t\t\t\tapp\t\tS11\t\t김태리\t앱 버전 체크 팝업 중복 노출
ORD-501\t2026-01-13\t2026-01-14\t2026-01-14\tBug\tClosed\tFixed\tCritical\t\t\t\torder\t\tS1\t\t류준열\t장바구니 수량 변경 후 주문금액 미갱신
ORD-502\t2026-01-16\t2026-01-19\t2026-01-19\tBug\tClosed\tDuplicate\tMedium\t중복\t\t\torder\t\tS2\t\t류준열\t장바구니 금액 합계 안맞음
ORD-503\t2026-01-20\t2026-01-21\t2026-01-21\tBug\tClosed\tFixed\tHigh\t\t\t\torder\t\tS2\t\t전여빈\t도서산간 배송비 자동 추가 누락
ORD-504\t2026-01-22\t2026-01-23\t2026-01-23\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\torder\t\tS2\t\t전여빈\t제주 추가배송비 노출 시점 문의
ORD-505\t2026-02-25\t2026-02-26\t2026-02-26\tBug\tDone\tFixed\tHigh\t\t\t\torder\t\tS4\t\t류준열\t묶음배송 송장번호 분리 저장 오류
ORD-506\t2026-02-27\t2026-03-03\t2026-03-03\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\torder\t\tS4\tS5\t전여빈\t출고 완료 후 배송지 변경 불가 문의
ORD-507\t2026-03-03\t2026-03-04\t2026-03-04\tBug\tClosed\tCannot Reproduce\tLow\t재현불가\t\t\torder\t\tS5\t\t류준열\t특정 쿠폰 조합 주문 실패 간헐 발생
ORD-508\t2026-03-06\t2026-03-09\t2026-03-09\tBug\tClosed\tFixed\tCritical\t\t\t\torder\t\tS5\t\t전여빈\t동시 주문 시 재고 마이너스 차감 오류
ORD-509\t2026-03-16\t2026-03-17\t2026-03-17\tBug\tClosed\tDuplicate\tHigh\tdup\t\t\torder\t\tS5\t\t전여빈\t재고 음수 발생 중복 제보
ORD-510\t2026-03-18\t2026-03-19\t2026-03-19\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\torder\t\tS6\t\t류준열\t예약배송 주문 취소 가능 시점 문의
ORD-511\t2026-03-20\t2026-03-23\t2026-03-23\tBug\tClosed\tFixed\tHigh\t\t\t\torder\t\tS6\t\t전여빈\t취소 요청 후 송장 입력 차단 누락
ORD-512\t2026-04-06\t2026-04-07\t2026-04-07\tBug\tClosed\tFixed\tHigh\t\t\t\torder\t\tS7\t\t류준열\t반품 수거지 주소록 기본값 미반영
ORD-513\t2026-04-09\t2026-04-10\t2026-04-10\tBug\tClosed\tWon't Do\tLow\t보류\t\t\torder\t\tS7\t\t전여빈\t해외배송 통관번호 안내 문구 개선
ORD-514\t2026-04-13\t2026-04-14\t2026-04-14\tBug\tDone\tFixed\tHigh\t\t\t\torder\t\tS7\t\t류준열\t배송완료 웹훅 지연으로 적립금 미지급
ORD-515\t2026-04-16\t2026-04-17\t2026-04-17\tBug\tClosed\tFixed\tMedium\t\t\t\torder\t\tS7\t\t전여빈\t선물하기 수락 만료 자동취소 누락
ORD-516\t2026-05-04\t2026-05-06\t2026-05-06\tBug\tClosed\tFixed\tMedium\t\t\t\torder\t\tS8\t\t전여빈\t부분교환 재주문 시 배송비 이중 부과
ORD-517\t2026-05-06\t2026-05-07\t2026-05-07\tBug\tClosed\tDuplicate\tLow\t중복\t\t\torder\t\tS8\t\t류준열\t교환 주문 배송비 중복 청구
ORD-518\t2026-05-08\t2026-05-11\t\tBug\tOpen\tFixed\tMedium\t\t\t\torder\t\tS9\t\t전여빈\t택배사 추적 API 타임아웃 재시도
ORD-519\t2026-05-18\t2026-05-19\t2026-05-19\tBug\tClosed\tFixed\tHigh\t\t\t\torder\t\tS9\t\t류준열\t합포장 박스 수량 계산 오류
ORD-520\t2026-05-20\t2026-05-21\t2026-05-21\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\torder\t\tS9\t\t전여빈\t냉동·상온 분리배송 수수료 기준 문의
ORD-521\t2026-05-22\t2026-05-26\t2026-05-26\tBug\tDone\tFixed\tHigh\t\t\t\torder\t\tS9\t\t류준열\t송장 출력 후 주소 수정 불가 처리 누락
ORD-522\t2026-06-10\t2026-06-11\t2026-06-11\tBug\tClosed\tFixed\tHigh\t\t\t\torder\t\tS10\t\t류준열\t새벽배송 마감시간 1분 오차 오류
ORD-523\t2026-06-15\t2026-06-16\t2026-06-16\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\torder\t\tS11\t\t전여빈\t주말 주문 월요일 출고 정책 안내
ORD-524\t2026-06-17\t2026-06-18\t2026-06-18\tBug\tClosed\tFixed\tMedium\t\t\t\torder\t\tS11\t\t류준열\t공동현관 출입번호 특수문자 깨짐
ORD-525\t2026-06-19\t2026-06-22\t2026-06-22\tBug\tClosed\tDuplicate\tLow\tdup\t\t\torder\t\tS11\t\t전여빈\t새벽배송 마감시간 오차 중복 제보
ADM-601\t2026-01-27\t2026-01-28\t2026-01-28\tBug\tClosed\tFixed\tMedium\t\t\t\tadmin\t\tS2\t\t문가영\t회원 검색 조건 초기화 버튼 미작동
ADM-602\t2026-01-29\t2026-01-30\t2026-01-30\tQuestion\tClosed\tNot a Bug\tLow\t단순문의\t\t\tadmin\t\tS2\t\t차은우\t관리자 엑셀 일괄 업로드 양식 문의
ADM-603\t2026-02-02\t2026-02-03\t2026-02-03\tBug\tClosed\tInvalid\tLow\tqa오탐\t\t\tadmin\t\tS3\t\t문가영\t권한 없는 계정 통계 메뉴 비노출
ADM-604\t2026-02-04\t2026-02-05\t2026-02-05\tBug\tDone\tFixed\tHigh\t\t\t\tadmin\t\tS3\t\t차은우\t운영자 접속 IP 화이트리스트 누락
ADM-605\t2026-02-12\t2026-02-13\t2026-02-13\tBug\tClosed\tFixed\tHigh\t\t\t\tadmin\t\tS3\t\t차은우\t프로모션 쿠폰 대량 발급 타임아웃
ADM-606\t2026-02-19\t2026-02-20\t2026-02-20\tBug\tClosed\tDuplicate\tLow\tdup\t\t\tadmin\t\tS4\t\t문가영\t쿠폰 일괄 생성 504 에러 중복
ADM-607\t2026-02-23\t2026-02-24\t2026-02-24\tBug\tClosed\tCannot Reproduce\tLow\t정보부족\t\t\tadmin\t\tS4\t\t차은우\t특정 해상도 사이드바 스크롤 잘림
ADM-608\t2026-03-19\t2026-03-20\t2026-03-20\tBug\tDone\tFixed\tHigh\t\t\t\tadmin\t\tS6\t\t문가영\t배너 예약 노출 시간대 UTC 오차
ADM-609\t2026-03-23\t2026-03-24\t2026-03-24\tBug\tClosed\tNot a Bug\tLow\t스펙\t\t\tadmin\t\tS6\t\t차은우\t삭제된 게시글 복구 불가 정책 확인
ADM-610\t2026-03-26\t2026-03-27\t2026-03-27\tBug\tClosed\tFixed\tMedium\t\t\t\tadmin\t\tS6\t\t문가영\t감사로그 CSV 다운로드 한글 깨짐
ADM-611\t2026-03-30\t2026-03-31\t2026-03-31\tBug\tClosed\tFixed\tHigh\t\t\t\tadmin\t\tS6\t\t차은우\t대시보드 기간 필터 초기화 오류
ADM-612\t2026-04-20\t2026-04-21\t2026-04-21\tBug\tClosed\tFixed\tHigh\t\t\t\tadmin\t\tS8\t\t차은우\t정산 대사 화면 필터 적용 시 페이지 리셋
ADM-613\t2026-04-23\t2026-04-24\t2026-04-24\tBug\tClosed\tWon't Do\tLow\t보류\t\t\tadmin\t\tS8\t\t문가영\t관리자 다크모드 테이블 색상 미세 조정
ADM-614\t2026-04-27\t2026-04-28\t\tBug\tOpen\tUnresolved\tLow\t\t\t\tadmin\t\tS8\t\t차은우\t공지사항 임시저장 미리보기 정렬 확인
ADM-615\t2026-04-29\t2026-04-30\t2026-04-30\tBug\tClosed\tFixed\tHigh\t\t\t\tadmin\t\tS8\t\t문가영\t정산 마감 승인 반려 사유 미저장
ADM-616\t2026-05-12\t2026-05-13\t2026-05-13\tBug\tClosed\tFixed\tHigh\t\t\t\tadmin\t\tS9\t\t문가영\t상품 일괄 가격수정 승인 결재 누락
ADM-617\t2026-05-15\t2026-05-18\t2026-05-18\tBug\tClosed\tDuplicate\tMedium\t중복\t\t\tadmin\t\tS9\t\t차은우\t가격 일괄수정 승인 오류 중복
ADM-618\t2026-05-18\t2026-05-19\t2026-05-19\tBug\tClosed\tNot a Bug\tLow\t정상동작\t\t\tadmin\t\tS9\t\t문가영\t비밀번호 초기화 링크 10분 만료 확인
ADM-619\t2026-05-20\t2026-05-21\t2026-05-21\tBug\tDone\tFixed\tHigh\t\t\t\tadmin\t\tS9\t\t차은우\t카테고리 순서 저장 후 리프레시 오류
ADM-620\t2026-06-16\t2026-06-17\t2026-06-17\tBug\tDone\tFixed\tHigh\t\t\t\tadmin\t\tS11\t\t차은우\t실시간 매출 대시보드 날짜 경계 오류
ADM-621\t2026-06-19\t2026-06-22\t2026-06-22\tBug\tClosed\tFixed\tMedium\t\t\t\tadmin\t\tS11\t\t문가영\t운영자 권한 변경 즉시 반영 누락
ADM-622\t2026-06-23\t2026-06-24\t2026-06-24\tBug\tClosed\tInvalid\tLow\tqa오탐\t\t\tadmin\t\tS11\t\t차은우\t비활성 운영자 로그인 차단 확인
ADM-623\t2026-06-26\t2026-06-29\t2026-06-29\tBug\tClosed\tFixed\tHigh\t\t\t\tadmin\t\tS11\t\t문가영\t대량 주문내역 다운로드 메모리 초과`;

export const SAMPLE_PREFIX_NAMES: Record<string, string> = {
  PAY: '서비스A',
  AUTH: '서비스B',
  SRCH: '서비스C',
  APP: '서비스D',
  ORD: '서비스E',
  ADM: '서비스F',
};

export function createEmptyDatasets(): DatasetConfig[] {
  return [
    {
      id: 'ds-main',
      serviceName: '샘플A',
      rawText: '',
      delimiter: 'auto',
      headerRow: 0,
      mapping: {},
      dateOrder: 'MDY',
    },
  ];
}

function buildSampleDataset(
  id: string,
  serviceName: string,
  sourceFileName: string,
  rawText: string,
  dateOrder: 'MDY' | 'DMY'
): DatasetConfig {
  const delim = detectDelimiter(rawText);
  const rows = parseDelimited(rawText, delim);
  const headerRow = autoDetectHeaderRow(rows);
  const headers = (rows[headerRow] || []).map((h, i) => h.trim() || `열 ${i + 1}`);
  const mapping = autoMapColumns(headers);

  return {
    id,
    serviceName,
    sourceFileName,
    rawText,
    delimiter: 'auto',
    headerRow,
    mapping,
    dateOrder,
  };
}

interface ServiceExtraSpec {
  prefix: string;
  startNum: number;
  component: string;
  assignees: string[];
  extraCount: number;
  windows: Array<{ sprint: string; created: string; resolved: string }>;
  summaries: string[];
}

const SAMPLE_SERVICE_SPECS_PART1: ServiceExtraSpec[] = [
  {
    prefix: 'PAY',
    startNum: 1001,
    component: 'pay',
    assignees: ['김민수', '이서연', '박지훈', '최유진', '정우성'],
    extraCount: 130,
    windows: [
      { sprint: 'S1', created: '2026-01-06', resolved: '2026-01-07' },
      { sprint: 'S2', created: '2026-01-20', resolved: '2026-01-21' },
      { sprint: 'S3', created: '2026-02-03', resolved: '2026-02-04' },
      { sprint: 'S4', created: '2026-02-20', resolved: '2026-02-23' },
      { sprint: 'S5', created: '2026-03-06', resolved: '2026-03-09' },
      { sprint: 'S6', created: '2026-03-16', resolved: '2026-03-17' },
      { sprint: 'S7', created: '2026-04-06', resolved: '2026-04-07' },
      { sprint: 'S8', created: '2026-04-20', resolved: '2026-04-21' },
      { sprint: 'S9', created: '2026-05-06', resolved: '2026-05-07' },
      { sprint: 'S10', created: '2026-06-02', resolved: '2026-06-03' },
      { sprint: 'S10', created: '2026-06-11', resolved: '2026-06-12' },
      { sprint: 'S11', created: '2026-06-22', resolved: '2026-06-23' },
    ],
    summaries: [
      '간편결제 승인 응답 코드 매핑 오류',
      '정산 내역 합계 소수점 절사 불일치',
      '부분취소 할인금액 재계산 누락',
      '법인카드 한도 검증 예외 처리 누락',
      '결제 콜백 재시도 중복 방지 오작동',
      '현금영수증 발급 요청 타임아웃',
      '가상계좌 입금 확인 상태 지연',
      '해외카드 환율 기준일 적용 오차',
      '정기결제 갱신 실패 알림 미발송',
      '세금계산서 역발행 필드 누락',
    ],
  },
  {
    prefix: 'AUTH',
    startNum: 1001,
    component: 'auth',
    assignees: ['한지민', '강동원', '윤아영'],
    extraCount: 265,
    windows: [
      { sprint: 'S1', created: '2026-01-07', resolved: '2026-01-08' },
      { sprint: 'S2', created: '2026-01-20', resolved: '2026-01-21' },
      { sprint: 'S3', created: '2026-02-12', resolved: '2026-02-13' },
      { sprint: 'S5', created: '2026-03-04', resolved: '2026-03-05' },
      { sprint: 'S6', created: '2026-03-27', resolved: '2026-03-30' },
      { sprint: 'S7', created: '2026-04-13', resolved: '2026-04-14' },
      { sprint: 'S8', created: '2026-05-07', resolved: '2026-05-08' },
      { sprint: 'S9', created: '2026-05-20', resolved: '2026-05-21' },
      { sprint: 'S10', created: '2026-06-11', resolved: '2026-06-12' },
    ],
    summaries: [
      'SSO 로그인 리다이렉트 파라미터 유실',
      '2FA 인증번호 재전송 제한 오류',
      '리프레시 토큰 갱신 경쟁 상태',
      '휴면 해제 후 권한 캐시 미갱신',
      '소셜 계정 연동 해제 API 오류',
      '비밀번호 만료 안내 주기 불일치',
      '본인인증 콜백 서명 검증 실패',
      '다중 기기 세션 만료 동기화 누락',
    ],
  },
  {
    prefix: 'SRCH',
    startNum: 1001,
    component: 'search',
    assignees: ['오세훈', '서현진'],
    extraCount: 240,
    windows: [
      { sprint: 'S1', created: '2026-01-15', resolved: '2026-01-16' },
      { sprint: 'S3', created: '2026-02-05', resolved: '2026-02-06' },
      { sprint: 'S5', created: '2026-03-12', resolved: '2026-03-13' },
      { sprint: 'S7', created: '2026-04-03', resolved: '2026-04-06' },
      { sprint: 'S8', created: '2026-04-29', resolved: '2026-04-30' },
      { sprint: 'S9', created: '2026-05-18', resolved: '2026-05-19' },
      { sprint: 'S10', created: '2026-06-12', resolved: '2026-06-15' },
    ],
    summaries: [
      '초성 검색 결과 정렬 순서 불일치',
      '브랜드 다중 필터 해제 미반영',
      '자동완성 특수문자 이스케이프 오류',
      '증분 색인 지연으로 신규 상품 누락',
      '가격 범위 필터 경계값 제외 현상',
      '동의어 사전 반영 시 캐시 미무효화',
      '연관 검색어 중복 노출 오류',
      '품절 상품 제외 옵션 오작동',
    ],
  },
];

const SAMPLE_SERVICE_SPECS_PART2: ServiceExtraSpec[] = [
  {
    prefix: 'APP',
    startNum: 1001,
    component: 'app',
    assignees: ['송중기', '김태리'],
    extraCount: 252,
    windows: [
      { sprint: 'S1', created: '2026-01-12', resolved: '2026-01-13' },
      { sprint: 'S2', created: '2026-01-30', resolved: '2026-02-02' },
      { sprint: 'S4', created: '2026-02-24', resolved: '2026-02-25' },
      { sprint: 'S5', created: '2026-03-05', resolved: '2026-03-06' },
      { sprint: 'S5', created: '2026-03-17', resolved: '2026-03-18' },
      { sprint: 'S7', created: '2026-04-15', resolved: '2026-04-16' },
      { sprint: 'S9', created: '2026-05-28', resolved: '2026-05-29' },
      { sprint: 'S11', created: '2026-06-16', resolved: '2026-06-17' },
    ],
    summaries: [
      '푸시 알림 배지 카운트 동기화 누락',
      '딥링크 진입 후 화면 스택 꼬임 현상',
      '웹뷰 파일 선택 취소 시 로딩 고정',
      '백그라운드 복귀 시 세션 재연결 지연',
      '이미지 캐시 용량 초과 자동 정리 실패',
      'QR 스캔 화면 회전 시 카메라 멈춤',
      '다크모드 전환 시 상단바 색상 미반영',
      '앱 위젯 갱신 타이밍 지연 오류',
    ],
  },
  {
    prefix: 'ORD',
    startNum: 1001,
    component: 'order',
    assignees: ['류준열', '전여빈'],
    extraCount: 245,
    windows: [
      { sprint: 'S1', created: '2026-01-16', resolved: '2026-01-19' },
      { sprint: 'S4', created: '2026-02-27', resolved: '2026-03-03' },
      { sprint: 'S6', created: '2026-03-18', resolved: '2026-03-19' },
      { sprint: 'S7', created: '2026-04-09', resolved: '2026-04-10' },
      { sprint: 'S8', created: '2026-05-06', resolved: '2026-05-07' },
      { sprint: 'S9', created: '2026-05-20', resolved: '2026-05-21' },
      { sprint: 'S10', created: '2026-06-15', resolved: '2026-06-16' },
    ],
    summaries: [
      '장바구니 수량 변경 시 할인금액 오차',
      '도서산간 추가배송비 조건 누락',
      '묶음배송 송장번호 매핑 불일치',
      '부분취소 후 재고 복원 지연 오류',
      '예약배송 출고일 계산 경계 오류',
      '반품 수거지 기본값 미적용 현상',
      '선물하기 만료 주문 자동취소 누락',
      '합포장 박스 수량 산정 오류',
    ],
  },
  {
    prefix: 'ADM',
    startNum: 1001,
    component: 'admin',
    assignees: ['문가영', '차은우'],
    extraCount: 237,
    windows: [
      { sprint: 'S2', created: '2026-01-29', resolved: '2026-01-30' },
      { sprint: 'S3', created: '2026-02-16', resolved: '2026-02-17' },
      { sprint: 'S6', created: '2026-03-23', resolved: '2026-03-24' },
      { sprint: 'S8', created: '2026-04-23', resolved: '2026-04-24' },
      { sprint: 'S9', created: '2026-05-15', resolved: '2026-05-18' },
      { sprint: 'S11', created: '2026-06-19', resolved: '2026-06-22' },
    ],
    summaries: [
      '운영자 검색 필터 초기화 미작동',
      '엑셀 일괄 다운로드 날짜 포맷 깨짐',
      '배너 예약 노출 시간대 UTC 오차',
      '감사로그 CSV 한글 인코딩 깨짐',
      '쿠폰 대량 발급 배치 응답 지연',
      '권한 변경 이력 저장 누락 오류',
      '정산 대사 페이지 이동 시 필터 리셋',
      '대시보드 기간 조회 경계일 누락',
    ],
  },
];

const SAMPLE_EXTRA_PRIORITIES = ['High', 'Medium', 'High', 'Critical', 'Medium', 'Low'];
const SAMPLE_FALSE_RESOLUTIONS = ['Duplicate', 'Not a Bug', 'Cannot Reproduce'] as const;

function buildSpecRows(spec: ServiceExtraSpec, keyOffset = 0): string[] {
  const rows: string[] = [];
  for (let i = 0; i < spec.extraCount; i++) {
    const key = `${spec.prefix}-${spec.startNum + keyOffset + i}`;
    const win = spec.windows[i % spec.windows.length];
    const assignee = spec.assignees[i % spec.assignees.length];
    const mod = i % 25;
    const isPending = mod === 24;
    const isFalse = !isPending && (mod === 3 || mod === 8 || mod === 14 || mod === 19);
    const status = isPending ? (i % 2 === 0 ? 'Open' : 'In Progress') : i % 3 === 0 ? 'Done' : 'Closed';
    const resolution = isPending
      ? 'Unresolved'
      : isFalse
        ? SAMPLE_FALSE_RESOLUTIONS[i % SAMPLE_FALSE_RESOLUTIONS.length]
        : 'Fixed';
    const resolved = isPending ? '' : win.resolved;
    const priority = isFalse ? 'Low' : SAMPLE_EXTRA_PRIORITIES[i % SAMPLE_EXTRA_PRIORITIES.length];
    const label = isFalse && resolution === 'Duplicate' ? 'dup' : '';
    const summary = `${spec.summaries[i % spec.summaries.length]} (${i + 1})`;

    rows.push(
      [
        key,
        win.created,
        win.resolved,
        resolved,
        'Bug',
        status,
        resolution,
        priority,
        label,
        '',
        '',
        spec.component,
        '',
        win.sprint,
        '',
        assignee,
        summary,
      ].join('\t')
    );
  }
  return rows;
}

function buildTopAssigneeRows(): string[] {
  const paySpec = SAMPLE_SERVICE_SPECS_PART1[0];
  const validCount = 163;
  const falseCount = 2;
  const totalCount = validCount + falseCount;
  const rows: string[] = [];

  for (let i = 0; i < totalCount; i++) {
    const key = `PAY-${2001 + i}`;
    const win = paySpec.windows[i % paySpec.windows.length];
    const status = i % 3 === 0 ? 'Done' : 'Closed';
    const isFalse = i >= validCount;
    const resolution = isFalse ? (i % 2 === 0 ? 'Duplicate' : 'Not a Bug') : 'Fixed';
    const priority = isFalse ? 'Low' : SAMPLE_EXTRA_PRIORITIES[i % SAMPLE_EXTRA_PRIORITIES.length];
    const label = isFalse && resolution === 'Duplicate' ? 'dup' : '';
    const summary = `${paySpec.summaries[i % paySpec.summaries.length]} (${i + 1})`;

    rows.push(
      [
        key,
        win.created,
        win.resolved,
        win.resolved,
        'Bug',
        status,
        resolution,
        priority,
        label,
        '',
        '',
        'pay',
        '',
        win.sprint,
        '',
        '위타짱짱맨',
        summary,
      ].join('\t')
    );
  }
  return rows;
}

function buildPart1ExtraRows(): string {
  const rows: string[] = [];
  for (const spec of SAMPLE_SERVICE_SPECS_PART1) {
    rows.push(...buildSpecRows(spec));
  }
  rows.push(...buildTopAssigneeRows());
  return rows.join('\n');
}

function buildPart2ExtraRows(): string {
  const rows: string[] = [];
  for (const spec of SAMPLE_SERVICE_SPECS_PART2) {
    rows.push(...buildSpecRows(spec));
  }
  return rows.join('\n');
}

export function createSixServiceSampleDatasets(): {
  datasets: DatasetConfig[];
  prefixNames: Record<string, string>;
} {
  return {
    datasets: [
      buildSampleDataset(
        'ds-sample-part1',
        '샘플A',
        'jira_export_part1.tsv',
        `${SAMPLE_PART1_TSV}\n${buildPart1ExtraRows()}`,
        'MDY'
      ),
      buildSampleDataset(
        'ds-sample-part2',
        '샘플B',
        'jira_export_part2.tsv',
        `${SAMPLE_PART2_TSV}\n${buildPart2ExtraRows()}`,
        'DMY'
      ),
    ],
    prefixNames: { ...SAMPLE_PREFIX_NAMES },
  };
}
