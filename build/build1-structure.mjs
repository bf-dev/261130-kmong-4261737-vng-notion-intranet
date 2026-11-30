// Step 1: pages + databases + relations + formulas in the VNG intranet root page.
// Idempotent per step (ids.json). Block budget matters: the workspace is on Notion Free (1000 lifetime blocks).
import { api, ids, save, once, appendBlocks, createPage, createDb, propIds, t, link, h2, callout, para } from "./notion.mjs";

const ROOT_PAGE = "4281b10c-4f22-8065-a35d-f6111e629e04"; // "VNG 인트라넷" in teamspace VNG 아카데미 HQ
ids.root = ROOT_PAGE; save();

const sel = (names, colors = []) => ({ select: { options: names.map((n, i) => ({ name: n, color: colors[i] || "default" })) } });
const msel = (names, colors = []) => ({ multi_select: { options: names.map((n, i) => ({ name: n, color: colors[i] || "default" })) } });
const LEVELS = ["A반", "B반", "C반", "D반", "E반", "F반", "G반"];
const GRADES = ["초3", "초4", "초5", "초6", "중1", "중2", "중3", "고1", "고2", "고3"];

// Root header blocks (before the notice DB)
await once("root_head", async () => appendBlocks(ROOT_PAGE, [
  callout("🏫", [t("VNG 아카데미 인트라넷입니다. 공지, 원생 관리, 수업 평가, 자료실, 근태를 여기서 한 번에 봅니다. 처음이시면 맨 아래 "), t("📘 사용 가이드", { bold: true }), t("부터 읽어 주세요.")], "blue_background"),
  h2("⚡ 빠른 입력"),
  h2("📌 전체 공지"),
]));

// Area pages are created later (they must come after the DBs on the home page). DBs that live on the home page first.
const notice = await once("db_notice", async () => createDb(ROOT_PAGE, "공지사항", "📢", {
  "제목": { title: {} },
  "태그": msel(["[필독]", "[학사일정]", "[행정]"], ["red", "blue", "gray"]),
  "상단 고정": { checkbox: {} },
  "게시일": { date: {} },
  "작성자": { people: {} },
  "와츠앱 알림": { rich_text: {} },
}));

await once("root_cal_head", async () => appendBlocks(ROOT_PAGE, [h2("🗓 학원 통합 캘린더")]));
const cal = await once("db_calendar", async () => createDb(ROOT_PAGE, "학원 통합 캘린더", "🗓", {
  "일정": { title: {} },
  "날짜": { date: {} },
  "구분": sel(["시험", "특강", "휴원", "학사일정", "강사 휴가"], ["red", "purple", "gray", "blue", "green"]),
  "메모": { rich_text: {} },
}));
await once("root_menu_head", async () => appendBlocks(ROOT_PAGE, [h2("📂 메뉴")]));

// Area pages, in menu order
const pRubric = await once("page_rubric", () => createPage(ROOT_PAGE, "② 데일리 수업 루브릭 평가", "✏️"));
const pStudents = await once("page_students", () => createPage(ROOT_PAGE, "③ 원생 관리", "🎓"));
const pLib = await once("page_library", () => createPage(ROOT_PAGE, "④ 영어 콘텐츠 & 내신 자료실", "📚"));
const pAdmin = await once("page_admin", () => createPage(ROOT_PAGE, "⑤ 근태 (연차·병가·대강)", "🌴"));
const pSettings = await once("page_settings", () => createPage(ROOT_PAGE, "⚙️ 와츠앱 알림 · 운영 설정", "⚙️"));
const pGuide = await once("page_guide", () => createPage(ROOT_PAGE, "📘 사용 가이드", "📘"));

// Settings
await once("settings_head", () => appendBlocks(pSettings, [callout("⚙️", [t("와츠앱 알림을 받을 사람과 운영 설정값을 여기서 바꿉니다. 번호는 국가번호부터 적어 주세요 (예: +60 12 345 6789). 원장님만 수정하시는 것을 권장합니다.")])]));
const recip = await once("db_recipients", () => createDb(pSettings, "와츠앱 알림 수신자", "📱", {
  "이름": { title: {} },
  "와츠앱 번호": { phone_number: {} },
  "노션 사용자": { people: {} },
  "받을 알림": msel(["필독 공지", "연차·병가 신청", "긴급 대강"], ["red", "green", "orange"]),
  "사용": { checkbox: {} },
  "메모": { rich_text: {} },
}));
const settings = await once("db_settings", () => createDb(pSettings, "운영 설정", "🔧", {
  "항목": { title: {} },
  "숫자 값": { number: { format: "number" } },
  "켜기": { checkbox: {} },
  "설명": { rich_text: {} },
}));

