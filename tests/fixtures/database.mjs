import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Pool } from "pg";

const host = "127.0.0.1";
const user = "fixture";
const env = { LC_ALL: "C", PATH: "/usr/bin:/bin" };

// Homebrew's post-install links these resources but also initializes a default
// cluster. Reproduce the keg layout privately so Postgres resolves them locally.
function privateBin(root) {
  const keg = realpathSync(execFileSync("brew", ["--prefix", "postgresql@18"], { encoding: "utf8" }).trim());
  const bin = join(root, "Cellar", "postgresql@18", basename(keg), "bin");
  mkdirSync(bin, { recursive: true });
  for (const name of ["postgres", "initdb"]) {
    copyFileSync(join(keg, "bin", name), join(bin, name));
  }
  for (const name of ["lib", "share"]) {
    mkdirSync(join(root, name));
    symlinkSync(join(keg, name, "postgresql"), join(root, name, "postgresql@18"));
  }
  return bin;
}

async function freePort() {
  const socket = createServer().listen(0, host);
  await once(socket, "listening");
  const { port } = socket.address();
  await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  return port;
}

async function migrate(pool) {
  const dir = new URL("../../db/migrations/", import.meta.url);
  const files = readdirSync(dir).filter(file => file.endsWith(".sql")).sort();
  if (!files.length) throw new Error("No migrations found");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [index, file] of files.entries()) {
      const number = String(index + 1).padStart(4, "0");
      if (!file.startsWith(number + "_")) throw new Error(`Expected migration ${number}`);
      await client.query(readFileSync(new URL(file, dir), "utf8"));
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return files;
}

// Each call owns its server. Never probe a port for readiness: it might have
// been claimed by another process between closing the socket and postgres binding.
export async function withDatabase(run) {
  const root = mkdtempSync(join(tmpdir(), "territory-pg-"));
  const dir = join(root, "data");
  try {
    const bin = privateBin(root);
    execFileSync(join(bin, "initdb"), [
      "-D", dir, "-U", user, "-A", "trust", "-E", "UTF8", "--no-sync",
    ], { env });
    const port = await freePort();
    const server = spawn(join(bin, "postgres"), [
      "-D", dir, "-h", host, "-p", String(port), "-k", "", "-F",
    ], { env, stdio: ["ignore", "ignore", "pipe"] });
    const closed = new Promise(resolve => server.once("close", resolve));
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Postgres startup timeout")), 30000);
        server.once("error", error => {
          clearTimeout(timer);
          reject(error);
        });
        server.once("close", () => {
          clearTimeout(timer);
          reject(new Error("Postgres stopped before readiness"));
        });
        let output = "";
        function ready(chunk) {
          output += chunk;
          if (!output.includes("database system is ready to accept connections")) return;
          clearTimeout(timer);
          server.stderr.off("data", ready);
          server.stderr.resume(); // Discard later logs without blocking the server on a full pipe.
          resolve();
        }
        server.stderr.on("data", ready);
      });
      const pool = new Pool({ host, port, user, database: "postgres", ssl: false });
      // Pool.end waits forever if a failing test leaves a client checked out.
      const checkedOut = new Set();
      pool.on("acquire", client => checkedOut.add(client));
      pool.on("release", (_, client) => checkedOut.delete(client));
      try {
        const files = await migrate(pool);
        return await run(pool, { port, pid: server.pid, files });
      } finally {
        for (const client of checkedOut) client.release(true);
        await pool.end();
      }
    } finally {
      server.kill("SIGINT");
      await closed;
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await withDatabase((_, { files, port, pid }) => {
    console.log(`Disposable Postgres ${pid} on ${host}:${port}: applied ${files.join(", ")}`);
  });
}
