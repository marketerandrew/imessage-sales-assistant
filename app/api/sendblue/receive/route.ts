import { after } from "next/server";
import { Pool } from "pg";
import { startupConfig } from "../../../../lib/policy/config";
import { handOff } from "../../../../lib/thread/admit";
import { receive } from "../../../../lib/thread/receive";

let db: Pool | undefined;

export async function POST(request: Request) {
  const config = startupConfig();
  // Cutover switch: BRAIN=eve sends every text to the Eve agent. Anything else keeps the regex router.
  if (process.env.BRAIN?.trim() === "eve") return handOff(request, { config, env: process.env });
  const connectionString = process.env.DATABASE_URL?.trim();
  if (connectionString) db ??= new Pool({ connectionString });
  return receive(request, { db, config, env: process.env, after });
}
