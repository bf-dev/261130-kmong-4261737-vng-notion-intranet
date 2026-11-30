// VNG intranet worker (Kmong customer 4261737): Notion -> WhatsApp alerts, approved leave -> calendar,
// rubric settings link, student record views. Node 22, no dependencies.
//
// State lives in Notion itself (marker text on each row), so a redeploy with an empty container
// never re-sends anything. Delivery is a dry run unless TWILIO_DELIVERY_ENABLED=1, and with
// ALLOWED_TO set only those numbers ever receive a message.
import http from "node:http";
import os from "node:os";

const VERSION = "1.1.0";
const APP = "vng-notion-worker";
const CUSTOMER_ID = process.env.CUSTOMER_ID || "4261737";
const env = (k, d = "") => (process.env[k] ?? d).trim();
const NOTION_TOKEN = env("NOTION_TOKEN");
const NOTION_VERSION = "2026-03-11";
const POLL_MS = Math.max(20, Number(env("POLL_SECONDS", "60"))) * 1000;
const SETTLE_MS = Math.max(0, Number(env("SETTLE_SECONDS", "120"))) * 1000;
const PORT = Number(env("PORT", "8080"));
const TZ = env("TZ", "Asia/Kuala_Lumpur");
const DELIVERY = env("TWILIO_DELIVERY_ENABLED", "0") === "1";
const ALLOWED_TO = env("ALLOWED_TO").split(",").map(s => normPhone(s)).filter(Boolean);
const PROVISION_STUDENT_VIEWS = env("PROVISION_STUDENT_VIEWS", "1") === "1";
const ARTIFACTS_URL = env("ARTIFACTS_URL", "https://works.insu.ng/works/api");
const DS = {
  notice: env("DS_NOTICE"), calendar: env("DS_CALENDAR"), leave: env("DS_LEAVE"), recipients: env("DS_RECIPIENTS"),
  settings: env("DS_SETTINGS"), students: env("DS_STUDENTS"), rubric: env("DS_RUBRIC"),
  leveltest: env("DS_LEVELTEST"), counsel: env("DS_COUNSEL"), handover: env("DS_HANDOVER"),
};
const TPL = { notice: env("CONTENT_SID_NOTICE"), leave: env("CONTENT_SID_LEAVE"), substitute: env("CONTENT_SID_SUBSTITUTE") };
const TW = { sid: env("TWILIO_ACCOUNT_SID"), token: env("TWILIO_AUTH_TOKEN"), from: env("TWILIO_WHATSAPP_FROM") };

// Korean option names used in the Notion build (build/build1-structure.mjs). Changing one there means changing it here.
const K = {
  mustTag: "[필독]", alertNotice: "필독 공지", alertLeave: "연차·병가 신청", alertSub: "긴급 대강",
  statusRequested: "신청", statusApproved: "승인", calKind: "강사 휴가",
  markLeave: "[원장 알림]", markSub: "[대강 알림]", markSubWait: "[대강 번호 없음]",
  setThreshold: "주의관찰 기준점수", setWhatsapp: "와츠앱 알림 보내기",
};

// ---------------------------------------------------------------- log + health
const LOG = [];
function log(...a) {
  const line = `${new Date().toISOString()} [${CUSTOMER_ID}] ${a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ")}`;
  console.log(redact(line));
  LOG.push(redact(line)); if (LOG.length > 400) LOG.splice(0, LOG.length - 400);
}
function redact(s) {
  let o = String(s);
  for (const v of [NOTION_TOKEN, TW.token, TW.sid]) if (v && v.length > 6) o = o.split(v).join("[redacted]");
  return o;
}
const health = { startedAt: new Date().toISOString(), lastCycleAt: null, lastOkAt: null, cycles: 0, lastError: null, lastWork: null, sent: 0, dryRun: 0 };

