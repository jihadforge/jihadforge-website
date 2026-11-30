import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { runAdminWorkflow } from "../tests/staging-admin-operations.mjs";

function readStagingConfig() {
  const configPath = join(process.env.TEMP, "jihadforge-staging.env");
  const adminPath = join(process.env.TEMP, "jihadforge-staging-admin-9cf24bab.env");
  const config = parseEnv(readFileSync(configPath, "utf8"));
  const admin = parseEnv(readFileSync(adminPath, "utf8"));
  const ref = "lzauuvbqnizmsajkqnyi";
  assert.equal(config.STAGING_SUPABASE_PROJECT_REF, ref);
  assert.equal(config.NEXT_PUBLIC_SUPABASE_URL, "https://" + ref + ".supabase.co");
  assert.ok(/^(sk|rk)_test_/.test(config.STRIPE_SECRET_KEY ?? ""), "Expected Stripe test mode");
  assert.ok(admin.ADMIN_EMAIL === config.ADMIN_EMAIL && /@example\.test$/i.test(admin.ADMIN_EMAIL) && admin.ADMIN_PASSWORD,
    "Expected the private synthetic staging admin configuration");
  return { config, admin };
}

export async function runAdminOperations({ query, race }) {
  const { config, admin } = readStagingConfig();
  const response = await fetch(config.NEXT_PUBLIC_SUPABASE_URL + "/rest/v1/products?select=id&limit=1", {
    headers: { apikey: config.SUPABASE_SECRET_KEY },
  });
  assert.equal(response.status, 200, "Staging REST identity check");
  await response.body?.cancel();

  assert.equal(await query(`
    begin read only;
    select current_database() = 'postgres' and current_user = 'postgres'
      and to_regprocedure('public.delete_store_variant(uuid,uuid)') is not null
      and to_regprocedure('public.mutate_store_variant(text,text,text,jsonb)') is not null
      and to_regprocedure('public.reserve_store_checkout(jsonb,timestamp with time zone,uuid)') is not null
      and to_regprocedure('public.deduct_order_inventory(text)') is not null
      and to_regclass('public.store_reservation_snapshot') is not null
      and not has_table_privilege('anon','public.product_variants','TRUNCATE')
      and not has_table_privilege('authenticated','public.product_variants','TRUNCATE');
    rollback;`), "t");
  console.log("PASS isolated staging identity, Stripe test configuration, and migration dependencies");

  const state = await query(`select count(*) from (values
    (to_regclass('public.inventory_adjustments') is not null),
    (to_regclass('public.store_order_notes') is not null),
    (to_regprocedure('public.save_store_inventory(uuid,text,jsonb)') is not null),
    (to_regprocedure('public.search_store_orders(text,text,date,date,boolean)') is not null)
  ) as present(installed) where installed;`);
  if (state === "0") {
    await query(readFileSync("docs/supabase/20261129-admin-operations.sql", "utf8"));
    console.log("PASS admin operations migration committed on staging");
  } else {
    assert.equal(state, "4", "Partial admin schema found. Stop and inspect.");
    console.log("Admin operations schema already present. Migration skipped.");
  }
  for (const file of ["check-admin-operations.sql", "verify-admin-operations.sql"]) {
    await query(readFileSync("docs/supabase/" + file, "utf8"));
    console.log("PASS " + file + " (transaction rolled back)");
  }

  const product = randomUUID();
  const slug = "admin-ops-" + product;
  const actor = randomUUID();
  const stock = randomUUID();
  const held = randomUUID();
  const historical = randomUUID();
  const imageA = randomUUID();
  const imageB = randomUUID();
  const testSession = "cs_test_admin_ops_" + product;
  const liveShapeSession = "cs_live_admin_ops_" + product;
  const save = (variant, expected, quantity, reason) => `select public.save_store_inventory(
    '${actor}', '${reason}', '[{"product":"${product}","variant":"${variant}","quantity":${quantity},"expected":${expected}}]');`;
  // UUIDs and the clone prefix are generated here, with no caller-controlled identifiers.
  const fixtureProducts = `select id from public.products where id = '${product}' or slug like '${slug}-copy-%'`;
  const fixtureReservations = `select reservation_id from public.store_reservation_snapshot where owner = '${actor}'`;
  console.log("Synthetic staging fixture scope:", slug);
  try {
    const ids = await query(`
      begin;
      insert into public.products(id,slug,name,price_amount,currency,status)
        values ('${product}','${slug}','Ops audit draft',3499,'usd','draft');
      insert into public.product_variants(id,product_id,size,color,sku,inventory_quantity) values
        ('${stock}','${product}','S','Black',null,0),
        ('${held}','${product}','M','Black','AUDIT-${product}',2),
        ('${historical}','${product}','L','Gray',null,0);
      insert into public.product_images(id,product_id,image_url,alt_text,position,is_featured,color,is_color_main) values
        ('${imageA}','${product}','https://example.invalid/front.png','Front',0,true,null,false),
        ('${imageB}','${product}','https://example.invalid/side.png','Side',1,false,'Black',true);
      insert into public.orders(stripe_session_id,customer_email,customer_name,items,shipping_address,tracking_number,
        subtotal_amount,shipping_amount,tax_amount,total_amount,payment_status,inventory_deducted)
        values ('${liveShapeSession}','audit@example.test','Synthetic Recipient',
          '[{"variantId":"${held}","productId":"${slug}","name":"Ops audit item","size":"M","color":"Black","quantity":1}]',
          '{"name":"Synthetic Recipient","address":{"line1":"1 Example Street","city":"Brooklyn","state":"NY","postal_code":"11201","country":"US"}}',
          'audit-${product}',0,0,0,0,'no_payment_required',true),
        ('${testSession}','audit@example.test','Synthetic Recipient','[]',null,'audit-${product}',1800,0,0,1800,'paid',true);
      select id from public.orders where stripe_session_id = '${liveShapeSession}';
      commit;`);
    assert.match(ids, /^\d+$/);
    await race("new inventory batch waits and rejects stale write",
      save(stock, 0, 3, "Race winner"), save(stock, 0, 4, "Stale race"), "1", /Stock changed or is reserved/);
    await race("new stock batch waits behind checkout hold",
      `select public.reserve_store_checkout('[{"variant_id":"${held}","quantity":1}]',
        now()+interval '45 minutes','${actor}');`, save(held, 2, 0, "Below pending hold"),
      /^[a-f0-9-]{36}$/, /Stock changed or is reserved/);
    assert.equal(await query(`select
      (select count(*) from public.inventory_adjustments where variant_id='${stock}' and actor_id='${actor}' and delta=3 and reason='Race winner'),
      (select count(*) from public.inventory_adjustments where product_id='${product}' and reason in ('Stale race','Below pending hold')),
      (select on_hand from public.store_inventory_overview() where variant_id='${stock}'),
      (select available from public.store_inventory_overview() where variant_id='${held}');`), "1|0|3|1");
    console.log("PASS stock and audit state after contention");
    await query(save(historical, 0, 1, "Historical audit") + save(historical, 1, 0, "Historical audit"));
    assert.equal(await query(`select public.delete_store_variant('${product}','${historical}');
      select count(*) from public.inventory_adjustments where variant_id='${historical}';`), "deleted:" + slug + "\n2");
    console.log("PASS existing variant deletion retains adjustment history");

    await runAdminWorkflow({ config, admin, product, slug, stock, held, imageB, order: ids });
    execFileSync(process.execPath, ["--test", "--test-name-pattern", "merchant notices|settled zero-total|report dates", "tests/inventory-mocks.test.mjs"], { stdio: "inherit" });
  } finally {
    const remaining = await query(`
      begin;
      create temp table admin_ops_reservations on commit drop as ${fixtureReservations};
      create temp table admin_ops_products on commit drop as ${fixtureProducts};
      create temp table admin_ops_orders on commit drop as
        select id from public.orders where stripe_session_id in ('${liveShapeSession}','${testSession}');
      delete from public.inventory_reservation_items where reservation_id in (select reservation_id from admin_ops_reservations);
      delete from public.store_reservation_snapshot where reservation_id in (select reservation_id from admin_ops_reservations);
      delete from public.inventory_reservations where id in (select reservation_id from admin_ops_reservations);
      delete from public.store_order_notes where order_id in (select id from admin_ops_orders);
      delete from public.orders where stripe_session_id in ('${liveShapeSession}','${testSession}');
      delete from public.inventory_adjustments where product_id in (select id from admin_ops_products);
      delete from public.products where id in (select id from admin_ops_products);
      select
        (select count(*) from public.products where id in (${fixtureProducts})),
        (select count(*) from public.product_variants where product_id in (select id from admin_ops_products)),
        (select count(*) from public.product_images where product_id in (select id from admin_ops_products)),
        (select count(*) from public.orders where stripe_session_id in ('${liveShapeSession}','${testSession}')),
        (select count(*) from public.inventory_adjustments where product_id in (select id from admin_ops_products)),
        (select count(*) from public.store_order_notes where order_id in (select id from admin_ops_orders)),
        (select count(*) from public.inventory_reservation_items where reservation_id in (select reservation_id from admin_ops_reservations)),
        (select count(*) from public.inventory_reservations where id in (select reservation_id from admin_ops_reservations)),
        (select count(*) from public.store_reservation_snapshot where owner='${actor}');
      commit;`);
    assert.equal(remaining, "0|0|0|0|0|0|0|0|0");
    console.log("PASS staging SQL fixture cleanup");
  }
  console.log("PASS consolidated hosted staging admin verification");
}

