import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";

async function startRuntime(t) {
  const env = { ...process.env, NO_COLOR: "1" };
  delete env.EVE_BASE_URL;
  // Let the OS assign the port at bind time. Keep both services in one POSIX group.
  const dev = spawn("npm", ["run", "dev", "--", "--port", "0"], {
    detached: true,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  await once(dev, "spawn");
  const closed = once(dev, "close");
  t.after(async () => {
    try {
      process.kill(-dev.pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    await closed;
  });

  return new Promise((resolve, reject) => {
    let output = "";
    function checkReady(chunk) {
      output += chunk;
      const next = output.match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)\s/);
      const eve = output.match(/\[eve:dev\] ready at (http:\/\/127\.0\.0\.1:\d+)\s/);
      if (!next || !eve) return;
      dev.stdout.off("data", checkReady);
      dev.stderr.off("data", checkReady);
      t.diagnostic(`Next ${next[1]}, Eve ${eve[1]}, process group ${dev.pid}`);
      resolve(next[1]);
    }
    dev.stdout.on("data", checkReady);
    dev.stderr.on("data", checkReady);
    closed.then(() => reject(new Error("Dev server stopped before readiness")));
  });
}

test("Next serves the page and Eve refuses anonymous session creation", { timeout: 60000 }, async (t) => {
  const origin = await startRuntime(t);
  const page = await fetch(origin, { redirect: "error", signal: t.signal });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<main>Private territory agent<\/main>/);

  const response = await fetch(origin + "/eve/v1/session", {
    method: "POST",
    signal: t.signal,
    redirect: "error",
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.has("location"), false);
  const rejection = await response.json();
  assert.equal(rejection.code, "unauthorized");
  assert.equal(rejection.ok, false);
  assert.equal("sessionId" in rejection, false);
});
