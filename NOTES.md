# VNG Notion intranet (Kmong 4261737, order 7766404)

Notion workspace "VNG 아카데미" (space e196fb3e-77de-4c81-ba23-9fa8195efa12, customer's own workspace) plus a small
Node worker for WhatsApp alerts and automation. Same customer as projects/260817-kmong-4261737-vng-qr-attendance
(do NOT touch the attendance templates or that project's TWILIO_DELIVERY_ENABLED).

## Access
- We are a Workspace owner as `contact@neoworks.us` (customer invited us). Login is by email code: `mail otp` (neoworks-mail skill). hCaptcha on Notion login passes on the 2nd Continue click in a headed Chrome (Xvfb).
- Internal integration "VNG 인트라넷 알림" (id 4281b10c-4f22-81c6-a620-00278c8b0b38); token = `NOTION_TOKEN` in the gitignored `.env` and in the Coolify app env. Never create a second connection.
- Test teacher account `vng-teacher-test@neoworks.us` (login by email code via `mail otp`), Restricted member with the VNG 인트라넷 page shared (Can edit). Used for the lock proof. Safe to remove later (Settings, Members).

## Layout (ids in build/ids.json)
- Root page "VNG 인트라넷" 4281b10c-4f22-8065-a35d-f6111e629e04 in teamspace "VNG 아카데미 HQ": home (notices with tags 필독/학사일정/행정 + pin, integrated calendar incl. approved leave, ⚡ 빠른 입력 buttons), 루브릭 평가, 학생 마스터, 자료실, 근태 (연차·병가·대강), 설정, 📘 사용 가이드 (4281b10c-4f22-8111-aca9-cabdee81c8ff).
- Closed teamspace "원장·행정실" with page 원장·행정실 홈 e251b10c-4f22-8273-8367-01592f790345 (fee and payroll DBs). Teamspace settings: members Full access, everyone else No access.
- Rubric: 4 items 1 to 4 (default 3), formula total /16, 주의관찰 checkbox formula = total <= threshold from the 설정 row (default 10; worker links each new rubric row to 설정).
- Buttons (made in the UI, the API cannot create them): rubric (평가일=Date triggered, 강사=Whoever clicked), leave (신청자=Whoever clicked, 상태=신청), counsel (상담일, 상담자, 유형=신규 상담); each opens the new page in center peek.

## Build scripts
`node build/buildN-*.mjs` in order (1 structure, 2 seed, 3 views, 4 admin, 5 guide). They are idempotent through `once()` keyed in ids.json; re-running a step skips what exists. Notion-Version 2026-03-11 (data_sources and views API). `build/check-rubric.mjs` re-checks the formula and flag.

## Worker (worker/src/index.mjs, v1.1.1)
- Polls Notion every POLL_SECONDS: notice -> WhatsApp (template notice), leave request/approval -> WhatsApp (leave), substitute -> WhatsApp (substitute), approved leave -> calendar row, rubric -> settings relation, student page record views. State is a marker on each Notion row, so redeploys never re-send.
- `TWILIO_DELIVERY_ENABLED=1` = live since 2026-12-01 (0 = dry run). `ALLOWED_TO` is EMPTY since 2026-12-01 08:47Z (deployment lwc07miq0r1igu7wxs9vvpsc): every 사용-checked number in the 수신자 table receives alerts. Set ALLOWED_TO to a comma list again only to restrict for a test (non-listed numbers are then skipped and the marker counts them as 실패). Reports every run to the Artifacts API (source `vng-notion-worker-*`, customer 4261737).
- Deploy: see DEPLOYMENT.md (Coolify, health on 100.80.6.63:8614/health).

## WhatsApp templates (Twilio Content API, `node scripts/twilio-templates.mjs` = status, `--apply` creates)
- notice `vng_intranet_notice_v2_ko` HX555a124f565ec1947fe68ba14eecb96d: Meta reclassified it MARKETING (allow_category_change=false did not stop it). Still sendable once approved, but MARKETING costs more and has opt-out rules.
- leave `vng_intranet_leave_v2_ko` HX3bd8c8ad0c0f2f60fbba8f9bacb8572f: UTILITY.
- substitute `vng_intranet_substitute_ko` HXcb208fd7c6421b2c81b9a9c781a25f4d: UTILITY.
- v1 notice/leave were deleted (went MARKETING).
- Status read: GET https://content.twilio.com/v1/Content/{SID}/ApprovalRequests (the /ApprovalRequests/whatsapp path is POST-only, 405 on GET).
- 2026-12-01: all 3 APPROVED (notice MARKETING, leave and substitute UTILITY). Delivery switched on (deployment luol67u4cf7qyjdkr1vjjwq0). One test per kind sent from inside the container to the then staff number (+601****591, replaced 2026-12-01) only: notice MM95c7267b5f97da5331761f200e790aba, leave MMff65155c292637e5f519ff8c6f75cc7b, substitute MMce915486dc016007472612ada0eb9d44, all `delivered`. Test script: same request as worker sendTemplate, piped as `ssh server-gate exec <app> node --input-type=module - < script.mjs` (uses the container env, no secrets on the command line).
- 2026-12-01 08:47Z: ALLOWED_TO emptied and redeployed (lwc07miq0r1igu7wxs9vvpsc). Backlog check before the redeploy (read-only Notion query): 수신자 had 1 row ([예시] 원장님, the then staff number +601****591, already allowed), no [필독] notice with an empty 와츠앱 알림, the only 근태 row already marked. No message was sent by the change. Startup diag artifact shows `allowedTo=(any)`.
- Backlog rule: the worker only acts on rows without a marker, and it marks rows even when a number is skipped, so emptying ALLOWED_TO never re-sends old rows. Exception: a substitute row with `[대강 번호 없음]` is retried every cycle and sends as soon as the 대강 강사's Notion user gets a 수신자 row.

## Plan facts (Free plan, Business trial ended)
- Block limit 1000 lifetime with 2+ members; 655 used at handover. Daily rubric rows will exhaust it: Plus is needed for real use.
- Roles on Free: Workspace owner or Restricted member only (plain Member needs Plus). Teachers must be Restricted members with the VNG 인트라넷 page shared, NOT owners (an owner sees the 원장 space).
- Private teamspace needs Business; the closed teamspace used here works on Free.
- Button actions Send mail / webhook / Slack need Plus (we do not use them; the worker sends alerts).

## Gotchas
- Use the internal API (cookies) only for things the public API lacks (sharing, role checks, block usage). Scratch tools were in /tmp/kmong-work/4261737-notion/tools (napi.py, asuser.py).
- A multi-account Chrome profile renders cached owner data even when switched to another user: prove a teacher view in a clean context with only that user's cookies.
- Formula/rollup columns show skeletons for 20 to 25 s after load; wait before screenshots.
- playwright-cli sessions are scoped to the cwd they were opened from.
- Never `pkill -f "Xvfb :NNN"` from a shell whose own command line contains that string (kills the shell); kill by PID.

## Evidence
evidence/shot-*.png (each area, rubric flag, leave on calendar, teacher view and no-access), admin-teamspace-closed-no-access.png, free-plan-roles.png, twilio-*.txt, worker-*.txt.

## 2026-12-01: staff number changed (engineer task aa4162ac)
- Customer asked to replace the staff number +601****591 with **+601123665879**. The 수신자 row `[예시] 원장님` (page 4281b10c-4f22-81a5-b179-cd0556619ded) now has 와츠앱 번호 +601123665879, 사용 still checked; no row added or removed. Any future test send goes to +601123665879 only.
- The old number was in no config: `.env`, the running container env (ALLOWED_TO empty) and the 설정 data source had no hit. No env change, no redeploy; the worker reads 수신자 every cycle, and old rows keep their markers so nothing is re-sent.

## 2026-12-02: customer renamed the Notion columns to English, worker v1.1.1 (engineer task 17e5ad02)
- From 07:34Z every cycle failed with Notion 400 `Could not find property` (lastOkAt stuck at 07:33:50Z): the customer renamed most database titles, properties and select options in the UI (no database deleted, no data source moved or relinked; all ids in `.env` still valid). Leave, substitute and calendar all query DS_LEAVE on purpose: one 근태 database holds leave and 대강 rows.
- Renames seen: 근태 DB "Request Leave / Sub": 신청 내용->Leave Type, 신청자->Name, 기간->Duration, 구분->Type, 상태->Status with options 신청/승인/반려 -> Submit/Approve/Reject, 대강 강사->Substitute Teacher (알림 기록, 긴급 대강, 캘린더 일정 unchanged). 공지 "Notice": 태그->Tag, 제목->Title, 작성자->Posted By, 게시일->Posted Date, plus a new formula column "WhatsApp" (the worker still writes the rich_text 와츠앱 알림). 수신자 "Receiver": 와츠앱 번호->Number, 받을 알림->Alerts with options Important Notice / Annual/Sick Leave Request / Urgent Sub, 노션 사용자->Receiver. 설정 "Operations Setting": 숫자 값->Number, 켜기->On/Off (row titles unchanged). Rubric, students, level test, counsel, handover: columns to English (Date, Name relation, Evaluation...). Calendar "VNG Calendar": columns unchanged.
- Fix (v1.1.1): every field is resolved per cycle from GET /data_sources/{id} by its stable property id (Notion keeps ids across renames), then by any known name (Korean original or current English); select options by option id, then names. Ids live in `F`, `O`, `STUDENT_TABS` in worker/src/index.mjs. A field that cannot be found throws a `schema: <ds>.<field> not found ... properties now: ...` error before anything is written or sent (this matters: before v1.1.1 a renamed phone column silently produced zero recipients and would have stamped rows "수신자 없음").
- If the customer deletes a column and recreates it, the id changes: the name fallback catches it when the name is one of the aliases; otherwise the error upload names the field and the current column list, add the new name/id to `F`.
- `npm run check` (worker dir, `node --env-file=../.env src/index.mjs --check`) runs one cycle against the live workspace with no writes, no WhatsApp, no artifacts upload: use it before every deploy. A stub harness that injects synthetic pending rows to exercise all three send paths was used once (not kept; it wrapped fetch and fed fake rows into /query results).
- Backlog at deploy: no row was owed an alert. Two 근태 rows the customer made 06:19-06:20Z (Submit, Approve) have no 기간/구분 yet; the worker waits until they are filled, then alerts once via the marker as usual.
