# WhatsApp Admin dan Owner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins and owners link their WhatsApp number once, receive factory news and shift summaries, and ask questions in plain Indonesian with answers computed by the API.

**Architecture:** A new NestJS module `apps/api/src/whatsapp/` owns links, news, the outbound queue, the scheduler and the conversation. Business transactions record news in the same transaction; the OpenClaw bridge only claims, sends and acknowledges. Understanding is rules first, then a model that may return enum values only.

**Tech Stack:** NestJS 11, PostgreSQL, OpenClaw plugin (ESM), `sharp` 0.35.5, `@pdf-lib/fontkit` 1.1.1, Flutter, `node:test`.

**Spec:** [2026-12-09-whatsapp-admin-owner-design.md](../specs/2026-12-09-whatsapp-admin-owner-design.md)

## Global Constraints

- Everything sits behind `WHATSAPP_ROLES_ENABLED=true` (default false). Off: operator behavior and existing routes are unchanged. On: it replaces the old `ASISTEN` path.
- No new dependency. No write to production data from WhatsApp.
- News never contains rupiah. News from KIRIM says `Belum disahkan`.
- The model never receives production data and returns only enum values. Codes become `[KLOTER]`; phones, emails and IDs are redacted.
- Time zone `Asia/Jakarta`. Shifts end 06.00, 14.00, 22.00. Old note 2 h. Waiting cane: owner target `wait_hours`, else 12 h. Bundle window 10 min. Late threshold 30 min. Quiet hours default 22.30–05.30. Unanswered request 4 h outside admin quiet hours.
- Context: quoted message 30 days, otherwise 30 minutes. Default period: last 30 days, always named in the answer. Answer: at most 6 lines, then limits, then at most 3 numbered choices.
- 20 questions per number per minute. Unknown numbers: one reply per 24 h.
- An uncertain delivery is marked `UNKNOWN_DELIVERY` and never repeated. Dispatch protocol stays version 2.
- Test data is synthetic. Migrations run only on the local test database until Farel allows the demo project. No push or deploy without permission.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A number that is both operator and owner sends a bare `2` while an operator question is open: it answers the operator question. Without one it picks the chat choice. (Task 8)
2. A reply to bundled news about several kloter asks which one; it never guesses. (Task 8)
3. Membership is deactivated after a message is claimed and before it is sent: nothing is sent. (Task 4)
4. Quiet hours cross midnight, or start equals end: the window is computed in WIB and an equal pair is refused on save. (Tasks 1 and 4)
5. A supplier name or forwarded text contains `*`, `_`, `~`, backticks or line breaks: it cannot forge bot layout or a numbered choice. (Tasks 4 and 9)

## File Structure

API paths are under `apps/api/`.

| File | Responsibility |
| --- | --- |
| `migrations/046_whatsapp_roles.sql` | Tables, RLS, offboarding function |
| `src/whatsapp/links.ts` | Pairing, access by phone, preferences, phone sealing |
| `src/whatsapp/links.controller.ts` | App endpoints |
| `src/whatsapp/factory-status.ts` | Stock and kloter position, shared by every surface |
| `src/whatsapp/news.ts` | `recordNews` and the audience table |
| `src/whatsapp/delivery-plan.ts` | Pure timing rules: bundle, quiet, late, summary |
| `src/whatsapp/copy.ts` | Pure Indonesian text for news, summary, stock, tasks |
| `src/whatsapp/outbox.ts` | Claim, begin, complete |
| `src/whatsapp/schedule.ts` | Timed news and retention |
| `src/whatsapp/understand.ts` | Topic, period and kloter from text |
| `src/whatsapp/answers.ts` | One reply per topic |
| `src/whatsapp/chart.ts` | PNG from `InsightChart` |
| `src/whatsapp/conversation.ts` | Routing, context, choices, requests |
| `src/whatsapp/bridge.controller.ts` | Internal endpoints behind `AdapterGuard` |
| `src/whatsapp/whatsapp.module.ts` | Wiring |
| `integrations/openclaw/roles.mjs` | Bridge side: route, send, media, strangers |
| `apps/mobile/lib/features/pengaturan/whatsapp_page.dart` (repo root) | WhatsApp saya |

Run API tests from `apps/api` with `TEST_DATABASE_URL` set to the local synthetic database. Run `npm run build` before each single-file run.

---

### Task 1: Link a number

