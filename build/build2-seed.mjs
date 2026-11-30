// Step 2: seed example rows (all clearly marked [예시]).
import { api, ids, once, title } from "./notion.mjs";
const DIRECTOR = "1aad872b-594c-81de-9092-00023c0ecde9"; // Manjin Na (원장, workspace owner)
const TEST_PHONE = process.env.TEST_PHONE || (process.env.ALLOWED_TO || "").split(",")[0]; // the only number we may test-send to (from .env)
const rt = (s) => ({ rich_text: [{ type: "text", text: { content: s } }] });
const ttl = (s) => ({ title: title(s) });
const sel = (s) => ({ select: { name: s } });
const msel = (...a) => ({ multi_select: a.map(name => ({ name })) });
const date = (start, end) => ({ date: { start, ...(end ? { end } : {}) } });
const people = (...u) => ({ people: u.map(id => ({ object: "user", id })) });
const rel = (...p) => ({ relation: p.map(id => ({ id })) });
const num = (n) => ({ number: n });
async function row(ds, properties, emoji) {
  const r = await api("POST", "/pages", { parent: { type: "data_source_id", data_source_id: ds }, properties, ...(emoji ? { icon: { type: "emoji", emoji } } : {}) });
  return r.id;
}
const D = (k) => ids[k].ds;

const setThreshold = await once("seed_set_threshold", () => row(D("db_settings"), { "항목": ttl("주의관찰 기준점수"), "숫자 값": num(10), "설명": rt("루브릭 총점(16점 만점)이 이 점수 이하이면 ⚠ 주의관찰로 표시됩니다. 숫자만 바꾸면 바로 적용됩니다.") }));
await once("seed_set_whatsapp", () => row(D("db_settings"), { "항목": ttl("와츠앱 알림 보내기"), "켜기": { checkbox: true }, "설명": rt("체크를 끄면 와츠앱 알림을 보내지 않습니다 (노션 기록은 그대로).") }));
await once("seed_recipient", () => row(D("db_recipients"), { "이름": ttl("[예시] 원장님"), "와츠앱 번호": { phone_number: TEST_PHONE }, "노션 사용자": people(DIRECTOR), "받을 알림": msel("필독 공지", "연차·병가 신청", "긴급 대강"), "사용": { checkbox: true }, "메모": rt("예시 행입니다. 실제 받을 분 번호로 바꾸거나 행을 추가하세요.") }));

const s1 = await once("seed_student1", () => row(D("db_students"), { "이름": ttl("[예시] 김하늘"), "학교": sel("예시 국제학교"), "학년": sel("중2"), "레벨(반)": sel("B반"), "담당 강사": people(DIRECTOR), "상태": sel("재원"), "입학일": date("2026-09-01"), "메모": rt("예시 학생입니다.") }));
const s2 = await once("seed_student2", () => row(D("db_students"), { "이름": ttl("[예시] 이도윤"), "학교": sel("예시 국제학교"), "학년": sel("초6"), "레벨(반)": sel("D반"), "담당 강사": people(DIRECTOR), "상태": sel("주의관찰"), "입학일": date("2026-09-01"), "메모": rt("예시 학생입니다.") }));

const R = (stu, name, d, a, b, c, e, comment) => row(D("db_rubric"), {
  "평가": ttl(`[예시] ${name} ${d.slice(5).replace("-", "/")}`), "학생": rel(stu), "평가일": date(d), "강사": people(DIRECTOR), "설정": rel(setThreshold),
  ...(a != null ? { "단어/표현 숙지": num(a) } : {}), ...(b != null ? { "수업 참여/발화": num(b) } : {}),
  ...(c != null ? { "독해/문법 이해": num(c) } : {}), ...(e != null ? { "과제 완성도": num(e) } : {}),
  "코멘트": rt(comment),
});
await once("seed_rub1", () => R(s1, "김하늘", "2026-11-26", 3, 4, 3, 3, "발표 적극적."));
await once("seed_rub2", () => R(s1, "김하늘", "2026-11-27", 4, 4, 3, 4, "단어 시험 만점."));
await once("seed_rub3", () => R(s1, "김하늘", "2026-11-30", null, null, null, null, "항목을 비워 두면 3점으로 계산되는 예시 (총점 12)."));
await once("seed_rub4", () => R(s2, "이도윤", "2026-11-27", 2, 2, 3, 2, "숙제 미제출, 발화 적음."));
await once("seed_rub5", () => R(s2, "이도윤", "2026-11-30", 2, 3, 2, 2, "독해 지문 이해 어려움. 학부모 상담 필요."));