// Leave / substitute requests
await once("admin_head", () => appendBlocks(pAdmin, [callout("🌴", [t("연차·반차·병가 신청과 대강 배정을 여기서 합니다. 선생님은 신청만, 원장님은 상태를 「승인」 또는 「반려」로 바꾸시면 됩니다. 승인되면 홈의 학원 통합 캘린더에 자동으로 표시됩니다.")])]));
const leave = await once("db_leave", () => createDb(pAdmin, "연차·병가·대강 신청", "🌴", {
  "신청 내용": { title: {} },
  "신청자": { people: {} },
  "기간": { date: {} },
  "구분": sel(["연차", "반차", "병가"], ["blue", "purple", "red"]),
  "사유": { rich_text: {} },
  "대강 강사": { people: {} },
  "긴급 대강": { checkbox: {} },
  "상태": sel(["신청", "승인", "반려"], ["yellow", "green", "red"]),
  "처리자": { people: {} },
  "처리 메모": { rich_text: {} },
  "신청일": { created_time: {} },
  "알림 기록": { rich_text: {} },
}));
// calendar <-> leave two-way relation
await once("rel_cal_leave", async () => {
  await api("PATCH", `/data_sources/${cal.ds}`, { properties: { "근태 신청": { relation: { data_source_id: leave.ds, type: "dual_property", dual_property: {} } } } });
  const p = await propIds(leave.ds);
  const syncedName = Object.keys(p).find(k => k.startsWith("관련") || k.includes("학원 통합 캘린더")) || null;
  return { syncedName };
});
// rename the synced property on the leave side to 캘린더 일정
await once("rel_cal_leave_rename", async () => {
  const d = await api("GET", `/data_sources/${leave.ds}`);
  const rel = Object.entries(d.properties).find(([k, v]) => v.type === "relation");
  if (rel && rel[0] !== "캘린더 일정") await api("PATCH", `/data_sources/${leave.ds}`, { properties: { [rel[1].id]: { name: "캘린더 일정" } } });
  return rel ? rel[0] : "none";
});

// Students + linked record DBs
await once("students_head", () => appendBlocks(pStudents, [callout("🎓", [t("원생 명단입니다. 학생 이름을 누르면 그 학생의 입학 레벨테스트, 상담 일지, 날짜별 루브릭 누적 표, 강사 인수인계 노트가 날짜 순으로 한 페이지에 모여 보입니다.")])]));
const students = await once("db_students", () => createDb(pStudents, "원생 명단", "🎓", {
  "이름": { title: {} },
  "학교": sel(["예시 국제학교"], ["blue"]),
  "학년": sel(GRADES),
  "레벨(반)": sel(LEVELS, ["red", "orange", "yellow", "green", "blue", "purple", "pink"]),
  "담당 강사": { people: {} },
  "상태": sel(["재원", "휴원", "퇴원", "주의관찰"], ["green", "yellow", "gray", "red"]),
  "입학일": { date: {} },
  "메모": { rich_text: {} },
}));
await once("students_records_head", () => appendBlocks(pStudents, [h2("학생 기록 (원본 데이터)"), para("아래 세 표는 학생 페이지 안에 자동으로 모여 보이는 원본입니다. 새 기록은 학생 페이지 안에서 바로 추가해도 되고 여기서 추가해도 됩니다.")]));
const relStudent = (synced) => ({ relation: { data_source_id: students.ds, type: "dual_property", dual_property: {} }, _synced: synced });
async function dbWithStudentRel(key, name, emoji, props, syncedName) {
  const r = await once(key, () => createDb(pStudents, name, emoji, props));
  await once(key + "_rel", async () => {
    await api("PATCH", `/data_sources/${r.ds}`, { properties: { "학생": { relation: { data_source_id: students.ds, type: "dual_property", dual_property: {} } } } });
    const d = await api("GET", `/data_sources/${r.ds}`);
    const synced = d.properties["학생"].relation.dual_property.synced_property_id;
    await api("PATCH", `/data_sources/${students.ds}`, { properties: { [synced]: { name: syncedName } } });
    return synced;
  });
  return r;
}
const leveltest = await dbWithStudentRel("db_leveltest", "입학 레벨테스트", "📝", {
  "제목": { title: {} }, "응시일": { date: {} }, "점수": { number: { format: "number" } },
  "배정 레벨(반)": sel(LEVELS), "결과지 (구글 드라이브)": { url: {} }, "평가 의견": { rich_text: {} },
}, "레벨테스트");
const counsel = await dbWithStudentRel("db_counsel", "상담 일지", "💬", {
  "상담 제목": { title: {} }, "상담일": { date: {} },
  "유형": sel(["신규 상담", "학부모 상담", "학생 상담", "전화 상담"], ["green", "blue", "purple", "gray"]),
  "상담자": { people: {} }, "상담 내용": { rich_text: {} }, "후속 조치": { rich_text: {} },
}, "상담 일지");
const handover = await dbWithStudentRel("db_handover", "강사 인수인계 노트", "🔁", {
  "제목": { title: {} }, "작성일": { date: {} }, "이전 강사": { people: {} }, "새 강사": { people: {} }, "인수인계 내용": { rich_text: {} },
}, "인수인계 노트");

