import { enrollment, type Enrollment } from "../thread/enrollment";
import type { Config } from "./providers";

export type FixtureCall = { number: string; text: string };

export function bindSender(config: Config, rep: Enrollment, messageHandle: string, calls: FixtureCall[]) {
  return async function sendToRep(text: string) {
    const current = config.mode === "fixture" ? rep : enrollment(process.env);
    if (!current || current.sender !== rep.sender || current.line !== rep.line ||
        current.view !== rep.view || !messageHandle.trim() || !text.trim()) throw new Error("Reply denied");
    const number = current.sender;
    if (config.mode === "fixture") {
      calls.push({ number, text });
      return;
    }

    const { SENDBLUE_API_KEY: key, SENDBLUE_API_SECRET: secret } = process.env;
    if (!config.capabilities.send || !key || !secret) throw new Error("Sendblue disabled");
    const response = await fetch("https://api.sendblue.com/api/send-message", {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "sb-api-key-id": key,
        "sb-api-secret-key": secret,
      },
      body: JSON.stringify({
        number, from_number: current.line, content: text,
        // Inline replies require V2 and cannot fall back to SMS. Never retry as plain text.
        reply_to: { message_handle: messageHandle },
      }),
    });
    if (!response.ok) throw new Error(`Sendblue rejected reply (${response.status})`);
  };
}

// Typing dots and tapbacks for the enrolled rep only. Best effort: a failed signal never fails the turn.
export function bindSignals(config: Config, rep: Enrollment, messageHandle: string) {
  async function post(path: string, body: Record<string, unknown>) {
    try {
      const current = enrollment(process.env);
      const { SENDBLUE_API_KEY: key, SENDBLUE_API_SECRET: secret } = process.env;
      if (config.mode === "fixture" || !config.capabilities.send || !key || !secret || !current ||
          current.sender !== rep.sender || current.line !== rep.line) return;
      const response = await fetch(`https://api.sendblue.com/api/${path}`, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", "sb-api-key-id": key, "sb-api-secret-key": secret },
        body: JSON.stringify({ from_number: current.line, ...body }),
      });
      if (!response.ok) console.error(JSON.stringify({ event: "sendblue_signal_failed", path, status: response.status }));
    } catch {
      console.error(JSON.stringify({ event: "sendblue_signal_failed", path }));
    }
  }
  return {
    typing: () => post("send-typing-indicator", { number: rep.sender }),
    react: (reaction: "love" | "like" | "dislike" | "laugh" | "emphasize" | "question") =>
      post("send-reaction", { message_handle: messageHandle, reaction }),
  };
}
