import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import flight from "next/dist/compiled/react-server-dom-turbopack/client.node.js";

const origin = "http://127.0.0.1:4198";
const staging = "https://lzauuvbqnizmsajkqnyi.supabase.co";

function checked(result, label) {
  if (result.error) throw new Error(label + " failed (" + (result.error.code ?? result.error.status ?? "unknown") + ")");
  return result.data;
}

function form(fields) {
  const value = new FormData();
  for (const [name, entry] of Object.entries(fields)) value.set(name, String(entry));
  return value;
}

async function request(path, cookie, options = {}) {
  const response = await fetch(origin + path, {
    ...options, headers: { ...options.headers, cookie }, redirect: "manual",
    signal: AbortSignal.timeout(45_000),
  });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

export async function invokeAdminAction(path, worker, name, args, cookie) {
  const manifest = JSON.parse(readFileSync(".next/staging/dev/server/server-reference-manifest.json", "utf8"));
  const ids = Object.entries(manifest.node).filter(([, entry]) => entry.exportedName === name &&
    Object.keys(entry.workers).some((entryPath) => entryPath.startsWith(worker)));
  assert.equal(ids.length, 1, "Server Action reference for " + name);
  return request(path, cookie, {
    method: "POST", headers: { "next-action": ids[0][0], origin, accept: "text/x-component" },
    body: await flight.encodeReply(args),
  });
}

async function stopLocalApp(app) {
  if (!app.pid || app.exitCode !== null) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill.exe", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } catch {
      // Windows can report a process-tree error even after the listener exits.
      if (app.exitCode === null) app.kill();
    }
  } else {
    app.kill();
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const listener = await fetch(origin + "/robots.txt", { signal: AbortSignal.timeout(750) }).catch(() => null);
    if (!listener) return;
    await listener.body?.cancel();
    await delay(200);
  }
  throw new Error("The staging app still responds on port 4198 after shutdown.");
}

export async function verifyRenderedAnalytics(cookie, search, expected) {
  const modulePath = join(tmpdir(), "jihadforge-live-browser-53aaf0e21a484d828fbd92ff724650f9", "node_modules", "playwright-core", "index.mjs");
  const { chromium } = await import(pathToFileURL(modulePath).href);
  const browser = await chromium.launch({ executablePath: join(process.env.ProgramFiles, "Google", "Chrome", "Application", "chrome.exe") });
  try {
    const context = await browser.newContext();
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addCookies(cookie.split("; ").filter(Boolean).map(pair => {
      const delimiter = pair.indexOf("=");
      return { name: pair.slice(0, delimiter), value: pair.slice(delimiter + 1), url: origin };
    }));
    const page = await context.newPage();
    const url = "/admin/analytics?range=all&search=" + encodeURIComponent(search);
    const response = await page.goto(origin + url);
    assert.equal(response?.status(), 200);
    await page.getByRole("heading", { name: "Sales report", exact: true })
      .or(page.getByRole("heading", { name: /admin page couldn/ })).first().waitFor({ timeout: 30_000 });
    assert.equal(await page.getByRole("heading", { name: /admin page couldn/ }).count(), 0, "Analytics rendered its error boundary");
    assert.equal(await page.getByText(new RegExp("^Genuine orders: " + expected.orders + "\\.")).count(), 1);
    for (const [label, value] of Object.entries(expected.metrics)) {
      const metric = page.getByText(label, { exact: true }).and(page.locator("dt"));
      assert.equal(await metric.locator("..").locator("dd").innerText(), value, label);
    }
    await page.goto(origin + "/admin/analytics?range=custom&start=2000-01-01&end=2000-01-02&search=" + encodeURIComponent(search));
    await page.getByText("No qualifying orders in this period.", { exact: true }).waitFor({ timeout: 30_000 });
    assert.equal(await page.locator("dt").count(), 0, "Excluded dates still contributed to totals");
  } finally {
    await browser.close();
  }
}

