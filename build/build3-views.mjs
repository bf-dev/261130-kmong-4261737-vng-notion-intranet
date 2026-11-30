// Step 3: views (tabs) on every database. View tabs on an existing DB create no blocks.
import { api, ids, once, propIds } from "./notion.mjs";

async function views(dbKey) {
  const r = await api("GET", `/views?database_id=${ids[dbKey].db}`);
  return r.results.map(v => v.id);
}
// props: [[name, visible, width?]...]; names resolved by API
const P = (list) => list.map(([n, v = true, w]) => ({ property_id: n, visible: v, ...(w ? { width: w } : {}) }));
async function updateDefault(dbKey, body) {
  let first = null;
  for (const id of await views(dbKey)) { const v = await api("GET", `/views/${id}`); if (v.name === "Default view") { first = id; break; } }
  if (!first) throw new Error("no Default view on " + dbKey);
  await api("PATCH", `/views/${first}`, body);
  return first;
}
async function addView(dbKey, body) {
  const r = await api("POST", "/views", { database_id: ids[dbKey].db, data_source_id: ids[dbKey].ds, ...body });
  return r.id;
}
const desc = (p) => ({ property: p, direction: "descending" });
const asc = (p) => ({ property: p, direction: "ascending" });
const selEq = (p, v) => ({ property: p, select: { equals: v } });

const PID = { cal: await propIds(ids.db_calendar.ds), leave: await propIds(ids.db_leave.ds), rubric: await propIds(ids.db_rubric.ds), students: await propIds(ids.db_students.ds) };
for (const k of Object.keys(PID)) for (const n of Object.keys(PID[k])) PID[k][n] = decodeURIComponent(PID[k][n]);
// 공지사항
await once("v_notice_default", () => updateDefault("db_notice", { name: "공지 보드", sorts: [desc("상단 고정"), desc("게시일")],
  configuration: { type: "table", properties: P([["제목", true, 320], ["태그"], ["상단 고정"], ["게시일"], ["작성자"], ["와츠앱 공유"], ["와츠앱 알림", false]]), wrap_cells: false } }));
await once("v_notice_must", () => addView("db_notice", { name: "필독만", type: "table", filter: { property: "태그", multi_select: { contains: "[필독]" } }, sorts: [desc("게시일")],
  configuration: { type: "table", properties: P([["제목", true, 320], ["태그"], ["게시일"], ["작성자"], ["와츠앱 공유"], ["와츠앱 알림", true]]) } }));

// 학원 통합 캘린더: calendar first
await once("v_cal_calendar", () => addView("db_calendar", { name: "월간 캘린더", type: "calendar", position: { type: "start" },
  configuration: { type: "calendar", date_property_id: PID.cal["날짜"], view_range: "month", show_weekends: true, properties: P([["일정"], ["구분"]]) } }));
await once("v_cal_list", () => updateDefault("db_calendar", { name: "일정 목록", sorts: [asc("날짜")], filter: { property: "날짜", date: { on_or_after: "today" } },
  configuration: { type: "table", properties: P([["일정", true, 300], ["날짜"], ["구분"], ["근태 신청"], ["메모"]]) } }).catch(async e => { throw e; }));

// 루브릭
await once("v_rubric_default", () => updateDefault("db_rubric", { name: "전체 평가", sorts: [desc("평가일")],
  configuration: { type: "table", frozen_column_index: 0, properties: P([["평가", true, 200], ["학생"], ["평가일"], ["반"], ["강사"], ["단어/표현 숙지", true, 110], ["수업 참여/발화", true, 110], ["독해/문법 이해", true, 110], ["과제 완성도", true, 110], ["총점 (16점 만점)", true, 130], ["⚠ 주의관찰", true, 110], ["점수 확인"], ["코멘트", true, 260], ["기준점수", false], ["설정 기준값", false], ["설정", false]]) } }));