await once("seed_lt1", () => row(D("db_leveltest"), { "제목": ttl("[예시] 김하늘 입학 레벨테스트"), "학생": rel(s1), "응시일": date("2026-08-25"), "점수": num(78), "배정 레벨(반)": sel("B반"), "결과지 (구글 드라이브)": { url: "https://drive.google.com/" }, "평가 의견": rt("리딩 강함, 스피킹 보완 필요.") }));
await once("seed_lt2", () => row(D("db_leveltest"), { "제목": ttl("[예시] 이도윤 입학 레벨테스트"), "학생": rel(s2), "응시일": date("2026-08-26"), "점수": num(55), "배정 레벨(반)": sel("D반"), "결과지 (구글 드라이브)": { url: "https://drive.google.com/" }, "평가 의견": rt("기초 문법 보강 필요.") }));
await once("seed_cs1", () => row(D("db_counsel"), { "상담 제목": ttl("[예시] 입학 상담"), "학생": rel(s1), "상담일": date("2026-08-20"), "유형": sel("신규 상담"), "상담자": people(DIRECTOR), "상담 내용": rt("국제학교 영어 수업 적응 희망. 주 3회 수업 원함."), "후속 조치": rt("레벨테스트 일정 안내.") }));
await once("seed_cs2", () => row(D("db_counsel"), { "상담 제목": ttl("[예시] 학부모 상담 (주의관찰)"), "학생": rel(s2), "상담일": date("2026-11-28"), "유형": sel("학부모 상담"), "상담자": people(DIRECTOR), "상담 내용": rt("최근 루브릭 점수 하락 공유. 가정에서 숙제 확인 요청."), "후속 조치": rt("2주 뒤 재상담.") }));
await once("seed_ho1", () => row(D("db_handover"), { "제목": ttl("[예시] D반 담당 교체 인수인계"), "학생": rel(s2), "작성일": date("2026-11-20"), "이전 강사": people(DIRECTOR), "새 강사": people(DIRECTOR), "인수인계 내용": rt("단어 암기 약함. 발화 유도할 때 칭찬 위주로.") }));

await once("seed_lib1", () => row(D("db_library"), { "자료명": ttl("[예시] 예시 국제학교 중2 2학기 기말 기출"), "자료 유형": sel("기출"), "학교명": sel("예시 국제학교"), "학년": sel("중2"), "출판사/교재": sel("예시 교재"), "시험": sel("2학기 기말"), "연도": num(2025), "구글 드라이브 링크": { url: "https://drive.google.com/" } }));
await once("seed_lib2", () => row(D("db_library"), { "자료명": ttl("[예시] 중2 2학기 기말 변형문제 세트 1"), "자료 유형": sel("변형문제"), "학교명": sel("예시 국제학교"), "학년": sel("중2"), "출판사/교재": sel("예시 교재"), "시험": sel("2학기 기말"), "연도": num(2026), "구글 드라이브 링크": { url: "https://drive.google.com/" } }));
await once("seed_lib3", () => row(D("db_library"), { "자료명": ttl("[예시] 예시 교재 Unit 1~5 단어장"), "자료 유형": sel("단어장"), "학년": sel("중2"), "출판사/교재": sel("예시 교재"), "시험": sel("해당 없음"), "구글 드라이브 링크": { url: "https://drive.google.com/" } }));
await once("seed_lib4", () => row(D("db_library"), { "자료명": ttl("[예시] 예시 교재 Unit 1 본문 MP3"), "자료 유형": sel("음원"), "학년": sel("중2"), "출판사/교재": sel("예시 교재"), "시험": sel("해당 없음"), "구글 드라이브 링크": { url: "https://drive.google.com/" } }));

// Seeded notice: mark as already handled so the alert worker never sends it.
await once("seed_notice1", () => row(D("db_notice"), { "제목": ttl("[예시] 12월 성탄절 휴원 및 보강 안내"), "태그": msel("[필독]", "[학사일정]"), "상단 고정": { checkbox: true }, "게시일": date("2026-11-30"), "작성자": people(DIRECTOR), "와츠앱 알림": rt("예시 공지라 알림을 보내지 않았습니다.") }));
await once("seed_notice2", () => row(D("db_notice"), { "제목": ttl("[예시] 연말 행정 서류 제출 안내"), "태그": msel("[행정]"), "게시일": date("2026-11-29"), "작성자": people(DIRECTOR), "와츠앱 알림": rt("예시 공지라 알림을 보내지 않았습니다.") }));

await once("seed_cal1", () => row(D("db_calendar"), { "일정": ttl("[예시] 2학기 기말고사 기간"), "날짜": date("2026-12-07", "2026-12-09"), "구분": sel("시험") }));
await once("seed_cal2", () => row(D("db_calendar"), { "일정": ttl("[예시] 겨울방학 특강 개강"), "날짜": date("2026-12-14"), "구분": sel("특강") }));
await once("seed_cal3", () => row(D("db_calendar"), { "일정": ttl("[예시] 성탄절 휴원"), "날짜": date("2026-12-25"), "구분": sel("휴원") }));

// Leave request: created as 신청 (the worker alerts the director, then we approve it to prove the calendar sync).
await once("seed_leave1", () => row(D("db_leave"), { "신청 내용": ttl("[예시] 연차 신청"), "신청자": people(DIRECTOR), "기간": date("2026-12-17", "2026-12-18"), "구분": sel("연차"), "사유": rt("가족 행사"), "대강 강사": people(DIRECTOR), "상태": sel("신청") }));
console.log("seed done");
