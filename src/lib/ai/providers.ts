// Вызов моделей ИИ с картинками и строгой схемой ответа: OpenAI (Responses API) и Gemini.

import { GoogleGenAI } from "@google/genai";

export interface VisionImage {
  base64: string;
  mimeType: string;
  /** Подпись перед картинкой */
  label?: string;
}

export interface VisionRequest {
  prompt: string;
  images: VisionImage[];
  schemaName: string;
  schema: Record<string, unknown>;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** Оценка по прайсу; null — цена модели нам неизвестна */
  costUsd: number | null;
}

export interface VisionModel {
  name: string;
  /**
   * В чём модель отдаёт координаты: OpenAI точнее в пикселях присланной картинки,
   * Gemini обучен шкале 0–1000.
   */
  units: "pixels" | "thousandths";
  ask: (request: VisionRequest) => Promise<{ json: unknown; usage: Usage }>;
}

const TIMEOUT_MS = 45_000;
const RETRY_DELAY_MS = 2_000;
const OPENAI_URL = (process.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");

/** $ за миллион токенов: ввод, вывод — developers.openai.com/api/docs/pricing, 23.12.2026 */
const PRICES: Record<string, [number, number]> = {
  "gpt-6.3-astra": [8, 40],
  "gpt-6.2-sol": [2, 10],
  "gpt-6.1-terra": [1, 5],
  "gpt-6-luna": [0.1, 0.5],
};

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    costUsd: a.costUsd === null || b.costUsd === null ? null : a.costUsd + b.costUsd,
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("модель вернула некорректный JSON");
  }
}

function describe(err: unknown): string {
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return `не ответил за ${TIMEOUT_MS / 1000} с`;
  }
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 429) return "лимит запросов исчерпан, попробуйте позже";
  const message = (err instanceof Error ? err.message : "неизвестная ошибка").slice(0, 300);
  return typeof status === "number" ? `HTTP ${status}: ${message}` : message;
}

interface OpenAiResponse {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  error?: { code?: string | null; type?: string; message?: string } | null;
  output?: {
    type: string;
    content?: { type: string; text?: string; refusal?: string }[];
  }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** Коды «кончились деньги»: ждать и повторять бесполезно */
const NO_MONEY = ["insufficient_quota", "credit_balance_exhausted"];

function openAiError(status: number, body: OpenAiResponse | null): string {
  const code = body?.error?.code ?? body?.error?.type ?? "";
  if (NO_MONEY.includes(code)) {
    return "на балансе OpenAI нет денег, пополните его на platform.openai.com → Billing";
  }
  if (status === 401) return "OpenAI не принял ключ, проверьте OPENAI_API_KEY";
  if (code === "model_not_found") return "эта модель недоступна для вашего ключа OpenAI";
  if (status === 429) {
    const limit = body?.error?.message?.match(/Limit:? ?[\d.,]+[^.]*/i)?.[0];
    return `OpenAI ограничил частоту запросов, подождите минуту${limit ? ` (${limit})` : ""}`;
  }
  return `HTTP ${status}: ${(body?.error?.message ?? "ошибка OpenAI").slice(0, 300)}`;
}

function openAi(model: string, apiKey: string): VisionModel {
  return {
    name: model,
    units: "pixels",
    async ask({ prompt, images, schemaName, schema }) {
      const payload = JSON.stringify({
        model,
        // кадры с улиц не храним на стороне OpenAI
        store: false,
        reasoning: { effort: process.env.AI_EFFORT?.trim() || "medium" },
        input: [
          {
            role: "user",
            content: [
              { type: "input_text", text: prompt },
              ...images.flatMap((image) => [
                ...(image.label ? [{ type: "input_text", text: image.label }] : []),
                {
                  type: "input_image",
                  image_url: `data:${image.mimeType};base64,${image.base64}`,
                  // без уменьшения: иначе рамки съезжают, а мелкие ямы теряются
                  detail: "original",
                },
              ]),
            ],
          },
        ],
        text: { format: { type: "json_schema", name: schemaName, strict: true, schema } },
      });

      for (let attempt = 0; ; attempt++) {
        let res: Response;
        let body: OpenAiResponse | null;
        try {
          res = await fetch(`${OPENAI_URL}/responses`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: payload,
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: "no-store",
          });
          body = (await res.json().catch(() => null)) as OpenAiResponse | null;
        } catch (err) {
          throw new Error(describe(err));
        }
        if (!res.ok) {
          const temporary =
            res.status >= 500 ||
            (res.status === 429 && !NO_MONEY.includes(body?.error?.code ?? body?.error?.type ?? ""));
          if (temporary && attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
            continue;
          }
          throw new Error(openAiError(res.status, body));
        }

        const parts = (body?.output ?? []).flatMap((item) => item.content ?? []);
        const refusal = parts.find((p) => p.type === "refusal")?.refusal;
        if (refusal) throw new Error(`модель отказалась отвечать: ${refusal.slice(0, 200)}`);
        if (body?.status === "incomplete") {
          throw new Error(`ответ оборвался (${body.incomplete_details?.reason ?? "без причины"})`);
        }
        const text = parts.find((p) => p.type === "output_text")?.text ?? "";
        const inputTokens = body?.usage?.input_tokens ?? 0;
        const outputTokens = body?.usage?.output_tokens ?? 0;
        const price = PRICES[model];
        return {
          json: parseJson(text),
          usage: {
            inputTokens,
            outputTokens,
            costUsd: price ? (inputTokens * price[0] + outputTokens * price[1]) / 1e6 : null,
          },
        };
      }
    },
  };
}

