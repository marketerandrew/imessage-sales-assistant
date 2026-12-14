import type { Pool, PoolClient } from "pg";
import type { Clock } from "./clock";

export type RepScope = Readonly<{ orgId: string; repId: string }>;
type Address = { line: string; sender: string };
export type Enrollment = RepScope & Address & {
  // Presence describes stored data only, never authentication or permission.
  hasReviewerBinding: boolean;
  reviewerIssuer: string | null;
  reviewerSubject: string | null;
  closeUserId: string;
  hasCloseSender: boolean;
  closeSender: string | null;
  smartViewId: string;
  timezone: string;
  alertsOptedIn: boolean;
  enrolledAt: Date;
};

// Bind trusted configuration once. Only the address comes from the verified event.
export function enrollmentLookup(
  db: Pool | PoolClient,
  { orgId, repId }: RepScope,
  clock: Clock,
) {
  if (typeof orgId !== "string" || !orgId.trim() || typeof repId !== "string" || !repId.trim()) {
    throw new Error("Invalid enrollment scope");
  }
  return async (address: unknown): Promise<Enrollment | null> => {
    if (!address || typeof address !== "object" || Reflect.ownKeys(address).length !== 2 ||
        !Object.hasOwn(address, "line") || !Object.hasOwn(address, "sender")) return null;
    const { line, sender } = address as Address;
    if (typeof line !== "string" || typeof sender !== "string" ||
        line.includes("\0") || sender.includes("\0")) return null;

    const result = await db.query<Enrollment>(
      `SELECT org_id AS "orgId", rep_id AS "repId", line, sender,
              (reviewer_issuer IS NOT NULL AND reviewer_subject IS NOT NULL) AS "hasReviewerBinding",
              reviewer_issuer AS "reviewerIssuer", reviewer_subject AS "reviewerSubject",
              close_sender IS NOT NULL AS "hasCloseSender",
              close_user_id AS "closeUserId", close_sender AS "closeSender",
              smart_view_id AS "smartViewId", timezone, alerts_opted_in AS "alertsOptedIn",
              enrolled_at AS "enrolledAt"
         FROM users
        WHERE org_id = $1 AND rep_id = $2 AND line = $3 AND sender = $4
          AND enrolled_at <= $5::timestamptz`,
      [orgId, repId, line, sender, clock.now()],
    );
    return result.rows[0] ?? null;
  };
}
