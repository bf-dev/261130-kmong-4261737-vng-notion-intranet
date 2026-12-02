// VNG intranet worker (Kmong customer 4261737): Notion -> WhatsApp alerts, approved leave -> calendar,
// rubric settings link, student record views. Node 22, no dependencies.
//
// State lives in Notion itself (marker text on each row), so a redeploy with an empty container
// never re-sends anything. Delivery is a dry run unless TWILIO_DELIVERY_ENABLED=1, and with
// ALLOWED_TO set only those numbers ever receive a message.
import http from "node:http";
import os from "node:os";

const VERSION = "1.1.1";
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
// --check: one cycle against the real workspace with NO writes (no page/view changes, no WhatsApp, no artifacts upload);
// prints what the cycle would do. Safe to run next to the live container.
const READONLY = process.argv.includes("--check");
const DS = {
  notice: env("DS_NOTICE"), calendar: env("DS_CALENDAR"), leave: env("DS_LEAVE"), recipients: env("DS_RECIPIENTS"),
  settings: env("DS_SETTINGS"), students: env("DS_STUDENTS"), rubric: env("DS_RUBRIC"),
  leveltest: env("DS_LEVELTEST"), counsel: env("DS_COUNSEL"), handover: env("DS_HANDOVER"),
};
const TPL = { notice: env("CONTENT_SID_NOTICE"), leave: env("CONTENT_SID_LEAVE"), substitute: env("CONTENT_SID_SUBSTITUTE") };
const TW = { sid: env("TWILIO_ACCOUNT_SID"), token: env("TWILIO_AUTH_TOKEN"), from: env("TWILIO_WHATSAPP_FROM") };

// Fixed texts the worker writes or matches (markers, the [필독] tag, settings row titles).
const K = {
  mustTag: "[필독]", calKind: "강사 휴가",
  markLeave: "[원장 알림]", markSub: "[대강 알림]", markSubWait: "[대강 번호 없음]",
  setThreshold: "주의관찰 기준점수", setWhatsapp: "와츠앱 알림 보내기",
};

