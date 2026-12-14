import type { ToolModelOutput } from "eve/tools";

const arrayLimit = 25;

function compact(_key: string, value: unknown) {
  if (typeof value === "string" && value.length > 800) return value.slice(0, 799).toWellFormed() + "…";
  if (Array.isArray(value) && value.length > arrayLimit) {
    return [...value.slice(0, arrayLimit), { _truncated: value.length - arrayLimit }];
  }
  return value;
}

export function trimConnectionOutput(maxChars = 16000) {
  const limit = Math.max(0, Math.floor(maxChars));
  const note = "\n[truncated]";
  function text(value: string): ToolModelOutput {
    if (value.length <= limit) return { type: "text", value };
    const prefix = value.slice(0, Math.max(0, limit - note.length)).toWellFormed();
    return { type: "text", value: prefix + note.slice(0, limit) };
  }

  return (output: unknown): ToolModelOutput => {
    if (typeof output === "string") return text(output);
    try {
      const original = JSON.stringify(output);
      if (original === undefined) return text(String(output));
      if (original.length <= limit) return { type: "json", value: output };

      const reduced = JSON.stringify(output, compact);
      if (reduced.length <= limit) return { type: "json", value: JSON.parse(reduced) };
      return text(reduced);
    } catch {
      return text("[Unserializable tool result]");
    }
  };
}
