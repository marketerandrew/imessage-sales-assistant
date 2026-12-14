import { startAuthorization } from "@vercel/connect";
import { authorized, json } from "../shared";
import { ZOOMINFO_SUBJECT } from "../../../../lib/providers/zoominfo/token";

// Returns the one-time ZoomInfo sign-in link for the enrolled rep.
export async function POST(request: Request) {
  if (!authorized(request)) return new Response(null, { status: 404 });
  const connector = process.env.ZOOMINFO_GRANT_REF?.trim();
  if (!connector) return json({ error: "Missing ZoomInfo connector UID" }, 400);
  try {
    const { url, expiresAt } = await startAuthorization(connector, { subject: ZOOMINFO_SUBJECT },
      { callbackUrl: `${process.env.APP_ORIGIN?.trim()}/`, expiresInMs: 60 * 60 * 1000 });
    return json({ url, expiresAt });
  } catch {
    return json({ error: "ZoomInfo authorization failed" }, 502);
  }
}
