import { defineMemory } from "eve/memory";
import { byPrincipal } from "eve/memory/scope";
import { pgMemory } from "../../lib/memory/pg";

export default defineMemory({
  description: "Durable rep preferences, product positioning, ICP notes, and call debrief takeaways.",
  provider: pgMemory(),
  scope: byPrincipal,
});
