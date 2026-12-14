import { vercelOidc } from "eve/channels/auth";
import { eveChannel } from "eve/channels/eve";
import { startupConfig } from "../../lib/policy/config";

startupConfig();

export default eveChannel({ auth: [vercelOidc()] });