export async function runAdminOperationsFollowUp({ query }) {
  const { config, admin } = readStagingConfig();
  assert.equal(await query(`begin read only;
    select current_database() = 'postgres' and current_user = 'postgres'
      and to_regprocedure('public.search_store_orders(text,text,date,date,boolean)') is not null;
    rollback;`), "t");
  const search = "analytics-follow-up-" + randomUUID();
  const sessions = [`cs_live_${search}_paid`, `cs_live_${search}_zero`, `cs_test_${search}_excluded`];
  const fixture = sessions.map(value => "'" + value + "'").join(",");
  try {
    await query(`insert into public.orders (stripe_session_id,customer_email,items,tracking_number,
      subtotal_amount,discount_amount,shipping_amount,tax_amount,total_amount,payment_status,inventory_deducted)
      values ('${sessions[0]}','analytics@example.test','[]','${search}',3499,500,599,120,3718,'paid',true),
      ('${sessions[1]}','analytics@example.test','[]','${search}',0,0,0,0,0,'no_payment_required',true),
      ('${sessions[2]}','analytics@example.test','[]','${search}',8000,0,0,0,8000,'paid',true);`);
    await runAdminWorkflow({ config, admin, analyticsOnly: { search, expected: {
      orders: 2,
      metrics: {
        "Merchandise subtotal": "$34.99",
        "Discounts": "$5.00",
        "Discount-adjusted merchandise sales": "$29.99",
        "Shipping collected": "$5.99",
        "Sales tax collected": "$1.20",
        "Total customer payments": "$37.18",
        "Average order value": "$18.59",
      },
    } } });
    execFileSync(process.execPath, ["--test", "--test-name-pattern", "merchant notices|settled zero-total", "tests/inventory-mocks.test.mjs"], { stdio: "inherit" });
    console.log("PASS mocked merchant retry, deduplication and order-processing failure isolation");
  } finally {
    assert.equal(await query(`begin;
      delete from public.orders where stripe_session_id in (${fixture}) and tracking_number = '${search}';
      select count(*) from public.orders where stripe_session_id in (${fixture});
      commit;`), "0");
    console.log("PASS analytics follow-up fixture cleanup (zero remaining orders)");
  }
  console.log("PASS hosted staging admin follow-up");
}