// ---------------------------------------------------------------- schema (rename-proof, v1.1.1)
// The customer renames properties and select options in the Notion UI (2026-12-02: most of them went to English,
// and every query failed with "Could not find property"). Notion keeps a property's id and an option's id across a
// rename, so every field is looked up by its stable id first, then by any name it has had. The current names come
// from GET /data_sources/{id} at the start of each cycle. A field that cannot be found at all makes that job throw
// before it writes or sends anything (so a missing phone column can never mark rows as "no recipients").
const F = {
  notice: {
    title: { type: "title" },
    tag: { id: "ihfw", names: ["태그", "Tag", "Tags"], type: "multi_select" },
    wa: { id: "PZ{K", names: ["와츠앱 알림"], type: "rich_text" },
  },
  leave: {
    title: { type: "title" },
    applicant: { id: "jWRY", names: ["신청자", "Name", "Applicant"], type: "people" },
    period: { id: "Rlo_", names: ["기간", "Duration", "Period", "Date"], type: "date" },
    kind: { id: "|[??", names: ["구분", "Type"], type: "select" },
    status: { id: "vc]F", names: ["상태", "Status"], type: "select" },
    urgent: { id: "GL~D", names: ["긴급 대강", "Urgent Sub", "Urgent Substitute"], type: "checkbox" },
    sub: { id: "PG:b", names: ["대강 강사", "Substitute Teacher", "Substitute"], type: "people" },
    log: { id: "`VB_", names: ["알림 기록", "Alert Log", "Notification Log"], type: "rich_text" },
    cal: { id: "v=;V", names: ["캘린더 일정", "Calendar"], type: "relation" },
  },
  calendar: {
    title: { type: "title" },
    date: { id: "Woyy", names: ["날짜", "Date"], type: "date" },
    kind: { id: "EqXO", names: ["구분", "Type", "Category"], type: "select" },
    leave: { id: "rKf{", names: ["근태 신청", "Request Leave / Sub", "Leave"], type: "relation" },
  },
  recipients: {
    title: { type: "title" },
    use: { id: "?Z~r", names: ["사용", "Use", "Active"], type: "checkbox" },
    phone: { id: "aI_|", names: ["와츠앱 번호", "Number", "WhatsApp Number", "Phone"], type: "phone_number" },
    alerts: { id: "LWd}", names: ["받을 알림", "Alerts"], type: "multi_select" },
    users: { id: "c~lG", names: ["노션 사용자", "Receiver", "Notion User"], type: "people" },
  },
  settings: {
    title: { type: "title" },
    number: { id: "u~Wz", names: ["숫자 값", "Number", "Value"], type: "number" },
    on: { id: "W{Cd", names: ["켜기", "On/Off", "On"], type: "checkbox" },
  },
  rubric: {
    title: { type: "title" },
    settings: { id: "ByV]", names: ["설정", "Setting", "Settings"], type: "relation" },
    student: { id: "|UPl", names: ["학생", "Name", "Student"], type: "relation" },
    date: { id: "\\vhp", names: ["평가일", "Date"], type: "date" },
  },
};
// select / multi_select options: stable option id first, then every name it has had
const O = {
  leaveRequested: { ds: "leave", field: "status", id: "ada77681-b60d-425a-92c0-1364f43e9b3c", names: ["신청", "Submit"] },
  leaveApproved: { ds: "leave", field: "status", id: "21fdec15-8993-4c76-9a49-69a509b114d0", names: ["승인", "Approve", "Approved"] },
  leaveRejected: { ds: "leave", field: "status", id: "292f1d6b-ee2b-4df5-a7cf-508292ca60c3", names: ["반려", "Reject", "Rejected"] },
  noticeMust: { ds: "notice", field: "tag", id: "52f97187-09db-4320-940f-972f8753183b", names: [K.mustTag] },
  calKind: { ds: "calendar", field: "kind", id: "25f82e46-e6d4-47b3-a7c8-9c215b1567c0", names: [K.calKind] },
  alertNotice: { ds: "recipients", field: "alerts", id: "f92b94fb-a07d-44eb-9dd9-aa7f9c6f94b2", names: ["필독 공지", "Important Notice"] },
  alertLeave: { ds: "recipients", field: "alerts", id: "34a02ffb-5758-4220-b02f-44c2b5b10c9e", names: ["연차·병가 신청", "Annual/Sick Leave Request"] },
  alertSub: { ds: "recipients", field: "alerts", id: "40104f5e-a27d-495e-8c5c-0e41796689c0", names: ["긴급 대강", "Urgent Sub"] },
};
// settings rows made by the build (row title is the fallback)
const SETTINGS_ROWS = { threshold: "4281b10c-4f22-81a1-8ec3-ee390db37c3e", whatsapp: "4281b10c-4f22-8159-9966-c8bd00129add" };
const decId = (id) => { try { return decodeURIComponent(String(id)); } catch { return String(id); } };
const schemaWarned = new Set();
class SchemaError extends Error {}
// one GET per data source per cycle; returns { [field]: { name, id } } with the CURRENT names
async function resolveSchema(dsKey, cache) {
  if (cache[dsKey]) return cache[dsKey];
  const ds = await notion("GET", `/data_sources/${DS[dsKey]}`);
  if (ds.in_trash || ds.archived) throw new SchemaError(`schema: data source ${dsKey} (${DS[dsKey]}) is in the trash`);
  const props = Object.entries(ds.properties || {}).map(([name, p]) => ({ name, id: decId(p.id), type: p.type, options: p.select?.options || p.multi_select?.options || p.status?.options || [] }));
  const out = { _props: props };
  for (const [field, spec] of Object.entries(F[dsKey] || {})) {
    let hit = spec.type === "title" && !spec.id ? props.find(p => p.type === "title") : props.find(p => p.id === spec.id);
    if (!hit) {
      hit = props.find(p => (spec.names || []).includes(p.name) && (!spec.type || p.type === spec.type));
      const w = `${dsKey}.${field}`;
      if (hit && !schemaWarned.has(w)) { schemaWarned.add(w); log(`schema: ${w} matched by name "${hit.name}" (id ${hit.id}, expected ${spec.id})`); }
    }
    if (!hit) throw new SchemaError(`schema: ${dsKey}.${field} not found (id ${spec.id}, names ${(spec.names || []).join("/")}); properties now: ${props.map(p => p.name).join(", ")}`);
    if (spec.type && hit.type !== spec.type) throw new SchemaError(`schema: ${dsKey}.${field} "${hit.name}" is ${hit.type}, expected ${spec.type}`);
    out[field] = hit;
  }
  cache[dsKey] = out;
  return out;
}
// current option name for a logical option, or throw
function optName(sc, key) {
  const o = O[key]; const prop = sc[o.field];
  const hit = prop.options.find(x => x.id === o.id) || prop.options.find(x => o.names.includes(x.name));
  if (!hit) throw new SchemaError(`schema: option ${key} not found on ${o.ds}.${o.field} "${prop.name}" (options now: ${prop.options.map(x => x.name).join("/")})`);
  return hit.name;
}
// option test on a page value (id first, then the current or any old name)
function optIs(sc, key, val) {
  if (!val) return false; const o = O[key];
  return val.id === o.id || val.name === optName(sc, key) || o.names.includes(val.name);
}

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
  if (READONLY && method !== "GET" && !path.endsWith("/query")) { log("check mode, would", method, path.split("?")[0]); return null; }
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
// f is a resolved field { name, id } from resolveSchema: read by the current name, then by the stable id
const P = (page, f) => {
  const props = page.properties || {};
  if (props[f.name]) return props[f.name];
  for (const v of Object.values(props)) if (decId(v.id) === f.id) return v;
  return undefined;
};
const plain = (rt) => (rt || []).map(x => x.plain_text ?? x.text?.content ?? "").join("");
const titleOf = (page) => { for (const v of Object.values(page.properties || {})) if (v.type === "title") return plain(v.title); return ""; };
const textOf = (page, f) => plain(P(page, f)?.rich_text);
const selectOf = (page, f) => P(page, f)?.select?.name || "";
const people = (page, f) => (P(page, f)?.people || []);
const peopleNames = (page, f) => people(page, f).map(p => p.name).filter(Boolean).join(", ");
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
async function appendMarker(page, f, marker) {
  const cur = textOf(page, f);
  const next = (cur ? cur + "\n" : "") + marker;
  await notion("PATCH", `/pages/${page.id}`, { properties: { [f.name]: { rich_text: rt(next.slice(-1990)) } } });
}

