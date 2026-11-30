# JihadForge feature inventory

## Scope and release status

This is a read-only audit of the Next.js workspace, including the working tree, routes, components, server actions, Supabase SQL, deployment configuration, scripts, tests, and release records. Production observations come from the latest available release evidence. Hosted variant results come from the owner’s reported staging run. This audit did not repeat tests or refresh live provider state.

The production release record identifies **874d13c** as the promoted Vercel revision, and the last live GitHub check found that revision on main. A later authenticated Vercel revision refresh was unavailable. The last checkout check found all seven hostnames protected. The working tree adds variant deletion, distinct status controls, and responsive admin navigation. Those changes remain undeployed.

**Hosted staging variant acceptance passed.** The isolated project `lzauuvbqnizmsajkqnyi` applied the deletion RPC migration. Anonymous and authenticated roles were denied execution and the service role retained it. Legacy and stable-ID order protection passed, all seven independent-connection concurrency cases passed, reservation history survived, and the synthetic fixtures were removed. This closes the staging verification gate for the feature. A separate approval is required to apply the migration and release the app.

### Classification

**Fully implemented** means the scoped capability has a complete application or documented operational path. **Partially implemented** means the capability exists with a material limitation. **Configured but unverified** means configuration or code exists and the stated live outcome lacks evidence. **Missing** means the scoped workflow is absent. The release evidence column distinguishes Production, staging, local work, and external operations.

## Consolidated admin improvements in the working tree

The tables below describe the recorded production release unless a row says otherwise. This addendum describes the 19 local changes, which require the [admin operations migration](supabase/20261129-admin-operations.sql). None are deployed. The earlier hosted variant deletion results remain valid for that feature only.

| # | Capability | Local implementation and validation |
|---|---|---|
| 1 | Bulk stock editing | Fully implemented in `app/admin/inventory`. PostgreSQL fixture and independent-connection checks verified atomic batches and stale writes. |
| 2 | Low-stock indicators | Fully implemented in the inventory workspace and dashboard. Default is 1–5 available units. `LOW_STOCK_THRESHOLD` accepts 0–999. |
| 3 | On hand, held and available | Fully implemented through the existing authoritative pending hold function. SQL fixtures confirmed the expected quantities. |
| 4 | Inventory audit history | Fully implemented through a database trigger and transaction-local context. Native tests verified committed entries, service-role immutability and rollback. Holds do not produce stock adjustment entries. |
| 5 | Merchant order email | Fully implemented locally. Production-only recipient configuration is required to opt in. Mock tests cover retries, provider deduplication, and failure isolation. Genuine delivery remains unverified. |
| 6 | Order and tracking search | Fully implemented through authorized order search with existing name/email/status options. SQL fixtures cover tracking and order number. |
| 7 | Internal notes | Fully implemented with author, timestamp and append-only grants. SQL fixtures verified stored notes and permissions. |
| 8 | Copy shipping details | Fully implemented on authorized order pages. Browser support depends on clipboard permissions. |
| 9 | Packing slips | Fully implemented as an authorized private Letter-size browser print view. No prices, email addresses, payment data or notes are printed. |
| 10 | CSV export | Fully implemented through an authorized route with dates, filters, currency and no customer contact data. Unit tests cover spreadsheet escaping. |
| 11 | Duplicate product | Fully implemented as a draft-only operation. Native fixtures verified zero stock, cleared SKUs, shared gallery references and no carried-over audit history. |
| 12 | Image ordering | Fully implemented with earlier/later buttons. Native fixture checks cover retained featured and color-main flags. |
| 13 | Variant matrix | Fully implemented with preview and optional SKU prefix. Native fixtures verify atomic rejection of normalized duplicates. |
| 14 | Image alt text | Fully implemented using existing database fields and product-image fallbacks. |
| 15 | Draft preview | Fully implemented as a dynamic, no-index admin route with the storefront presentation and purchasing disabled. Product asset URLs use the existing public bucket. |
| 16 | Historical test order exclusion | Fully implemented in business reporting views and the standard export. SQL fixtures covered test sessions and genuine zero-total sessions. Unclassified historical IDs require owner verification. |
| 17 | New York date ranges | Fully implemented for Dashboard, Analytics, Orders and CSV. Tested calendar dates across a daylight-saving boundary. |
| 18 | Itemized financial metrics | Fully implemented in the shared report. Tested legacy discount reconstruction and incomplete fields. No refund, fee or profit reconciliation. |
| 19 | Inventory and shipment summary | Fully implemented on the dashboard, using authoritative stock and existing payment, inventory and fulfillment state. |