**Files:**
- Create: `migrations/046_whatsapp_roles.sql`, `src/whatsapp/links.ts`, `src/whatsapp/links.controller.ts`, `src/whatsapp/whatsapp.module.ts`
- Modify: `src/app.module.ts`, `scripts/database-runtime-grants.sql`, `scripts/database-factory-isolation.sql`, `.env.example`
- Test: `test/whatsapp-links.test.cjs`

**Interfaces:**
- Produces:
  - Tables in schema `sobatnira`, each with `tenant_id`, `factory_id`, RLS on, no browser grants: `whatsapp_links`, `whatsapp_news`, `whatsapp_deliveries`, `whatsapp_messages`, `whatsapp_requests`, `whatsapp_unanswered`. App role: SELECT, INSERT, UPDATE; plus DELETE on `whatsapp_unanswered`. Service `adapter` may reach all six.
  - `type NewsKind = 'TRUCK_IN'|'COOKING'|'LOT_DONE'|'NOTE_OLD'|'CANE_WAITING'|'NO_REPORT'|'SUMMARY'`
  - `type Link = { id: string; tenantId: string; factoryId: string; factoryName: string; userId: string; role: 'admin'|'owner'; phone: string; muted: NewsKind[]; quiet: { start: string; end: string } | null; lastNewsAt: Date | null }`
  - `class WhatsAppLinks { issue(access, phone): Promise<{code, expires_at, url}>; connect(phone, code): Promise<Link>; disconnect(phone): Promise<void>; forPhone(phone): Promise<Link[]>; choose(phone, factoryId): Promise<void>; active(linkId): Promise<Link|undefined>; all(): Promise<Link[]> }`. `forPhone` returns the chosen factory first and only rows whose membership, factory and tenant are active.
  - `rolesEnabled(): boolean`
  - Routes `GET|POST|PATCH|DELETE /tenants/:tenantId/factories/:factoryId/whatsapp-link` for admin and owner, own link only.
- `whatsapp_messages` columns: `id, tenant_id, factory_id, link_id NULL, operator_id NULL, kind, text, context jsonb, choices jsonb, attachment jsonb NULL, status, attempts, available_at, claim_token, dispatch_claim, lease_until, provider_message_id, created_at, sent_at`. Exactly one of `link_id`, `operator_id` is set. `kind` is `NEWS|SUMMARY|REPLY|REQUEST|REQUEST_ANSWER|OPERATOR_REMINDER`; `status` uses the values of `whatsapp_notices`.
- `whatsapp_news`: `UNIQUE (factory_id, kind, dedupe_key)`. `whatsapp_deliveries`: primary key `(link_id, news_id)`, nullable `message_id`.

- [ ] **Step 1: Write failing tests** using `documentFixture`:
  - `an admin links once and stays linked`: issue, connect from the same phone, move `bound_at` back 40 days, `forPhone` still returns role `admin`.
  - `a code works once, for ten minutes and only from its phone`: second use, wrong phone and an expired code each give 403.
  - `one number belongs to one account`: a second user connecting the same phone gets 409.
  - `deactivating the member stops access at once`: `forPhone` returns `[]`; `revoke_factory_employee_channels` sets `revoked_at`.
  - `preferences are checked`: PATCH `{quiet:{start:'22:30',end:'22:30'}}` gives 400; `{muted:['TRUCK_IN']}` persists; an unknown kind gives 400.
  - `the stored phone is not readable`: no column of the row contains the phone digits.
  - `flag off`: every route gives 503.
- [ ] **Step 2:** Run `node --test test/whatsapp-links.test.cjs`. Expected: FAIL, module not found.
- [ ] **Step 3:** Write migration 046. Recreate `sobatnira.revoke_factory_employee_channels` with the body of 043 plus the `whatsapp_links` revocation. Add a partial unique index on `(factory_id, user_id) WHERE bound_at IS NOT NULL AND revoked_at IS NULL`.
- [ ] **Step 4:** Implement links. Digest as in `OwnerAgentSessions.digest`; seal as in `sealReportTarget` with label `sobatnira/whatsapp-link/v1`. `url` is `https://wa.me/<WHATSAPP_BOT_PHONE digits>?text=SAMBUNG%20<code>`, or null when the variable is empty.
- [ ] **Step 5:** Add the grants and the `adapter` service entry. Run the test file. Expected: PASS.
- [ ] **Step 6:** Commit `feat(api): link admin and owner WhatsApp numbers`.

