# Cloud-Kitchen Network API (Stage 1)

MongoDB + Mongoose, Express 4, JWT auth, Jest + Supertest. Tracks stock across 12 outlets, supplier
purchase orders and low-stock alerts.

```
packages/shared   @ckn/shared  Zod schemas + constants: the ONE source of validation rules
apps/api          @ckn/api     Express app, Mongoose models, services, alert job, tests
```

## Run it
```bash
docker compose up -d                      # single-node replica set (transactions need one)
cp apps/api/.env.example apps/api/.env    # set JWT_SECRET (>= 32 chars)
npm install
npm run seed                              # 12 outlets, items, stock, logins (admin@example.com / ChangeMe-12345)
npm run dev
npm test                                  # in-memory replica set via mongodb-memory-server
```

## Special constraint: identical client + server validation
Every form/payload rule lives in `packages/shared/src/schemas.js`.
* **Server**: `validate(schema, 'body'|'query'|'params')` middleware runs the shared schema; failures return
  `422 { error: { code: "VALIDATION_ERROR", fields: { "lines.1.orderedQty": "..." } } }`.
* **Client**: import the same schema, call `validate(schema, formValues)` and get the same `{ field: message }` map.
  The schemas accept raw form strings (`"2.5"`) and JSON numbers, and treat blank optional inputs as absent.
```js
import { schemas, validate } from '@ckn/shared';
const { success, data, errors } = validate(schemas.poCreateSchema, formValues);
// errors => { "expectedDate": "Expected date must be a date (YYYY-MM-DD)", "lines.0.orderedQty": "..." }
// React Hook Form: useForm({ resolver: zodResolver(schemas.poCreateSchema) })
```
* Enums (roles, units, statuses), regexes and limits come from `constants.js` and are reused by the Mongoose
  schemas, so a dropdown, a form rule and a DB constraint cannot drift.
* `tests/validation-parity.test.js` fails if the server's `fields` ever differ from the client-side result.
* Rules that need the clock or the DB (date not in the past, supplier active, sufficient stock, legal PO transition)
  can only be enforced server-side. They return the same 422 `fields` shape (or 409 for state conflicts).

## Data model: references vs embedding
| Collection | Decision | Why |
|---|---|---|
| `StockLevel` (outlet,item) | own collection, unique compound index | hot, atomic `$inc`-style updates; embedding in Outlet = unbounded array |
| `StockMovement` | own, append-only ledger | unbounded growth, audit trail |
| `PurchaseOrder.lines` | **embedded** (<= 50) with item snapshot (sku/name/unit/cost) | no life outside the PO, always read together, updated atomically with status |
| `PurchaseOrder.statusHistory` | **embedded** | bounded audit trail |
| PO -> supplier/outlet/user, StockLevel -> item/outlet | **references** | shared, independently updated entities |
| `Alert` | own; partial unique index `{outlet,item}` where `status='open'` | one open alert per pair => idempotent, race-safe job |

Concurrency: stock deductions use a guarded atomic update (`quantity >= requested`) so stock can never go
negative; PO uses `optimisticConcurrency` so concurrent approve/receive gives one winner and a 409; receiving and
transfers run in transactions. Quantities are rounded to 3 dp inside the update (no float drift).

## Endpoints (`/api/v1`, all but login need `Authorization: Bearer <jwt>`)
| | |
|---|---|
| `POST /auth/login`, `GET /auth/me`, `POST /auth/register` (admin) | JWT auth, rate-limited login |
| `GET/POST/PATCH /outlets`, `/suppliers`, `/items` | master data (writes: admin; suppliers/items also procurement) |
| `GET /stock/summary?outlet&category&onlyLow` | **aggregation**: per-outlet SKU count, stock value, low/out counts, category breakdown, network totals; empty outlets zero-filled |
| `GET /stock/levels`, `POST /stock/adjust`, `POST /stock/transfer`, `PUT /stock/:outletId/:itemId/settings` | stock ops (reorder/par levels) |
| `POST /purchase-orders`, `PATCH /:id` (draft only), `GET /`, `GET /:id` | PO CRUD |
| `POST /purchase-orders/:id/submit \| approve \| reject \| cancel \| receive` | **lifecycle** |
| `GET /alerts`, `POST /alerts/:id/acknowledge`, `POST /alerts/run` (admin) | alerts |

PO state machine (in `@ckn/shared`, reusable by a UI): `draft -> submitted -> approved -> partially_received -> received`;
`rejected` (from submitted) and `cancelled` (from draft/submitted/approved) are terminal. Creators cannot approve their own PO
(except admin). Partial receipts add stock and a ledger row per line.

Roles: `admin`, `procurement` (all outlets), `outlet_manager` and `staff` (pinned to their own outlet on every read and write).

## Low-stock alert job
`services/alertService.runLowStockCheck()`, scheduled with node-cron (`LOW_STOCK_CRON`, default every 15 min) or run externally
with `npm run job:low-stock`. Finds `quantity <= reorderLevel` (reorderLevel 0 = off), upserts one open alert per outlet/item with a
suggested order quantity (`par - on hand - already on order`), auto-resolves recovered stock, and notifies only on **newly** opened
alerts (log + optional `ALERT_WEBHOOK_URL`). Safe on several instances (unique partial index).

## Known limits / next steps
* Low-stock detection compares two fields (`$expr`), so it scans StockLevel (~12 x SKUs rows, fine here). At much larger scale, keep
  a denormalised `belowReorder` flag.
* Auth is access-token only (no refresh/revocation list); a disabled user is rejected immediately because the user is re-loaded per request.
* No UI is included; the shared package is the contract for the form layer in the next stage.