// ---------------------------------------------------------------- settings + recipients
async function loadSettings(ctx) {
  const f = await resolveSchema("settings", ctx.schema);
  const rows = await query(DS.settings);
  const s = { threshold: null, thresholdId: null, whatsappOn: true };
  for (const r of rows) {
    const name = titleOf(r).trim();
    if (r.id === SETTINGS_ROWS.threshold || (name === K.setThreshold && !s.thresholdId)) { s.thresholdId = r.id; s.threshold = P(r, f.number)?.number ?? null; }
    if (r.id === SETTINGS_ROWS.whatsapp || name === K.setWhatsapp) s.whatsappOn = !!P(r, f.on)?.checkbox;
  }
  return s;
}
function normPhone(s) {
  const d = String(s || "").replace(/[^\d+]/g, "");
  if (!d) return "";
  return d.startsWith("+") ? d : "+" + d;
}
async function loadRecipients(ctx) {
  const f = await resolveSchema("recipients", ctx.schema);
  const rows = await query(DS.recipients, { property: f.use.name, checkbox: { equals: true } });
  return rows.map(r => ({
    id: r.id, name: titleOf(r), phone: normPhone(P(r, f.phone)?.phone_number),
    alerts: P(r, f.alerts)?.multi_select || [], users: people(r, f.users).map(p => p.id),
  })).filter(r => r.phone);
}
const wants = (ctx, r, key) => r.alerts.some(o => optIs(ctx.schema.recipients, key, o));