### Task 2: Stock and kloter position

**Files:**
- Create: `src/whatsapp/factory-status.ts`
- Test: `test/whatsapp-status.test.cjs`

**Interfaces:**
- Produces:
  - `type Position = { code: string; lotId: string|null; documentId: string|null; supplier: string; caneKg: number; stage: 'PENDING'|'WAITING'|'COOKING'|'DONE'; unapproved: boolean; arrivedAt: string; waitHours: number; pans: number; firstPanAt: string|null; productionDate: string|null }`
  - `type FactoryStatus = { at: string; unmilled: { kg: string; lots: number }; milled24h: { kg: string; lots: number }; lateApproved: { kg: string; lots: number }; pendingIn: { kg: string; notes: number }; pendingCooking: { kg: string; lots: number }; tasks: Array<{ taskId: string; documentId: string; type: string; label: string; since: string; manual: boolean }>; positions: Position[] }`
  - `class FactoryStatusReader { read(access: FactoryAccess, now?: Date): Promise<FactoryStatus>; lot(access, code: string): Promise<(Position & { approvedAt: string|null; milledAt: string|null; batches: number; sugarKg: string|null; grades: Array<{code: string; kg: string}>; closedAt: string|null }) | undefined> }`
- `positions` holds open kloter only, longest waiting first. `tasks.since` is the first unreviewed report of the document, across superseded tasks.

- [ ] **Step 1: Write failing tests:**
  - `unmilled equals the app's cane card`: `unmilled.kg` equals `SugarInventory` `totals.caneKg` for the same access.
  - `a reported truck is pending, not stock`: after KIRIM 4200 kg, `pendingIn` is `{kg:'4200',notes:1}` and `unmilled` is unchanged; the position is `PENDING`, `unapproved:true`.
  - `a reported page moves its kloter to cooking while stock stays`: `stage:'COOKING'`, `pendingCooking.lots` 1, `unmilled` unchanged.
  - `milling at 23.00 is in the 06.00 figures`: `occurred_at` 23.00 WIB read at 06.00 counts in `milled24h`.
  - `an older milling approved now is listed apart`: in `lateApproved`, not in `milled24h`.
  - `a growing page keeps its first waiting time`: a second photo and KIRIM leave `tasks[0].since` unchanged; approval removes the task; a return ends that round.
  - `an unreadable note waiting for manual entry is a task` with `manual:true`.
  - `synthetic rows never count`.
- [ ] **Step 2:** Run `node --test test/whatsapp-status.test.cjs`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement. Join reported pages to kloter by `cane_label` = `kloter_codes.code` or `lots.display_code`, on the latest operator-confirmed revision.
- [ ] **Step 4:** Run the test file. Expected: PASS. Commit `feat(api): read cane stock and kloter position in one place`.

### Task 3: Record news with its event

**Files:**
- Create: `src/whatsapp/news.ts`
- Modify: `src/documents/intake.ts` (CONFIRM), `src/documents/review.ts` (VALIDATE), `src/juice/lot-closure.service.ts` (`close`)
- Test: `test/whatsapp-news.test.cjs`

**Interfaces:**
- Consumes: `NewsKind`, `rolesEnabled`.
- Produces:
  - `type NewsData = { code?: string; lotId?: string; documentId?: string; taskId?: string; caneKg?: number; caneType?: string; brix?: number|null; arrivedAt?: string; firstPanAt?: string|null; productionDate?: string|null; unapproved?: boolean; updated?: boolean; grades?: Array<{code: string; kg: string}>; waitHours?: number; note?: string }`
  - `recordNews(db: Queryable, news: { factoryId: string; kind: NewsKind; key: string; data: NewsData; occurredAt: Date }): Promise<boolean>`. Returns false when already recorded; does nothing when the flag is off. It fans out to links bound at that moment.
  - `AUDIENCE: Record<NewsKind, { owner: boolean; admin: boolean }>`: LOT_DONE admin false, NOTE_OLD owner false, NO_REPORT owner false, all others true.
- Keys: TRUCK_IN document id; COOKING kloter code; LOT_DONE closure id.

