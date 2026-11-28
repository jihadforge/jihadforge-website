import "server-only";

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Resend, type CreateEmailOptions } from "resend";

export async function sendOrderEmail(email: CreateEmailOptions, idempotencyKey: string) {
  if (process.env.JIHADFORGE_STAGING !== "1") {
    return new Resend(process.env.RESEND_API_KEY!).emails.send(email, { idempotencyKey });
  }

  const folder = process.env.JIHADFORGE_STAGING_EMAIL_DIR;
  if (!folder || !isAbsolute(folder)) throw new Error("Staging email sink is unavailable.");
  const id = createHash("sha256").update(idempotencyKey).digest("hex");
  const file = join(folder, id + ".json");
  const contents = JSON.stringify(email);
  await mkdir(folder, { recursive: true });

  try {
    await writeFile(file, contents, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if (await readFile(file, "utf8") !== contents) throw new Error("Staging email idempotency conflict.");
  }

  return { data: { id }, error: null };
}
