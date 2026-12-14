import { generateText, Output } from "ai";
import { z } from "zod";
import type { Model } from "../../contracts";

type Input = Parameters<Model["text"]>[0];

export function liveModel({ model }: { model: string }): Model {
  return {
    async text({ system, prompt }) {
      return (await generateText({ model, system, prompt })).text;
    },
    async object<T>({ system, prompt, schema }: Input & { schema: z.ZodType<T> }) {
      // Keep the root an object even when the requested answer can be null.
      const result = await generateText({
        model, system, prompt,
        output: Output.object({ schema: z.object({ answer: schema }) }),
      });
      return result.output.answer;
    },
  };
}

export function fixtureModel(script: (input: Input & { schema?: z.ZodType }) => unknown): Model {
  return {
    async text(input) {
      return z.string().parse(await script(input));
    },
    async object(input) {
      return input.schema.parse(await script(input));
    },
  };
}
