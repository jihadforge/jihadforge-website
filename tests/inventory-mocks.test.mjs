import StripeSdk from "stripe";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as crypto from "node:crypto";
import * as net from "node:net";

// These tests exercise application boundaries using fixture implementations,
// rather than attempting to model PostgreSQL locks or provider guarantees.
function load(file, imports = {}, env = {}) {
  const fixtureModule = { exports: {} };
  const source = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(source, {
    module: fixtureModule, exports: fixtureModule.exports, Response, URL,
    process: { env },
    require: (id) => {
      assert.ok(Object.hasOwn(imports, id), id);
      return imports[id];
    },
    console: { log() {}, error() {}, warn() {} },
  });
  return fixtureModule.exports;
}

const catalog = load("lib/storefront-product.ts");
const payments = load("lib/payment-status.ts");
const lines = load("lib/reserved-items.ts", { "@/lib/storefront-product": catalog });

test("permanent product deletion requires admin, sends the exact name, and redirects only on success", async () => {
  let authorized = false;
  let outcome = "order";
  const calls = [];
  const productId = "9484d130-8e66-4a01-a10a-b09cb7c5bf58";
  const reasons = load("app/admin/products/[slug]/product-deletion-reason.ts");
  const { permanentlyDeleteProduct } = load("app/admin/products/[slug]/product-deletion-actions.ts", {
    "next/cache": { revalidatePath: path => calls.push(path) },
    "next/navigation": { redirect: path => { throw new Error(path); } },
    "@/lib/admin-auth": { requireAdmin: async () => { if (!authorized) throw new Error("Unauthorized."); } },
    "@/lib/admin-store": { uuidPattern: /^[0-9a-f-]{36}$/, adminStore: () => ({
      rpc: async (name, args) => {
        assert.equal(name, "delete_store_product");
        assert.equal(args.p_product, productId);
        assert.equal(args.p_confirmation, "Fixture Shorts");
        calls.push(name);
        return { data: outcome };
      },
    }) },
    "./product-deletion-reason": reasons,
  });
  const form = new FormData();
  form.set("productId", productId);
  await assert.rejects(permanentlyDeleteProduct("", form), /Unauthorized/);
  authorized = true;
  assert.match(await permanentlyDeleteProduct("", form), /Type the product name/);
  assert.deepEqual(calls, []);
  form.set("confirmation", "Fixture Shorts");
  assert.match(await permanentlyDeleteProduct("", form), /order history/);
  assert.deepEqual(calls, ["delete_store_product"]);
  outcome = "deleted:fixture-shorts";
  await assert.rejects(permanentlyDeleteProduct("", form), /\/admin\/products\?deleted=1/);
  assert.ok(calls.includes("/product/fixture-shorts"));
  assert.ok(calls.includes("/sitemap.xml"));
});

test("New York report dates and CSV cells preserve business boundaries and spreadsheet safety", () => {
  const report = load("lib/order-report.ts");
  const filter = report.orderFilters({ range: "week" }, new Date("2026-11-02T03:30:00Z"));
  assert.equal(filter.start, "2026-10-26");
  assert.equal(filter.end, "2026-11-01");
  assert.equal(report.orderFilters({ range: "custom", start: "2026-02-30", end: "2026-03-03" }).invalid, true);
  assert.equal(report.csvCell(" =1+1"), "\"' =1+1\"");
  assert.equal(report.csvCell('a,"b"'), '"a,""b"""');
  assert.equal(report.csvCell(-12), '"-12"');
  const legacy = { subtotal_amount: 3499, discount_amount: 0, shipping_amount: 599, tax_amount: 100, total_amount: 3698 };
  assert.equal(report.orderAmounts(legacy).discount, 500);
  assert.equal(report.orderAmounts(legacy).merchandise, 2999);
  assert.equal(report.orderAmounts({ ...legacy, total_amount: null }).discount, null);
  assert.equal(report.orderAmounts({ ...legacy, discount_amount: 600 }).discount, null);
});