See the [owner admin guide](JIHADFORGE-ADMIN-GUIDE.md) and [release sequence](supabase/admin-operations-release.md) for configuration, limitations and remaining hosted checks.

Local validation covered 15 mocked regressions, ESLint, TypeScript, an optimized build with loopback fixtures, and Chromium at 390 px and 1440 px. The browser checks covered an admin-only draft preview, public draft 404, bulk inventory save, matrix preview, packing slip and a private CSV export. Native PostgreSQL checks used the isolated schema export and synthetic rows, including an observed advisory-lock wait between independent inventory writers. The consolidated features still need hosted acceptance. The earlier hosted variant deletion results do not cover the new migration.

Hosted staging validation is complete. The owner reported PASS for the migration, database permissions and safeguards, independent inventory connections, authorization boundaries, six authorized admin actions, variant deletion compatibility, and Auth and SQL cleanup. Order search, CSV filtering, shipping controls, and packing-slip assertions completed before Analytics exposed a missing projection column. The corrected query and hosted follow-up passed browser-rendered financial totals, genuine order count, date filtering, merchant retry and deduplication, failure isolation, and zero-total replay protection. The local mail sink stayed empty and zero analytics fixture orders remained. The consolidated release, variant management, and mobile admin changes are undeployed. See the [release runbook](supabase/admin-operations-release.md#hosted-evidence).

## Storefront and catalog

| Feature | Classification | Release evidence and limits |
|---|---|---|
| Homepage, hero, mission, brand sections, shop and footer | Fully implemented | Production. Active Supabase products drive the shop cards. Cards link to the entire product detail route and have hover styling. |
| Dynamic product detail pages | Fully implemented | Production. Active products get `/product/[slug]` with live name, description, price, images and variants. Hidden products return 404. A separate public `/products` listing route is absent. |
| Product gallery and item selection | Fully implemented | Production. Color-linked imagery, default images, thumbnails, full-screen navigation, size and color controls, stock-aware selection and cart addition. Awrah Forge Shorts retain product-specific content and imagery. |
| Publication controls | Fully implemented | Production. Draft, active and archived states govern storefront, sitemap and checkout. Latest recorded baseline was one active product, one draft upcoming shirt, one archived test product. |
| Branded recovery pages and navigation | Fully implemented | Production. Branded 404, sign-in, cart, checkout, success and cancel routes. Desktop and mobile browsing were previously checked. |
| Product discovery tools | Missing | No storefront search, collection taxonomy, filtering, sorting, comparison, wishlist, reviews or related-product workflow. The homepage shop serves the current small catalog. |
| Product content flexibility | Partially implemented | Production. Editable name, description, price and status. Creation establishes the slug. No slug editing/redirects, scheduled publication, dedicated preview of a draft, per-product structured specifications, or independent sale/compare-at pricing controls. |
| Customer accounts and self-service | Missing | Guest checkout. No customer account area, cross-device cart, order history, public order lookup, self-service cancellation or returns portal. |

Sources include `app/page.tsx`, `app/product/[slug]`, `app/components/Navbar.tsx`, `app/not-found.tsx`, `lib/products-db.ts`, and `lib/storefront-product.ts`. Older catalog files coexist with the active Supabase-backed path. They do not define the current production catalog.

## Admin catalog and inventory

| Feature | Classification | Release evidence and limits |
|---|---|---|
| Product list, create and edit | Fully implemented | Production. Catalog lists status, USD prices, variant counts and on-hand totals. Products can be archived while retaining their records. |
| Product hard deletion | Missing | No supported admin action. Archival is the existing lifecycle operation. |
| Gallery administration | Fully implemented | Production. Signed direct uploads target the 10 MiB JPEG/PNG/WebP bucket. The owner can set featured and color-main images, update color assignment, and remove images. Database operations maintain gallery invariants. Storage cleanup is a separate operation with failure handling. |
| Gallery workflow enhancements | Missing | No drag-to-reorder, bulk upload, orphan-file reconciliation dashboard, or dedicated admin alt-text editing workflow. |
| Variant creation, SKU and active state | Fully implemented | Production. Admin enters size, color, SKU and stock, then can edit SKU and active state. Size and color remain stable for history. The replacement workflow is add a variant and deactivate the old one after pending holds clear. |
| Discrete Activate and Deactivate buttons | Fully implemented | Local, undeployed. Production retains its existing active-state form. The new responsive controls were reviewed locally and use the same transactional mutation path verified through hosted staging. |
| Permanent variant deletion | Fully implemented | Local UI and hosted staging RPC verified, undeployed. The confirmation shows product, size and color. Requires zero inventory and no order or reservation references. Stable ID and legacy normalized labels are checked under the checkout inventory lock. History or stock calls for deactivation. |
| Per-variant stock adjustments and stale-edit protection | Fully implemented | Production. Nonnegative inventory, unique SKU, normalized variant validation and expected-stock comparison. Stock cannot be set below pending reservations. |
| Reservations and one-time deduction | Fully implemented | Production design, staging concurrency and prior SQL tests, and live unpaid release evidence. Pending holds reduce availability. Fixed IDs and quantities are snapshotted, compared against order items and deducted atomically once. Active-state checks stop stale carts, and pending reservations block deactivation. |
| Admin inventory reconciliation | Partially implemented | Stock can be entered one variant at a time. Last recorded public baseline was 95 units across 16 active shorts variants with zero pending reservations. No dashboard showing on-hand, held and available side by side, adjustment reasons/history, stocktake grid, threshold alerts or inventory export. |
| Catalog batch tools | Missing | No bulk stock adjustment, matrix creation, catalog import/export, product duplication, bulk publish/archive, or admin catalog pagination/filtering. |

Sources include `app/admin/products`, `app/api/inventory`, `lib/image-upload.ts`, [base inventory and checkout SQL](supabase/proposed-store-changes.sql), and [variant deletion SQL](supabase/delete-store-variant.sql).

## Cart, checkout, payments and tax

| Feature | Classification | Release evidence and limits |
|---|---|---|
| Persistent guest cart | Fully implemented | Production. Browser storage, product/variant quantities, remove and clear, cart count, and fresh availability and price checks before checkout. |
| Hosted Checkout and server-authoritative pricing | Fully implemented | Production code, sandbox paid acceptance and a live unpaid Checkout session. Supabase prices, active products and variants, and quantities are validated on the server. Stripe handles card entry. Public checkout is intentionally paused. |
| Checkout integrity and abuse controls | Fully implemented | Production. Bounded input, normalized variant validation, signed HMAC attempt/bucket keys, rate limiting, duplicate-attempt handling, and Stripe session idempotency. Reservation lifecycle is tracked around Stripe creation. |
| Discounts and totals | Fully implemented | Production integration, sandbox verified. Stripe promotion codes, line discounts, and separate subtotal, discount, shipping, tax and total in order records and confirmations. Promotion creation and expiration are external Stripe operations. No in-app promo manager. |
| Paid and zero-total order fulfillment | Fully implemented | Production implementation, signed sandbox cases passed. Settled payments and verified no-payment-required sessions can fulfill. Unpaid sessions cannot fulfill. A genuine paid production completion remains unverified. |
| Payment verification and webhooks | Fully implemented | Production. Raw-body signature and mode checks, Stripe session retrieval, unique session order identity and replay-safe deduction. Checkout verifies outcomes and clears the cart after success. The live destination accepted the genuine expiration event. |
| U.S. shipping charge | Fully implemented | Production, previously verified on live unpaid Checkout. USD, U.S. destinations and one standard rate at $5.99. No international, pickup, tiered or free-shipping-rate configuration in the app. |
| Sales tax | Configured but unverified | Production Checkout enables tax-exclusive Stripe Tax with apparel and shipping codes. Last live read showed active Tax settings, a Brooklyn head office and one NY registration still scheduled for December 1, 2026 at midnight Eastern. Active registration, actual ship-from match and live tax outcome remain unverified. |
| Refunds, cancellations, returns and restocking | Partially implemented | Sandbox Stripe refund passed. Production operation is manual through Stripe, customer support and documented stock reconciliation. No refund or cancellation action, refund event handler, partial refund ledger, RMA, or automatic restock via refund events. |
| Additional commerce options | Missing | No subscriptions, gift cards, multi-currency, or alternative payment methods configured by the application. |

Sources include `app/CartProvider.tsx`, `app/useCartInventory.ts`, `app/cart`, `app/checkout`, `app/api/checkout`, `app/api/webhooks/stripe`, `lib/stripe-order-handler.ts`, `lib/payment-status.ts`, and [checkout acceptance](supabase/checkout-acceptance.md).

## Orders, fulfillment, email and analytics

| Feature | Classification | Release evidence and limits |
|---|---|---|
| Admin order list and detail | Fully implemented | Production. Search by customer name/email and filter fulfillment status. Detail targets one order and shows items, payment/fulfillment, price breakdown, customer details and shipping information. |
| Fulfillment status and tracking | Fully implemented | Production, staging action tests passed. Pending, shipped and delivered states. Shipped/delivered require settled payment and deducted stock. Carrier and tracking updates queue shipment atomically. Supported options are USPS, UPS, FedEx, DHL and Other. |
| Carrier service automation | Missing | No label purchase, packaging/weight rate quoting, tracking polling, carrier webhook, packing slips, or bulk shipment workflow. |
| Customer order confirmation | Fully implemented | Production path and sandbox/local sink verified. Resend uses a stable session-based idempotency key, guarded claim and recorded acceptance timestamp with bounded retries. Actual production acceptance and delivery await a genuine order. |
| Customer shipping confirmation | Fully implemented | Production path and staging sink verified. Uses saved carrier/tracking information, provider idempotency and bounded retries. Tracking corrections do not auto-send a second confirmation. Production delivery is unverified. |
| Email delivery monitoring and intervention | Partially implemented | Manual Resend status check and recovery logs. A recorded send timestamp indicates API acceptance. No provider message ID retained for direct correlation, delivery-event ingestion, bounce alert, or safe admin resend workflow. |
| Admin notifications | Missing | No dedicated merchant new-order, low-stock, payment/fulfillment failure or recovery deadline email. |
| Dashboard and analytics cards | Partially implemented | Production. Summary metrics, recent orders, and links into admin. Analytics totals all fetched orders and reports gross amounts, count, average, and status counts. No filters by period, test-order exclusion, net revenue/refund reconciliation, charts, analytics event instrumentation, or export. |
| Owner settings | Partially implemented | Production read-only store details and navigation shortcuts. Shipping, site settings, integrations, and admin access remain configured outside the page. |
| Order operations conveniences | Missing | No lookup by order number/session on list, pagination, CSV export, internal notes, order timeline, copy buttons, printable packing slip, or actionable checkout exception queue. |

Sources include `app/admin/page.tsx`, `app/admin/analytics`, `app/admin/settings`, `app/admin/orders`, `lib/orders-db.ts`, `lib/order-confirmation.ts`, `lib/shipping-confirmation.ts`, and `lib/order-email.ts`.

## Authentication, site security and recovery

| Feature | Classification | Release evidence and limits |
|---|---|---|
| Admin sign-in, sign-out and session refresh | Fully implemented | Production. Supabase Auth and cookie session refresh. Admin page layout restricts access by configured email. The owner previously signed into the live admin. |
| Action-level authorization | Fully implemented | Production actions independently verify authenticated user and admin authorization. Prior hosted staging direct-action tests passed. Deletion has its own guard and service-only RPC. |
| Staff roles, MFA enforcement and admin audit history | Missing | Single environment-configured admin identity. No in-app staff provisioning, permissions matrix, MFA enforcement, or persistent actor/change log. Supabase account configuration is external. |
| Database isolation and least privilege | Fully implemented | Production base and grant migrations verified. RLS on store tables, restricted function execution, removed excessive public table/sequence grants, and hardened postgres defaults. Managed `supabase_admin` defaults remain managed and unchanged. Public product images are intentionally public. |
| Test/production separation | Fully implemented | Production config pins Supabase project and key fingerprints and requires live Stripe. Staging uses a separate Supabase project, Stripe test mode and a local mailbox. Legacy test orders remain retained production history. |
| Checkout maintenance firewall and protection | Fully implemented | Last verification showed all seven hostnames blocked for checkout, with intended canonical admin and signed webhook access. No settings changed during this audit. |
| Abandoned and completed checkout recovery | Fully implemented | Signed expiry releases pending holds, and scheduled recovery examines expired sessions, backfills settled checkout processing and releases safe unattached holds. It preserves ambiguous started reservations for reconciliation. |
| Inventory recovery cron execution | Configured but unverified | Scheduled daily at 00:00 UTC with a cron secret. No scheduled live invocation was observed in available logs. Genuine live webhook release is separately verified. |
| Scheduled confirmation recovery | Fully implemented | Daily at 12:00 UTC with a cron secret. A scheduled production run returned HTTP 200. Both confirmation types use bounded retry logic. The inventory recovery route can also process retries. |
| Centralized security and operational alerts | Missing | No app-owned alerting, security event dashboard, persistent audit trail, or centralized cross-provider monitoring. |
| Dependency and browser security verification | Partially implemented | The repo pins Next.js, declares the image-processing dependency, and records previous audits and release checks. This review did not refresh advisory data. No application-configured CSP or security header policy was found. Any provider-level headers require separate verification. |

Sources include `proxy.ts`, `lib/admin-auth.ts`, `lib/supabase`, `instrumentation.ts`, `lib/production-config.ts`, `lib/stripe-config.ts`, `vercel.json`, both recovery routes, and [grant hardening SQL](supabase/harden-store-grants.sql).

## Integrations, experience, policies and operations

| Feature | Classification | Release evidence and limits |
|---|---|---|
| Third-party services | Fully implemented | Supabase Postgres/Auth/Storage, Stripe Checkout/Tax, Resend transactional mail, Klaviyo onsite script and Vercel hosting/cron. Staff inspect provider dashboards for settings and evidence outside the app. |
| Klaviyo marketing signup | Fully implemented | Both popup and embedded forms previously rendered on production and are connected to Email List. The welcome campaign is configured. |
| Klaviyo signup-to-welcome delivery | Configured but unverified | Live welcome series was inspected, but no real signup or delivered email was verified. No site-side purchase sync or abandoned-cart marketing automation was found. |
| Resend production identity and delivery | Configured but unverified | Sending domain and restricted key were previously verified in Resend. Exact deployed key identity and real production order delivery remain unverified. Confirm dashboard access for the first order. |
| Responsive storefront and accessibility foundations | Fully implemented | Prior desktop/mobile browsing checks. Responsive navigation, visible cart, accessible names, keyboard dismissal in interactive controls, gallery controls, and labeled forms. No comprehensive WCAG audit or assistive technology matrix is recorded. |
| Responsive admin experience | Partially implemented | Admin pages work, and improved mobile sidebar and variant controls passed local browser checks. Those local changes are undeployed. Wider admin tables and forms still warrant a mobile workflow review. |
| Search metadata and indexing | Fully implemented | Production titles, canonical URLs, Open Graph/Twitter previews, product metadata, dynamic sitemap and robots rules. Draft and archived products are excluded. Nonproduction indexing is disabled. |
| Structured data and search visibility monitoring | Missing | No Product/Offer JSON-LD, merchant feed or repository-managed search visibility reporting found. |
| Performance foundations | Partially implemented | Next image handling and fonts, optimized production image host, scoped storefront selects and per-request product reuse. Dynamic pages still depend on provider availability. Admin list/analytics fetch unbounded order data. No systematic performance budget or Core Web Vitals evidence. |
| Legal, shipping and support pages | Fully implemented | Production contact, FAQ, policy pages for privacy, terms, shipping, and returns/exchanges. Contact uses email links. Published policies include U.S. shipping and eligible 30-day returns. |
| Customer privacy operations | Partially implemented | Hosted payments, protected order data and a public privacy notice. No in-app retention/deletion/export workflow or cookie-consent controls found. Support mailbox delivery and legal policy adequacy were not tested in this code audit. |
| Deployments and maintenance procedure | Fully implemented | GitHub and Vercel release/runbook with protected unpromoted build, guarded sync, backups, migration preflight, cutover, and rollback. The last recorded live release is 874d13c. |
| Manual database and Storage backup and application database recovery | Fully implemented | Logical archive decoded and checksummed. Application-only restore verified functions and data. Storage files and paths were separately verified. Fresh release backups also passed checks. |
| Full managed disaster recovery | Partially implemented | Auth, Vault and other managed schemas and service identity restoration were outside the local test. Storage re-upload has not been drilled. Free-tier backups are manual, with no scheduled backups or point-in-time recovery recorded. |
| First genuine order monitoring | Partially implemented | A local read-only runbook correlates Stripe payment, Vercel logs, order and reservation state in Supabase, and Resend delivery. Manual operator access is required. No automation or complete first-order evidence yet. |

Sources include `app/components/AppShell.tsx`, `app/layout.tsx`, `app/robots.ts`, `app/sitemap.ts`, `next.config.ts`, public policy routes, [release notes](supabase/release-notes.md), [cutover guide](supabase/production-cutover.md), and [first-order runbook](supabase/first-order-monitoring.md).

## Prioritized recommendations

### Critical before launch

1. Recheck the existing New York registration for active status, privately confirm the actual dispatch origin matches the Stripe address, and verify the tax outcome with an authorized safe method. The audit contains no newer activation evidence.
2. Confirm the intended production revision and assigned domains from Vercel and confirm the checkout pause is still in effect before requesting explicit reopening approval. The variant management update can be a separate release. If included, approve its production migration and deploy the matching code only after the RPC is verified.
3. Assign a first-order operator with access to Stripe, Vercel, Supabase and Resend. Refresh the inventory baseline if stock changes and use the first genuine order to reconcile payment, tax, stock and provider delivery. Set a failure escalation path before reopening.

### Useful before launch

1. Confirm support mailbox access and make a one-page owner checklist for shipping, tracking, failed email, cancellation, return and partial refund reconciliation using existing admin and Stripe tools.
2. Check Vercel logs around the inventory recovery schedule. Record the result and the read-only procedure for investigating ambiguous holds if the cron has no recent evidence.
3. If releasing the staging-verified variant update, give the owner a short guide on when to deactivate, when to delete and why historical references block deletion.

### Recommended after launch

1. Add an inventory workspace with on-hand/held/available columns, SKU search, low-stock flags, stocktake entry and an adjustment history with actor and reason.
2. Add order-number and tracking search, exception filters, pagination, copy buttons, packing slips and a redacted export for daily operations.
3. Add a refund, cancellation and return workflow with provider-confirmed amounts and explicit inspected-return restocking. Record adjustments once with a persistent audit trail.
4. Add delivery status, provider message IDs, recovery deadlines and merchant alerts. Design an admin recovery action around provider evidence, idempotency and authorizations.
5. Add product duplication, a size/color variant matrix, draft preview, gallery reordering and alt-text editing. Consider a basic checklist before publication.
6. Exclude historical test orders from operating reports and separate net revenue, tax, shipping, refunds and discounts. Introduce server-side filtering and pagination as volume grows.
7. Automate private encrypted backups where practical, drill a full Supabase recovery, and schedule a lightweight mobile/admin accessibility and performance review.

### Optional future improvements

- Collections, discovery filters, structured product data, merchant feeds, reviews, wishlists, and selective customer-account features as the catalog grows.
- Carrier labels and live tracking, regional shipping rates or international sales after shipping, tax and policy decisions.
- Multi-admin roles, enforced MFA, richer security events, and expanded customer privacy self-service as staffing and order volume require.
- Marketing attribution, Klaviyo purchase events and lifecycle campaigns after consent and privacy requirements are settled.
