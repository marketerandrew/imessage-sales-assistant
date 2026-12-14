import { withEve } from "eve/next";

export default withEve({
  // Keep development startup from rewriting the repository instructions.
  agentRules: false,
  experimental: { agentUpgrade: false },
});
