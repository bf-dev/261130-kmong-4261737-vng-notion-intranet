// Step 4: 원장·행정실 space. Lives in the CLOSED teamspace "원장·행정실" (created in the UI, only the director is a
// member), on its "Teamspace Home" page, which the connection was given access to by hand.
// The relation to 원생 명단 is single_property on purpose: a dual relation would add a fee column to the
// students DB that teachers can see.
import { api, ids, once, save, createDb, appendBlocks, callout, t, title } from "./notion.mjs";

const HOME = "e251b10c-4f22-8273-8367-01592f790345";
ids.page_admin_home = HOME; save();
const DIRECTOR = "1aad872b-594c-81de-9092-00023c0ecde9";

await once("admin_home_reset", async () => {
  await api("PATCH", `/pages/${HOME}`, { icon: { type: "emoji", emoji: "🔒" }, properties: { title: { title: title("원장·행정실 홈") } } });
  const ch = await api("GET", `/blocks/${HOME}/children`);
  for (const b of ch.results) await api("DELETE", `/blocks/${b.id}`); // Notion's English teamspace template
  return true;
});
await once("admin_home_head", () => appendBlocks(HOME, [callout("🔒", [t("원장님과 행정실만 보는 공간입니다. 이 팀스페이스는 '닫힘(Closed)'으로 되어 있어 멤버로 추가된 사람만 안의 내용을 볼 수 있습니다. 강사님은 멤버로 추가하지 마세요. 원생 이름은 원생 명단과 연결되지만, 원생 명단 쪽에는 수강료 정보가 보이지 않습니다.")], "red_background")]));

const RM = "ringgit";
const fees = await once("db_fees", () => createDb(HOME, "수강료 수납", "💳", {
  "청구": { title: {} },
  "원생": { relation: { data_source_id: ids.db_students.ds, type: "single_property", single_property: {} } },
  "청구월": { date: {} },
  "청구 금액": { number: { format: RM } },
  "납부 금액": { number: { format: RM } },
  "납부일": { date: {} },
  "납부 방법": { select: { options: [{ name: "계좌이체", color: "blue" }, { name: "카드", color: "purple" }, { name: "현금", color: "green" }] } },
  "메모": { rich_text: {} },
}));
const pay = await once("db_payroll", () => createDb(HOME, "급여·인센티브", "💰", {
  "내역": { title: {} },
  "강사": { people: {} },
  "지급월": { date: {} },
  "기본급": { number: { format: RM } },
  "인센티브": { number: { format: RM } },
  "공제": { number: { format: RM } },
  "지급 상태": { select: { options: [{ name: "지급 예정", color: "yellow" }, { name: "지급 완료", color: "green" }] } },
  "지급일": { date: {} },
  "메모": { rich_text: {} },
}));

await once("admin_formulas", async () => {
  await api("PATCH", `/data_sources/${fees.ds}`, { properties: {
    "미납 금액": { formula: { expression: 'max(0, if(empty(prop("청구 금액")), 0, prop("청구 금액")) - if(empty(prop("납부 금액")), 0, prop("납부 금액")))' } },
  } });
  await api("PATCH", `/data_sources/${fees.ds}`, { properties: {
    "수납 상태": { formula: { expression: 'if(empty(prop("청구 금액")), "", if(prop("미납 금액") == 0, "완납", if(prop("미납 금액") >= prop("청구 금액"), "미납", "부분 납부")))' } },
  } });
  await api("PATCH", `/data_sources/${pay.ds}`, { properties: {
    "실지급액": { formula: { expression: 'if(empty(prop("기본급")), 0, prop("기본급")) + if(empty(prop("인센티브")), 0, prop("인센티브")) - if(empty(prop("공제")), 0, prop("공제"))' } },
  } });
  return true;
});

const row = async (ds, properties) => (await api("POST", "/pages", { parent: { type: "data_source_id", data_source_id: ds }, properties })).id;
const rt = (s) => ({ rich_text: [{ type: "text", text: { content: s } }] });
await once("seed_fee1", () => row(fees.ds, { "청구": { title: title("[예시] 김하늘 12월 수강료") }, "원생": { relation: [{ id: ids.seed_student1 }] }, "청구월": { date: { start: "2026-12-01" } },
  "청구 금액": { number: 1200 }, "납부 금액": { number: 600 }, "납부일": { date: { start: "2026-11-28" } }, "납부 방법": { select: { name: "계좌이체" } }, "메모": rt("예시 행입니다. 절반만 납부한 경우 미납 600으로 표시됩니다.") }));
await once("seed_pay1", () => row(pay.ds, { "내역": { title: title("[예시] 11월 급여") }, "강사": { people: [{ object: "user", id: DIRECTOR }] }, "지급월": { date: { start: "2026-11-01" } },
  "기본급": { number: 4000 }, "인센티브": { number: 300 }, "공제": { number: 150 }, "지급 상태": { select: { name: "지급 예정" } }, "메모": rt("예시 행입니다.") }));

// views
const P = (list) => list.map(([n, v = true, w]) => ({ property_id: n, visible: v, ...(w ? { width: w } : {}) }));
async function defaultView(db) { const r = await api("GET", `/views?database_id=${db}`); return r.results[0].id; }
const FEE_COLS = [["청구", true, 220], ["원생"], ["청구월"], ["청구 금액"], ["납부 금액"], ["미납 금액"], ["수납 상태"], ["납부일"], ["납부 방법"], ["메모", true, 200]];
await once("v_fees_default", async () => { const id = await defaultView(fees.db); await api("PATCH", `/views/${id}`, { name: "전체", sorts: [{ property: "청구월", direction: "descending" }], configuration: { type: "table", properties: P(FEE_COLS) } }); return id; });
await once("v_fees_unpaid", async () => (await api("POST", "/views", { database_id: fees.db, data_source_id: fees.ds, name: "미납만", type: "table", position: { type: "start" },
  filter: { property: "미납 금액", formula: { number: { greater_than: 0 } } }, sorts: [{ property: "청구월", direction: "ascending" }], configuration: { type: "table", properties: P(FEE_COLS) } })).id);
const PAY_COLS = [["내역", true, 200], ["강사"], ["지급월"], ["기본급"], ["인센티브"], ["공제"], ["실지급액"], ["지급 상태"], ["지급일"], ["메모", true, 200]];
await once("v_pay_default", async () => { const id = await defaultView(pay.db); await api("PATCH", `/views/${id}`, { name: "전체", sorts: [{ property: "지급월", direction: "descending" }], configuration: { type: "table", properties: P(PAY_COLS) } }); return id; });
await once("v_pay_due", async () => (await api("POST", "/views", { database_id: pay.db, data_source_id: pay.ds, name: "지급 예정", type: "table", position: { type: "start" },
  filter: { property: "지급 상태", select: { equals: "지급 예정" } }, sorts: [{ property: "지급월", direction: "ascending" }], configuration: { type: "table", properties: P(PAY_COLS) } })).id);
console.log("admin space done");