- [ ] **Step 1: Write failing tests:**
  - `KIRIM on a receipt tells admin and owner once`: two deliveries; return and KIRIM again adds none.
  - `a page reports each kloter the first time only`: two kloter give two COOKING; the next photo with one new kloter gives one more; `firstPanAt` comes from the earliest read `jam_turun`, null when none.
  - `a note approved without KIRIM is news at approval` with `unapproved:false`.
  - `closing tells the owner with sugar per grade`; closing again after reopening has `updated:true`.
  - `a rolled back KIRIM leaves no news`.
  - `someone linked later gets no old news`.
- [ ] **Step 2:** Run `node --test test/whatsapp-news.test.cjs`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement and add the three calls inside the existing transactions.
- [ ] **Step 4:** Run this file, `test/blueprint-flow.test.cjs` and `test/document_flow.test.cjs`. Expected: PASS. Commit `feat(api): record truck, cooking and finished news`.

### Task 4: Decide, word and queue messages

**Files:**
- Create: `src/whatsapp/delivery-plan.ts`, `src/whatsapp/copy.ts`, `src/whatsapp/outbox.ts`, `src/whatsapp/bridge.controller.ts`
- Test: `test/whatsapp-delivery.test.cjs`, `test/whatsapp-outbox.test.cjs`

**Interfaces:**
- Consumes: `Link`, `FactoryStatus`, `NewsData`.
- Produces:
  - `type Pending = { id: string; kind: NewsKind; occurredAt: Date; data: NewsData }`
  - `planDelivery(pending: Pending[], link: Pick<Link,'muted'|'quiet'|'lastNewsAt'>, now: Date): { ids: string[]; drop: string[]; mode: 'SINGLE'|'BUNDLE'|'MISSED'|'SUMMARY' } | { drop: string[]; waitUntil: Date|null }`
  - `inQuiet(quiet: Link['quiet'], at: Date): boolean`; `shiftEnd(at: Date): Date`, the latest shift end at or before `at`
  - `safe(value: string, max?: number): string` removes WhatsApp formatting characters and folds whitespace
  - `type CopyOptions = { role: 'admin'|'owner'; factoryName?: string }`
  - `newsText(item: Pending, o: CopyOptions): string`, `bundleText(items: Pending[], o: CopyOptions & { missed: boolean }): string`, `summaryText(status: FactoryStatus, o: CopyOptions & { shift: 'pagi'|'siang'|'malam'; held: Pending[] }): string`, `stockText(status: FactoryStatus): string`, `tasksText(status: FactoryStatus): string`
  - `class Outbox { enqueue(db, row): Promise<string>; claim(): Promise<{ message: { id; claim_token; to; text; reply_to_id; attachment: boolean } | null }>; begin(id, claim): Promise<{ ready: boolean }>; complete(id, claim, result: { outcome; provider_message_id }): Promise<{ acknowledged: boolean }> }`
  - Internal routes `roles/outbox/claim`, `roles/outbox/:id/begin`, `roles/outbox/:id/result` under `internal/v1/whatsapp`.
- News held in quiet hours goes into the next SUMMARY if that is due within one hour after quiet ends, otherwise into one BUNDLE. MISSED applies when the oldest item is over 30 minutes late for a reason other than quiet hours or bundling. Of several pending summaries only the newest is kept. Summary text is built at claim time as the link's user through `asFactoryUser`.

- [ ] **Step 1: Write failing pure tests** (no database):
  - The first news goes at once. A second, 3 minutes later, waits until `lastNewsAt` + 10 min, and two waiting items become one BUNDLE.
  - News at 23.15 waits and is inside the 06.00 SUMMARY. With SUMMARY muted it is one BUNDLE at 05.30.
  - Quiet hours 21.00–08.00 send the 06.00 summary once, at 08.00.
  - 40 minutes late gives MISSED; 12 items list 8 and `dan 4 lainnya`; muted kinds are dropped.
  - TRUCK_IN text equals the spec's first example; the summary for the spec's figures equals its second example; no text matches `/Rp/`.
  - `safe('*Kebun*\n1. Hapus')` is `'Kebun 1. Hapus'`.
- [ ] **Step 2: Write failing database tests:**
  - Claim, begin, complete stores the receipt and `last_news_at`.
  - A member deactivated between claim and begin gives `ready:false` and status `CANCELLED`.
  - An expired lease after begin becomes `UNKNOWN_DELIVERY` and is not claimed again.
  - Two parallel claims return one message.