function gemini(model: string, apiKey: string): VisionModel {
  const ai = new GoogleGenAI({ apiKey });
  return {
    name: model,
    units: "thousandths",
    async ask({ prompt, images, schema }) {
      let text: string;
      let usage: Usage;
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt },
                ...images.flatMap((image) => [
                  ...(image.label ? [{ text: image.label }] : []),
                  { inlineData: { mimeType: image.mimeType, data: image.base64 } },
                ]),
              ],
            },
          ],
          config: {
            responseMimeType: "application/json",
            responseJsonSchema: schema,
            abortSignal: AbortSignal.timeout(TIMEOUT_MS),
          },
        });
        text = response.text ?? "";
        const total = response.usageMetadata?.totalTokenCount ?? 0;
        const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
        usage = { inputTokens, outputTokens: Math.max(0, total - inputTokens), costUsd: null };
      } catch (err) {
        throw new Error(describe(err));
      }
      return { json: parseJson(text), usage };
    },
  };
}

const DEFAULT_OPENAI = "gpt-6.1-terra";
const DEFAULT_GEMINI = "gemini-2.5-flash";

/** В настройках можно указать и модель, и просто «openai» / «gemini» */
function modelName(setting: string): string {
  if (/^openai$/i.test(setting)) return process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI;
  if (/^gemini$/i.test(setting)) return DEFAULT_GEMINI;
  return setting;
}

function build(name: string): VisionModel | null {
  if (/^gemini/i.test(name)) {
    const key = process.env.GEMINI_API_KEY?.trim();
    return key ? gemini(name, key) : null;
  }
  const key = process.env.OPENAI_API_KEY?.trim();
  return key ? openAi(name, key) : null;
}

/**
 * Модели по порядку: основная и запасная (ей достаётся тот же кадр, если основная не ответила).
 * AI_PROVIDER / AI_FALLBACK_PROVIDER задают их явно, «none» — без запасной. Без настроек:
 * есть ключ OpenAI — работает OpenAI, Gemini в запасе; нет — только Gemini.
 */
export function modelChain(): VisionModel[] {
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());
  const primary = modelName(process.env.AI_PROVIDER?.trim() || (hasOpenAi ? "openai" : "gemini"));
  const fallback = modelName(
    process.env.AI_FALLBACK_PROVIDER?.trim() ||
      (/^gemini/i.test(primary) ? "gemini-3.5-flash-lite" : "gemini")
  );
  return Array.from(new Set([primary, fallback]))
    .filter((name) => name !== "none")
    .map(build)
    .filter((model): model is VisionModel => model !== null);
}