test("merchant notices retain their provider key after a failed mark and skip nonlive sessions", async () => {
  const accepted = new Set();
  const keys = [];
  let marked = false;
  let failMark = true;
  const environment = { VERCEL_ENV: "production", MERCHANT_ORDER_EMAIL: "owner@example.invalid" };
  const imports = {
    "server-only": {}, "@/lib/payment-status": payments,
    "@/lib/order-email": { sendOrderEmail: async (message, key) => {
      assert.equal(message.to, "owner@example.invalid");
      assert.match(message.text, /\/admin\/orders\/42/);
      keys.push(key);
      accepted.add(key);
      return { data: { id: "fixture" } };
    } },
  };
  const merchant = load("lib/merchant-order-notice.ts", imports, environment);
  const db = { from: () => ({
    select() { return this; }, eq() { return this; }, in() { return this; },
    is() {
      if (this.writing) {
        if (failMark) return Promise.resolve({ error: "simulated write failure" });
        marked = true;
        return Promise.resolve({});
      }
      return this;
    },
    gt() { return this; }, update() { this.writing = true; return this; },
    async maybeSingle() { return { data: marked ? null : { id: 42, items: [], total_amount: 0, merchant_notice_recipient: "owner@example.invalid" } }; },
  }) };
  const session = { livemode: true, id: "cs_live_fixture", metadata: { store: "JihadForge" } };
  assert.equal(merchant.merchantNoticeFields(session).merchant_notice_recipient, "owner@example.invalid");
  assert.equal(merchant.merchantNoticeFields({ ...session, livemode: false }).merchant_notice_recipient, undefined);
  assert.equal(load("lib/merchant-order-notice.ts", imports, { ...environment, JIHADFORGE_STAGING: "1" }).merchantNoticeFields(session).merchant_notice_recipient, undefined);
  assert.equal(await merchant.notifyMerchant(db, "cs_test_fixture"), "skipped");
  assert.equal(await merchant.notifyMerchant(db, session.id), "failed");
  failMark = false;
  assert.equal(await merchant.notifyMerchant(db, session.id), "sent");
  assert.equal(await merchant.notifyMerchant(db, session.id), "skipped");
  assert.equal(keys.length, 2);
  assert.equal(accepted.size, 1);
});

test("denied admin operations stop before accessing stock, catalog, notes or order exports", async () => {
  const denied = { requireAdmin: async () => { throw new Error("Unauthorized."); } };
  const database = { adminStore: () => assert.fail("Unexpected privileged data access") };
  const actionImports = {
    "@/lib/admin-auth": denied, "@/lib/admin-store": database, "@/lib/storefront-product": catalog,
    "next/cache": {}, "next/navigation": {},
  };
  const form = new FormData();
  const inventory = load("app/admin/inventory/actions.ts", actionImports);
  const catalogActions = load("app/admin/products/[slug]/catalog-actions.ts", actionImports);
  const notes = load("app/admin/orders/[id]/add-note.ts", actionImports);
  await assert.rejects(inventory.saveInventoryBatch("", form), /Unauthorized/);
  await assert.rejects(catalogActions.createVariantMatrix("", form), /Unauthorized/);
  await assert.rejects(catalogActions.duplicateProduct(form), /Unauthorized/);
  await assert.rejects(notes.addNote("", form), /Unauthorized/);
  const { GET } = load("app/admin/orders/export/route.ts", {
    "@/lib/admin-auth": denied, "@/lib/order-report": {},
    "@/lib/admin-orders": { searchOrders: () => assert.fail("Unexpected order query") },
  });
  assert.equal((await GET({ url: "https://example.invalid/admin/orders/export" })).status, 403);
});

test("duplicate stable IDs and normalized aliases are rejected before deduction", () => {
  const first = { variantId: "one", productId: "p", size: "M", color: "Grey", quantity: 1 };
  assert.equal(lines.validOrderLines([first], true), true);
  assert.equal(lines.validOrderLines([first, { ...first, variantId: "two", size: " m ", color: "GRAY" }], true), false);
  assert.equal(lines.validOrderLines([first, { ...first, color: "Red" }], true), false);
  assert.equal(lines.validOrderLines([{ ...first, quantity: 1.5 }], true), false);
  assert.equal(lines.validOrderLines([{ ...first, variantId: null }], true), false);
  assert.equal(lines.validOrderLines([{ ...first, variantId: null }], false), true);
});