export async function runAdminWorkflow({ config, admin, product, slug, stock, held, imageB, order, analyticsOnly, productDeletionOnly }) {
  assert.equal(config.NEXT_PUBLIC_SUPABASE_URL, staging);
  assert.ok(/^(sk|rk)_test_/.test(config.STRIPE_SECRET_KEY ?? ""));
  const active = await fetch(origin + "/robots.txt", { signal: AbortSignal.timeout(1500) }).catch(() => null);
  if (active) throw new Error("Port 4198 is in use. Stop the existing staging dev server and retry.");
  const sink = mkdtempSync(join(tmpdir(), "jf-admin-ops-mail-"));
  const env = {
    ...process.env,
    NEXT_PUBLIC_SITE_URL: origin,
    NEXT_PUBLIC_SUPABASE_URL: staging,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: config.SUPABASE_SECRET_KEY,
    STRIPE_SECRET_KEY: config.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: config.STRIPE_WEBHOOK_SECRET,
    CRON_SECRET: config.CRON_SECRET,
    ADMIN_EMAIL: config.ADMIN_EMAIL,
    RESEND_API_KEY: "staging-local-sink",
    MERCHANT_ORDER_EMAIL: "audit@example.test",
    JIHADFORGE_STAGING: "1",
    JIHADFORGE_STAGING_EMAIL_DIR: sink,
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "",
    VERCEL_ENV: "",
    VERCEL: "",
  };
  const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "4198"], {
    env, stdio: "ignore", windowsHide: true,
  });
  const db = createClient(staging, config.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const productPath = "/admin/products/" + slug;
  const orderPath = "/admin/orders/" + order;
  let nonAdminId;
  async function signIn(email, password) {
    const cookies = new Map();
    const auth = createServerClient(staging, config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      cookies: {
        getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
        setAll: (values) => values.forEach(({ name, value }) => cookies.set(name, value)),
      },
    });
    checked(await auth.auth.signInWithPassword({ email, password }), "Synthetic staging sign-in");
    const client = createClient(staging, config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { session } = checked(await auth.auth.getSession(), "Staging session");
    return { cookie: [...cookies].map(([name, value]) => name + "=" + value).join("; "), client, token: session.access_token };
  }
  try {
    let ready = false;
    for (let attempt = 0; attempt < 60 && app.exitCode === null; attempt++) {
      const result = await request("/robots.txt", "").catch(() => null);
      if (result?.status === 200) { ready = true; break; }
      await delay(250);
    }
    assert.ok(ready, "Isolated staging app did not start on port 4198");
    const owner = await signIn(admin.ADMIN_EMAIL, admin.ADMIN_PASSWORD);
    if (analyticsOnly) {
      await verifyRenderedAnalytics(owner.cookie, analyticsOnly.search, analyticsOnly.expected);
      assert.deepEqual(readdirSync(sink), []);
      console.log("PASS browser-rendered staging Analytics values, genuine order count, date filter and empty mail sink");
      return;
    }
    const email = slug + "@example.test";
    const password = randomBytes(24).toString("base64url");
    nonAdminId = checked(await db.auth.admin.createUser({ email, password, email_confirm: true }), "Create synthetic non-admin").user.id;
    const nonAdmin = await signIn(email, password);
    if (productDeletionOnly) {
      await productDeletionOnly({ origin, db, owner, nonAdmin, request });
      assert.deepEqual(readdirSync(sink), []);
      console.log("PASS isolated application mail sink remained empty");
      return;
    }
    const publicPreview = "/product/" + slug;
    const previewPath = productPath + "/preview";
    const exportPath = "/admin/orders/export?range=all&search=" + encodeURIComponent("audit-" + product);
    const packingPath = orderPath + "/packing-slip";
    for (const [role, cookie] of [["signed out", ""], ["non-admin", nonAdmin.cookie]]) {
      for (const route of [previewPath, packingPath, exportPath, "/admin/inventory"]) {
        const result = await request(route, cookie);
        assert.ok([302, 303, 307, 308, 403].includes(result.status), role + " could read " + route);
        assert.ok(!/Ops audit draft|Synthetic Recipient|Merchandise subtotal/.test(result.text), "Protected values appeared in denied response");
      }
    }
    const unauthorizedPublic = await request(publicPreview, "");
    assert.equal(unauthorizedPublic.status, 404);
    const preview = await request(previewPath, owner.cookie);
    assert.equal(preview.status, 200);
    assert.match(preview.text, /Private draft preview/);
    assert.match(preview.text, /purchasing disabled/);
    assert.match(preview.headers.get("cache-control") ?? "", /no-store|private/);
    assert.match(preview.text, /noindex/);

    for (const token of [null, nonAdmin.token]) {
      const headers = { apikey: config.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY };
      if (token) headers.Authorization = "Bearer " + token;
      for (const path of ["/store_order_notes?select=id&limit=1", "/inventory_adjustments?select=id&limit=1", "/rpc/store_inventory_overview"]) {
        const denied = await fetch(staging + "/rest/v1" + path, { headers });
        assert.ok([401, 403].includes(denied.status), "Anonymous or authenticated role retained protected access");
        await denied.body?.cancel();
      }
    }
    console.log("PASS hosted Auth boundaries, private preview, public draft 404 and REST restrictions");

    for (const path of [productPath, orderPath, "/admin/inventory"]) assert.equal((await request(path, owner.cookie)).status, 200);
    const productWorker = "app/admin/products/[slug]";
    const changes = [
      ["/admin/inventory", "app/admin/inventory", "saveInventoryBatch", ["", form({ reason: "Staged batch", [`quantity:${product}:${stock}:3`]: 4, [`quantity:${product}:${held}:2`]: 3 })]],
      [orderPath, "app/admin/orders/[id]", "addNote", ["", form({ order, note: "Synthetic private note" })]],
      [productPath, productWorker, "createVariantMatrix", ["", form({ productId: product, sizes: "XL,XXL", colors: "Navy,White" })]],
      [productPath, productWorker, "editImageAltText", [form({ productId: product, imageId: imageB, altText: "Synthetic gallery alt text" })]],
      [productPath, productWorker, "moveImage", [form({ productId: product, imageId: imageB, direction: -1 })]],
      [productPath, productWorker, "duplicateProduct", [form({ productId: product })]],
    ];
    for (const args of changes) {
      for (const cookie of ["", nonAdmin.cookie]) {
        const denied = await invokeAdminAction(...args, cookie);
        assert.ok([302, 303, 307, 308, 403].includes(denied.status) ||
          (denied.status === 500 && denied.text.includes("Unauthorized.")), "Unauthorized action " + args[2]);
      }
    }
    assert.equal(checked(await db.from("product_variants").select("id").eq("product_id", product), "Pre-action variants").length, 2);
    assert.equal(checked(await db.from("store_order_notes").select("id").eq("order_id", order), "Pre-action notes").length, 0);
    assert.equal(checked(await db.from("products").select("id").like("slug", slug + "-copy-%"), "Pre-action duplicates").length, 0);
    for (const args of changes) {
      const result = await invokeAdminAction(...args, owner.cookie);
      assert.ok(result.status < 400 && !result.text.includes("Unable to") && !result.text.includes("Nothing was saved"),
        "Authorized action failed: " + args[2]);
    }
    const variants = checked(await db.from("product_variants").select("id,inventory_quantity").eq("product_id", product), "Read staged variants");
    assert.equal(variants.length, 6);
    assert.equal(variants.find((row) => row.id === stock)?.inventory_quantity, 4);
    assert.equal(variants.find((row) => row.id === held)?.inventory_quantity, 3);
    const notes = checked(await db.from("store_order_notes").select("note,actor_id").eq("order_id", order), "Read private note");
    assert.equal(notes.length, 1);
    assert.equal(notes[0].note, "Synthetic private note");
    assert.ok(notes[0].actor_id);
    const image = checked(await db.from("product_images").select("position,alt_text,is_color_main").eq("id", imageB).single(), "Read edited image");
    assert.equal(image.position, 0);
    assert.equal(image.alt_text, "Synthetic gallery alt text");
    assert.equal(image.is_color_main, true);
    const copy = checked(await db.from("products").select("status,product_variants(sku,inventory_quantity)").like("slug", slug + "-copy-%"), "Read draft copy");
    assert.equal(copy.length, 1);
    assert.equal(copy[0].status, "draft");
    assert.equal(copy[0].product_variants.length, 6);
    assert.ok(copy[0].product_variants.every((row) => row.inventory_quantity === 0 && row.sku === null));
    const updatedPreview = await request(previewPath, owner.cookie);
    assert.match(updatedPreview.text, /alt="Synthetic gallery alt text"|Synthetic gallery alt text/);
    console.log("PASS signed-out/non-admin Server Actions denied and all six authorized actions persisted on staging");

    const orders = await request("/admin/orders?search=" + encodeURIComponent("audit-" + product), owner.cookie);
    assert.equal(orders.status, 200);
    assert.match(orders.text, /Synthetic Recipient/);
    const csv = await request(exportPath, owner.cookie);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(csv.headers.get("cache-control") ?? "", /private.*no-store/);
    assert.equal(csv.text.trim().split(/\r?\n/).length, 2);
    assert.match(csv.text, /no_payment_required/);
    assert.doesNotMatch(csv.text, /audit@example|Synthetic Recipient|"paid"/);
    for (const filter of ["status=delivered", "range=custom&start=2000-01-01&end=2000-01-02"]) {
      const filtered = await request("/admin/orders/export?search=" + encodeURIComponent("audit-" + product) + "&" + filter, owner.cookie);
      assert.equal(filtered.status, 200);
      assert.equal(filtered.text.trim().split(/\r?\n/).length, 1, "CSV did not honor the selected filters");
    }
    const details = await request(orderPath, owner.cookie);
    assert.match(details.text, /Copy shipping address/);
    assert.match(details.text, /Synthetic private note/);
    const slip = await request(packingPath, owner.cookie);
    assert.equal(slip.status, 200);
    assert.match(slip.text, /Packing slip/);
    assert.match(slip.text, /size: letter/);
    assert.match(slip.text, /AUDIT-/);
    assert.doesNotMatch(slip.text, /Synthetic private note|audit@example/);
    await verifyRenderedAnalytics(owner.cookie, "audit-" + product, { orders: 1, metrics: {
      "Discount-adjusted merchandise sales": "$0.00", "Total customer payments": "$0.00",
    } });
    assert.deepEqual(readdirSync(sink), []);
    console.log("PASS staging order search, report, zero-total export, shipping controls and packing slip; local mail sink empty");
  } finally {
    try {
      if (nonAdminId) {
        checked(await db.auth.admin.deleteUser(nonAdminId), "Delete synthetic non-admin");
        const lookup = await db.auth.admin.getUserById(nonAdminId);
        assert.ok(lookup.error?.status === 404, "Could not verify synthetic Auth user cleanup");
        console.log("PASS synthetic Auth user cleanup");
      }
    } finally {
      try {
        await stopLocalApp(app);
      } finally {
        if (readdirSync(sink).length === 0) rmdirSync(sink);
        else console.error("Local staging mail sink preserved for review.");
      }
    }
  }
}