// Rubric
await once("rubric_head", () => appendBlocks(pRubric, [callout("✏️", [t("수업이 끝나면 학생마다 4개 항목을 1~4점으로 매깁니다 (비워 두면 3점으로 계산). 총점은 16점 만점이고, 총점이 「운영 설정」의 주의관찰 기준점수 이하이면 ⚠ 주의관찰에 자동으로 체크됩니다.")])]));
const rubric = await once("db_rubric", () => createDb(pRubric, "데일리 루브릭 평가", "✏️", {
  "평가": { title: {} },
  "평가일": { date: {} },
  "강사": { people: {} },
  "단어/표현 숙지": { number: { format: "number" } },
  "수업 참여/발화": { number: { format: "number" } },
  "독해/문법 이해": { number: { format: "number" } },
  "과제 완성도": { number: { format: "number" } },
  "코멘트": { rich_text: {} },
}));
await once("rubric_rel", async () => {
  await api("PATCH", `/data_sources/${rubric.ds}`, { properties: {
    "학생": { relation: { data_source_id: students.ds, type: "dual_property", dual_property: {} } },
    "설정": { relation: { data_source_id: settings.ds, type: "single_property", single_property: {} } },
  } });
  const d = await api("GET", `/data_sources/${rubric.ds}`);
  const synced = d.properties["학생"].relation.dual_property.synced_property_id;
  await api("PATCH", `/data_sources/${students.ds}`, { properties: { [synced]: { name: "루브릭 평가" } } });
  return synced;
});
const S = (n) => `if(empty(prop("${n}")), 3, prop("${n}"))`;
const ITEMS = ["단어/표현 숙지", "수업 참여/발화", "독해/문법 이해", "과제 완성도"];
await once("rubric_formulas", async () => {
  await api("PATCH", `/data_sources/${rubric.ds}`, { properties: {
    "반": { rollup: { relation_property_name: "학생", rollup_property_name: "레벨(반)", function: "show_original" } },
    "총점 (16점 만점)": { formula: { expression: ITEMS.map(S).join(" + ") } },
    "설정 기준값": { rollup: { relation_property_name: "설정", rollup_property_name: "숫자 값", function: "sum" } },
  } });
  await api("PATCH", `/data_sources/${rubric.ds}`, { properties: {
    "기준점수": { formula: { expression: `if(empty(prop("설정")), 10, prop("설정 기준값"))` } },
  } });
  await api("PATCH", `/data_sources/${rubric.ds}`, { properties: {
    "⚠ 주의관찰": { formula: { expression: `prop("총점 (16점 만점)") <= prop("기준점수")` } },
    "점수 확인": { formula: { expression: `if(or(${ITEMS.map(n => `and(!empty(prop("${n}")), or(prop("${n}") < 1, prop("${n}") > 4))`).join(", ")}), "1~4 사이로 입력해 주세요", "")` } },
  } });
  return true;
});
await once("students_rollups", async () => {
  await api("PATCH", `/data_sources/${students.ds}`, { properties: {
    "평균 총점": { rollup: { relation_property_name: "루브릭 평가", rollup_property_name: "총점 (16점 만점)", function: "average" } },
    "최근 평가일": { rollup: { relation_property_name: "루브릭 평가", rollup_property_name: "평가일", function: "latest_date" } },
    "주의관찰 횟수": { rollup: { relation_property_name: "루브릭 평가", rollup_property_name: "⚠ 주의관찰", function: "checked" } },
  } });
  return true;
});

// Notice share formula (needs 제목 only)
await once("notice_formula", async () => {
  await api("PATCH", `/data_sources/${notice.ds}`, { properties: {
    "와츠앱 공유": { formula: { expression: `link("와츠앱으로 공유", "https://wa.me/?text=" + replaceAll(prop("제목"), " ", "%20") + "%20https://www.notion.so/" + replaceAll(id(), "-", ""))` } },
  } });
  return true;
});

// Library
await once("lib_head", () => appendBlocks(pLib, [callout("📚", [t("파일 원본은 구글 드라이브에 두고, 여기에는 링크와 분류만 적습니다. 위쪽 탭에서 자료 유형별로 보거나, 「학교·학년 빠른 필터」 탭에서 학교명과 학년을 골라 찾으세요.")])]));
const lib = await once("db_library", () => createDb(pLib, "자료실", "📚", {
  "자료명": { title: {} },
  "자료 유형": sel(["기출", "변형문제", "단어장", "음원", "수업 PPT", "기타"], ["red", "orange", "green", "purple", "blue", "gray"]),
  "학교명": sel(["예시 국제학교"], ["blue"]),
  "학년": sel(GRADES),
  "출판사/교재": sel(["예시 교재"], ["brown"]),
  "시험": sel(["1학기 중간", "1학기 기말", "2학기 중간", "2학기 기말", "해당 없음"]),
  "연도": { number: { format: "number" } },
  "구글 드라이브 링크": { url: {} },
  "메모": { rich_text: {} },
}));

console.log(JSON.stringify(ids, null, 1));
