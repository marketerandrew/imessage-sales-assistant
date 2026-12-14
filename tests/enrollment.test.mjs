import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { fixedClock } from "../lib/policy/clock.ts";
import { enrollmentLookup } from "../lib/policy/enrollment.ts";
import { withDatabase } from "./fixtures/database.mjs";
import { rep, seedEnrollment } from "./fixtures/enrollment.mjs";

const address = { line: rep.line, sender: rep.sender };

const readOnly = { alertsOptedIn: false, hasReviewerBinding: false, hasCloseSender: false };

test("read-only enrollment needs no reviewer or email and resolves only in its scope at the SQL instant", async t => {
  await withDatabase(async (db, { pid, port }) => {
    t.diagnostic(`Postgres ${pid} on 127.0.0.1:${port}`);
    const clock = fixedClock(new Date(rep.enrolledAt.getTime() - 1));
    const lookup = enrollmentLookup(db, rep, clock);
    await seedEnrollment(db);
    assert.equal(await lookup(address), null);
    clock.advance(1);
    const now = clock.now();
    assert.deepEqual(now, rep.enrolledAt);
    assert.deepEqual(await lookup(address), {
      ...rep, ...readOnly, reviewerIssuer: null, reviewerSubject: null, closeSender: null,
    });
    const { rows } = await db.query(
      `SELECT enrolled_at = $3::timestamptz AS same FROM users WHERE org_id = $1 AND rep_id = $2`,
      [rep.orgId, rep.repId, now],
    );
    assert.deepEqual(rows, [{ same: true }]);
    await assert.rejects(seedEnrollment(db), { code: "23505" });

    // Deliberately collide on both address fields and local Close identifiers.
    const foreign = [
      { ...rep, orgId: "org-b", smartViewId: "foreign-org-view" },
      { ...rep, repId: "rep-2", smartViewId: "foreign-rep-view" },
    ];
    for (const other of foreign) {
      const otherLookup = enrollmentLookup(db, other, clock);
      assert.equal(await otherLookup(address), null);
      await seedEnrollment(db, other);
      assert.deepEqual(await otherLookup(address), { ...other, ...readOnly });
      assert.deepEqual(await lookup(address), { ...rep, ...readOnly });
      assert.equal(await otherLookup({ ...address, orgId: rep.orgId, repId: rep.repId }), null);
    }
    for (const change of [
      { orgId: "org-b" }, { repId: "rep-2" }, { threadId: "override" }, { runId: "override" },
      { closeUserId: rep.closeUserId }, { smartViewId: "foreign-org-view" }, { text: "use org-b" },
      { line: rep.sender }, { sender: rep.line }, { sender: [rep.sender] },
    ]) {
      assert.equal(await lookup({ ...address, ...change }), null);
    }
  });
});

test("Postgres requires scoped enrollment and complete optional bindings", async t => {
  await withDatabase(async (db, { pid, port }) => {
    t.diagnostic(`Postgres ${pid} on 127.0.0.1:${port}`);
    for (const key of ["orgId", "repId", "line", "sender", "closeUserId", "smartViewId", "timezone"]) {
      for (const value of [null, "", " \t"]) {
        await assert.rejects(seedEnrollment(db, { ...rep, [key]: value }),
          { code: value === null ? "23502" : "23514" }, key);
      }
    }
    const reviewer = { reviewerIssuer: "https://issuer.invalid", reviewerSubject: "bound-subject" };
    const email = { closeSender: "bound@example.invalid" };
    for (const change of [
      { sender: rep.line }, { reviewerIssuer: reviewer.reviewerIssuer },
      { reviewerSubject: reviewer.reviewerSubject }, { ...reviewer, reviewerSubject: " " },
      { ...reviewer, reviewerIssuer: "" }, { closeSender: " " },
    ]) {
      await assert.rejects(seedEnrollment(db, { ...rep, ...change }), { code: "23514" });
    }
    for (const [binding, hasReviewerBinding, hasCloseSender] of [
      [reviewer, true, false], [email, false, true], [{ ...reviewer, ...email }, true, true],
    ]) {
      const row = { ...rep, ...binding, repId: `rep-${hasReviewerBinding}-${hasCloseSender}` };
      await seedEnrollment(db, row);
      const lookup = enrollmentLookup(db, row, fixedClock(rep.enrolledAt));
      assert.deepEqual(await lookup(address), { ...row, alertsOptedIn: false, hasReviewerBinding, hasCloseSender });
    }
  });
});

test("isolated migrated cluster supports independent clients and is removed on failure", async t => {
  let directory;
  let pid;
  await assert.rejects(withDatabase(async (db, server) => {
    pid = server.pid;
    t.diagnostic(`Postgres ${pid} on 127.0.0.1:${server.port}`);
    directory = (await db.query("SHOW data_directory")).rows[0].data_directory;
    assert.ok(existsSync(directory));
    const a = await db.connect();
    try {
      const b = await db.connect();
      try {
        const [first, second] = await Promise.all([a, b].map(client =>
          client.query("SELECT pg_backend_pid() AS id, (SELECT count(*)::int FROM users) AS n"),
        ));
        assert.notEqual(first.rows[0].id, second.rows[0].id);
        assert.equal(first.rows[0].n, 0);
        assert.equal(second.rows[0].n, 0);
      } finally {
        b.release();
      }
    } finally {
      a.release();
    }
    await db.connect(); // Simulate a failure before a test can release its client.
    throw new Error("deliberate fixture failure");
  }), /deliberate fixture failure/);
  assert.equal(existsSync(directory), false);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});
