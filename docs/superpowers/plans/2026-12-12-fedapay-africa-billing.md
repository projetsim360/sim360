# FedaPay Africa Billing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sell STARTER and PRO prepaid subscriptions in West Africa through FedaPay mobile money (XOF), shown only to eligible visitors (ipinfo country + no VPN), with renewal reminders, grace period, expiry and a subscription panel in settings.

**Architecture:** Extend the existing `billing` module (Stripe, inert) with a second provider. Both write the same user fields (`plan`, `subscriptionStatus`, `currentPeriodEnd`) plus `billingProvider`; a `payments` table holds history. Pure rules (config, eligibility, period maths, reminder stages) live in side-effect-free files tested with `node:test`; services wire them to Prisma, ipinfo, FedaPay REST and a daily BullMQ job.

**Tech Stack:** NestJS 10, Prisma, BullMQ (`@nestjs/bullmq`, already configured in core), Redis cache (`RedisCacheService`), FedaPay REST v1 via `fetch` (no SDK), ipinfo REST, React 19 + TanStack Query, react-intl (public site) / `useT` (app), Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-12-12-fedapay-africa-billing-design.md`

## Global Constraints

- XOF amounts (integers): STARTER monthly 11500, STARTER annual 115000, PRO monthly 29000, PRO annual 290000 (env `FEDAPAY_PRICE_{STARTER,PRO}_{MONTHLY,ANNUAL}`; these are the `.env.example` values).
- Displayed USD: STARTER 19 $ US / month, PRO 49 $ US / month; annual = 10 months (190 / 490).
- Default eligible countries: `BJ,CI,TG,SN,NE` (`FEDAPAY_COUNTRIES`).
- Grace period: 3 days. Reminder stages: J-7, J-1, J0 (→ `past_due`), J+3 (→ `expired`, `plan = null`).
- Statuses written by FedaPay flow: `active`, `past_due`, `expired`. `billingProvider`: `'stripe' | 'fedapay' | null`.
- Feature is off (endpoints report disabled, no pricing shown) when `FEDAPAY_SECRET_KEY` is empty; ipinfo unreachable or `IPINFO_TOKEN` empty → not eligible.
- Secrets (`FEDAPAY_SECRET_KEY`, `FEDAPAY_WEBHOOK_SECRET`, `IPINFO_TOKEN`) never reach the browser.
- Prerendered public HTML must contain no price; public components SSR-safe (no `window` during render).
- Backend code English; UI copy FR + EN in both catalogues; Tailwind only; responsive (mobile-first); KeenIcon/Lucide, no emoji.
- `@Auditable` on every mutation; `libs/core` uses relative imports only; rebuild core after Prisma or core changes (`pnpm --filter @sim360/core build`).
- Unit tests: `pnpm test:unit:api` (`apps/api/test/*.test.ts`, `node:test` + `assert/strict`), `pnpm test:unit:webapp`.

## Review Focus

1. Webhook replay or concurrent duplicate delivery of the same approved transaction → period extended exactly once (Task 4 test `approved webhook applied once`).
2. Webhook whose re-fetched amount/currency differs from the `Payment` row → refused, plan untouched (Task 4 test `amount mismatch is refused`).
3. Renewal paid during the grace period (`past_due`) → new period starts from `now` (the lapsed grace days are not charged) and status back to `active` (Task 1 test `renewal during grace starts now`).
4. Daily job run twice the same day, or after downtime that skipped stages → each stage sent at most once, a skipped J-7 is not sent after J-1 (Task 5 test `cycle is idempotent and sends only the latest due stage`).
5. User with a live Stripe subscription tries FedaPay checkout (and vice versa) → 409 (Task 4 test `checkout refused when stripe is live`).

---

### Task 1: Pure FedaPay config and subscription rules

**Files:**
- Create: `apps/api/src/modules/billing/fedapay-config.ts`
- Create: `apps/api/src/modules/billing/prepaid-rules.ts`
- Test: `apps/api/test/fedapay-rules.test.ts`
- Modify: `.env.example` (Billing section: add `IPINFO_TOKEN`, `FEDAPAY_SECRET_KEY`, `FEDAPAY_WEBHOOK_SECRET`, `FEDAPAY_ENV=sandbox`, `FEDAPAY_COUNTRIES=BJ,CI,TG,SN,NE`, the four price variables with the Global Constraints values)

**Interfaces:**
- Consumes: `PaidPlan`, `BillingPeriod`, `PAID_PLANS`, `BILLING_PERIODS` from `billing-config.ts`.
- Produces:
  - `interface FedapayConfig { secretKey: string; webhookSecret: string | null; env: 'sandbox' | 'live'; apiBase: string; countries: string[]; xof: Record<PaidPlan, Record<BillingPeriod, number | null>>; appUrl: string }`
  - `readFedapayConfig(env: (k: string) => string | undefined, appUrl: string): FedapayConfig | null` — null when no secret key; `apiBase` = `https://sandbox-api.fedapay.com/v1` or `https://api.fedapay.com/v1`; countries upper-cased, trimmed.
  - `USD_MONTHLY_CENTS: Record<PaidPlan, number>` = `{ STARTER: 1900, PRO: 4900 }`; `ANNUAL_MONTHS_CHARGED = 10`.
  - `interface FedapayOffer { plan: PaidPlan; period: BillingPeriod; usdCents: number; xof: number }` and `fedapayOffers(config: FedapayConfig): FedapayOffer[]` (only offers with an XOF amount; `usdCents` = monthly × 1 or × 10).
  - `interface GeoInfo { country: string | null; anonymous: boolean }` and `isEligible(config: FedapayConfig | null, geo: GeoInfo | null): boolean`.
  - `addPeriod(from: Date, period: BillingPeriod): Date` (calendar month / 12 months, UTC).
  - `nextPeriod(input: { now: Date; currentPlan: PaidPlan | null; currentEnd: Date | null; status: string | null; plan: PaidPlan }): { start: Date; end: Date }` — same plan and status `active` with `currentEnd > now` → start = `currentEnd`; otherwise (upgrade, grace, expired, none) start = `now`.
  - `canBuy(current: { plan: PaidPlan | null; status: string | null; end: Date | null }, plan: PaidPlan, now: Date): 'renew' | 'upgrade' | 'new' | 'downgrade-blocked'` — `downgrade-blocked` when PRO is live (`active` or `past_due`) and STARTER requested.
  - `type ReminderStage = 'J-7' | 'J-1' | 'J0' | 'J+3'`, `GRACE_DAYS = 3`, `dueStage(end: Date, now: Date): ReminderStage | null` — latest stage whose time has come (J+3 if `now >= end + 3d`, J0 if `now >= end`, J-1 if `now >= end - 1d`, J-7 if `now >= end - 7d`, else null).

- [ ] **Step 1: Write the failing tests** in `apps/api/test/fedapay-rules.test.ts`:
  - `fedapay is off without a secret key` → `readFedapayConfig(() => undefined, 'x') === null`.
  - `config reads countries, env and XOF prices` → with env `{FEDAPAY_SECRET_KEY:'sk', FEDAPAY_COUNTRIES:' bj, ci ', FEDAPAY_PRICE_PRO_MONTHLY:'29000'}`: `countries` deep-equals `['BJ','CI']`, `env === 'sandbox'`, `apiBase === 'https://sandbox-api.fedapay.com/v1'`, `fedapayOffers(c)` deep-equals `[{ plan:'PRO', period:'monthly', usdCents:4900, xof:29000 }]`; default countries (no var) `['BJ','CI','TG','SN','NE']`.
  - `eligibility` → true for `{country:'BJ', anonymous:false}`; false for `anonymous:true`, for `'CA'`, for `null` geo, for `null` config.
  - `renewal in advance extends from the current end` → now 2027-01-10, end 2027-01-20, same plan active, monthly → start 2027-01-20, end 2027-02-20.
  - `renewal during grace starts now` → status `past_due`, end 2027-01-08, now 2027-01-10 → start = now.
  - `upgrade starts now` → current STARTER active, plan PRO → start = now; `canBuy` returns `'upgrade'`; PRO live + STARTER → `'downgrade-blocked'`; expired PRO + STARTER → `'new'`.
  - `annual adds twelve months` → `addPeriod(2027-01-31, 'monthly')` is 2027-02-28 (clamped) and `addPeriod(2027-01-31,'annual')` is 2028-01-31.
  - `due stage` → end 2027-01-20: now 2027-01-12 → null; 2027-01-13 → `'J-7'`; 2027-01-19T12:00 → `'J-1'`; 2027-01-20 → `'J0'`; 2027-01-23 → `'J+3'`.

- [ ] **Step 2: Run** `pnpm test:unit:api` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** both files per the Interfaces (month addition clamps to the last day of the target month).
- [ ] **Step 4: Run** `pnpm test:unit:api` — Expected: all PASS.
- [ ] **Step 5: Commit** `feat(billing): FedaPay config and prepaid subscription rules`.

---

### Task 2: Data model

**Files:**
- Modify: `prisma/schema.prisma` (User billing block; Billing section)
- Create: `prisma/migrations/20261212000000_fedapay_billing/migration.sql` (via `pnpm db:migrate --name fedapay_billing`, then rename folder to this timestamp if needed)

**Interfaces:**
- Produces (Prisma):
  - `User.billingProvider String?` (comment: `'stripe' | 'fedapay'`), relation `payments Payment[]`.
  - `model Payment` → `@@map("payments")`: `id String @id @default(cuid())`, `userId String`, `user User @relation(fields:[userId], references:[id], onDelete: Cascade)`, `provider String`, `providerRef String @unique` (FedaPay transaction id as string), `plan TenantPlan`, `period String` (`monthly|annual`), `amount Int`, `currency String`, `status String` (`pending|approved|declined|canceled`), `periodStart DateTime?`, `periodEnd DateTime?`, `country String?`, `createdAt DateTime @default(now())`, `updatedAt DateTime @updatedAt`; `@@index([userId])`, `@@index([status])`.
  - `model SubscriptionReminder` → `@@map("subscription_reminders")`: `id`, `userId` (relation, cascade), `periodEnd DateTime`, `stage String`, `sentAt DateTime @default(now())`; `@@unique([userId, periodEnd, stage])`, `@@index([userId])`.

- [ ] **Step 1:** Edit schema; run `pnpm db:generate && pnpm db:migrate --name fedapay_billing` — Expected: migration created and applied on local DB (docker compose up).
- [ ] **Step 2:** `pnpm --filter @sim360/core build && pnpm --filter @sim360/api typecheck` — Expected: no errors.
- [ ] **Step 3: Commit** `feat(billing): payments and reminder tables, billing provider on users`.

---

### Task 3: Region detection (ipinfo) and `GET /billing/region`

**Files:**
- Create: `apps/api/src/modules/billing/geo.service.ts`
- Create: `apps/api/src/modules/billing/client-ip.ts`
- Modify: `apps/api/src/modules/billing/billing.controller.ts`, `billing.module.ts`
- Test: `apps/api/test/fedapay-region.test.ts`

**Interfaces:**
- Consumes: `readFedapayConfig`, `isEligible`, `fedapayOffers`, `GeoInfo` (Task 1); `RedisCacheService` from `@sim360/core`.
- Produces:
  - `clientIp(req: { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } }): string | null` — first entry of `x-forwarded-for`, else `x-real-ip`, else socket address; strips `::ffff:`; returns null for private/loopback addresses.
  - `GEO_FETCH = Symbol('GEO_FETCH')` (injectable `typeof fetch` for tests).
  - `GeoService.lookup(ip: string | null): Promise<GeoInfo | null>` — `GET https://ipinfo.io/{ip}/json?token=IPINFO_TOKEN`; `country` from `country`; `anonymous` = any of `privacy.vpn|proxy|tor|relay|hosting` true (missing `privacy` → `false`, log a warning once). Cache key `geo:{ip}` 24 h via `RedisCacheService`; errors/timeout (3 s) → `null`, not cached.
  - `interface RegionResponse { eligible: boolean; country: string | null; currency: 'XOF' | null; offers: FedapayOffer[] }`.
  - `BillingService.region(ip: string | null): Promise<RegionResponse>` (offers empty when not eligible).
  - Controller: `@Get('region') @Public() @Throttle({ short: { limit: 10, ttl: 60000 } }) region(@Req() req)`.

- [ ] **Step 1: Write failing tests:** `clientIp prefers the first forwarded address` (`'41.1.2.3, 10.0.0.1'` → `'41.1.2.3'`; `'::ffff:41.1.2.3'` → `'41.1.2.3'`; `'127.0.0.1'` → null); `region is eligible for a Benin IP without VPN` (fake fetch returns `{country:'BJ', privacy:{vpn:false,proxy:false,tor:false,relay:false,hosting:false}}` → `eligible:true`, `currency:'XOF'`, 4 offers); `VPN is not eligible` (`privacy.vpn:true` → `eligible:false`, `offers:[]`); `ipinfo failure is not eligible and not cached` (fetch rejects → `eligible:false`; cache `set` not called); `lookup is cached per IP` (two calls → fetch called once).
- [ ] **Step 2: Run** `pnpm test:unit:api` — Expected: FAIL.
- [ ] **Step 3: Implement** `client-ip.ts`, `geo.service.ts`, `BillingService.region`, controller route; register `GeoService` in `BillingModule` (import `RedisCacheModule` if not global).
- [ ] **Step 4: Run** `pnpm test:unit:api` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): visitor region and eligibility through ipinfo`.

---

### Task 4: FedaPay checkout and webhook

**Files:**
- Create: `apps/api/src/modules/billing/fedapay.client.ts`
- Create: `apps/api/src/modules/billing/fedapay.service.ts`
- Create: `apps/api/src/modules/billing/dto/create-fedapay-checkout.dto.ts` (+ export in `dto/index.ts`)
- Modify: `billing.controller.ts`, `billing.module.ts`, `billing.service.ts` (Stripe `createCheckout`: also 409 when `billingProvider === 'fedapay'` and status `active|past_due`; Stripe webhook writes `billingProvider: 'stripe'` with its updates)
- Test: `apps/api/test/fedapay-payments.test.ts`

**Interfaces:**
- Consumes: Task 1 rules, Task 2 models, `GeoService`, `clientIp` (Task 3).
- Produces:
  - `FEDAPAY_CLIENT = Symbol('FEDAPAY_CLIENT')`; `interface FedapayClient { createTransaction(input: { amount: number; description: string; callbackUrl: string; email: string; firstname: string; lastname: string }): Promise<{ id: string }>; createToken(id: string): Promise<{ url: string }>; getTransaction(id: string): Promise<{ id: string; status: string; amount: number; currency: string }> }`. REST impl with `Authorization: Bearer <secretKey>`: `POST {apiBase}/transactions` (body `currency: { iso: 'XOF' }`, `customer: { email, firstname, lastname }`), `POST {apiBase}/transactions/{id}/token`, `GET {apiBase}/transactions/{id}`; unwrap the `v1/transaction` envelope; currency read from the transaction's currency iso (check the live payload shape against docs.fedapay.com before wiring).
  - `verifyFedapaySignature(rawBody: Buffer, header: string | undefined, secret: string, now: Date, toleranceSec = 300): boolean` — header `x-fedapay-signature` of the form `t=<unix>,s=<hex>`; HMAC-SHA256 hex of `` `${t}.${rawBody}` `` compared with `timingSafeEqual`; reject when `|now - t| > tolerance`. (Confirm the scheme in FedaPay's webhook docs; adjust parsing only.)
  - `FedapayService.checkout(userId: string, ip: string | null, plan: PaidPlan, period: BillingPeriod): Promise<{ url: string }>` — 503 if off; 403 `Paiement mobile indisponible dans votre région.` if not eligible; 409 if Stripe live (`billingProvider==='stripe'` and status in `ACTIVE_STATUSES`) or `canBuy` is `downgrade-blocked`; 400 if offer has no XOF amount; creates FedaPay transaction (callback `${appUrl}/settings?checkout=fedapay#billing`), `Payment` `pending` with `country`, returns token URL.
  - `FedapayService.handleWebhook(rawBody, signature): Promise<{ received: true; duplicate?: boolean; ignored?: string }>` — 400 on bad signature; for `transaction.approved`: re-fetch via client, require `status==='approved'`, `amount === payment.amount`, `currency === 'XOF'`; in one Prisma transaction with a conditional update `payment where { providerRef, status: 'pending' }` → `approved` (count 0 ⇒ duplicate, return `duplicate:true`), compute `nextPeriod`, set payment `periodStart/periodEnd`, user `plan`, `subscriptionStatus:'active'`, `currentPeriodEnd`, `billingProvider:'fedapay'`; emit `billing.payment_approved` (Task 5 event type) after commit. `transaction.declined|canceled` → payment status updated if still `pending`. Unknown event → `ignored`.
  - Routes: `POST /billing/fedapay/checkout` (`JwtAuthGuard`, `@Auditable('BILLING_FEDAPAY_CHECKOUT', 'User')`, body `CreateFedapayCheckoutDto { plan: 'STARTER'|'PRO'; period: 'monthly'|'annual' }` with `@IsIn`); `POST /billing/fedapay/webhook` (`@Public`, `@SkipThrottle`, `@HttpCode(200)`, `@ApiExcludeEndpoint`, raw body, header `x-fedapay-signature`).

- [ ] **Step 1: Write failing tests** with an in-memory fake Prisma (pattern of `billing.test.ts`) and a fake `FedapayClient`:
  - `signature: valid accepted, tampered body, wrong secret and stale timestamp refused`.
  - `checkout refused outside eligible region` (geo `CA`) → `ForbiddenException`.
  - `checkout refused when stripe is live` → `ConflictException`.
  - `checkout creates a pending payment and returns the FedaPay URL` → payment `{status:'pending', amount:29000, currency:'XOF', country:'BJ'}`.
  - `approved webhook grants the plan for one month` → user `plan:'PRO'`, `subscriptionStatus:'active'`, `billingProvider:'fedapay'`, `currentPeriodEnd` = now + 1 month.
  - `approved webhook applied once` → same event twice → second returns `duplicate:true`, `currentPeriodEnd` unchanged.
  - `amount mismatch is refused` → client returns amount 100 → payment stays `pending`, user plan unchanged, `BadRequestException`.
  - `declined webhook marks the payment declined and leaves the plan`.
- [ ] **Step 2: Run** `pnpm test:unit:api` — Expected: FAIL.
- [ ] **Step 3: Implement** client, service, DTO, routes; register in `BillingModule` (`FEDAPAY_CLIENT` provided by a factory that builds the REST client from config, or null when off).
- [ ] **Step 4: Run** `pnpm test:unit:api && pnpm --filter @sim360/api typecheck` — Expected: PASS, no type errors (existing Stripe tests still pass).
- [ ] **Step 5: Commit** `feat(billing): FedaPay mobile money checkout and webhook`.

---

### Task 5: Status, history, reminders and expiry job

**Files:**
- Modify: `libs/core/src/event-store/types/event.types.ts` (EventType + notification configs), `libs/core/src/mail/mail.service.ts`
- Create: `libs/core/src/mail/templates/subscription-reminder.template.ts`
- Create: `apps/api/src/modules/billing/renewal.service.ts`, `apps/api/src/modules/billing/renewal.processor.ts`
- Modify: `billing.service.ts` (`status`), `billing.module.ts` (`BullModule.registerQueue({ name: 'billing' })`)
- Test: `apps/api/test/fedapay-renewal.test.ts`

**Interfaces:**
- Consumes: `dueStage`, `GRACE_DAYS` (Task 1); `SubscriptionReminder`, `Payment` (Task 2); `EventPublisherService`, `MailService` from `@sim360/core`.
- Produces:
  - `EventType.BILLING_PAYMENT_APPROVED = 'billing.payment_approved'`, `BILLING_RENEWAL_DUE = 'billing.renewal_due'`, `BILLING_SUBSCRIPTION_EXPIRED = 'billing.subscription_expired'`, each with `EVENT_NOTIFICATION_CONFIG` (category `'billing'`, `defaultChannels: ['socket']`, French titles: « Paiement reçu », « Votre abonnement arrive à échéance », « Votre abonnement a expiré »; body uses `{{data.date}}`).
  - `MailService.sendSubscriptionReminder(input: { to: string; firstName: string; locale: 'fr' | 'en'; stage: 'J-7' | 'J-1' | 'J0' | 'J+3'; planLabel: string; endDate: string; renewUrl: string }): Promise<void>` with FR/EN subjects and bodies per stage (renew button to `renewUrl` = `${appUrl}/settings#billing`).
  - `RenewalService.runCycle(now: Date): Promise<{ reminded: number; graced: number; expired: number }>` — selects users `billingProvider:'fedapay'`, status `active|past_due`, `currentPeriodEnd` not null; for each, `stage = dueStage(end, now)`; if stage and no `SubscriptionReminder(userId, periodEnd, stage)`: insert it (unique constraint protects concurrent runs; skip on P2002), apply transition (`J0` → `past_due`; `J+3` → `subscriptionStatus:'expired'`, `plan:null`), send mail if `user.notifEmail`, publish `BILLING_RENEWAL_DUE` or `BILLING_SUBSCRIPTION_EXPIRED` with `receiverIds:[userId]`. Only the latest due stage is sent; earlier missed stages are not back-filled.
  - `RenewalProcessor` (`@Processor('billing')`) runs `runCycle(new Date())` for job `renewal-cycle`; on module init, adds repeatable job `renewal-cycle` with `repeat: { pattern: '0 8 * * *', tz: 'UTC' }`, `jobId: 'renewal-cycle'` (single schedule across replicas).
  - `BillingStatus` gains `provider: 'stripe' | 'fedapay' | null`, `payments: Array<{ id; createdAt; plan; period; amount; currency; status; periodEnd }>` (last 12, newest first), `fedapay: RegionResponse` (from request IP); `status(userId, ip)` signature; controller passes `clientIp(req)`.

- [ ] **Step 1: Write failing tests** (fake Prisma, fake mail, fake publisher):
  - `J-7 reminder sent once` → end in 6 days: first run `reminded:1`, mail called with `stage:'J-7'`; second run same day `reminded:0`.
  - `J0 moves to grace and keeps the plan` → status `past_due`, plan still `PRO`.
  - `J+3 expires and drops the plan` → `subscriptionStatus:'expired'`, `plan:null`, `expired:1`, publish called with `BILLING_SUBSCRIPTION_EXPIRED`.
  - `cycle is idempotent and sends only the latest due stage` → end was 2 days ago, no reminders yet → only `J0` row created, no `J-7`/`J-1`.
  - `email respects notifEmail=false` → mail not called, reminder row still created, in-app event published.
  - `stripe users are ignored` → `billingProvider:'stripe'` user untouched.
- [ ] **Step 2: Run** `pnpm test:unit:api` — Expected: FAIL.
- [ ] **Step 3: Implement** core event types + mail template (relative imports), `pnpm --filter @sim360/core build`, then renewal service, processor, status extension.
- [ ] **Step 4: Run** `pnpm test:unit && pnpm --filter @sim360/api typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): renewal reminders, grace period and expiry for prepaid plans`.

---

### Task 6: Public pricing shown only to eligible visitors

**Files:**
- Create: `apps/webapp/src/features/landing/hooks/use-billing-region.ts`
- Modify: `apps/webapp/src/features/landing/content/pricing.ts` (add `usdMonthlyCents` to STARTER 1900 / PRO 4900, `formatUsd(cents, locale)`, `formatXof(amount, locale)`)
- Modify: `sections/pricing.tsx`, `components/sticky-nav.tsx`, `content/footer-links.ts` consumer (the footer component that renders it), `pages/landing-page.tsx`
- Modify: `apps/webapp/src/i18n/locales/fr.ts`, `en.ts`
- Test: `apps/webapp/tests/unit/pricing.test.ts` (extend or create)

**Interfaces:**
- Consumes: `GET /billing/region` → `RegionResponse` (Task 3).
- Produces:
  - `useBillingRegion(): { eligible: boolean; offers: FedapayOffer[] }` — `useQuery(['billing','region'], staleTime 1 h, retry false)`; returns `eligible:false` while loading, on error, and during prerender (query only runs in the browser).
  - `PricingSection` returns `null` unless `eligible`; when eligible: cards Free, Apprenant, Professionnel (price `formatUsd` + `/ mois`, line `pricing.payXof` « Payé {amount} par mobile money »), Équipe unchanged; monthly/annual toggle kept (annual shows `usdCents` total and annual XOF).
  - Nav and footer « Tarifs » links rendered only when `eligible`.
  - Message keys (FR / EN): `pricing.payXof` « Payé {amount} par mobile money » / "Paid {amount} by mobile money"; `pricing.usdNote` « Prix en dollars US, payés en francs CFA (Mobile Money). » / "Prices in US dollars, paid in CFA francs (Mobile Money)."

- [ ] **Step 1: Write failing unit tests:** `formatUsd(1900,'fr')` contains `19` and `$ US`; `formatUsd(1900,'en')` is `US$19` or `$19` per `Intl` en-US (assert with `Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0})` output); `formatXof(11500,'fr')` equals `Intl.NumberFormat('fr-FR',{style:'currency',currency:'XOF'}).format(11500)`.
- [ ] **Step 2: Run** `pnpm test:unit:webapp` — Expected: FAIL.
- [ ] **Step 3: Implement** hook, helpers, conditional section/links, messages.
- [ ] **Step 4: Run** `pnpm test:unit:webapp && pnpm --filter @sim360/webapp typecheck && pnpm --filter @sim360/webapp build` then `grep -lE "19 \\$|49 \\$|FCFA|tarifs\"" apps/webapp/dist/site-*.html` — Expected: tests pass, build OK, grep prints nothing (no price in prerendered HTML).
- [ ] **Step 5: Verify in browser:** `vite preview` + Playwright with `/api/v1/billing/region` routed to `{eligible:true,…4 offers}` → section `#tarifs` visible with « 11 500 » and « 19 », at 375 px and 1280 px; routed to `{eligible:false}` → no `#tarifs`, no « Tarifs » nav link. Then `pnpm test:smoke:landing && pnpm test:smoke:public` (against `vite preview`) — Expected: pass (update smoke expectations that assumed the pricing section is always present).
- [ ] **Step 6: Commit** `feat(landing): show pricing only where mobile money payment is available`.

---

### Task 7: Subscription panel in settings

**Files:**
- Modify: `apps/webapp/src/pages/settings/components/billing.tsx`
- Create: `apps/webapp/src/pages/settings/components/billing-fedapay.tsx`, `apps/webapp/src/pages/settings/components/billing-history.tsx`
- Modify: `apps/webapp/src/i18n/app/fr.ts`, `en.ts`

**Interfaces:**
- Consumes: `GET /billing/status` extended (Task 5), `POST /billing/fedapay/checkout` (Task 4), `formatUsd`/`formatXof` (Task 6).
- Produces UI:
  - Header row: plan badge; state badge from `subscriptionStatus` + date: `active` with end > 7 days « Actif », ≤ 7 days « Expire bientôt » (warning), `past_due` « Délai de grâce » (destructive), `expired` « Expiré »; text « Actif jusqu'au {date} » / « Expiré depuis le {date} »; « Mobile Money » when `provider==='fedapay'`.
  - `BillingFedapay` shown when `fedapay.eligible` and `provider !== 'stripe'`: period toggle, plan cards with USD + XOF; button label by `canBuy` logic mirrored client-side: « Renouveler » (same plan live), « Passer au plan Professionnel » (upgrade; shows `billing.fedapay.upgradeWarning` « Votre nouveau plan démarre aujourd'hui ; les jours restants du plan actuel ne sont pas reportés. »), « Se réabonner » (expired), « Choisir ce plan » (never subscribed); STARTER disabled while PRO live. Click → POST checkout → `window.location.href = url`.
  - Return `?checkout=fedapay`: toast « Paiement en cours de confirmation… » and refetch `billing/status` every 3 s up to 60 s until a newer approved payment appears, then toast success.
  - `BillingHistory`: `Table` with date, plan, période, montant (`formatXof`), statut badge; empty state « Aucun paiement pour l'instant. »; on mobile, rows stack (card list under `sm`).
  - Stripe UI unchanged when Stripe is enabled; when neither Stripe nor FedaPay is available, existing `billing.disabled` text.
  - All new keys in both `fr.ts` and `en.ts` under `billing.fedapay.*`, `billing.state.*`, `billing.history.*`.

- [ ] **Step 1:** Implement components and messages.
- [ ] **Step 2: Run** `pnpm --filter @sim360/webapp typecheck && pnpm test:unit:webapp` — Expected: pass (catalogue parity test in `tests/unit/app-messages.test.ts` passes; add new keys there if it lists them).
- [ ] **Step 3: Verify in browser** (Playwright, localStorage token injection, routed `/billing/status`): four states (never, active 20 days left, active 3 days left, past_due, expired) render the right badge, date and button at 375 px and 1280 px; upgrade warning visible for STARTER → PRO; screenshots reviewed.
- [ ] **Step 4: Commit** `feat(settings): prepaid subscription status, renewal and payment history`.

---

### Task 8: Documentation and end-to-end sandbox check

**Files:**
- Create: `docs/facturation-fedapay.md` (FR: account creation and KYC check, sandbox vs live keys, webhook URL `https://simex-pro.com/api/v1/billing/fedapay/webhook` with events `transaction.approved`, `transaction.declined`, `transaction.canceled`, env variables, ipinfo token and privacy data requirement, eligible countries, amounts, how reminders/expiry work, manual refunds)
- Modify: `docs/facturation-stripe.md` (one line: coexistence rule with FedaPay)

- [ ] **Step 1:** Write docs.
- [ ] **Step 2: Sandbox run** (needs user's FedaPay sandbox keys and ipinfo token in local `.env`): start API + webapp, expose webhook with a tunnel, buy STARTER monthly with a FedaPay sandbox test number, confirm `payments` row `approved`, user `plan=STARTER`, settings shows « Actif jusqu'au … »; run `RenewalService.runCycle` with a date 7 days before end → email visible in MailHog (8025). If keys are not available, record this step as not run.
- [ ] **Step 3: Run** `pnpm test:unit && pnpm typecheck && pnpm lint` — Expected: all pass.
- [ ] **Step 4: Commit** `docs(billing): FedaPay setup and operations`.
