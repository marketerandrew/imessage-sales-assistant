import { startupConfig } from "../../../lib/policy/config";

export function GET() {
  const { mode, capabilities } = startupConfig();
  return Response.json({
    mode, capabilities,
    REP_PHONE: Boolean(process.env.REP_PHONE?.trim()),
    SENDBLUE_LINE: Boolean(process.env.SENDBLUE_LINE?.trim()),
    CLOSE_SMART_VIEW_ID: Boolean(process.env.CLOSE_SMART_VIEW_ID?.trim()),
    DATABASE_URL: Boolean(process.env.DATABASE_URL?.trim()),
    EXA_API_KEY: Boolean(process.env.EXA_API_KEY?.trim()),
  }, { headers: { "Cache-Control": "no-store" } });
}
