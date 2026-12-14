export const rep = Object.freeze({
  orgId: "org-a",
  repId: "rep-1",
  line: "+12025550100",
  sender: "+12025550101",
  reviewerIssuer: null,
  reviewerSubject: null,
  closeUserId: "synthetic-user",
  closeSender: null,
  smartViewId: "synthetic-view",
  timezone: "America/New_York",
  enrolledAt: new Date("2026-01-01T00:00:00.000Z"),
});

export async function seedEnrollment(db, row = rep) {
  await db.query(
    `INSERT INTO users (org_id, rep_id, line, sender, reviewer_issuer, reviewer_subject,
                        close_user_id, close_sender, smart_view_id, timezone, enrolled_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [row.orgId, row.repId, row.line, row.sender, row.reviewerIssuer, row.reviewerSubject,
      row.closeUserId, row.closeSender, row.smartViewId, row.timezone, row.enrolledAt],
  );
}