await once("v_rubric_today", () => addView("db_rubric", { name: "오늘 평가", type: "table", position: { type: "start" }, filter: { property: "평가일", date: { equals: "today" } }, sorts: [asc("학생")],
  configuration: { type: "table", properties: P([["평가", true, 200], ["학생"], ["반"], ["강사"], ["단어/표현 숙지", true, 110], ["수업 참여/발화", true, 110], ["독해/문법 이해", true, 110], ["과제 완성도", true, 110], ["총점 (16점 만점)", true, 130], ["⚠ 주의관찰", true, 110], ["점수 확인"], ["코멘트", true, 260], ["평가일", false], ["기준점수", false], ["설정 기준값", false], ["설정", false]]) } }));
await once("v_rubric_watch", () => addView("db_rubric", { name: "⚠ 주의관찰", type: "table", filter: { property: "⚠ 주의관찰", formula: { checkbox: { equals: true } } }, sorts: [desc("평가일")],
  configuration: { type: "table", properties: P([["평가", true, 200], ["학생"], ["평가일"], ["반"], ["강사"], ["총점 (16점 만점)"], ["코멘트", true, 260], ["단어/표현 숙지", false], ["수업 참여/발화", false], ["독해/문법 이해", false], ["과제 완성도", false], ["기준점수", false], ["설정 기준값", false], ["설정", false], ["점수 확인", false]]) } }));
await once("v_rubric_bystudent", () => addView("db_rubric", { name: "학생별", type: "table", sorts: [asc("평가일")],
  configuration: { type: "table", group_by: { type: "relation", property_id: PID.rubric["학생"], sort: { type: "ascending" }, hide_empty_groups: true }, properties: P([["평가", true, 200], ["평가일"], ["단어/표현 숙지", true, 110], ["수업 참여/발화", true, 110], ["독해/문법 이해", true, 110], ["과제 완성도", true, 110], ["총점 (16점 만점)", true, 130], ["⚠ 주의관찰"], ["코멘트", true, 240], ["학생", false], ["반", false], ["강사", false], ["기준점수", false], ["설정 기준값", false], ["설정", false], ["점수 확인", false]]) } }));

// 원생
const STU_COLS = [["이름", true, 160], ["학교"], ["학년"], ["레벨(반)"], ["담당 강사"], ["상태"], ["평균 총점"], ["주의관찰 횟수"], ["최근 평가일"], ["입학일", false], ["메모", false], ["루브릭 평가", false], ["레벨테스트", false], ["상담 일지", false], ["인수인계 노트", false]];
await once("v_students_default", () => updateDefault("db_students", { name: "재원생", filter: { property: "상태", select: { equals: ["재원", "주의관찰"] } }, sorts: [asc("레벨(반)"), asc("이름")],
  configuration: { type: "table", properties: P(STU_COLS) } }));
await once("v_students_all", () => addView("db_students", { name: "전체 (휴원·퇴원 포함)", type: "table", sorts: [asc("이름")], configuration: { type: "table", properties: P(STU_COLS) } }));
await once("v_students_board", () => addView("db_students", { name: "반별 보기", type: "board", filter: { property: "상태", select: { does_not_equal: "퇴원" } },
  configuration: { type: "board", group_by: { type: "select", property_id: PID.students["레벨(반)"], sort: { type: "manual" }, hide_empty_groups: false }, properties: P([["이름"], ["학년"], ["상태"], ["평균 총점"]]), card_layout: "compact" } }));
await once("v_students_watch", () => addView("db_students", { name: "⚠ 주의관찰 학생", type: "table", filter: { or: [selEq("상태", "주의관찰"), { property: "주의관찰 횟수", rollup: { number: { greater_than: 0 } } }] }, sorts: [desc("주의관찰 횟수")],
  configuration: { type: "table", properties: P(STU_COLS) } }));

// 학생 기록 원본 DBs: sort by date
await once("v_lt_default", () => updateDefault("db_leveltest", { name: "전체", sorts: [desc("응시일")], configuration: { type: "table", properties: P([["제목", true, 240], ["학생"], ["응시일"], ["점수"], ["배정 레벨(반)"], ["결과지 (구글 드라이브)"], ["평가 의견", true, 240]]) } }));
await once("v_cs_default", () => updateDefault("db_counsel", { name: "전체", sorts: [desc("상담일")], configuration: { type: "table", properties: P([["상담 제목", true, 240], ["학생"], ["상담일"], ["유형"], ["상담자"], ["상담 내용", true, 280], ["후속 조치", true, 200]]) } }));
await once("v_ho_default", () => updateDefault("db_handover", { name: "전체", sorts: [desc("작성일")], configuration: { type: "table", properties: P([["제목", true, 240], ["학생"], ["작성일"], ["이전 강사"], ["새 강사"], ["인수인계 내용", true, 300]]) } }));

