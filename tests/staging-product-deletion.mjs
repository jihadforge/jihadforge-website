import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { invokeAdminAction } from "./staging-admin-operations.mjs";

export async function verifyProductDeletionApp({ origin, db, owner, nonAdmin, request }, fixtures) {
  const [mobile, desktop, blocked] = fixtures;
  const path = item => "/admin/products/" + item.slug;
  const post = (item, confirmation, cookie) => {
    const form = new FormData();
    form.set("productId", item.id);
    form.set("confirmation", confirmation);
    return invokeAdminAction(path(item), "app/admin/products/[slug]", "permanentlyDeleteProduct", ["", form], cookie);
  };
  const stillExists = async (item) => {
    const { count, error } = await db.from("products").select("id", { head: true, count: "exact" }).eq("id", item.id);
    assert.ok(!error, "Product fixture lookup failed");
    return count === 1;
  };
  assert.equal((await request(path(mobile), owner.cookie)).status, 200);
  for (const cookie of ["", nonAdmin.cookie]) {
    const result = await post(mobile, mobile.name, cookie);
    const denied = [302, 303, 307, 308, 403].includes(result.status) ||
      (result.status === 500 && result.text.includes("Unauthorized."));
    assert.ok(denied, "Unauthorized product deletion action was not rejected");
    assert.ok(await stillExists(mobile), "Unauthorized request removed the fixture");
  }
  const wrong = await post(mobile, mobile.name.toLowerCase(), owner.cookie);
  assert.equal(wrong.status, 200);
  assert.ok(wrong.text.includes("does not match"), "Wrong-name result was not returned");
  assert.ok(await stillExists(mobile), "Mismatched confirmation removed the fixture");
  const rejected = await post(blocked, blocked.name, owner.cookie);
  assert.equal(rejected.status, 200);
  assert.ok(rejected.text.includes("still has physical inventory"), "Stock blocker was not returned");
  assert.ok(await stillExists(blocked), "Blocked action removed the stocked fixture");
  console.log("PASS direct signed-out and non-admin denial, exact name enforcement, and stocked product blocker");

  const modulePath = join(tmpdir(), "jihadforge-live-browser-53aaf0e21a484d828fbd92ff724650f9", "node_modules", "playwright-core", "index.mjs");
  const { chromium } = await import(pathToFileURL(modulePath).href);
  const browser = await chromium.launch({ executablePath: join(process.env.ProgramFiles, "Google", "Chrome", "Application", "chrome.exe") });
  try {
    for (const [width, item] of [[390, mobile], [1440, desktop]]) {
      const context = await browser.newContext({ viewport: { width, height: 850 } });
      try {
        await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await context.addCookies(owner.cookie.split("; ").filter(Boolean).map(pair => {
          const separator = pair.indexOf("=");
          return { name: pair.slice(0, separator), value: pair.slice(separator + 1), url: origin };
        }));
        const page = await context.newPage();
        await page.goto(origin + path(blocked));
        const danger = page.getByRole("region", { name: "Danger Zone" });
        const button = danger.getByRole("button", { name: "Delete Product", exact: true });
        await button.waitFor();
        assert.equal(await button.isDisabled(), true);
        assert.ok(await danger.getByRole("link", { name: "Archive in product settings" }).isVisible());

        await page.goto(origin + path(item));
        await button.click();
        const dialog = page.getByRole("dialog");
        assert.match(await dialog.innerText(), /cannot be undone/);
        const field = dialog.getByRole("textbox", { name: "Type the exact product name to confirm" });
        const submit = dialog.getByRole("button", { name: "Permanently delete", exact: true });
        await field.fill("wrong name");
        assert.equal(await submit.isDisabled(), true);
        await page.keyboard.press("Escape");
        assert.equal(await dialog.isVisible(), false);
        await button.click();
        await field.fill(item.name);
        await submit.click();
        await page.waitForURL("**/admin/products?deleted=1");
        await page.getByRole("status").filter({ hasText: "Product permanently deleted." }).waitFor();
        assert.equal(await stillExists(item), false);
        console.log("PASS hosted admin deletion browser flow at " + width + " px");
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