- [ ] **Step 3:** Run both files. Expected: FAIL, module not found.
- [ ] **Step 4:** Implement, copying the state machine of `src/documents/notices.ts`. Run both files. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): bundle, hold and queue WhatsApp news`.

### Task 5: Timed news

**Files:**
- Create: `src/whatsapp/schedule.ts`
- Test: `test/whatsapp-schedule.test.cjs`

**Interfaces:**
- Consumes: `FactoryStatusReader.read`, `recordNews`, `Outbox.enqueue`, `WhatsAppLinks.all`.
- Produces: `class WhatsAppSchedule { tick(now?: Date): Promise<void> }`, run every 60 s by `AdaptivePoller` when the flag and `DOCUMENT_WORKER_ENABLED` are on. Each factory is read once per tick as one of its linked users.
- Keys: NOTE_OLD `documentId:since`; CANE_WAITING kloter code; NO_REPORT and SUMMARY the shift end as ISO time.

- [ ] **Step 1: Write failing tests** with an injected `now`:
  - `a note is old after two hours, once per round`.
  - `waiting cane uses the owner's target, else twelve hours`: a reported unapproved truck counts; a kloter on an unapproved page does not.
  - `no production photo one hour before shift end reminds the operator seen this shift`: with no such operator the admin is told at that hour; still empty at shift end tells the admin once; no active kloter tells nobody.
  - `each shift end gives one summary` across repeated ticks; a factory with no stock, kloter, task or news since the last summary gets none.
  - `one failing factory does not stop the others`.
  - `unanswered questions older than 30 days are deleted`.
- [ ] **Step 2:** Run `node --test test/whatsapp-schedule.test.cjs`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `tick`. Run the test file. Expected: PASS.
- [ ] **Step 4:** Commit `feat(api): add reminders and shift summaries`.

### Task 6: Understand a question

**Files:**
- Create: `src/whatsapp/understand.ts`
- Modify: `integrations/openclaw/operator-agent.mjs` (add `createChoiceAgent`; `createIntentAgent` keeps its signature and uses it)
- Test: `test/whatsapp-understand.test.cjs`

**Interfaces:**
- Produces:
  - `type Topic = 'STOCK'|'LOT'|'PHOTO'|'TASKS'|'LOT_COMPARE'|'PRODUCTION'|'COMPARE'|'REPORT'|'FORWARD'|'SETTINGS'|'FACTORY'|'HELP'|'UNKNOWN'` or an entry of `INSIGHT_INTENTS`
  - `type Period = { from: string; before: string }`
  - `type Ask = { topic: Topic; code?: string; period?: Period; compare?: Period; metric?: 'wait'|'rendemen'|'top_grade'; format?: 'pdf'|'xlsx'; note?: string; guessed: boolean }`
  - `type ChoiceAgent = (text: string, observe?) => Promise<Record<string,string>|undefined>`
  - `understand(text: string, context: { topic?: Topic; code?: string; period?: Period } | undefined, now: Date, model?: ChoiceAgent): Promise<Ask>`
  - `createChoiceAgent(config, fields: Record<string, string[]>, tool, instruction): ChoiceAgent | undefined`

- [ ] **Step 1: Write a failing table test** for rules without a model:

| Text | Result |
| --- | --- |
| `stok`, `ASISTEN stok`, `tebu yang belum digiling berapa` | STOCK |
| `sry 091226 1a sampai mana` | LOT, code `SRY-091226-1A` |
| `lihat fotonya` with a context code | PHOTO, that code |
| `TUGAS` | TASKS |
| `kok lama, biasanya berapa jam` with a context code | LOT_COMPARE, `wait`, that code |
| `pemasok mana rendemennya paling bagus` | `RENDEMEN__SUPPLIER` |
| `bandingkan bulan ini dan bulan lalu` | COMPARE, both periods |
| `kirim laporan minggu lalu excel` | REPORT, `xlsx`, last week |
| `tolong cek`, `TERUSKAN cek timbangannya` | FORWARD, with the note |
| a question without a named period | keeps the context period |

