import { buildSystemPrompt, buildUserPrompt, createFenceStripper } from "@/lib/openui/prompt";
import { validateWorkbenchRequest } from "@/lib/openui/schema";

// Serverless functions need room for a reasoning model to finish streaming.
export const maxDuration = 60;

// Next 16 Cache Components rejects `dynamic = "force-dynamic"`; POST handlers already run per request.
const PROVIDER_HEADER = "X-DropDB-Provider";
const FALLBACK_HEADER = "fallback";
const NO_STORE = "no-store";
const HEADER_TIMEOUT_MS = 20_000;

const DEFAULT_NEBIUS_BASE_URL = "https://api.tokenfactory.us-north1.nebius.com/v1/";
const DEFAULT_NEBIUS_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017";

interface ProviderConfig {
  name: "nebius" | "openui";
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** Reads provider settings; never returns or logs key material beyond the auth header. */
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

function jsonResponse(
  payload: Record<string, unknown>,
  status: number,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": NO_STORE,
      ...headers,
    },
  });
}

/**
 * Extracts `choice.delta.content` from one SSE line.
 *
 * Reasoning models emit `delta.reasoning` / `delta.reasoning_content` alongside the answer.
 * Those are deliberately ignored, as is any content that is not a plain string.
 */
function contentFromSseLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const data = trimmed.slice("data:".length).trim();
  if (data === "" || data === "[DONE]") return null;

  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    return null;
  }
  if (payload === null || typeof payload !== "object") return null;

  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;

  const choice = choices[0];
  if (choice === null || typeof choice !== "object") return null;

  const delta = (choice as { delta?: unknown }).delta;
  if (delta === null || typeof delta !== "object") return null;

  const content = (delta as { content?: unknown }).content;
  return typeof content === "string" && content !== "" ? content : null;
}

function programStream(upstream: Response, cleanup: () => void): ReadableStream<Uint8Array> {
  const reader = upstream.body!.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const stripper = createFenceStripper();
  let buffer = "";

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (text: string): void => {
        if (text !== "") controller.enqueue(encoder.encode(text));
      };
      const consumeLine = (line: string): void => {
        const delta = contentFromSseLine(line);
        if (delta !== null) emit(stripper.push(delta));
      };

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let newline = buffer.indexOf("\n");
          while (newline !== -1) {
            consumeLine(buffer.slice(0, newline).replace(/\r$/, ""));
            buffer = buffer.slice(newline + 1);
            newline = buffer.indexOf("\n");
          }
        }

        buffer += decoder.decode();
        if (buffer.trim() !== "") consumeLine(buffer);
        emit(stripper.flush());
        controller.close();
      } catch {
        controller.error(new Error("The language model stream was interrupted."));
      } finally {
        cleanup();
        try {
          reader.releaseLock();
        } catch {
          /* The reader is already released. */
        }
      }
    },
    cancel() {
      cleanup();
      void reader.cancel().catch(() => undefined);
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "The request body must be valid JSON." }, 400);
  }

  const validation = validateWorkbenchRequest(body);
  if (!validation.ok) {
    return jsonResponse({ error: validation.error }, 400);
  }

  const provider = resolveProvider();
  if (provider === null) {
    return jsonResponse(
      { error: "LLM provider is not configured", fallback: true },
      503,
      { [PROVIDER_HEADER]: FALLBACK_HEADER },
    );
  }

  const controller = new AbortController();
  const forwardAbort = (): void => controller.abort();
  if (request.signal.aborted) controller.abort();
  else request.signal.addEventListener("abort", forwardAbort, { once: true });

  const headerTimer = setTimeout(() => controller.abort(), HEADER_TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({
        model: provider.model,
        stream: true,
        temperature: 0.2,
        max_tokens: 4096,
        ...(provider.name === "nebius" && process.env.NEBIUS_ENABLE_THINKING !== "true"
          ? { chat_template_kwargs: { enable_thinking: false } }
          : {}),
        messages: [
          { role: "system", content: buildSystemPrompt() },
          { role: "user", content: buildUserPrompt(validation.data) },
        ],
      }),
      signal: controller.signal,
    });
  } catch {
    clearTimeout(headerTimer);
    request.signal.removeEventListener("abort", forwardAbort);
    return jsonResponse(
      { error: "The language model request failed", fallback: true },
      502,
      { [PROVIDER_HEADER]: FALLBACK_HEADER },
    );
  }
  clearTimeout(headerTimer);

  if (!upstream.ok || upstream.body === null) {
    request.signal.removeEventListener("abort", forwardAbort);
    await upstream.body?.cancel().catch(() => undefined);
    return jsonResponse(
      { error: `The language model request failed with status ${upstream.status}.`, fallback: true },
      502,
      { [PROVIDER_HEADER]: FALLBACK_HEADER },
    );
  }

  const cleanup = (): void => {
    request.signal.removeEventListener("abort", forwardAbort);
  };

  return new Response(programStream(upstream, cleanup), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": NO_STORE,
      [PROVIDER_HEADER]: provider.name,
    },
  });
}
