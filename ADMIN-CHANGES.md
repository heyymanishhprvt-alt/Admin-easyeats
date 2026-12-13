# Easy Eats Admin: rider operations (changes only)

Copy the files in this zip over your admin project, keeping the same folder paths. No new npm packages are needed.
`admin-changes.patch` is the same change as a unified diff (`git apply admin-changes.patch`) if your agent prefers that.

## What this adds
- **Rider applications and approval.** Riders apply from the rider app. They wait as pending (they have no rider powers). Staff approve or reject (with a reason) on the Riders page.
- **Assign an order to a rider.** In an order's detail dialog, pick a rider and set the rider's amount. The rider gets an offer (default 60 s) and can accept or decline. Unanswered offers go back to you.
- **Rider amount.** Per order, per rider, or a default for everyone. Order is: amount on the order, then the rider's rate, then the default, then zero.
- **Analytics** (Riders page): online now, online time, deliveries, accepted/declined/missed offers, rating, earnings, cash held by riders, payouts due. A detail dialog per rider shows daily chart, recent deliveries, online history, payout details, ledger and the rider's reports.
- **Money.** Record cash handed back by a rider (manager or super admin). Record payouts to a rider (super admin only). Neither can exceed what is owed or held.
- **Rider reports** ("Report an issue" in the rider app) appear in the Reports tab, where staff can resolve them.
- **Suspend or reinstate** a rider.

## Files
New: `server/riders/schema.ts`, `server/riders/routes.ts`, `src/riderTypes.ts`, `src/pages/riders/*.tsx` (6 files).
Changed existing files (small):
- `server.ts` (+1 import, +1 call to `registerRiderOps(...)` right after the `/media` static line, 19 added lines)
- `src/App.tsx` (1 line: passes `role` to `RidersPage`)
- `src/pages/OrdersPage.tsx` (1 import + 1 line rendering `<AssignRiderPanel/>` in the order dialog)
- `src/pages/RidersPage.tsx` (replaced: now has Fleet, Applications and Reports tabs)
Nothing else is modified. The `easyeats-secure/` folder is not touched.

## Database (automatic at startup, additive only)
New tables: `rider_profiles`, `order_assignments`, `rider_earnings`, `rider_sessions`, `rider_payouts`, `rider_cash_deposits`, `rider_payment_methods`, `rider_issues`, plus triggers that record online/offline sessions and delivery earnings. Nothing existing is altered or dropped.
Riders already created in the Staff page are marked approved automatically.
Back up `easyeats_secure.db` before the first start. Do not commit or share the `.db`, `.db-wal`, `.db-shm` or `.easyeats-dev-secrets.json` files.

## Optional environment variable
`RIDER_APP_ORIGINS` is a comma-separated list of origins allowed to call the API from a browser (for example `https://rider.example.com`). If unset, any origin may call the rider/customer API (it uses Bearer tokens, not cookies). CORS is only added for `/rider`, `/auth`, `/orders`, `/devices` and `/menu`.

## New endpoints
Rider app: `POST /rider/apply`, `GET|PATCH /rider/me`, `PUT /rider/application`, `GET /rider/summary`, `GET /rider/history?range=today|week|month`, `GET /rider/earnings`, `GET /rider/assignments`, `POST /rider/assignments/:orderId/accept|decline`, `GET|POST|DELETE /rider/payment-methods`, `POST /rider/issues`.
Pickup, delivery with the customer's 4-digit code, heartbeat and login keep using the existing `PATCH /orders/:id/status`, `POST /orders/:id/deliver`, `POST /rider/heartbeat` and `POST /auth/login`.
Admin: `GET /admin/rider-applications`, `POST .../:id/approve|reject`, `GET /admin/orders/:id/assignment`, `POST /admin/orders/:id/assign|unassign`, `GET /admin/rider-analytics`, `GET /admin/riders/:id/analytics`, `POST /admin/riders/:id/suspend|reinstate|payouts|cash-deposits`, `PATCH /admin/riders/:id/rate`, `GET|PUT /admin/rider-settings`, `GET /admin/rider-issues`, `POST /admin/rider-issues/:id/resolve`.

## How it fits together
1. Applicant is created with role `customer` and a pending profile. Approval changes the role to `rider`, so all existing rider checks work unchanged.
2. Assigning sets `orders.rider_id`, which keeps other riders from claiming it through the existing pool endpoint.
3. Pickup needs the order to be `preparing` (kitchen ready). Delivery needs the customer's code. On delivery a database trigger records the earning and the cash collected.
4. Online time comes from rider heartbeats. A rider with no heartbeat for 3 minutes counts as offline.

## Deploy checklist for the coding agent
1. Back up the database, copy the files, restart the server (`npm run dev` / your start command).
2. Log in as super admin, open Riders, open the settings button and set the default amount per delivery.
3. Apply as a test rider from the rider app, approve it, assign an order, accept it in the rider app, deliver with the code, then check Fleet and the rider's detail dialog.
4. The server must be reachable from the riders' phones over HTTPS.

## Limits to know
- The rider app checks for offers every 5 seconds (no push notification yet).
- Live rider GPS is not stored. Delivery zones are recorded for information, not used to filter offers.
- A rider's phone number is stored like staff phone numbers; payment details are encrypted.

## How this was checked
The new database objects and the full route logic (apply, approve, assign, accept, decline, expiry, delivery earnings, payouts, cash deposits, analytics, role limits, suspension) were run against a real SQLite database with your `server/db.ts` schema, using zod 3 and zod 4. Screens were syntax-checked and type-checked. The complete app (`npm run dev`) was not run here, so please run the checklist above once.
