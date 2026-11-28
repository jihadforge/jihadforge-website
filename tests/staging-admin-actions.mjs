import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import flight from "next/dist/compiled/react-server-dom-turbopack/client.node.js";
import sharp from "sharp";

const [configPath, adminPath] = process.argv.slice(2);
const config = parseEnv(readFileSync(configPath, "utf8"));
const admin = parseEnv(readFileSync(adminPath, "utf8"));
const url = config.NEXT_PUBLIC_SUPABASE_URL;
const stagingRef = "lzauuvbqnizmsajkqnyi";
assert.equal(url, `https://${stagingRef}.supabase.co`);
assert.equal(config.STAGING_SUPABASE_PROJECT_REF, stagingRef);
assert.match(config.STRIPE_SECRET_KEY, /^(sk|rk)_test_/);
assert.equal(admin.ADMIN_EMAIL.toLowerCase(), config.ADMIN_EMAIL.toLowerCase());
assert.match(admin.ADMIN_EMAIL, /@example\.test$/i);

const origin = "http://127.0.0.1:4198";
const db = createClient(url, config.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const run = randomBytes(6).toString("hex");
const slug = `staging-authz-${run}`;
const form = (values) => {
  const fields = new FormData();
  for (const [key, value] of Object.entries(values)) fields.set(key, String(value));
  return fields;
};

function result(response, operation) {
  if (response.error) throw new Error(`${operation} failed (${response.error.code ?? response.error.status ?? "unknown"})`);
  return response.data;
}

async function session(email, password) {
  const cookies = new Map();
  const auth = createServerClient(url, config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
      setAll: (changes) => changes.forEach(({ name, value }) => cookies.set(name, value)),
    },
  });
  const { user } = result(await auth.auth.signInWithPassword({ email, password }), "Staging sign-in");
  assert.equal(user.email, email);
  return [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function loadPage(path, cookie) {
  const response = await fetch(origin + path, { headers: { cookie }, redirect: "manual" });
  await response.arrayBuffer();
  assert.equal(response.status, 200, `Admin page ${path}`);
}

function actionId(name, path) {
  const manifest = JSON.parse(readFileSync(".next/staging/dev/server/server-reference-manifest.json", "utf8"));
  const matches = Object.entries(manifest.node).filter(([, entry]) =>
    entry.exportedName === name && Object.keys(entry.workers).some((worker) => worker.startsWith(path)));
  assert.equal(matches.length, 1, `Server Action reference for ${name} on ${path}`);
  return matches[0][0];
}

async function post(id, path, args, cookie) {
  const response = await fetch(origin + path, {
    method: "POST",
    headers: { "next-action": id, origin, accept: "text/x-component", cookie },
    body: await flight.encodeReply(args),
    redirect: "manual",
  });
  return {
    status: response.status,
    location: response.headers.get("location"),
    body: await response.text(),
  };
}

const adminCookie = await session(admin.ADMIN_EMAIL, admin.ADMIN_PASSWORD);
const email = `${slug}@example.test`;
const password = randomBytes(24).toString("base64url");
result(await db.auth.admin.createUser({ email, password, email_confirm: true }), "Create synthetic non-admin");
const nonAdminCookie = await session(email, password);
const productPath = `/admin/products/${slug}`;
const order = result(await db.from("orders").insert({
  stripe_session_id: `staging_authz_${run}`,
  customer_email: email,
  items: [],
  subtotal_amount: 1500,
  total_amount: 1500,
  payment_status: "paid",
  fulfillment_status: "pending",
  inventory_deducted: true,
}).select("id").single(), "Create synthetic order");
const orderPath = `/admin/orders/${order.id}`;
const rows = async (query, label) => result(await query, label);
const one = async (query, label) => rows(query.single(), label);
let productId;
const storage = db.storage.from("products");

async function snapshot() {
  const [products, variants, images, orders, assets] = await Promise.all([
    rows(db.from("products").select("*").eq("slug", slug), "Read product"),
    productId ? rows(db.from("product_variants").select("*").eq("product_id", productId).order("id"), "Read variants") : [],
    productId ? rows(db.from("product_images").select("*").eq("product_id", productId).order("id"), "Read images") : [],
    rows(db.from("orders").select("*").eq("id", order.id), "Read order"),
    productId ? rows(storage.list(productId, { sortBy: { column: "name", order: "asc" } }), "List staged images") : [],
  ]);
  const assetState = assets.map(({ name, id, updated_at, metadata }) => ({ name, id, updated_at, metadata }));
  return { products, variants, images, orders, assets: assetState };
}

let failures = 0;
async function operation(label, name, path, args, check) {
  const id = actionId(name, "app" + path.replace(slug, "[slug]").replace(`/orders/${order.id}`, "/orders/[id]"));
  for (const [state, cookie] of [["signed out", ""], ["non-admin", nonAdminCookie]]) {
    const before = await snapshot();
    const response = await post(id, path, args, cookie);
    const actionDenied = response.status === 500 && response.body.includes("Unauthorized.");
    const redirectedToLogin = state === "signed out" && response.status === 307 &&
      response.location && new URL(response.location, origin).pathname === "/login";
    if (!actionDenied && !redirectedToLogin) {
      failures++;
      console.log(`FAIL | ${label} | ${state} | expected action-level authorization error, HTTP ${response.status}`);
    } else {
      console.log(`PASS | ${label} | ${state} | ${actionDenied ? "action denied" : "proxy redirected to login"}`);
    }
    assert.ok(JSON.stringify(await snapshot()) === JSON.stringify(before), `${label}: unauthorized state changed`);
  }
  const response = await post(id, path, args, adminCookie);
  if (response.status >= 400) {
    console.log(`FAIL | ${label} | admin | HTTP ${response.status}`);
    throw new Error(`${label}: admin request failed`);
  }
  await check(response, await snapshot());
  console.log(`PASS | ${label} | admin | expected effect verified`);
  return response;
}

await loadPage("/admin/products/new", adminCookie);
await operation("Product creation", "createProduct", "/admin/products/new", [
  form({ name: "Staging authorization fixture", slug, description: "Synthetic", price: "15", status: "draft" }),
], (_, state) => {
  assert.equal(state.products.length, 1);
  assert.equal(state.products[0].price_amount, 1500);
  productId = state.products[0].id;
});
await loadPage(productPath, adminCookie);
const productFields = { id: productId, name: "Staging authorization fixture edited", description: "Edited synthetic", price: "16" };
await operation("Product editing", "updateProduct", productPath, [form({ ...productFields, status: "draft" })], (_, state) => {
  assert.equal(state.products[0].name, productFields.name);
  assert.equal(state.products[0].price_amount, 1600);
});
await operation("Variant creation", "addVariant", productPath, [
  form({ productId, size: "M", color: "Black", quantity: 5, sku: slug, active: "on" }),
], (_, state) => {
  assert.equal(state.variants.length, 1);
  assert.equal(state.variants[0].inventory_quantity, 5);
});
const variant = await one(db.from("product_variants").select("*").eq("product_id", productId), "Read synthetic variant");
await operation("Stock adjustment", "updateVariantStock", productPath, [
  form({ productId, variantId: variant.id, originalQuantity: 5, quantity: 7 }),
], (_, state) => assert.equal(state.variants[0].inventory_quantity, 7));
await operation("Variant editing and deactivation", "editVariant", productPath, [
  form({ productId, variantId: variant.id, previousSku: slug, previousActive: "true", sku: slug + "-edited" }),
], (_, state) => {
  assert.equal(state.variants[0].sku, slug + "-edited");
  assert.equal(state.variants[0].active, false);
});

const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "black" } }).png().toBuffer();
let uploadPath;
await operation("Image upload authorization", "beginProductImageUpload", productPath, [productId, "image/png", png.length],
  async (response, state) => {
    assert.equal(state.assets.length, 0);
    const credentials = /"path":"([^"]+)","token":"([^"]+)"/.exec(response.body);
    if (!credentials) throw new Error("Missing staged upload grant");
    uploadPath = credentials[1];
    result(await storage.uploadToSignedUrl(uploadPath, credentials[2], png, { contentType: "image/png" }), "Upload synthetic PNG");
  });
