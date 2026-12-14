import { z } from "zod";

const query = z.string().trim().min(1).max(400);
// Require DNS names, excluding IP literals (including URL-normalized numeric forms).
const hostname = z.hostname().regex(/\.[a-z][a-z0-9-]*$/i)
  .refine(host => !/\.(localhost|local|internal|lan|home\.arpa)$/i.test(host));
const domains = z.array(hostname).max(5).optional();
const publicUrl = z.string().trim().regex(/^https:\/\/[^/\\\s@%?#]+(?:[/?#][^\\\s]*)?$/i).refine(value => {
  const url = URL.parse(value);
  return url && !url.username && !url.password && hostname.safeParse(url.hostname).success;
}, "Expected a public HTTPS URL");

export const searchInput = z.object({
  query,
  type: z.enum(["auto", "fast", "deep"]).default("auto"),
  numResults: z.number().int().min(1).max(8).default(5),
  category: z.enum(["company", "news", "research paper", "pdf", "github", "tweet", "personal site", "people"]).optional(),
  includeDomains: domains,
  excludeDomains: domains,
  startPublishedDate: z.iso.date().optional(),
});

export const contentsInput = z.object({
  urls: z.array(publicUrl).min(1).max(3),
  query: query.optional(),
});

const responseSchema = z.object({
  results: z.array(z.object({
    title: z.string().trim().nullish(),
    url: z.httpUrl(),
    publishedDate: z.string().trim().nullish(),
    author: z.string().trim().nullish(),
    highlights: z.array(z.string().trim()).nullish(),
  })),
});

async function post(operation: "search" | "contents", body: object) {
  const apiKey = process.env.EXA_API_KEY?.trim();
  if (!apiKey) throw new Error("Exa web search is not enabled.");
  const response = await fetch(`https://api.exa.ai/${operation}`, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  }).catch(() => { throw new Error(`Exa ${operation} failed`); });
  if (!response.ok) throw new Error(`Exa ${operation} failed (${response.status})`);
  const parsed = responseSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new Error(`Invalid Exa ${operation} response`);
  return parsed.data.results;
}

type Result = z.infer<typeof responseSchema>["results"][number];

function compact(rows: Result[], search: boolean) {
  const limit = search ? Math.floor(9_980 / Math.max(1, rows.length)) : 3_000;
  const results = [];
  for (const row of rows) {
    const result = {
      title: row.title?.slice(0, 240) ?? null,
      url: row.url,
      publishedDate: row.publishedDate?.slice(0, 40) ?? null,
      ...(search && { author: row.author?.slice(0, 120) ?? null }),
      highlights: [] as string[],
    };
    // Reserve space for metadata and JSON escaping without cutting a citation URL.
    let remaining = limit - JSON.stringify(result).length;
    if (remaining < 0) continue;
    for (const highlight of row.highlights ?? []) {
      if (remaining <= 3) break;
      let excerpt = highlight.slice(0, remaining - 3).trimEnd();
      while (excerpt && JSON.stringify(excerpt).length + 1 > remaining) {
        excerpt = excerpt.slice(0, Math.floor(excerpt.length / 2)).trimEnd();
      }
      if (!excerpt) continue;
      result.highlights.push(excerpt);
      remaining -= JSON.stringify(excerpt).length + 1;
    }
    results.push(result);
  }
  return { results };
}

export async function exaSearch(input: z.input<typeof searchInput>) {
  const options = searchInput.parse(input);
  const rows = await post("search", {
    ...options,
    contents: { highlights: { maxCharacters: 1200 } },
  });
  return compact(rows.slice(0, options.numResults), true);
}

export async function exaContents(input: z.input<typeof contentsInput>) {
  const { urls, query } = contentsInput.parse(input);
  const rows = await post("contents", { urls, highlights: { query, maxCharacters: 2500 } });
  return compact(rows.slice(0, urls.length), false);
}