test("admin inventory uses one RPC and surfaces concurrent conflicts without revalidation", async () => {
  const events = [];
  let saved = false;
  const actions = load("app/admin/products/[slug]/inventory-actions.ts", {
    "next/cache": { revalidatePath: (path) => events.push(path) },
    "@/lib/admin-auth": { requireAdmin: async () => { events.push("authorized"); return { id: "actor" }; } },
    "@supabase/supabase-js": { createClient: () => ({
      rpc: async (name, args) => {
        events.push(name);
        assert.equal(name, "save_store_inventory");
        assert.equal(args.p_actor, "actor");
        assert.equal(args.p_rows[0].variant, "one");
        assert.equal(args.p_rows[0].expected, 3);
        if (saved) return { data: null, error: { message: "stale" } };
        saved = true;
        return { data: "shorts", error: null };
      },
    }) },
  });
  const input = new FormData();
  for (const [key, value] of Object.entries({ productId: "p", variantId: "one", originalQuantity: "3", quantity: "2", reason: "Stocktake" })) input.set(key, value);
  const results = await Promise.allSettled([actions.updateVariantStock(input), actions.updateVariantStock(input)]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(events.filter((event) => event === "/product/[slug]").length, 1);
});

test("variant deletion requires an admin, validates IDs, and refreshes only after success", async () => {
  const events = [];
  let authorized = false;
  let result = "order";
  const product = "9484d130-8e66-4a01-a10a-b09cb7c5bf58";
  const variant = "f34d2f36-9100-4c88-af25-1e07f5a0a610";
  const actions = load("app/admin/products/[slug]/inventory-actions.ts", {
    "next/cache": { revalidatePath: (path) => events.push(path) },
    "@/lib/admin-auth": { requireAdmin: async () => {
      if (!authorized) throw new Error("Unauthorized.");
    } },
    "@supabase/supabase-js": { createClient: () => ({
      rpc: async (name, params) => {
        events.push(name);
        assert.equal(params.p_product, product);
        assert.equal(params.p_variant, variant);
        return { data: result };
      },
    }) },
  });
  const input = new FormData();
  input.set("productId", product);
  await assert.rejects(actions.deleteVariant("", input), /Unauthorized/);
  authorized = true;
  assert.match(await actions.deleteVariant("", input), /Invalid variant/);
  assert.deepEqual(events, []);
  input.set("variantId", variant);
  assert.match(await actions.deleteVariant("", input), /order history/);
  assert.deepEqual(events, ["delete_store_variant"]);
  result = "deleted:shorts";
  assert.equal(await actions.deleteVariant("", input), "");
  assert.ok(events.includes("/product/shorts"));
});

test("settled zero-total order matches snapshot and an already deducted replay skips RPCs", async () => {
  const calls = [];
  let deducted = false;
  let matches = false;
  const session = { id: "cs_test_fixture", status: "complete", mode: "payment", amount_total: 0,
    payment_status: "paid", payment_intent: null, metadata: { reservationId: "r", reservationSnapshot: "v1" } };
  class Stripe {
    checkout = { sessions: {
      retrieve: async () => session,
      listLineItems: async () => ({ has_more: false, data: [{
        quantity: 2, price: { product: { metadata: { variantId: "one", productId: "p", size: "M", color: "Grey" } } },
      }] }),
    } };
  }
  const db = {
    from: () => ({
      select() { return this; }, eq() { return this; },
      maybeSingle: async () => ({ data: deducted ? { inventory_deducted: true, payment_status: session.payment_status } : null }),
      upsert: async (order) => {
        assert.equal(order.payment_status, "no_payment_required");
        calls.push("order");
        return {};
      },
    }),
    rpc: async (name, args) => {
      calls.push(name);
      if (name === "verify_store_reservation_items") {
        assert.equal(args.p_items[0].quantity, 2);
        return { data: matches };
      }
      if (name === "deduct_store_order_logged") deducted = true;
      return {};
    },
  };
  const { processCheckoutSession } = load("lib/stripe-order-handler.ts", {
    stripe: Stripe, "@supabase/supabase-js": { createClient: () => db },
    "@/lib/stripe-config": { getStripeKey: () => "fixture" }, "@/lib/payment-status": payments,
    "@/lib/reserved-items": lines, "@/lib/order-confirmation": { sendOrderConfirmation: async () => calls.push("email") },
    "@/lib/merchant-order-notice": { merchantNoticeFields: () => ({}), notifyMerchant: async () => "failed" },
  });
  assert.equal((await processCheckoutSession(session.id)).status, 500);
  assert.deepEqual(calls, ["verify_store_reservation_items"]);
  matches = true;
  assert.equal((await processCheckoutSession(session.id)).status, 200);
  assert.equal((await processCheckoutSession(session.id)).status, 200);
  assert.equal(calls.filter((name) => name === "deduct_store_order_logged").length, 1);
  assert.equal(calls.filter((name) => name === "order").length, 1);
  assert.equal(payments.isCompletedCheckout({ ...session, payment_status: "unpaid" }), false);
  assert.equal(payments.isNoPaymentRequiredCheckout(session), true);
  assert.equal(payments.isNoPaymentRequiredCheckout({ ...session, payment_status: "no_payment_required" }), true);
  assert.equal(payments.isNoPaymentRequiredCheckout({ ...session, amount_total: 1 }), false);
  assert.equal(payments.isNoPaymentRequiredCheckout({ ...session, payment_intent: "pi_fixture" }), false);
  assert.equal(payments.isNoPaymentRequiredCheckout({ ...session, payment_status: "unpaid" }), false);
});

test("checkout deduplicates attempts, rejects inactive cart variants, and stops on failed reservation start", async () => {
  let claimed = false;
  let failStart = true;
  let active = true;
  let checkoutParams;
  const calls = [];
  class Stripe {
    checkout = { sessions: { create: async (params) => {
      assert.equal(failStart, false);
      checkoutParams = params;
      return { id: "cs_test_fixture", url: "https://stripe.example.test" };
    } } };
  }
  const { POST } = load("app/api/checkout/route.ts", {
    "node:crypto": crypto, "node:net": net, stripe: Stripe,
    "next/server": { NextResponse: Response },
    "@/lib/storefront-product": catalog, "@/lib/reserved-items": lines,
    "@/lib/stripe-config": { getStripeKey: () => "fixture", getCheckoutOrigin: () => "http://localhost" },
    "@supabase/supabase-js": { createClient: () => ({
      from: () => ({
        select() { return this; }, in() { return this; },
        eq: async () => ({ data: [{ slug: "p", name: "Fixture", currency: "usd", price_amount: 2500,
          product_variants: [{ id: "one", size: "M", color: "Grey", active }] }] }),
      }),
      rpc: async (name) => {
        calls.push(name);
        if (name === "begin_store_checkout") {
          const state = claimed ? "pending" : "claimed";
          claimed = true;
          return { data: { state } };
        }
        if (name === "reserve_store_checkout") return { data: "r" };
        if (name === "start_store_reservation") {
          return failStart ? { error: { code: "fixture" } } : { data: true };
        }
        if (name === "finish_store_checkout") return { data: true };
        return {};
      },
    }) },
  }, { NEXT_PUBLIC_SUPABASE_URL: "fixture", SUPABASE_SECRET_KEY: "fixture", CRON_SECRET: "fixture" });
  const request = () => ({
    text: async () => JSON.stringify({
      attemptId: "6bb91344-08ee-43da-a362-3d47ec0a6658",
      items: [{ productId: "p", size: "M", color: "Grey", quantity: 1 }],
    }),
  });
  const results = await Promise.all([POST(request()), POST(request())]);
  assert.deepEqual(results.map((result) => result.status).sort(), [409, 503]);
  assert.equal(calls.filter((name) => name === "reserve_store_checkout").length, 1);
  assert.ok(calls.includes("cancel_unattached_reservation"));
  assert.equal(calls.filter((name) => name === "start_store_reservation").length, 1);
  assert.equal(checkoutParams, undefined);

  claimed = false;
  active = false;
  assert.equal((await POST(request())).status, 409);
  assert.equal(calls.filter((name) => name === "reserve_store_checkout").length, 1);
  assert.equal(checkoutParams, undefined);

  claimed = false;
  active = true;
  failStart = false;
  assert.equal((await POST(request())).status, 200);
  assert.equal(checkoutParams.automatic_tax.enabled, true);
  assert.equal(checkoutParams.line_items[0].price_data.product_data.tax_code, "txcd_30011000");
  assert.equal(checkoutParams.line_items[0].price_data.tax_behavior, "exclusive");
  assert.equal(checkoutParams.shipping_options[0].shipping_rate_data.tax_code, "txcd_92010001");
  assert.equal(checkoutParams.shipping_options[0].shipping_rate_data.tax_behavior, "exclusive");
  assert.equal(checkoutParams.shipping_options[0].shipping_rate_data.fixed_amount.amount, 599);
  assert.equal(checkoutParams.shipping_address_collection.allowed_countries.join(","), "US");
});

test("recovery calls the atomic sweep and reports failures", async () => {
  const calls = [];
  const done = async () => ({ recovered: 0, failures: 0 });
  const { GET } = load("app/api/inventory-recovery/route.ts", {
    stripe: class {},
    "next/server": { NextResponse: Response },
    "@/lib/stripe-config": { getStripeKey: () => "fixture" },
    "@/lib/payment-status": payments,
    "@/lib/shipping-confirmation": { recoverShippingConfirmations: done },
    "@/lib/order-confirmation": { recoverOrderConfirmations: done },
    "@/lib/merchant-order-notice": { recoverMerchantNotices: done },
    "@/lib/stripe-order-handler": { processCheckoutSession: async () => assert.fail("Unexpected Stripe order") },
    "@supabase/supabase-js": { createClient: () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        if (name === "get_pending_checkout_recovery") return { data: [] };
        if (name === "recover_unstarted_store_reservations") return { data: 1 };
        return {};
      },
    }) },
  }, { CRON_SECRET: "fixture" });
  const result = await GET(new Request("http://localhost", { headers: { authorization: "Bearer fixture" } }));
  assert.equal(result.status, 200);
  assert.equal((await result.json()).abandonedReleased, 1);
  assert.deepEqual(calls.map(([name]) => name), ["get_pending_checkout_recovery", "recover_unstarted_store_reservations"]);
});