await operation("Image upload finalization", "finalizeProductImageUpload", productPath, [productId, uploadPath], (_, state) => {
  assert.equal(state.images.length, 1);
  assert.equal(state.assets.length, 1);
});
const image = await one(db.from("product_images").select("id").eq("product_id", productId), "Read synthetic image");
const imageFields = { productId, imageId: image.id, color: "Black", colorMain: "on" };
await operation("Image color update", "updateProductImage", productPath, [form(imageFields)], (_, state) => {
  assert.equal(state.images[0].color.toLowerCase(), "black");
  assert.equal(state.images[0].is_color_main, true);
});
await operation("Image featured update", "setFeaturedProductImage", productPath, [form(imageFields)], (_, state) => {
  assert.equal(state.images[0].is_featured, true);
});
await operation("Image deletion", "deleteProductImage", productPath, [form(imageFields)], (_, state) => {
  assert.equal(state.images.length, 0);
  assert.equal(state.assets.length, 0);
});
await operation("Product archival", "updateProduct", productPath, [form({ ...productFields, status: "archived" })],
  (_, state) => assert.equal(state.products[0].status, "archived"));

await loadPage(orderPath, adminCookie);
await operation("Order status update", "changeOrderStatus", orderPath, [form({ id: order.id, status: "shipped" })],
  (_, state) => assert.equal(state.orders[0].fulfillment_status, "shipped"));