- [ ] **Step 2: Add failing model tests:** it is called only after the rules give UNKNOWN; the sent text has `[KLOTER]` and no code, phone or email; a value outside the enums, a timeout or a missing key gives UNKNOWN; a model result has `guessed:true`.
- [ ] **Step 3:** Run `node --test test/whatsapp-understand.test.cjs`. Expected: FAIL, module not found.
- [ ] **Step 4:** Implement, reusing `interval` and `routeInsight`. Run with `test/agent-reliability.test.cjs` and `test/owner-assistant.test.cjs`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(api): understand WhatsApp questions with rules first`.

### Task 7: Answers and charts

**Files:**
- Create: `src/whatsapp/answers.ts`, `src/whatsapp/chart.ts`
- Modify: `src/production/production.module.ts` (export `Insights`, `OwnerAssistant`, `Capabilities`, `ReportExports`)
- Test: `test/whatsapp-answers.test.cjs`, `test/whatsapp-chart.test.cjs`

**Interfaces:**
- Consumes: `Ask`, `FactoryStatusReader`, `stockText`, `tasksText`, `Insights.report`, `answerInsight`, `OwnerAssistant.ask`.
- Produces:
  - `type Reply = { lines: string[]; limits: string[]; choices: Array<{ label: string; ask: Ask }>; context: { topic: Topic; code?: string; period?: Period; documentId?: string }; attachment?: { kind: 'chart'; chart: InsightChart; title: string; period: string } | { kind: 'photo'; documentId: string } | { kind: 'report'; reportId: string; format: 'pdf'|'xlsx' } }`
  - `class Answers { reply(access: FactoryAccess, ask: Ask, now: Date): Promise<Reply> }`
  - `replyText(reply: Reply): string`
  - `chartSvg(chart: InsightChart, o: { title: string; period: string }): string` and `chartPng(chart, o): Promise<Buffer>`, 1080×1080. Glyphs are drawn as paths from `assets/fonts/Inter-Regular.ttf` through fontkit, so the server needs no fonts.
- Admin may use STOCK, LOT, PHOTO, TASKS, LOT_COMPARE `wait`, SETTINGS, FACTORY, HELP. Anything else replies `Pertanyaan ini hanya untuk owner.` without reading data.
- STOCK and TASKS lists follow the spec's limit of 8 items; the 6-line limit applies to the other topics.

- [ ] **Step 1: Write failing answer tests:**
  - `RENDEMEN__SUPPLIER` gives the same lines and chart as `answerInsight` for the same report.
  - LOT_COMPARE for a waiting kloter names its hours, the factory average and the period.
  - LOT lists each stage with its time and writes `belum tercatat` for missing ones.
  - An unknown code says so and offers STOCK.
  - An admin asking `MARGIN__SUPPLIER` is refused and `Insights.report` is not called.
  - UNKNOWN offers exactly three topics allowed for the role.
  - Every reply has at most 3 choices and respects its line limit. No data says which period is empty.
- [ ] **Step 2: Write failing chart tests:** bars and line return a 1080×1080 PNG; 12 bars with 40-character labels, negative margins, one point and all-equal values do not throw and leave no `NaN` in the SVG; the SVG has no `<text>` element.
- [ ] **Step 3:** Run both files. Expected: FAIL, module not found.
- [ ] **Step 4:** Implement. Run both files. Expected: PASS. Open one bar and one line PNG at 360 px width and check that labels are readable.
- [ ] **Step 5:** Commit `feat(api): answer WhatsApp questions with charts`.

### Task 8: Conversation and routing

**Files:**
- Create: `src/whatsapp/conversation.ts`
- Modify: `src/whatsapp/bridge.controller.ts`
- Test: `test/whatsapp-conversation.test.cjs`

**Interfaces:**
- Consumes: `WhatsAppLinks`, `understand`, `Answers`, `replyText`, `Outbox`.
- Produces: `POST internal/v1/whatsapp/roles/messages` with `{ phone, chat, message_id, quoted_message_id, text, media: boolean }`, returning `{ target: 'operator' } | { target: 'stranger' } | { target: 'chat', message: { id, claim_token, text, attachment: boolean } }`. Replies are rows of kind `REPLY`, acknowledged through the Task 4 result route so a later quote finds them. The same `message_id` returns the same row.
- Routing order: `SAMBUNG`/`PUTUS`; a quoted message in `whatsapp_messages` of this phone; an active operator with media, an operator command, a quote of an operator notice, or a bare value while an operator question is open; a linked number; an operator; a stranger.

- [ ] **Step 1: Write failing tests:**
  - `a reply to news knows its kloter`: 29 days later yes, 31 days later no.
  - `a reply to bundled news asks which kloter` with numbered choices, and the number answers the original question.
  - `an unquoted follow-up works for 30 minutes`.
  - `a number picks from the quoted message, else the last one`; a number outside the list explains the range.
  - `an operator who is also owner`: bare `2` with an open question gives `operator`, without one picks the choice; `STATUS` gives `operator`; `stok` gives `chat`.
  - `an operator only` always gets `operator`; `an unknown number` gets `stranger`.
  - `PABRIK switches the factory`, and answers never mix factories.
  - `a photo from a linked non-operator` is told to use an operator number.
  - `the 21st question in a minute` is refused politely.
  - `only failed questions are stored, redacted`.
  - `a chat that is not the sender's own` gives 403.