test("variant edits preserve identity even if the form submits replacement labels", async () => {
  const actions = load("app/admin/products/[slug]/inventory-actions.ts", {
    "next/cache": { revalidatePath() {} },
    "@/lib/admin-auth": { requireAdmin: async () => {} },
    "@supabase/supabase-js": { createClient: () => ({
      rpc: async (name, args) => {
        assert.equal(name, "mutate_store_variant");
        assert.equal(args.p_action, "edit");
        assert.equal(args.p_variant, "one");
        assert.equal(args.p_fields.size, null);
        assert.equal(args.p_fields.color, null);
        assert.equal(args.p_fields.previousActive, true);
        assert.equal(args.p_fields.active, false);
        return { data: "shorts" };
      },
    }) },
  });
  const input = new FormData();
  for (const [key, value] of Object.entries({ productId: "p", variantId: "one", previousActive: "true", size: "XL", color: "Red" })) input.set(key, value);
  await actions.editVariant(input);
});

test("signed Stripe test webhook verifies the raw body and rejects a live-mode event", async () => {
  const sdk = new StripeSdk("sk_test_fixture");
  const secret = "whsec_fixture";
  let processed = 0;
  const { POST } = load("app/api/webhooks/stripe/route.ts", {
    stripe: class { webhooks = sdk.webhooks; },
    "@supabase/supabase-js": { createClient: () => ({}) },
    "@/lib/stripe-config": { getStripeKey: () => "sk_test_fixture" },
    "@/lib/stripe-order-handler": {
      processCheckoutSession: async () => { processed++; return new Response("ok"); },
    },
  }, { STRIPE_WEBHOOK_SECRET: secret });
  const signed = (livemode, modified = false) => {
    const payload = JSON.stringify({ type: "checkout.session.completed", livemode, data: { object: { id: "cs_test_fixture" } } });
    const signature = sdk.webhooks.generateTestHeaderString({ payload, secret });
    return new Request("http://localhost", {
      method: "POST", headers: { "stripe-signature": signature }, body: modified ? payload + " " : payload,
    });
  };
  assert.equal((await POST(signed(false, true))).status, 400);
  assert.equal((await POST(signed(true))).status, 400);
  assert.equal((await POST(signed(false))).status, 200);
  assert.equal(processed, 1);
});

