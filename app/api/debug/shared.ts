import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export function authorized(request: Request) {
  const secret = process.env.SERVICE_SECRET;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return !!secret?.trim() && timingSafeEqual(digest(secret), digest(request.headers.get("x-service-secret") ?? ""));
}

export function redactor(token?: string) {
  const secrets = [token, ...Object.entries(process.env)
    .filter(([key]) => /KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL|GRANT_REF|REP_PHONE|SENDBLUE_LINE/.test(key))
    .map(([, v]) => v?.trim())];
  return (value: string) => {
    for (const secret of secrets) {
      if (secret) value = value.replaceAll(secret, "[redacted]");
    }
    return value.replace(/\bBearer\s+[^\s"'\\]+/gi, "Bearer [redacted]")
      .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[redacted]")
      .replace(/((?:token|secret|password|api[-_ ]?key)\\?["']?\s*[:=]\s*\\?["']?)[^,\\\s"'}]+/gi, "$1[redacted]")
      .replace(/\+\d(?:[ .()-]*\d){5,}|\(?\d(?:[ .()-]*\d){9,}|\b\d{3}[-. ]\d{4}\b/g, "[phone]");
  };
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

// One debug turn. The Next route and the Eve channel's debug route accept the same body.
export const turnBody = z.strictObject({
  text: z.string().refine(s => !!s.trim() && !s.includes("\0")),
  send: z.boolean().optional(), reset: z.boolean().optional(),
});