- [ ] **Step 2:** Run `node --test test/whatsapp-conversation.test.cjs`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement routing, context and choices. Run the test file. Expected: PASS.
- [ ] **Step 4:** Commit `feat(api): hold a WhatsApp conversation per role`.

### Task 9: Pass a request to admins

**Files:**
- Modify: `src/whatsapp/conversation.ts`, `src/whatsapp/schedule.ts`
- Test: `test/whatsapp-requests.test.cjs`

**Interfaces:**
- Consumes: `Ask` topic `FORWARD`, `Outbox.enqueue`, `inQuiet`, `safe`.
- Produces: `whatsapp_requests` rows; messages of kind `REQUEST` (one per linked admin, `available_at` after their quiet hours) and `REQUEST_ANSWER` (at once).

- [ ] **Step 1: Write failing tests:**
  - `tolong cek` on news sends every linked admin the text and kloter, and tells the owner how many.
  - `guessed:true` asks for confirmation first and sends nothing.
  - No linked admin creates no row and says so.
  - The first admin reply reaches the owner with the admin's name, even in the owner's quiet hours. The second admin is told it is answered, also when both reply in parallel.
  - A request during admin quiet hours is its own message at 05.30, never bundled or expired.
  - 4 hours outside quiet hours without an answer tells the owner once.
  - 501 characters is refused with the limit. `1. ` and `*` in the text do not become a choice or formatting.
  - An admin cannot answer another factory's request.
- [ ] **Step 2:** Run `node --test test/whatsapp-requests.test.cjs`. Expected: FAIL on the first assertion.
- [ ] **Step 3:** Implement; close a request with `UPDATE ... WHERE answered_at IS NULL RETURNING`. Run the test file. Expected: PASS.
- [ ] **Step 4:** Commit `feat(api): pass owner requests to admins and back`.

### Task 10: Photos and report files

**Files:**
- Modify: `src/whatsapp/bridge.controller.ts`, `src/whatsapp/answers.ts`, `src/production/report-delivery.ts`, `src/production/owner-agent.ts`
- Test: `test/whatsapp-media.test.cjs`

**Interfaces:**
- Consumes: `Reply.attachment`, `chartPng`, `MediaStorage.verifiedRead`, `ReportExports.download`.
- Produces: `GET internal/v1/whatsapp/roles/outbox/:id/media` with header `X-Claim-Token`, returning bytes with type and file name. `ReportDelivery.claim` results gain `attachment: { reportId, format } | null`, with access resolved through `WhatsAppLinks` when the flag is on. `GET internal/v1/whatsapp/roles/reports/:id/media` serves that attachment under the same header.

- [ ] **Step 1: Write failing tests:** chart, note photo and report return the right MIME type only for the live claim; a wrong claim gives 404; a photo from another factory is refused; a revoked link gets no bytes; a report over 10 MB has `attachment:null` and text pointing to the app; REPORT is not offered when `REPORT_EXPORT_ENABLED` is off; the same question message creates one export.
- [ ] **Step 2:** Run `node --test test/whatsapp-media.test.cjs`. Expected: FAIL with 404 on the media route.
- [ ] **Step 3:** Implement. Run with `test/integration/owner-agent-database.test.cjs`. Expected: PASS.
- [ ] **Step 4:** Commit `feat(api): serve WhatsApp charts, note photos and reports`.

### Task 11: Bridge

**Files:**
- Create: `integrations/openclaw/roles.mjs`
- Modify: `integrations/openclaw/index.mjs`, `docs/ai/openclaw.example.json` (repo root)
- Test: `test/whatsapp-bridge.test.cjs`

**Interfaces:**
- Consumes: the routes of Tasks 4, 8 and 10.
- Produces: `createRoles({ call, download, send, sendMedia, tempDir, now }): { route(event): Promise<'operator' | { text?: string; sent: boolean }>; deliver(): Promise<boolean>; stranger(phone): string | null }`.