test("staging sends mail only to the local sink and reuses the same ID", async () => {
  const files = new Map();
  let providerInitialized = false;
  const { sendOrderEmail } = load("lib/order-email.ts", {
    "server-only": {},
    "node:crypto": crypto,
    "node:path": { isAbsolute: () => true, join: (dir, path) => dir + "/" + path },
    "node:fs/promises": {
      mkdir: async () => {},
      readFile: async (path) => files.get(path),
      writeFile: async (path, data) => {
        if (files.has(path)) throw Object.assign(new Error("Exists"), { code: "EEXIST" });
        files.set(path, data);
      },
    },
    resend: { Resend: class { constructor() { providerInitialized = true; } } },
  }, { JIHADFORGE_STAGING: "1", JIHADFORGE_STAGING_EMAIL_DIR: "/test-mail" });
  const payload = { to: ["buyer@example.test"], subject: "Fixture", text: "Synthetic order" };
  const first = await sendOrderEmail(payload, "fixture-order");
  const replay = await sendOrderEmail(payload, "fixture-order");
  assert.equal(first.data.id, replay.data.id);
  assert.equal(files.size, 1);
  assert.equal(providerInitialized, false);
  await assert.rejects(sendOrderEmail({ ...payload, text: "Changed" }, "fixture-order"), /idempotency conflict/);
});

