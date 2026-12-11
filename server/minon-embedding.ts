/** Explicit opt-in MINON backend. Never silently mix fallback vector spaces. */
export class MinonEmbedding {
  constructor(
    readonly host = process.env.MINON_HOST || process.env.OLLAMA_HOST || "http://127.0.0.1:11434",
    readonly model = process.env.MINON_MODEL || "voc-minon-1024:2026.12.10",
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];
    const response = await fetch(`${this.host.replace(/\/$/, "")}/api/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: this.model, input: texts, truncate: false,
        options: { num_gpu: 0 } }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) throw new Error(`MINON embedding HTTP ${response.status}`);
    const result = await response.json() as { embeddings?: number[][] };
    if (!Array.isArray(result.embeddings) || result.embeddings.length !== texts.length ||
        result.embeddings.some(v => !Array.isArray(v) || v.length !== 1024 ||
          v.some(n => typeof n !== "number" || !Number.isFinite(n)) ||
          !v.some(n => n !== 0))) {
      throw new Error("MINON must return one finite, nonzero 1024-dimensional vector per input");
    }
    return result.embeddings;
  }
}
