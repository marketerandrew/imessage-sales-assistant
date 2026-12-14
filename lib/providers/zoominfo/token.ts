import { getToken } from "@vercel/connect";

// The ZoomInfo connector is OAuth: the enrolled rep signs in once, then tokens resolve for this subject.
export const ZOOMINFO_SUBJECT = { type: "user", id: "rep" } as const;

export async function getZoomInfoToken(): Promise<string> {
  const connector = process.env.ZOOMINFO_GRANT_REF?.trim();
  if (!connector) throw new Error("Missing ZoomInfo connector UID");
  const token = await getToken(connector, { subject: ZOOMINFO_SUBJECT });
  if (!token) throw new Error("No ZoomInfo token");
  return token;
}
