export type Enrollment = { sender: string; line: string; view: string };

export function phone(value: unknown) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{1,14}$/.test(normalized) ? normalized : null;
}

export function enrollment(env: Record<string, string | undefined>): Enrollment | null {
  const sender = phone(env.REP_PHONE);
  const line = phone(env.SENDBLUE_LINE);
  const view = env.CLOSE_SMART_VIEW_ID?.trim();
  return sender && line && sender !== line && view ? { sender, line, view } : null;
}