// ---------------------------------------------------------------- whatsapp
async function sendTemplate(kind, to, vars, ctx) {
  const contentSid = TPL[kind];
  const rec = { kind, to: maskPhone(to), vars, ctx };
  if (READONLY) { log("check mode, would send", rec); return { ok: true, dryRun: true }; }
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
  const f = await resolveSchema("notice", ctx.schema);
  const rows = await query(DS.notice, { and: [{ property: f.tag.name, multi_select: { contains: optName(f, "noticeMust") } }, { property: f.wa.name, rich_text: { is_empty: true } }] });
  for (const n of rows) {
    if (!settled(n) || n.in_trash) continue;
    const title = titleOf(n).trim(); if (!title) continue;
    let marker;
    if (!ctx.settings.whatsappOn) marker = `알림 꺼짐 상태라 발송 안 함 (${stamp()})`;
    else {
      const to = ctx.recipients.filter(r => wants(ctx, r, "alertNotice"));
      const res = [];
      for (const r of to) res.push(await sendTemplate("notice", r.phone, { 1: shortName(r.name), 2: title.slice(0, 200), 3: noDash(n.id) }, { notice: n.id }));
      marker = to.length ? `${summarize(res)} (${stamp()})` : `수신자 없음, 발송 안 함 (${stamp()})`;
    }
    await notion("PATCH", `/pages/${n.id}`, { properties: { [f.wa.name]: { rich_text: rt(marker) } } });
    ctx.work.push(`notice ${n.id}: ${marker}`);
  }
}

async function jobLeave(ctx) {
  const f = await resolveSchema("leave", ctx.schema);
  const rows = await query(DS.leave, { and: [{ property: f.status.name, select: { equals: optName(f, "leaveRequested") } }, { property: f.log.name, rich_text: { does_not_contain: K.markLeave } }] });
  for (const l of rows) {
    if (!settled(l) || l.in_trash) continue;
    const range = fmtRange(P(l, f.period)?.date), kind = selectOf(l, f.kind);
    if (!range || !kind) continue; // wait until the form is filled
    const who = peopleNames(l, f.applicant) || titleOf(l) || "-";
    let marker;
    if (!ctx.settings.whatsappOn) marker = `${K.markLeave} 알림 꺼짐 상태라 발송 안 함 (${stamp()})`;
    else {
      const to = ctx.recipients.filter(r => wants(ctx, r, "alertLeave"));
      const res = [];
      for (const r of to) res.push(await sendTemplate("leave", r.phone, { 1: shortName(r.name), 2: who.slice(0, 100), 3: `${kind}, ${range}`, 4: noDash(l.id) }, { leave: l.id }));
      marker = to.length ? `${K.markLeave} ${summarize(res)} (${stamp()})` : `${K.markLeave} 수신자 없음 (${stamp()})`;
    }
    await appendMarker(l, f.log, marker);
    ctx.work.push(`leave ${l.id}: ${marker}`);
  }
}

