# SPEC: PostgREST session gate

Status: Draft  
Loop: Full  
ADRs: 0001, 0005

Phase 0 of the production-readiness plan. This file is the inventory and the rules for later migrations. It does not change the database.

## Problem

Password login issues a Supabase JWT before SMS or email OTP. Row-level security checks role and `hotel_id` only, so that JWT can read and write hotel data through PostgREST without a row in `mfa_verified_sessions`.

Several server actions also mutate money and stay rows with that same user JWT. Dropping those write policies before moving the actions onto the service role would break the desk.

## Constraints

- Tenancy stays `hotel_id`. Do not scope new policies by `organization_id`.
- `PAYMENTS_ENABLED` stays unset. Paystack enablement is a separate spec (ADR 0003).
- Guests stay on HMAC cookies (ADR 0002). This gate applies to staff JWTs.
- Service-role writes stay in server actions and crons. The browser bundle does not gain the service-role key.
- `read_own_profile` stays available before OTP so enroll and verify can load the signed-in row.
- Owner, manager, and receptionist require a matching `mfa_verified_sessions` row. Technicians require one only when `mfa_enabled` is true. The database check does not look at `NODE_ENV`.
- Out of scope here: idle logout, password history, `style-src 'unsafe-inline'`, backup restore, and the GRA sign-off.

## User-scoped writes

Scanned `app/` and `lib/` for `.from(table).insert|update|delete|upsert` whose client is not `createAdminClient()`. No component writes tables. These are the actions later migrations must move, or leave on a narrowed policy, before authenticated write access is removed.

The client is the signed-in server client from `requireVerifiedStaff().supabase` or `createClient()` in `@/lib/supabase/server`.

| Action | Table | Op | Why it matters |
|---|---|---|---|
| `createReservation` | `reservations` | insert | Writes `nightly_rate`, `total_amount`, `amount_paid`, discounts. `app/actions/reservations.ts` |
| `updateReservation` | `reservations` | update | Rewrites rates, dates, room, and `total_amount` as the user |
| `postGuestCharge` | `guest_charges` | insert | Writes `amount` as the user. `app/actions/folio.ts` |
| `createRoom` | `rooms` | insert | Can set rates. `app/actions/rooms.ts` |
| `updateRoom` | `rooms` | update | Payload includes `nightly_rate`, `weekly_rate`, `monthly_rate` |
| `updateRoomStatus` | `rooms` | update | Status only. Safe to keep on the user client after rate columns are revoked |
| `deleteRoom` | `rooms` | delete | User client |
| `createRoomCategory` | `room_categories` | insert | Includes `default_nightly_rate`. `app/actions/room-categories.ts` |
| `updateRoomCategory` | `room_categories` | update | Can change default rates |
| `deleteRoomCategory` | `room_categories` | delete | User client |
| `assignComplaint` | `complaints`, `complaint_events` | update, insert | `app/actions/complaints.ts` |
| `approveComplaint` | `complaints`, `complaint_events`, `rooms` | update, insert | Also sets a room status |
| `rejectComplaint` | `complaints`, `complaint_events` | update, insert | User client |
| `startTechnicianComplaint` | `complaints`, `complaint_events` | update, insert | Uses `requireVerifiedStaff().supabase` |
| `markComplaintComplete` | `complaints`, `complaint_events` | update, insert | User client |
| `createHousekeepingTask` | `housekeeping_tasks` | insert | `app/actions/housekeeping.ts` |
| `assignHousekeepingTask` | `housekeeping_tasks` | update | User client. Claim-task already uses the service role |
| `setHousekeepingTaskStatus` | `housekeeping_tasks` | update | User client |
| `deleteHousekeepingTask` | `housekeeping_tasks` | delete | User client |
| `runNightAudit` | `night_audits` | insert | `app/actions/night-audit.ts` |
| `insertPeriodAudit` | `period_audits` | insert | `app/actions/period-audit.ts` |

Lifecycle transitions, check-in, checkout, desk payment application, invoice inserts, and payroll line math already use `createAdminClient()` (`lib/reservations/state-machine.ts`, `app/actions/stays.ts`, `lib/billing/apply-payment.ts`, `app/actions/payroll.ts`). Do not move those again.

Storage uploads in rooms, properties, profile photos, and complaint invoices already use the service role.

## Acceptance criteria

Later migrations. Unchecked until those phases ship.

- [ ] `auth_mfa_ok()` is true for the service role, and for a staff JWT only when `mfa_verified_sessions.session_id` equals `auth.jwt() ->> 'session_id'` and `expires_at` is in the future. Owner, manager, and receptionist always need that row. A technician needs it only when `mfa_enabled` is true.
- [ ] Every policy except `read_own_profile` includes `auth_mfa_ok()`. A repo check fails when a new policy omits it.
- [ ] Password login with no OTP returns no rows from `guests`, `reservations`, or payroll tables. After OTP on that same session, the desk loads. A second login still sees nothing until its own OTP.
- [ ] `createReservation`, `updateReservation`, and `postGuestCharge` write through the service role after the existing role checks. Authenticated insert/update/delete policies on `reservations`, `guest_charges`, and `payment_records` are gone. A before-trigger rejects those writes unless the JWT role is `service_role`.
- [ ] Room and category rate columns are revoked from `authenticated`. `updateRoomStatus` still updates `status` as the signed-in user. Rate edits in `updateRoom`, `createRoom`, and room categories go through the service role.
- [ ] Complaint, housekeeping, night-audit, and period-audit writes in the table above either move to the service role or keep a policy that cannot change money columns.
- [ ] `staff_conversations` rejects user changes to `hotel_id`, `created_by`, `dm_key`, and `conversation_type`. Membership updates cannot change `conversation_id` or `profile_id`.
- [ ] Pay-run header totals and line amounts (including SSNIT and PAYE) are not updatable by `authenticated`. `approvePayRun` and `markPayRunPaid` recompute totals from lines in the same transaction as the status change.
- [ ] `SECURITY.md` live MFA row says the database requires the verification row.

## Test plan

- Inventory: re-run the `.from().insert|update|delete|upsert` scan before migration 095 and update this table if a new user-scoped write appears.
- Phase 1: SQL or integration test for `auth_mfa_ok()` with a matching `session_id`, a different `session_id`, an expired row, and a technician with `mfa_enabled` false.
- Phase 2: `npm run check:migrations`. Desk path still creates a reservation, posts a folio charge, changes a room status, and checks in. A receptionist JWT update of `reservations.amount_paid` fails.
- Manual: enroll MFA, sign in, confirm the dashboard is empty until the code succeeds, then confirm guests load.
