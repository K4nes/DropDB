import { buildSqlFixSystemPrompt, buildSqlFixUserPrompt } from "@/lib/openui/prompt";
import { validatePatchedSql } from "@/lib/openui/repair";
import { validateSqlFixRequest } from "@/lib/openui/schema";

// Serverless functions need room for a slow repair completion.
export const maxDuration = 60;

const NO_STORE = "no-store";
const TIMEOUT_MS = 25_000;

const DEFAULT_NEBIUS_BASE_URL = "https://api.tokenfactory.us-north1.nebius.com/v1/";
const DEFAULT_NEBIUS_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";

interface ProviderConfig {
  name: "nebius" | "openui";
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** Provider resolution mirrors /api/workbench; key material never leaves the auth header. */
function resolveProvider(): ProviderConfig | null {
  const requested = (process.env.LLM_PROVIDER ?? "").trim().toLowerCase();

  if (requested === "openui") {
    const baseUrl = (process.env.OPENUI_BASE_URL ?? "").trim();
    const model = (process.env.OPENUI_MODEL ?? "").trim();
    const apiKey = (process.env.OPENUI_API_KEY ?? "").trim();
    if (baseUrl === "" || model === "" || apiKey === "") return null;
    return { name: "openui", baseUrl, model, apiKey };
  }

  const baseUrl = (process.env.NEBIUS_BASE_URL ?? "").trim() || DEFAULT_NEBIUS_BASE_URL;
  const model = (process.env.NEBIUS_MODEL ?? "").trim() || DEFAULT_NEBIUS_MODEL;
  const apiKey = (process.env.NEBIUS_API_KEY ?? "").trim();
  if (apiKey === "") return null;
  return { name: "nebius", baseUrl, model, apiKey };
}

function jsonResponse(payload: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": NO_STORE,
    },
  });
}

/** Reads only `choice.message.content`; reasoning deltas are deliberately ignored. */
function completionContent(payload: unknown): string | null {
  if (payload === null || typeof payload !== "object") return null;

  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;

  const choice = choices[0];
  if (choice === null || typeof choice !== "object") return null;

  const message = (choice as { message?: unknown }).message;
  if (message === null || typeof message !== "object") return null;

  const content = (message as { content?: unknown }).content;
  return typeof content === "string" && content.trim() !== "" ? content : null;
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "The request body must be valid JSON." }, 400);
  }

  const validation = validateSqlFixRequest(body);
  if (!validation.ok) {
    return jsonResponse({ error: validation.error }, 400);
  }
  const data = validation.data;

  const provider = resolveProvider();
  if (provider === null) {
    return jsonResponse({ error: "SQL repair provider is not configured." }, 503);
  }

  const controller = new AbortController();
  const forwardAbort = (): void => controller.abort();
  if (request.signal.aborted) controller.abort();
  else request.signal.addEventListener("abort", forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    let upstream: Response;
    try {
      upstream = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${provider.apiKey}`,
        },
        body: JSON.stringify({
          model: provider.model,
          stream: false,
          temperature: 0,
          max_tokens: 1024,
          ...(provider.name === "nebius" && process.env.NEBIUS_ENABLE_THINKING !== "true"
            ? { chat_template_kwargs: { enable_thinking: false } }
            : {}),
          messages: [
            { role: "system", content: buildSqlFixSystemPrompt(data.widgetKind) },
            { role: "user", content: buildSqlFixUserPrompt(data) },
          ],
        }),
        signal: controller.signal,
      });
    } catch {
      return jsonResponse({ error: "The SQL repair request failed." }, 502);
    }

    if (!upstream.ok) {
      return jsonResponse(
        { error: `The SQL repair request failed with status ${upstream.status}.` },
        502,
      );
    }

    let payload: unknown;
    try {
      payload = await upstream.json();
    } catch {
      return jsonResponse({ error: "The SQL repair provider returned an unreadable response." }, 502);
    }

    const content = completionContent(payload);
    if (content === null) {
      return jsonResponse({ error: "The SQL repair provider returned no SQL." }, 502);
    }

    const repaired = validatePatchedSql(content, data.widgetKind);
    if (!repaired.ok) {
      return jsonResponse({ error: repaired.error }, 422);
    }

    return jsonResponse({ sql: repaired.sql, provider: provider.name }, 200);
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", forwardAbort);
  }
}