async function jobSubstitute(ctx) {
  const f = await resolveSchema("leave", ctx.schema);
  const rows = await query(DS.leave, { and: [
    { property: f.urgent.name, checkbox: { equals: true } }, { property: f.sub.name, people: { is_not_empty: true } },
    { property: f.status.name, select: { does_not_equal: optName(f, "leaveRejected") } }, { property: f.log.name, rich_text: { does_not_contain: K.markSub } },
  ] });
  for (const l of rows) {
    if (!settled(l) || l.in_trash) continue;
    const subs = people(l, f.sub).map(p => p.id);
    const to = ctx.recipients.filter(r => r.users.some(u => subs.includes(u)));
    const who = peopleNames(l, f.applicant) || titleOf(l) || "-";
    const when = [fmtRange(P(l, f.period)?.date), selectOf(l, f.kind)].filter(Boolean).join(" ");
    let marker;
    if (!ctx.settings.whatsappOn) marker = `${K.markSub} 알림 꺼짐 상태라 발송 안 함 (${stamp()})`;
    else if (!to.length) {
      if (textOf(l, f.log).includes(K.markSubWait)) continue;
      marker = `${K.markSubWait} 수신자 명단에 대강 강사 번호가 없습니다. 추가하면 자동 발송됩니다.`;
    } else {
      const res = [];
      for (const r of to) res.push(await sendTemplate("substitute", r.phone, { 1: who.slice(0, 100), 2: when || "-", 3: noDash(l.id) }, { leave: l.id }));
      marker = `${K.markSub} ${summarize(res)} (${stamp()})`;
    }
    await appendMarker(l, f.log, marker);
    ctx.work.push(`substitute ${l.id}: ${marker}`);
  }
}

async function jobCalendar(ctx) {
  const f = await resolveSchema("leave", ctx.schema), c_ = await resolveSchema("calendar", ctx.schema);
  const since = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const approved = await query(DS.leave, { and: [{ property: f.status.name, select: { equals: optName(f, "leaveApproved") } }, { property: f.period.name, date: { on_or_after: since } }] });
  const approvedIds = new Set(approved.map(l => l.id));
  const calKind = optName(c_, "calKind");
  for (const l of approved) {
    const date = P(l, f.period)?.date; if (!date?.start) continue;
    const who = peopleNames(l, f.applicant) || titleOf(l) || "강사";
    const name = `🌴 ${who} ${selectOf(l, f.kind) || "휴가"}`.trim();
    const links = P(l, f.cal)?.relation || [];
    const want = { start: date.start, end: date.end || null };
    if (!links.length) {
      const c = await notion("POST", "/pages", { parent: { type: "data_source_id", data_source_id: DS.calendar }, properties: {
        [c_.title.name]: { title: rt(name) }, [c_.date.name]: { date: want }, [c_.kind.name]: { select: { name: calKind } }, [c_.leave.name]: { relation: [{ id: l.id }] },
      } });
      ctx.work.push(`calendar + ${c?.id} for leave ${l.id}`);
      continue;
    }
    const c = await notion("GET", `/pages/${links[0].id}`);
    const cd = P(c, c_.date)?.date || {};
    if (c.in_trash) { await notion("PATCH", `/pages/${c.id}`, { in_trash: false }); }
    if (cd.start !== want.start || (cd.end || null) !== want.end || titleOf(c) !== name) {
      await notion("PATCH", `/pages/${c.id}`, { properties: { [c_.title.name]: { title: rt(name) }, [c_.date.name]: { date: want } } });
      ctx.work.push(`calendar ~ ${c.id} for leave ${l.id}`);
    }
  }
  // entries this worker made whose leave is no longer approved (반려, 신청 again, deleted) leave the calendar
  const mine = await query(DS.calendar, { and: [{ property: c_.kind.name, select: { equals: calKind } }, { property: c_.date.name, date: { on_or_after: since } }] });
  for (const c of mine) {
    if (c.created_by?.id !== botUserId) continue;
    const rel = (P(c, c_.leave)?.relation || []).map(r => r.id);
    if (rel.some(id => approvedIds.has(id))) continue;
    await notion("PATCH", `/pages/${c.id}`, { in_trash: true });
    ctx.work.push(`calendar - ${c.id} (leave not approved)`);
  }
}