// 자료실
const LIB_COLS = [["자료명", true, 300], ["자료 유형"], ["학교명"], ["학년"], ["출판사/교재"], ["시험"], ["연도"], ["구글 드라이브 링크", true, 200], ["메모", false]];
await once("v_lib_default", () => updateDefault("db_library", { name: "전체 자료", sorts: [desc("연도")], quick_filters: { "자료 유형": {}, "학교명": {}, "학년": {}, "출판사/교재": {} },
  configuration: { type: "table", properties: P(LIB_COLS) } }));
await once("v_lib_exam", () => addView("db_library", { name: "내신 기출", type: "table", filter: selEq("자료 유형", "기출"), sorts: [asc("학교명"), asc("학년"), desc("연도")], quick_filters: { "학교명": {}, "학년": {} }, configuration: { type: "table", properties: P(LIB_COLS) } }));
await once("v_lib_variant", () => addView("db_library", { name: "변형문제", type: "table", filter: selEq("자료 유형", "변형문제"), sorts: [asc("학교명"), asc("학년")], quick_filters: { "학교명": {}, "학년": {} }, configuration: { type: "table", properties: P(LIB_COLS) } }));
await once("v_lib_vocab", () => addView("db_library", { name: "단어장·음원", type: "table", filter: { property: "자료 유형", select: { equals: ["단어장", "음원"] } }, sorts: [asc("출판사/교재")], quick_filters: { "출판사/교재": {}, "학년": {} }, configuration: { type: "table", properties: P(LIB_COLS) } }));
await once("v_lib_saved", () => addView("db_library", { name: "예시 국제학교 · 중2 · 내신기출", type: "table", filter: { and: [selEq("학교명", "예시 국제학교"), selEq("학년", "중2"), selEq("자료 유형", "기출")] }, sorts: [desc("연도")], configuration: { type: "table", properties: P(LIB_COLS) } }));

// 근태
const LV_COLS = [["신청 내용", true, 200], ["신청자"], ["기간", true, 220], ["구분"], ["상태"], ["대강 강사"], ["긴급 대강"], ["사유", true, 200], ["처리자"], ["처리 메모"], ["신청일"], ["알림 기록", true, 220], ["캘린더 일정"]];
await once("v_leave_default", () => updateDefault("db_leave", { name: "전체 신청", sorts: [desc("신청일")], configuration: { type: "table", properties: P(LV_COLS) } }));
await once("v_leave_pending", () => addView("db_leave", { name: "승인 대기", type: "table", position: { type: "start" }, filter: selEq("상태", "신청"), sorts: [asc("기간")], configuration: { type: "table", properties: P(LV_COLS) } }));
await once("v_leave_cal", () => addView("db_leave", { name: "승인된 휴가 달력", type: "calendar", filter: selEq("상태", "승인"), configuration: { type: "calendar", date_property_id: PID.leave["기간"], view_range: "month", properties: P([["신청 내용"], ["신청자"], ["구분"]]) } }));
await once("v_leave_form", () => addView("db_leave", { name: "신청서 (폼)", type: "form", configuration: { type: "form", is_form_closed: false, anonymous_submissions: false, submission_permissions: "read_and_write" } }).catch(e => "form-failed: " + e.message));

// 설정
await once("v_recip_default", () => updateDefault("db_recipients", { name: "수신자", configuration: { type: "table", properties: P([["이름", true, 180], ["와츠앱 번호", true, 170], ["노션 사용자"], ["받을 알림", true, 260], ["사용"], ["메모", true, 240]]) } }));
await once("v_settings_default", () => updateDefault("db_settings", { name: "설정값", configuration: { type: "table", properties: P([["항목", true, 200], ["숫자 값"], ["켜기"], ["설명", true, 420]]) } }));
console.log("views done");
