import { api, ids } from "./notion.mjs";
const r = await api("POST", `/data_sources/${ids.db_rubric.ds}/query`, { sorts: [{ property: "평가일", direction: "ascending" }] });
const f = (p) => p.type === "formula" ? (p.formula.number ?? p.formula.boolean ?? p.formula.string) : p.type === "number" ? p.number : p.type === "rollup" ? (p.rollup.number ?? JSON.stringify(p.rollup.array?.map(x => x.select?.name))) : p.type === "title" ? p.title.map(x => x.plain_text).join("") : "";
for (const pg of r.results) { const P = pg.properties; console.log([f(P["평가"]), P["평가일"].date.start, "scores", ["단어/표현 숙지","수업 참여/발화","독해/문법 이해","과제 완성도"].map(k => f(P[k]) ?? "(blank)").join(","), "총점", f(P["총점 (16점 만점)"]), "기준", f(P["기준점수"]), "주의관찰", f(P["⚠ 주의관찰"]), "반", f(P["반"])].join(" | ")); }
const s = await api("POST", `/data_sources/${ids.db_students.ds}/query`, {});
for (const pg of s.results) { const P = pg.properties; console.log(f(P["이름"]), "평균", P["평균 총점"].rollup.number, "주의관찰 횟수", P["주의관찰 횟수"].rollup.number, "최근", P["최근 평가일"].rollup.date?.start); }
