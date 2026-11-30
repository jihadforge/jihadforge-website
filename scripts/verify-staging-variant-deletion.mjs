import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// Deliberately fixed to the hosted staging session pooler.
const connection = "host=aws-2-us-east-1.pooler.supabase.com port=5432 dbname=postgres "
  + "user=postgres.lzauuvbqnizmsajkqnyi sslmode=require connect_timeout=10";
const [psql, passwordFile, suite = "variant-deletion"] = process.argv.slice(2);
if (!psql || !passwordFile) throw new Error("Run the PowerShell wrapper to authenticate privately.");

const product = randomUUID();
const slug = "variant-audit-" + product;
const variants = Array.from({ length: 7 }, () => randomUUID());
const [held, deletedBeforeCheckout, stocked, deletedBeforeStock, switchedOff, inactive, deletedBeforeEdit] = variants;

function connect(name) {
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key))),
    PGPASSFILE: passwordFile,
    PGAPPNAME: `${slug}-${name}`,
  };
  const child = spawn(psql, ["-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", connection], { env, windowsHide: true });
  let output = "";
  let errors = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { errors += chunk; });
  child.stdin.on("error", () => {});
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) reject(new Error(errors.trim() || `psql exited ${code}`));
      else resolve(output.trim().replaceAll("\r", ""));
    });
  });
  return { child, done };
}

function query(statement, name = "probe") {
  const { child, done } = connect(name);
  child.stdin.end(statement + "\n");
  return done;
}

// Two-integer locks identify each transaction independently of pooler
// startup parameters. The application's lock uses the distinct bigint space.
function marker() {
  const high = randomInt(1, 2147483647);
  const low = randomInt(1, 2147483647);
  return {
    start: `begin; set local statement_timeout = '25s';
      set local idle_in_transaction_session_timeout = '45s';
      do $$ begin perform pg_advisory_xact_lock(${high}, ${low}); end $$;`,
    predicate: `m.classid = ${high} and m.objid = ${low} and m.objsubid = 2`,
  };
}

async function waitForLock(tag, name, child, done, blocker, expectedStoreLock = blocker ? "false" : "true", observer = query) {
  const deadline = Date.now() + 15000;
  let last = "";
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const result = await done;
      if (result.error) throw result.error;
      throw new Error(`${name} exited before its lock state was observed.`);
    }
    last = await observer(`select m.pid, coalesce(s.granted::text, 'absent'),
      ${blocker ? `${blocker} = any(pg_blocking_pids(m.pid))` : "true"}
      from pg_locks m left join pg_locks s
        on s.pid = m.pid and s.database = m.database and s.locktype = 'advisory'
        and s.classid = 0 and s.objid = 987654321 and s.objsubid = 1
        and s.mode = 'ExclusiveLock'
      where m.locktype = 'advisory' and m.granted and ${tag.predicate}
        and m.database = (select oid from pg_database where datname = current_database());`);
    const [pid, granted, blockedByLeader] = last.split("|");
    if (/^\d+$/.test(pid) && granted === expectedStoreLock && blockedByLeader === "t") return pid;
    await delay(100);
  }
  throw new Error(`${name}: expected store lock state was not observed (backend|granted|blocked by leader: ${last || "transaction marker absent"}).`);
}

const deleteVariant = (id) => `select public.delete_store_variant('${product}', '${id}');`;
const edit = (id, action, fields) => `select coalesce(public.mutate_store_variant(
  '${product}', '${id}', '${action}', '${JSON.stringify(fields)}'), 'NULL');`;
const stock = (id, quantity, expectedQuantity) => edit(id, "stock", { quantity, expectedQuantity });
const deactivate = (id) => edit(id, "edit", { active: false, previousActive: true });
const reserve = (id) => `select public.reserve_store_checkout(
  '[{"variant_id":"${id}","quantity":1}]', now() + interval '45 minutes', '${product}');`;

async function race(label, first, second, expectedFirst, expectedSecond, { publication = false } = {}) {
  const leader = connect("first");
  const firstResult = leader.done.then((value) => ({ value }), (error) => ({ error }));
  let secondResult;
  try {
    const firstTag = marker();
    const secondTag = marker();
    // For a direct publication update the row lock is the real guard.
    // Take its marker after the update so the observer sees a completed write.
    const firstSql = publication ? firstTag.start.replace("do $$", () => first + "\ndo $$") : firstTag.start + "\n" + first;
    leader.child.stdin.write(firstSql + "\n");
    const leaderPid = await waitForLock(firstTag, "Leader", leader.child, firstResult, undefined, publication ? "absent" : "true");
    const follower = connect("second");
    secondResult = follower.done.then((value) => ({ value }), (error) => ({ error }));
    follower.child.stdin.end(`${secondTag.start}\n${second}\ncommit;\n`);
    const followerPid = await waitForLock(secondTag, "Follower", follower.child, secondResult, leaderPid, publication ? "true" : "false");
    assert.notEqual(followerPid, leaderPid);
    leader.child.stdin.end("commit;\n");
    const result = await firstResult;
    if (result.error) throw result.error;
    if (expectedFirst instanceof RegExp) assert.match(result.value, expectedFirst);
    else assert.equal(result.value, expectedFirst);
    const subsequent = await secondResult;
    if (expectedSecond instanceof RegExp) assert.match(subsequent.error?.message ?? "", expectedSecond);
    else {
      if (subsequent.error) throw subsequent.error;
      assert.equal(subsequent.value, expectedSecond);
    }
    console.log(`PASS ${label} (independent connections, lock wait observed)`);
  } finally {
    if (!leader.child.stdin.writableEnded) leader.child.stdin.end("rollback;\n");
    await Promise.all([firstResult, secondResult]);
  }
}