async function jobRubric(ctx) {
  if (!ctx.settings.thresholdId) return;
  const f = await resolveSchema("rubric", ctx.schema);
  const rows = await query(DS.rubric, { property: f.settings.name, relation: { is_empty: true } });
  for (const r of rows) {
    const props = { [f.settings.name]: { relation: [{ id: ctx.settings.thresholdId }] } };
    if (!titleOf(r).trim() && settled(r)) {
      const stu = P(r, f.student)?.relation?.[0]?.id;
      let sname = "";
      if (stu) { try { sname = titleOf(await notion("GET", `/pages/${stu}`)); } catch {} }
      const d = P(r, f.date)?.date?.start;
      props[f.title.name] = { title: rt(`${sname || "학생"} ${d ? fmtDate(d) : ""} 평가`.replace(/\s+/g, " ").trim()) };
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
// [ds key, tab name, student relation id, sort date id, visible column ids] ("title" = the title column).
// Ids, not names, because the customer renames columns (2026-12-02: 응시일 -> Test Date and so on).
const STUDENT_TABS = [
  ["leveltest", "레벨테스트", ">nAi", "{o;r", ["title", "{o;r", "D={k", "UUt|", "]xtn", "mkja"]],
  ["counsel", "상담 일지", ";k:D", "vI;Q", ["title", "vI;Q", "qwlI", "RkEk", "SN`j", "=dbA"]],
  ["rubric", "루브릭 누적", "|UPl", "\\vhp", ["title", "\\vhp", "|ZZv", ":aHg", "MUtT", "krJI", "~fny", "iuXn", "[dH<"]],
  ["handover", "인수인계", "yv[V", "Gtf>", ["title", "Gtf>", "<yUc", "=mAn", "OaRV"]],
];
// One linked database block per student with four tabs, each filtered to this student and oldest first.
async function provisionStudent(studentId) {
  let dbId = null;
  for (const [key, name, relId, dateId, colIds] of STUDENT_TABS) {
    const ds = await notion("GET", `/data_sources/${DS[key]}`);
    const props = Object.entries(ds.properties || {}).map(([n, p]) => ({ name: n, id: decId(p.id), type: p.type }));
    const byId = (id) => props.find(p => p.id === id);
    const rel = byId(relId) || props.find(p => p.type === "relation" && ds.properties[p.name]?.relation?.data_source_id === DS.students);
    const date = byId(dateId) || props.find(p => p.type === "date");
    if (!rel) throw new SchemaError(`schema: ${key} has no relation to the student list`);
    const cols = colIds.map(byId).filter(Boolean).map(p => p.name);
    const body = { data_source_id: DS[key], name, type: "table", filter: { property: rel.name, relation: { contains: studentId } },
      ...(date ? { sorts: [{ property: date.name, direction: "ascending" }] } : {}),
      configuration: { type: "table", properties: cols.map(c => ({ property_id: c, visible: true })) } };
    const v = dbId ? await notion("POST", "/views", { database_id: dbId, ...body })
                   : await notion("POST", "/views", { create_database: { parent: { type: "page_id", page_id: studentId } }, ...body });
    dbId = dbId || v?.parent?.database_id;
  }
  if (dbId) await notion("PATCH", `/databases/${dbId}`, { title: rt("학생 기록 (시간순)") });
}

// ---------------------------------------------------------------- artifacts
const RESPONSES = [];
const reported = new Map();
async function report(kind, text) {
  if (READONLY) return null;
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
  const ctx = { work: [], errors: [], schema: {} };
  try {
    ctx.settings = await loadSettings(ctx);
    ctx.recipients = await loadRecipients(ctx);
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
  if (process.argv.includes("--once") || READONLY) { await cycle(); console.log(JSON.stringify(health, null, 1)); process.exit(0); }
  for (;;) { await cycle(); await sleep(POLL_MS); }
}
process.on("unhandledRejection", (e) => log("unhandledRejection", String(e?.message || e)));
main();