await operation("Shipping and tracking update", "saveOrderTracking", orderPath, [
  form({ id: order.id, shippingCarrier: "USPS", trackingNumber: `TEST${run}` }),
], (_, state) => {
  assert.equal(state.orders[0].shipping_carrier, "USPS");
  assert.equal(state.orders[0].tracking_number, `TEST${run}`);
  assert.ok(state.orders[0].shipping_email_sent_at);
});
console.log("N/A | Product hard deletion | No supported Server Action");
assert.equal(failures, 0, "Every unauthorized POST must be rejected by the server");

for (const [label, paymentStatus, inventoryDeducted, allowed] of [
  ["unpaid", "unpaid", false, false],
  ["paid without inventory deduction", "paid", false, false],
  ["zero total with inventory deducted", "no_payment_required", true, true],
]) {
  const total = paymentStatus === "no_payment_required" ? 0 : 1500;
  const fixture = result(await db.from("orders").insert({
    stripe_session_id: `staging_authz_${run}_${paymentStatus}`,
    customer_email: email,
    items: [],
    subtotal_amount: total,
    total_amount: total,
    payment_status: paymentStatus,
    fulfillment_status: "pending",
    inventory_deducted: inventoryDeducted,
  }).select("id").single(), "Create fulfillment fixture");
  const path = `/admin/orders/${fixture.id}`;
  await loadPage(path, adminCookie);
  const id = actionId("changeOrderStatus", "app/admin/orders/[id]");
  for (const status of ["shipped", "delivered"]) {
    const response = await post(id, path, [form({ id: fixture.id, status })], adminCookie);
    const saved = await one(db.from("orders").select("fulfillment_status").eq("id", fixture.id), "Read fulfillment fixture");
    assert.equal(response.status, allowed ? 200 : 500, label);
    assert.equal(saved.fulfillment_status, allowed ? status : "pending", label);
    console.log(`PASS | Fulfillment safeguard | ${label} | ${status} ${allowed ? "allowed" : "denied"}`);
  }
}