async function cleanFixtures() {
  const result = await query(`
    begin;
    create temp table variant_audit_reservations on commit drop as
      select reservation_id from public.store_reservation_snapshot where owner = '${product}'
      union
      select reservation_id from public.inventory_reservation_items
        where variant_id in (${variants.map((id) => `'${id}'`).join(",")});
    delete from public.store_reservation_snapshot
      where reservation_id in (select reservation_id from variant_audit_reservations);
    delete from public.inventory_reservation_items
      where reservation_id in (select reservation_id from variant_audit_reservations);
    delete from public.inventory_reservations
      where id in (select reservation_id from variant_audit_reservations);
    delete from public.products where id = '${product}' and slug = '${slug}';
    select
      (select count(*) from public.products where id = '${product}'),
      (select count(*) from public.product_variants where product_id = '${product}'),
      (select count(*) from public.inventory_reservations where id in (select reservation_id from variant_audit_reservations)),
      (select count(*) from public.inventory_reservation_items where reservation_id in (select reservation_id from variant_audit_reservations)),
      (select count(*) from public.store_reservation_snapshot where owner = '${product}');
    commit;
  `);
  assert.equal(result, "0|0|0|0|0");
  console.log("PASS fixture cleanup (five counts are zero)");
}

async function main() {
  assert.equal(await query(`select current_database() = 'postgres'
    and current_user = 'postgres'
    and to_regprocedure('public.delete_store_variant(uuid,uuid)') is not null;`), "t");
  console.log(`Verified staging pooler and installed RPC. Synthetic fixture ID ${product}`);

  try {
    await query(`
      begin;
      insert into public.products (id, slug, name, price_amount, currency, status)
        values ('${product}', '${slug}', 'Variant audit fixture', 3499, 'usd', 'draft');
      insert into public.product_variants (id, product_id, size, color, inventory_quantity) values
        ${variants.map((id, index) =>
          `('${id}', '${product}', 'M', '${index}', ${[held, inactive].includes(id) ? 1 : 0})`
        ).join(",\n")};
      commit;
    `);

    await race("checkout reserves before deletion", reserve(held), deleteVariant(held), /^[0-9a-f-]{36}$/, "stock");
    assert.equal(await query(deactivate(held)), "NULL");
    await query(`update public.inventory_reservations set status = 'released'
      where id in (select reservation_id from public.inventory_reservation_items where variant_id = '${held}');`);
    assert.equal(await query(stock(held, 0, 1) + deleteVariant(held)), slug + "\nreservation");
    console.log("PASS pending hold prevents deactivation and released history prevents deletion");

    await race("deletion before checkout", deleteVariant(deletedBeforeCheckout), reserve(deletedBeforeCheckout), "deleted:" + slug, /variant unavailable/i);
    await race("stock increase before deletion", stock(stocked, 2, 0), deleteVariant(stocked), slug, "stock");
    await race("deletion before stock update", deleteVariant(deletedBeforeStock), stock(deletedBeforeStock, 2, 0), "deleted:" + slug, "NULL");
    await race("deactivation before deletion", deactivate(switchedOff), deleteVariant(switchedOff), slug, "deleted:" + slug);
    await race("deactivation before checkout", deactivate(inactive), reserve(inactive), slug, /variant unavailable/i);
    await race("deletion before deactivation", deleteVariant(deletedBeforeEdit), deactivate(deletedBeforeEdit), "deleted:" + slug, "NULL");

    assert.equal(await query(`select count(*) from public.inventory_reservation_items where variant_id = '${held}';`), "1");
    console.log("PASS historical reservation item survived");
  } finally {
    await cleanFixtures();
  }
  console.log("PASS hosted staging variant deletion verification");
}

if (suite === "admin-operations") {
  const { runAdminOperations } = await import("./verify-staging-admin-operations.mjs");
  await runAdminOperations({ query, race });
} else if (suite === "admin-operations-follow-up") {
  const { runAdminOperationsFollowUp } = await import("./verify-staging-admin-operations.mjs");
  await runAdminOperationsFollowUp({ query });
} else if (suite === "product-deletion") {
  const { runProductDeletion } = await import("./verify-staging-product-deletion.mjs");
  const { withNativeStaging } = await import("./native-staging-psql.mjs");
  await withNativeStaging({ psql, connection, marker, waitForLock }, runProductDeletion);
} else if (suite === "variant-deletion") {
  await main();
} else {
  throw new Error("Unknown staging verification suite.");
}
