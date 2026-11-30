#!/usr/bin/env node
// Create (if missing) and submit (if unsubmitted) the three ko UTILITY templates for the VNG Notion intranet alerts.
//   node scripts/twilio-templates.mjs            # status only (GET)
//   node scripts/twilio-templates.mjs --apply    # create missing + submit unsubmitted to WhatsApp (Meta) as UTILITY
// Never touches the attendance templates of projects/260817-...-vng-qr-attendance. Never sends a message.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split("\n")) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line); if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const sid = process.env.TWILIO_ACCOUNT_SID, tok = process.env.TWILIO_AUTH_TOKEN;
const auth = "Basic " + Buffer.from(`${sid}:${tok}`).toString("base64");
const apply = process.argv.includes("--apply");
const scrub = (s) => String(s).split(sid).join("[SID]").split(tok).join("[TOKEN]");

export const TEMPLATES = [
  { key: "notice", friendly_name: "vng_intranet_notice_ko",
    body: "[VNG 아카데미] 새 필독 공지가 등록되었습니다.\n\n제목: {{1}}\n\n아래 버튼을 눌러 노션에서 공지 내용을 확인해 주세요.",
    button: { title: "공지 확인하기", url: "https://www.notion.so/{{2}}" },
    sample: { "1": "12월 성탄절 휴원 및 보강 안내", "2": "4281b10c4f2281c4b05cfd6d4fba0f16" } },
  { key: "leave", friendly_name: "vng_intranet_leave_ko",
    body: "[VNG 아카데미] 새 근태 신청이 접수되었습니다.\n\n신청자: {{1}}\n구분: {{2}}\n기간: {{3}}\n\n아래 버튼을 눌러 노션에서 승인 또는 반려를 처리해 주세요.",
    button: { title: "신청서 확인하기", url: "https://www.notion.so/{{4}}" },
    sample: { "1": "김민지", "2": "연차", "3": "12/17 ~ 12/18", "4": "4281b10c4f22817ebc27e610931ce4df" } },
  { key: "substitute", friendly_name: "vng_intranet_substitute_ko",
    body: "[VNG 아카데미] 긴급 대강 요청 안내입니다.\n\n{{1}} 선생님 수업의 대강을 요청드립니다.\n일정: {{2}}\n\n아래 버튼을 눌러 노션에서 자세한 내용을 확인해 주세요.",
    button: { title: "대강 내용 확인하기", url: "https://www.notion.so/{{3}}" },
    sample: { "1": "김민지", "2": "12/17 (수) 오후 수업", "3": "4281b10c4f22817ebc27e610931ce4df" } },
];

async function req(method, url, json) {
  const init = { method, headers: { Authorization: auth, Accept: "application/json" } };
  if (json) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(json); }
  const res = await fetch(url, init); const raw = await res.text();
  let body; try { body = raw ? JSON.parse(raw) : {}; } catch { body = { _raw: raw.slice(0, 300) }; }
  return { status: res.status, ok: res.ok, body };
}

const list = await req("GET", "https://content.twilio.com/v1/Content?PageSize=100");
const byName = new Map((list.body.contents || []).map(c => [c.friendly_name, c]));
const out = [];
for (const t of TEMPLATES) {
  let c = byName.get(t.friendly_name);
  if (!c && apply) {
    const r = await req("POST", "https://content.twilio.com/v1/Content", {
      friendly_name: t.friendly_name, language: "ko", variables: t.sample,
      types: { "twilio/call-to-action": { body: t.body, actions: [{ type: "URL", title: t.button.title, url: t.button.url }] } },
    });
    console.log(`create ${t.friendly_name} -> HTTP ${r.status} ${r.ok ? r.body.sid : scrub(JSON.stringify(r.body))}`);
    if (r.ok) c = r.body;
  }
  if (!c) { out.push({ key: t.key, name: t.friendly_name, sid: null, status: "missing" }); continue; }
  let ap = await req("GET", `https://content.twilio.com/v1/Content/${c.sid}/ApprovalRequests`);
  let wa = ap.body.whatsapp || {};
  if (apply && (!wa.status || wa.status === "unsubmitted")) {
    const s = await req("POST", `https://content.twilio.com/v1/Content/${c.sid}/ApprovalRequests/whatsapp`, { name: t.friendly_name, category: "UTILITY" });
    console.log(`submit ${t.friendly_name} -> HTTP ${s.status} ${scrub(JSON.stringify(s.body)).slice(0, 300)}`);
    ap = await req("GET", `https://content.twilio.com/v1/Content/${c.sid}/ApprovalRequests`); wa = ap.body.whatsapp || {};
  }
  out.push({ key: t.key, name: t.friendly_name, sid: c.sid, status: wa.status || "unsubmitted", category: wa.category || "-", reason: wa.rejection_reason || "" });
}
console.log(`checked ${new Date().toISOString()}`);
for (const o of out) console.log(`${o.key}\t${o.name}\t${o.sid}\tstatus=${o.status}\tcategory=${o.category}${o.reason ? "\treason=" + o.reason : ""}`);
