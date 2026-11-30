import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { runAdminWorkflow } from "../tests/staging-admin-operations.mjs";
import { verifyProductDeletionApp } from "../tests/staging-product-deletion.mjs";

export async function runProductDeletion({ query, race }) {
  const config = parseEnv(readFileSync(join(process.env.TEMP, "jihadforge-staging.env"), "utf8"));
  assert.equal(config.STAGING_SUPABASE_PROJECT_REF, "lzauuvbqnizmsajkqnyi");
  assert.equal(config.NEXT_PUBLIC_SUPABASE_URL, "https://lzauuvbqnizmsajkqnyi.supabase.co");
  assert.ok(/^(sk|rk)_test_/.test(config.STRIPE_SECRET_KEY ?? ""));
  const admin = parseEnv(readFileSync(join(process.env.TEMP, "jihadforge-staging-admin-9cf24bab.env"), "utf8"));
  assert.ok(admin.ADMIN_EMAIL && admin.ADMIN_EMAIL === config.ADMIN_EMAIL &&
    /@example\.test$/i.test(admin.ADMIN_EMAIL) && admin.ADMIN_PASSWORD, "Expected the private synthetic staging admin configuration");
  const response = await fetch(config.NEXT_PUBLIC_SUPABASE_URL + "/rest/v1/products?select=id&limit=0", {
    headers: { apikey: config.SUPABASE_SECRET_KEY },
  });
  await response.body?.cancel();
  assert.equal(response.status, 200);
  assert.equal(await query("select current_database() = 'postgres' and current_user = 'postgres' and to_regprocedure('public.delete_store_variant(uuid,uuid)') is not null and to_regclass('public.inventory_adjustments') is not null;"), "t");
  const installed = await query(`select to_regprocedure('public.delete_store_product(uuid,text)') is not null,
    to_regprocedure('public.store_product_deletion_blocker(uuid)') is not null;`);
  if (installed === "f|f") await query(readFileSync("docs/supabase/delete-store-product.sql", "utf8"));
  else assert.equal(installed, "t|t", "Partial product deletion migration. Stop and review.");
  await query(readFileSync("docs/supabase/verify-store-product-deletion.sql", "utf8"));
  console.log("PASS product deletion SQL fixtures, rollback and permissions");
  await verifyProductDeletionRaces({ query, race });
  console.log("PASS hosted staging product deletion database verification");

  const tag = "product-delete-smoke-" + randomUUID();
  const fixtures = ["Mobile draft", "Desktop draft", "Stocked draft"].map((name, index) => ({
    id: randomUUID(), slug: tag + "-" + index, name,
  }));
  const ids = fixtures.map(item => "'" + item.id + "'").join(",");
  try {
    await query(`begin;
      insert into public.products(id,slug,name,price_amount,currency,status) values
        ${fixtures.map(item => `('${item.id}','${item.slug}','${item.name}',1000,'usd','draft')`).join(",")};
      insert into public.product_variants(product_id,size,color,inventory_quantity)
        values ('${fixtures[2].id}','M','Black',1);
      commit;`);
    await runAdminWorkflow({
      config, admin, slug: tag,
      productDeletionOnly: context => verifyProductDeletionApp(context, fixtures),
    });
  } finally {
    const remaining = await query(`begin;
      delete from public.inventory_adjustments where product_id in (${ids});
      delete from public.products where id in (${ids});
      select (select count(*) from public.products where id in (${ids})),
        (select count(*) from public.product_variants where product_id in (${ids})),
        (select count(*) from public.product_images where product_id in (${ids})),
        (select count(*) from public.inventory_adjustments where product_id in (${ids}));
      commit;`);
    assert.equal(remaining, "0|0|0|0");
    console.log("PASS staging product deletion app fixture cleanup");
  }
  console.log("PASS consolidated hosted staging product deletion verification");
}

export async function verifyProductDeletionRaces({ query, race }) {
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const [published, stockProduct, blockedCheckout, newVariant] = ids;
  const [stock, checkoutVariant] = [randomUUID(), randomUUID()];
  const actor = randomUUID();
  const list = ids.map(id => "'" + id + "'").join(",");
  const remove = id => `select public.delete_store_product('${id}', 'Deletion race');`;
  try {
    await query(`begin;
      insert into public.products(id,slug,name,price_amount,currency,status) values
        ${ids.map(id => `('${id}','delete-race-${id}','Deletion race',1000,'usd','draft')`).join(",")};
      insert into public.product_variants(id,product_id,size,color,inventory_quantity)
        values ('${stock}','${stockProduct}','M','Black',0),
          ('${checkoutVariant}','${blockedCheckout}','M','Black',0);
      commit;`);
    await race("publication before product deletion",
      `update public.products set status='active' where id='${published}' returning status;`,
      remove(published), "active", "status", { publication: true });
    await race("stock adjustment before product deletion",
      `select public.save_store_inventory('${actor}','Deletion race', '[{"product":"${stockProduct}","variant":"${stock}","expected":0,"quantity":1}]');`,
      remove(stockProduct), "1", "stock");
    await race("product deletion before checkout reservation",
      remove(blockedCheckout),
      `select public.reserve_store_checkout('[{"variant_id":"${checkoutVariant}","quantity":1}]',now()+interval '30 minutes','${actor}');`,
      "deleted:delete-race-" + blockedCheckout, /variant unavailable/i);
    await race("product deletion before variant creation",
      remove(newVariant),
      `select public.create_store_variants('${actor}','${newVariant}', '[{"size":"M","color":"Gray","quantity":0}]');`,
      "deleted:delete-race-" + newVariant, /invalid variant/i);
  } finally {
    assert.equal(await query(`begin;
      create temp table deletion_race_reservations on commit drop as
        select reservation_id from public.store_reservation_snapshot where owner='${actor}';
      delete from public.inventory_reservation_items where reservation_id in (select reservation_id from deletion_race_reservations);
      delete from public.store_reservation_snapshot where reservation_id in (select reservation_id from deletion_race_reservations);
      delete from public.inventory_reservations where id in (select reservation_id from deletion_race_reservations);
      delete from public.inventory_adjustments where product_id in (${list});
      delete from public.products where id in (${list});
      select (select count(*) from public.products where id in (${list})),
        (select count(*) from public.product_variants where product_id in (${list})),
        (select count(*) from public.inventory_adjustments where product_id in (${list})),
        (select count(*) from public.inventory_reservations where id in (select reservation_id from deletion_race_reservations));
      commit;`), "0|0|0|0");
    console.log("PASS product concurrency fixture cleanup");
  }
}
