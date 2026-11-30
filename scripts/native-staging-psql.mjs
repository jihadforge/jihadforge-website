import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

function openSession(psql, connection) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)));
  // Keep the Win32 console attached. Native psql uses CONIN$/CONOUT$ for -W
  // while the pipes carry only SQL and its results.
  const child = spawn(psql, ["-X", "-W", "-qAt", "-v", "ON_ERROR_STOP=0", connection], {
    env, stdio: ["pipe", "pipe", "pipe"], windowsHide: false,
  });
  const lines = createInterface({ input: child.stdout });
  let current;
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  child.stdin.on("error", () => {});
  lines.on("line", line => {
    if (!current) return;
    if (!line.startsWith(current.marker + " ")) {
      current.results.push(line);
      return;
    }
    const [, failed, code] = line.split(" ");
    const { resolve, results, stderr } = current;
    current = undefined;
    resolve({ value: results.join("\n").trim(), failed: failed === "true", code, get stderr() { return errors.slice(stderr); } });
  });
  const done = new Promise(resolve => {
    child.once("error", error => resolve({ error }));
    child.once("close", code => resolve({ error: code === 0 ? undefined : new Error(errors.trim() || "psql exited " + code) }));
  });

  function execute(sql, { stopOnError = true } = {}) {
    assert.ok(!current && !child.stdin.destroyed && child.exitCode === null, "Native psql session is unavailable");
    const marker = "jf_result_" + randomUUID();
    const result = new Promise(resolve => { current = { marker, resolve, results: [], stderr: errors.length }; });
    // For a file with several statements fail at its first SQL error. Race
    // followers intentionally observe a single failing statement, then roll back.
    child.stdin.write(`\\set ON_ERROR_STOP ${stopOnError ? 1 : 0}\n${sql}\n\\echo ${marker} :ERROR :SQLSTATE\n`);
    return Promise.race([result, done.then(({ error }) => {
      if (error) throw error;
      throw new Error("Native psql closed before returning a query result.");
    })]);
  }
  return { child, done, execute };
}

export async function withNativeStaging({ psql, connection, marker, waitForLock }, run) {
  assert.ok(process.stdin.isTTY, "Run this command in an interactive VS Code PowerShell terminal.");
  assert.ok(connection.includes("user=postgres.lzauuvbqnizmsajkqnyi "), "Native batch must use the isolated staging pooler.");
  const sessions = [];
  const identitySql = "begin read only; select current_database(), current_user, pg_backend_pid(); rollback;";
  async function connect(label) {
    console.log("Staging password prompt: " + label);
    const session = openSession(psql, connection);
    sessions.push(session);
    const identity = await session.execute(identitySql);
    assert.match(identity.value, /^postgres\|postgres\|\d+$/);
    return { ...session, pid: identity.value.split("|")[2] };
  }
  try {
    const observer = await connect("verification and cleanup connection");
    const leader = await connect("race leader connection");
    const follower = await connect("race follower connection");
    assert.equal(new Set([observer.pid, leader.pid, follower.pid]).size, 3);
    console.log("PASS native read-only staging authentication on three independent backends");
    const query = async sql => (await observer.execute(sql)).value;
    const races = async (label, first, second, expectedFirst, expectedSecond, { publication = false } = {}) => {
      const firstTag = marker();
      const secondTag = marker();
      let pending;
      try {
        const initial = publication ? firstTag.start.replace("do $$", () => first + "\ndo $$") : firstTag.start + "\n" + first;
        const held = await leader.execute(initial);
        if (expectedFirst instanceof RegExp) assert.match(held.value, expectedFirst);
        else assert.equal(held.value, expectedFirst);
        const leaderPid = await waitForLock(firstTag, "Leader", leader.child, leader.done, undefined, publication ? "absent" : "true", query);
        assert.equal(leaderPid, leader.pid);
        await follower.execute(secondTag.start);
        pending = follower.execute(second, { stopOnError: false });
        // Attach immediately because a failed connection can reject before the
        // observer's lock polling ends.
        pending.catch(() => {});
        const followerPid = await waitForLock(secondTag, "Follower", follower.child, follower.done, leaderPid, publication ? "true" : "false", query);
        assert.equal(followerPid, follower.pid);
        await leader.execute("commit;");
        const result = await pending;
        if (expectedSecond instanceof RegExp) {
          assert.equal(result.failed, true);
          // The native error and result marker arrive on separate pipes.
          for (let attempt = 0; attempt < 20 && !expectedSecond.test(result.stderr); attempt++) await delay(25);
          assert.match(result.stderr, expectedSecond);
          await follower.execute("rollback;");
        } else {
          assert.equal(result.failed, false, result.stderr);
          assert.equal(result.value, expectedSecond);
          await follower.execute("commit;");
        }
        console.log("PASS " + label + " (independent connections, lock wait observed)");
      } finally {
        if (leader.child.exitCode === null) await leader.execute("rollback;").catch(() => {});
        await pending?.catch(() => {});
        if (follower.child.exitCode === null) await follower.execute("rollback;").catch(() => {});
      }
    };
    await run({ query, race: races });
  } finally {
    for (const session of sessions) {
      if (!session.child.stdin.destroyed) session.child.stdin.end("\\q\n");
    }
    await Promise.all(sessions.map(session => session.done));
  }
}