test("Stripe payments reject staging keys in production and live keys in staging", () => {
  const env = { JIHADFORGE_STAGING: "1", VERCEL_ENV: "production", VERCEL: "1", NODE_ENV: "production", STRIPE_SECRET_KEY: "sk_live_fixture" };
  const { getStripeKey } = load("lib/stripe-config.ts", { "server-only": {} }, env);
  assert.equal(getStripeKey(), undefined);
  env.STRIPE_SECRET_KEY = "sk_test_fixture";
  assert.equal(getStripeKey(), undefined);
  env.VERCEL_ENV = "preview";
  assert.equal(getStripeKey(), "sk_test_fixture");
});

test("production configuration binds both Supabase keys and rejects test settings", () => {
  const { assertProductionConfiguration } = load("lib/production-config.ts", { "node:crypto": crypto });
  const hash = (key) => crypto.createHash("sha256").update(key).digest("hex");
  const env = {
    VERCEL: "1", VERCEL_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: "https://mnzuqaysnusoervzzqoo.supabase.co",
    STRIPE_SECRET_KEY: "sk_live_fixture",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_fixture",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "public-production-fixture",
    SUPABASE_SECRET_KEY: "secret-production-fixture",
    SUPABASE_PRODUCTION_PUBLISHABLE_KEY_SHA256: hash("public-production-fixture"),
    SUPABASE_PRODUCTION_SECRET_KEY_SHA256: hash("secret-production-fixture"),
  };
  assert.doesNotThrow(() => assertProductionConfiguration(env));

  for (const [name, value] of Object.entries({
    STRIPE_SECRET_KEY: "sk_test_fixture",
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_fixture",
    NEXT_PUBLIC_SUPABASE_URL: "https://lzauuvbqnizmsajkqnyi.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "public-staging-fixture",
    SUPABASE_SECRET_KEY: "secret-staging-fixture",
    SUPABASE_PRODUCTION_PUBLISHABLE_KEY_SHA256: "",
    SUPABASE_PRODUCTION_SECRET_KEY_SHA256: "malformed",
    JIHADFORGE_STAGING: "1",
    JIHADFORGE_STAGING_EMAIL_DIR: "/staging-mail",
    VERCEL_ENV: "",
  })) {
    assert.throws(() => assertProductionConfiguration({ ...env, [name]: value }),
      /Production configuration|Vercel configuration/, name);
  }
});

test("local staging and Vercel preview allow isolated Supabase and Stripe test mode", () => {
  const { assertProductionConfiguration } = load("lib/production-config.ts", { "node:crypto": crypto });
  const staging = {
    JIHADFORGE_STAGING: "1", STRIPE_SECRET_KEY: "sk_test_fixture",
    NEXT_PUBLIC_SUPABASE_URL: "https://lzauuvbqnizmsajkqnyi.supabase.co",
  };
  assert.doesNotThrow(() => assertProductionConfiguration(staging));
  assert.doesNotThrow(() => assertProductionConfiguration({ ...staging, VERCEL: "1", VERCEL_ENV: "preview" }));
  assert.throws(() => assertProductionConfiguration({
    ...staging, NEXT_PUBLIC_SUPABASE_URL: "https://mnzuqaysnusoervzzqoo.supabase.co/",
  }), /cannot use the production Supabase project/);
});