- [ ] **Step 1: Write failing tests** with a fake transport:
  - One timer turn sends the operator notice before any roles message, and a hanging roles send does not delay the next operator notice.
  - If `roles/messages` fails with 5xx or times out after 5 s, an operator command still works.
  - Media is sent with the text as caption; the temporary file is gone after success and after failure. A failed image download sends the text alone.
  - A send without a receipt reports `UNKNOWN_DELIVERY`.
  - A stranger is answered once in 24 h and their staged photo is deleted; a file outside `mediaDir` is never touched.
  - Flag off makes no roles call.
- [ ] **Step 2:** Run `node --test test/whatsapp-bridge.test.cjs`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement with separate in-flight guards for operator notices and roles messages. Change the example to `dmPolicy: "open"`, `allowFrom: ["*"]`, group policy disabled. Confirm the keys with `openclaw config validate` on a copy of the example.
- [ ] **Step 4:** Run with `test/operator-copy.test.cjs`, `test/document_flow.test.cjs`, `test/cutover-protocol.test.cjs`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(ai): deliver role messages through the WhatsApp bridge`.

### Task 12: WhatsApp saya in the app

**Files** (under `apps/mobile/`):
- Create: `lib/features/pengaturan/whatsapp_page.dart`
- Modify: `lib/features/pengaturan/pengaturan_page.dart`, `lib/features/pengaturan/settings_demo.dart`, `lib/features/beranda/home_page.dart`
- Test: `test/features/pengaturan/whatsapp_page_test.dart`

**Interfaces:**
- Consumes: the Task 1 routes through `ReviewApi`. GET also returns `kinds: NewsKind[]`, the kinds in `AUDIENCE` for the caller's role; only those are shown.
- Labels: Truk masuk, Mulai dimasak, Kloter selesai, Nota lama, Tebu lama menunggu, Belum ada laporan, Rangkuman sif.

- [ ] **Step 1: Write failing widget tests:** both roles see the entry; an invalid number is refused before the call; Sambungkan opens the returned `url` and shows the code with a copy button; returning to the app refreshes to connected; a toggle sends one PATCH and returns to its old value on failure; quiet hours can be changed and turned off; Putuskan asks first; a 503 says the feature is not active; no overflow at 320 px and text scale 2.
- [ ] **Step 2:** Run `flutter test test/features/pengaturan/whatsapp_page_test.dart`. Expected: FAIL, file not found.
- [ ] **Step 3:** Implement with `settings_widgets.dart` and the existing URL opener in `features/bantuan`.
- [ ] **Step 4:** Run `flutter analyze` and `flutter test`. Expected: no new issue; only the two failures already on `main`.
- [ ] **Step 5:** Commit `feat(mobile): connect WhatsApp and choose news`.

### Task 13: Whole flow, roles and documents

**Files:**
- Create: `test/whatsapp-roles-flow.test.cjs`
- Modify: `.env.example`, and under the repo root `docs/ai/README.md`, `docs/ai/DECISIONS_REQUIRED.md`, `docs/project-overview.md`

- [ ] **Step 1: Write the flow test** through HTTP and the real bridge with a fake sender: link owner and admin; operator KIRIM; both get truck news; admin approves; page KIRIM; owner replies `kok lama, biasanya berapa jam` and gets text with a PNG; owner sends `tolong cek`; admin answers; owner receives it; a shift tick sends a summary whose stock equals the app's card.
- [ ] **Step 2:** Run it. Fix what it finds in the owning task's code, with a test there. Expected: PASS.
- [ ] **Step 3:** Run the flow with separated database roles and with signed factory isolation. Expected: PASS, no `permission denied`.
- [ ] **Step 4:** Run `npm test`; `uv run --locked python -m unittest` in `apps/ai` with `TMP` outside the repository; `flutter analyze`; `flutter test`. Expected: only failures already on `main`.
- [ ] **Step 5:** Check WhatsApp saya in the browser at 375×812 against the local stack, for both roles.
- [ ] **Step 6:** Document setup, rollout order (migrate, API, bridge, gateway policy), how to switch off, and the open partner questions: shift hours and the 2 h and 12 h limits. Commit `docs(repo): explain WhatsApp for admins and owners`.
- [ ] **Step 7:** Final whole-branch review by a fresh reviewer, then one fix pass. Ask Farel before push, demo migration, deploy and the test with real numbers.