// ---------------------------------------------------------------- notion
let botUserId = null;
async function notion(method, path, body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch("https://api.notion.com/v1" + path, {
      method, signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${NOTION_TOKEN}`, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
    if (res.status === 429 || res.status >= 500) { await sleep(Number(res.headers.get("retry-after") || 0) * 1000 || 1500 * (attempt + 1)); continue; }
    if (!res.ok) { const e = new Error(`${method} ${path.split("?")[0]} -> ${res.status} ${json.code}: ${json.message}`); e.status = res.status; e.code = json.code; throw e; }
    await sleep(340);
    return json;
  }
  throw new Error(`${method} ${path} retries exhausted`);
}
async function query(ds, filter, sorts) {
  const out = []; let cursor;
  do {
    const r = await notion("POST", `/data_sources/${ds}/query`, { filter, sorts, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
    out.push(...r.results); cursor = r.has_more ? r.next_cursor : null;
  } while (cursor && out.length < 2000);
  return out;
}
const P = (page, name) => page.properties?.[name];
const plain = (rt) => (rt || []).map(x => x.plain_text ?? x.text?.content ?? "").join("");
const titleOf = (page) => { for (const v of Object.values(page.properties || {})) if (v.type === "title") return plain(v.title); return ""; };
const textOf = (page, name) => plain(P(page, name)?.rich_text);
const selectOf = (page, name) => P(page, name)?.select?.name || "";
const people = (page, name) => (P(page, name)?.people || []);
const peopleNames = (page, name) => people(page, name).map(p => p.name).filter(Boolean).join(", ");
const settled = (page) => Date.now() - Date.parse(page.last_edited_time) >= SETTLE_MS;
const noDash = (id) => id.replace(/-/g, "");
const rt = (s) => [{ type: "text", text: { content: s.slice(0, 1990) } }];

function stamp(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map(x => [x.type, x.value]));
  return `${p.month}/${p.day} ${p.hour}:${p.minute}`;
}
function fmtDate(iso) {
  if (!iso) return "";
  const hasTime = iso.length > 10;
  const d = new Date(hasTime ? iso : iso + "T00:00:00Z");
  const opts = { timeZone: hasTime ? TZ : "UTC", month: "numeric", day: "numeric", weekday: "short" };
  let s = new Intl.DateTimeFormat("ko-KR", opts).format(d).replace(/\s/g, "").replace(/\.(?=\()/, "").replace(/\.$/, "");
  s = s.replace(/^(\d+)\.(\d+)/, "$1/$2");
  if (hasTime) s += " " + new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return s;
}
function fmtRange(date) {
  if (!date?.start) return "";
  return date.end && date.end !== date.start ? `${fmtDate(date.start)} ~ ${fmtDate(date.end)}` : fmtDate(date.start);
}
async function appendMarker(page, prop, marker) {
  const cur = textOf(page, prop);
  const next = (cur ? cur + "\n" : "") + marker;
  await notion("PATCH", `/pages/${page.id}`, { properties: { [prop]: { rich_text: rt(next.slice(-1990)) } } });
}

// ---------------------------------------------------------------- settings + recipients
async function loadSettings() {
  const rows = await query(DS.settings);
  const s = { threshold: null, thresholdId: null, whatsappOn: true };
  for (const r of rows) {
    const name = titleOf(r).trim();
    if (name === K.setThreshold) { s.thresholdId = r.id; s.threshold = P(r, "숫자 값")?.number ?? null; }
    if (name === K.setWhatsapp) s.whatsappOn = !!P(r, "켜기")?.checkbox;
  }
  return s;
}
function normPhone(s) {
  const d = String(s || "").replace(/[^\d+]/g, "");
  if (!d) return "";
  return d.startsWith("+") ? d : "+" + d;
}
async function loadRecipients() {
  const rows = await query(DS.recipients, { property: "사용", checkbox: { equals: true } });
  return rows.map(r => ({
    id: r.id, name: titleOf(r), phone: normPhone(P(r, "와츠앱 번호")?.phone_number),
    alerts: (P(r, "받을 알림")?.multi_select || []).map(o => o.name), users: people(r, "노션 사용자").map(p => p.id),
  })).filter(r => r.phone);
}

// ---------------------------------------------------------------- whatsapp
async function sendTemplate(kind, to, vars, ctx) {
  const contentSid = TPL[kind];
  const rec = { kind, to: maskPhone(to), vars, ctx };
  if (ALLOWED_TO.length && !ALLOWED_TO.includes(to)) { log("skip (not in ALLOWED_TO)", rec); return { ok: false, skipped: "not-allowed" }; }
  if (!DELIVERY) { health.dryRun++; log("dry-run (TWILIO_DELIVERY_ENABLED!=1)", rec); RESPONSES.push({ ...rec, dryRun: true }); return { ok: true, dryRun: true }; }
  if (!contentSid || !TW.sid || !TW.token || !TW.from) { log("twilio not configured", rec); return { ok: false, error: "not-configured" }; }
  const form = new URLSearchParams({ From: `whatsapp:${TW.from}`, To: `whatsapp:${to}`, ContentSid: contentSid, ContentVariables: JSON.stringify(vars) });
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW.sid}/Messages.json`, {
      method: "POST", signal: AbortSignal.timeout(20000), body: form,
      headers: { Authorization: "Basic " + Buffer.from(`${TW.sid}:${TW.token}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    });
    const body = await res.json().catch(() => ({}));
    RESPONSES.push({ ...rec, status: res.status, sid: body.sid, twStatus: body.status, code: body.code, message: body.message });
    if (!res.ok) { log("twilio error", res.status, body.code, body.message, rec); return { ok: false, error: `${body.code || res.status}` }; }
    health.sent++; log("sent", body.sid, body.status, rec);
    return { ok: true, sid: body.sid };
  } catch (e) { log("twilio exception", e.message, rec); return { ok: false, error: e.message }; }
}
// recipient name as written in the 수신자 table, minus a leading [예시] tag
const shortName = (n) => (String(n || "").replace(/^\[예시\]\s*/, "").trim() || "선생").slice(0, 60);
const maskPhone = (p) => p ? p.slice(0, 4) + "****" + p.slice(-3) : "";
function summarize(results) {
  if (!DELIVERY) return `테스트 모드라 실제 발송 안 함 (${results.length}명 대상)`;
  const ok = results.filter(r => r.ok).length, fail = results.length - ok;
  return fail ? `발송 ${ok}명, 실패 ${fail}명` : `발송 완료 ${ok}명`;
}

// ---------------------------------------------------------------- jobs
async function jobNotices(ctx) {
  const rows = await query(DS.notice, { and: [{ property: "태그", multi_select: { contains: K.mustTag } }, { property: "와츠앱 알림", rich_text: { is_empty: true } }] });
  for (const n of rows) {
    if (!settled(n) || n.in_trash) continue;
    const title = titleOf(n).trim(); if (!title) continue;
    let marker;
    if (!ctx.settings.whatsappOn) marker = `알림 꺼짐 상태라 발송 안 함 (${stamp()})`;
    else {
      const to = ctx.recipients.filter(r => r.alerts.includes(K.alertNotice));
      const res = [];
      for (const r of to) res.push(await sendTemplate("notice", r.phone, { 1: shortName(r.name), 2: title.slice(0, 200), 3: noDash(n.id) }, { notice: n.id }));
      marker = to.length ? `${summarize(res)} (${stamp()})` : `수신자 없음, 발송 안 함 (${stamp()})`;
    }
    await notion("PATCH", `/pages/${n.id}`, { properties: { "와츠앱 알림": { rich_text: rt(marker) } } });
    ctx.work.push(`notice ${n.id}: ${marker}`);
  }
}

async function jobLeave(ctx) {
  const rows = await query(DS.leave, { and: [{ property: "상태", select: { equals: K.statusRequested } }, { property: "알림 기록", rich_text: { does_not_contain: K.markLeave } }] });
  for (const l of rows) {
    if (!settled(l) || l.in_trash) continue;
    const range = fmtRange(P(l, "기간")?.date), kind = selectOf(l, "구분");
    if (!range || !kind) continue; // wait until the form is filled
    const who = peopleNames(l, "신청자") || titleOf(l) || "-";
    let marker;
    if (!ctx.settings.whatsappOn) marker = `${K.markLeave} 알림 꺼짐 상태라 발송 안 함 (${stamp()})`;
    else {
      const to = ctx.recipients.filter(r => r.alerts.includes(K.alertLeave));
      const res = [];
      for (const r of to) res.push(await sendTemplate("leave", r.phone, { 1: shortName(r.name), 2: who.slice(0, 100), 3: `${kind}, ${range}`, 4: noDash(l.id) }, { leave: l.id }));
      marker = to.length ? `${K.markLeave} ${summarize(res)} (${stamp()})` : `${K.markLeave} 수신자 없음 (${stamp()})`;
    }
    await appendMarker(l, "알림 기록", marker);
    ctx.work.push(`leave ${l.id}: ${marker}`);
  }
}

async function jobSubstitute(ctx) {
  const rows = await query(DS.leave, { and: [
    { property: "긴급 대강", checkbox: { equals: true } }, { property: "대강 강사", people: { is_not_empty: true } },
    { property: "상태", select: { does_not_equal: "반려" } }, { property: "알림 기록", rich_text: { does_not_contain: K.markSub } },
  ] });
  for (const l of rows) {
    if (!settled(l) || l.in_trash) continue;
    const subs = people(l, "대강 강사").map(p => p.id);
    const to = ctx.recipients.filter(r => r.users.some(u => subs.includes(u)));
    const who = peopleNames(l, "신청자") || titleOf(l) || "-";
    const when = [fmtRange(P(l, "기간")?.date), selectOf(l, "구분")].filter(Boolean).join(" ");
    let marker;
    if (!ctx.settings.whatsappOn) marker = `${K.markSub} 알림 꺼짐 상태라 발송 안 함 (${stamp()})`;
    else if (!to.length) {
      if (textOf(l, "알림 기록").includes(K.markSubWait)) continue;
      marker = `${K.markSubWait} 수신자 명단에 대강 강사 번호가 없습니다. 추가하면 자동 발송됩니다.`;
    } else {
      const res = [];
      for (const r of to) res.push(await sendTemplate("substitute", r.phone, { 1: who.slice(0, 100), 2: when || "-", 3: noDash(l.id) }, { leave: l.id }));
      marker = `${K.markSub} ${summarize(res)} (${stamp()})`;
    }
    await appendMarker(l, "알림 기록", marker);
    ctx.work.push(`substitute ${l.id}: ${marker}`);
  }
}

async function jobCalendar(ctx) {
  const since = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const approved = await query(DS.leave, { and: [{ property: "상태", select: { equals: K.statusApproved } }, { property: "기간", date: { on_or_after: since } }] });
  const approvedIds = new Set(approved.map(l => l.id));
  for (const l of approved) {
    const date = P(l, "기간")?.date; if (!date?.start) continue;
    const who = peopleNames(l, "신청자") || titleOf(l) || "강사";
    const name = `🌴 ${who} ${selectOf(l, "구분") || "휴가"}`.trim();
    const links = P(l, "캘린더 일정")?.relation || [];
    const want = { start: date.start, end: date.end || null };
    if (!links.length) {
      const c = await notion("POST", "/pages", { parent: { type: "data_source_id", data_source_id: DS.calendar }, properties: {
        "일정": { title: rt(name) }, "날짜": { date: want }, "구분": { select: { name: K.calKind } }, "근태 신청": { relation: [{ id: l.id }] },
      } });
      ctx.work.push(`calendar + ${c.id} for leave ${l.id}`);
      continue;
    }
    const c = await notion("GET", `/pages/${links[0].id}`);
    const cd = P(c, "날짜")?.date || {};
    if (c.in_trash) { await notion("PATCH", `/pages/${c.id}`, { in_trash: false }); }
    if (cd.start !== want.start || (cd.end || null) !== want.end || titleOf(c) !== name) {
      await notion("PATCH", `/pages/${c.id}`, { properties: { "일정": { title: rt(name) }, "날짜": { date: want } } });
      ctx.work.push(`calendar ~ ${c.id} for leave ${l.id}`);
    }
  }
  // entries this worker made whose leave is no longer approved (반려, 신청 again, deleted) leave the calendar
  const mine = await query(DS.calendar, { and: [{ property: "구분", select: { equals: K.calKind } }, { property: "날짜", date: { on_or_after: since } }] });
  for (const c of mine) {
    if (c.created_by?.id !== botUserId) continue;
    const rel = (P(c, "근태 신청")?.relation || []).map(r => r.id);
    if (rel.some(id => approvedIds.has(id))) continue;
    await notion("PATCH", `/pages/${c.id}`, { in_trash: true });
    ctx.work.push(`calendar - ${c.id} (leave not approved)`);
  }
}

async function jobRubric(ctx) {
  if (!ctx.settings.thresholdId) return;
  const rows = await query(DS.rubric, { property: "설정", relation: { is_empty: true } });
  for (const r of rows) {
    const props = { "설정": { relation: [{ id: ctx.settings.thresholdId }] } };
    if (!titleOf(r).trim() && settled(r)) {
      const stu = P(r, "학생")?.relation?.[0]?.id;
      let sname = "";
      if (stu) { try { sname = titleOf(await notion("GET", `/pages/${stu}`)); } catch {} }
      const d = P(r, "평가일")?.date?.start;
      props["평가"] = { title: rt(`${sname || "학생"} ${d ? fmtDate(d) : ""} 평가`.replace(/\s+/g, " ").trim()) };
    }
    await notion("PATCH", `/pages/${r.id}`, { properties: props });
    ctx.work.push(`rubric ${r.id}: settings linked`);
  }
}

const provisioned = new Set();
let lastFullSweep = 0;
async function jobStudentViews(ctx) {
  if (!PROVISION_STUDENT_VIEWS || ctx.blockLimited) return;
  const full = Date.now() - lastFullSweep > 6 * 3600e3;
  const filter = full ? undefined : { timestamp: "created_time", created_time: { on_or_after: new Date(Date.now() - 3 * 864e5).toISOString() } };
  const rows = await query(DS.students, filter);
  for (const s of rows) {
    if (provisioned.has(s.id) || s.in_trash) continue;
    const ch = await notion("GET", `/blocks/${s.id}/children?page_size=50`);
    if (ch.results.some(b => b.type === "child_database")) { provisioned.add(s.id); continue; }
    if (!settled(s)) continue;
    await provisionStudent(s.id);
    provisioned.add(s.id);
    ctx.work.push(`student views ${s.id}`);
  }
  if (full) lastFullSweep = Date.now();
}
const STUDENT_TABS = [
  ["leveltest", "레벨테스트", "응시일", ["제목", "응시일", "점수", "배정 레벨(반)", "평가 의견", "결과지 (구글 드라이브)"]],
  ["counsel", "상담 일지", "상담일", ["상담 제목", "상담일", "유형", "상담자", "상담 내용", "후속 조치"]],
  ["rubric", "루브릭 누적", "평가일", ["평가", "평가일", "단어/표현 숙지", "수업 참여/발화", "독해/문법 이해", "과제 완성도", "총점 (16점 만점)", "⚠ 주의관찰", "코멘트"]],
  ["handover", "인수인계", "작성일", ["제목", "작성일", "이전 강사", "새 강사", "인수인계 내용"]],
];
// One linked database block per student with four tabs, each filtered to this student and oldest first.
async function provisionStudent(studentId) {
  let dbId = null;
  for (const [key, name, date, cols] of STUDENT_TABS) {
    const body = { data_source_id: DS[key], name, type: "table", filter: { property: "학생", relation: { contains: studentId } },
      sorts: [{ property: date, direction: "ascending" }], configuration: { type: "table", properties: cols.map(c => ({ property_id: c, visible: true })) } };
    const v = dbId ? await notion("POST", "/views", { database_id: dbId, ...body })
                   : await notion("POST", "/views", { create_database: { parent: { type: "page_id", page_id: studentId } }, ...body });
    dbId = dbId || v.parent?.database_id;
  }
  if (dbId) await notion("PATCH", `/databases/${dbId}`, { title: rt("학생 기록 (시간순)") });
}

// ---------------------------------------------------------------- artifacts
const RESPONSES = [];
const reported = new Map();
async function report(kind, text) {
  try {
    const body = { customerId: CUSTOMER_ID, source: `${APP}-${kind}`, text: redact(text).slice(0, 200000) };
    const res = await fetch(ARTIFACTS_URL, { method: "POST", signal: AbortSignal.timeout(15000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    console.log(`artifacts ${kind} -> ${res.status} matched=${j?.data?.matched}`);
    return j;
  } catch (e) { console.log("artifacts post failed:", e.message); return null; }
}
function diag() {
  return [`app=${APP} v${VERSION} customer=${CUSTOMER_ID} host=${os.hostname()} node=${process.version}`,
    `delivery=${DELIVERY ? "ON" : "dry-run"} allowedTo=${ALLOWED_TO.map(maskPhone).join(",") || "(any)"} poll=${POLL_MS / 1000}s settle=${SETTLE_MS / 1000}s`,
    `templates notice=${TPL.notice || "-"} leave=${TPL.leave || "-"} substitute=${TPL.substitute || "-"}`,
    `health=${JSON.stringify(health)}`].join("\n");
}

// ---------------------------------------------------------------- loop
let running = false;
async function cycle() {
  if (running) return; running = true;
  const ctx = { work: [], errors: [] };
  try {
    ctx.settings = await loadSettings();
    ctx.recipients = await loadRecipients();
    for (const [name, fn] of [["notices", jobNotices], ["leave", jobLeave], ["substitute", jobSubstitute], ["calendar", jobCalendar], ["rubric", jobRubric], ["students", jobStudentViews]]) {
      try { await fn(ctx); }
      catch (e) {
        if (e.code === "restricted_resource" || /block limit/i.test(e.message)) ctx.blockLimited = true;
        ctx.errors.push(`${name}: ${e.message}`); log("job error", name, e.message);
      }
    }
  } catch (e) { ctx.errors.push(`cycle: ${e.message}`); log("cycle error", e.message); }
  health.cycles++; health.lastCycleAt = new Date().toISOString();
  if (!ctx.errors.length) { health.lastOkAt = health.lastCycleAt; health.lastError = null; } else health.lastError = ctx.errors.join(" | ").slice(0, 500);
  if (ctx.work.length) { health.lastWork = { at: health.lastCycleAt, items: ctx.work.slice(0, 20) }; ctx.work.forEach(w => log("work", w)); }
  if (ctx.work.length || ctx.errors.length) {
    const key = ctx.errors.join("|");
    const repeat = key && reported.get(key) && Date.now() - reported.get(key) < 6 * 3600e3;
    if (!repeat || ctx.work.length) {
      if (key) reported.set(key, Date.now());
      const resp = RESPONSES.splice(0);
      await report(ctx.errors.length ? "error" : "run", [diag(), "", "work:", ...ctx.work, "", "errors:", ...ctx.errors,
        "", "responses:", ...resp.map(r => JSON.stringify(r)), "", "log tail:", ...LOG.slice(-60)].join("\n"));
    }
  }
  running = false;
}

function healthy() {
  const okAge = health.lastOkAt ? Date.now() - Date.parse(health.lastOkAt) : Infinity;
  const upAge = Date.now() - Date.parse(health.startedAt);
  return okAge < Math.max(10 * 60e3, POLL_MS * 5) || upAge < 3 * 60e3;
}
http.createServer((req, res) => {
  if (req.url?.startsWith("/health")) {
    const ok = healthy();
    res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok, app: APP, version: VERSION, customerId: CUSTOMER_ID, delivery: DELIVERY ? "on" : "dry-run", ...health }));
    return;
  }
  res.writeHead(404); res.end();
}).listen(PORT, () => log(`listening :${PORT}`));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function main() {
  const missing = ["NOTION_TOKEN", ...Object.keys(DS).map(k => "DS_" + k.toUpperCase())].filter(k => !env(k));
  if (missing.length) log("missing env", missing.join(","));
  try { botUserId = (await notion("GET", "/users/me")).id; } catch (e) { log("users/me failed", e.message); }
  log(`start v${VERSION}`, { delivery: DELIVERY, bot: botUserId });
  await report("diag", diag() + "\nstartup");
  if (process.argv.includes("--once")) { await cycle(); console.log(JSON.stringify(health, null, 1)); process.exit(0); }
  for (;;) { await cycle(); await sleep(POLL_MS); }
}
process.on("unhandledRejection", (e) => log("unhandledRejection", String(e?.message || e)));
main();
