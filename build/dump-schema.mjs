import { api, ids } from "./notion.mjs";
for (const k of Object.keys(ids).filter(k => k.startsWith("db_") && !k.endsWith("_rel"))) {
  const d = await api("GET", `/data_sources/${ids[k].ds}`);
  console.log(`== ${k} (${d.title.map(x => x.plain_text).join("")})`);
  for (const [n, p] of Object.entries(d.properties)) {
    let extra = "";
    if (p.type === "formula") extra = p.formula.expression;
    if (p.type === "relation") extra = `${p.relation.type} -> ${p.relation.data_source_id}`;
    if (p.type === "rollup") extra = `${p.rollup.relation_property_name}.${p.rollup.rollup_property_name} ${p.rollup.function}`;
    console.log(`  ${n} [${p.type}] ${extra}`);
  }
}
