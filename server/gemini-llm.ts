import { GoogleGenAI } from "@google/genai";

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = "gemini-2.5-flash";

// 폐쇄망 환경에서 외부 연결 시도 시 빠른 폴백을 위한 타임아웃 (3초)
const GEMINI_TIMEOUT_MS = 3000;

let genAI: GoogleGenAI | null = null;

function getClient(): GoogleGenAI | null {
  if (!GEMINI_API_KEY) return null;
  if (!genAI) {
    genAI = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
  }
  return genAI;
}

export function isGeminiAvailable(): boolean {
  return !!GEMINI_API_KEY;
}

/** Promise.race로 GEMINI_TIMEOUT_MS 이내 응답 없으면 즉시 거부 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`[gemini-llm] ${label} timeout after ${ms}ms — 폐쇄망 환경에서는 GEMINI_API_KEY를 설정하지 마세요`)), ms)
    ),
  ]);
}

export async function generateWithGemini(
  prompt: string,
  options: {
    maxTokens?: number;
    temperature?: number;
    systemInstruction?: string;
  } = {}
): Promise<string> {
  const client = getClient();
  if (!client) {
    throw new Error("Gemini API key not configured");
  }

  const {
    maxTokens = 1024,
    temperature = 0.7,
    systemInstruction,
  } = options;

  try {
    const config: Record<string, unknown> = {
      maxOutputTokens: maxTokens,
      temperature,
    };
    if (systemInstruction) {
      config.systemInstruction = systemInstruction;
    }

    const response = await withTimeout(
      client.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config,
      }),
      GEMINI_TIMEOUT_MS,
      'generateContent'
    );

    const text = response.text;
    if (!text) throw new Error("Empty response from Gemini");
    console.log(`[gemini-llm] ✓ Generated ${text.length} chars via Gemini ${GEMINI_MODEL}`);
    return text;
  } catch (error) {
    console.error("[gemini-llm] Generation failed:", error);
    throw error;
  }
}

export async function classifyWithGemini(prompt: string): Promise<string> {
  const client = getClient();
  if (!client) throw new Error("Gemini API key not configured");

  const response = await withTimeout(
    client.models.generateContent({
      model: GEMINI_MODEL,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        maxOutputTokens: 50,
        temperature: 0.1,
      },
    }),
    GEMINI_TIMEOUT_MS,
    'classifyContent'
  );

  return response.text || "";
}
