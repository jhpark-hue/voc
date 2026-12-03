import type { LanguageModel } from "../shared/schema";

export function isRemoteModelStorageEnabled(): boolean {
  return process.env.REMOTE_LLM_STORAGE_ENABLED === "true";
}

const columns = (row: any): LanguageModel => ({
  id: row.id, name: row.name, type: row.type, modelPath: row.model_path,
  isActive: row.is_active, priority: row.priority, order: row.order,
  description: row.description, config: row.config,
  createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at),
});

/** Opt-in only after the administrator runs the documented migration. */
export async function listRemoteModels(): Promise<LanguageModel[]> {
  if (!isRemoteModelStorageEnabled()) return [];
  const { sql } = await import("./db");
  const rows = await sql`SELECT * FROM language_models
    WHERE config->>'provider' IN ('replit', 'openai-compatible')`;
  return rows.map(columns);
}

export async function saveRemoteModel(model: LanguageModel): Promise<void> {
  if (!isRemoteModelStorageEnabled()) {
    throw new Error("원격 모델 저장소가 비활성 상태입니다. 테이블 준비 후 REMOTE_LLM_STORAGE_ENABLED를 설정하세요.");
  }
  const { sql } = await import("./db");
  await sql`INSERT INTO language_models
    (id, name, type, model_path, is_active, priority, "order", config, description, created_at, updated_at)
    VALUES (${model.id}, ${model.name}, ${model.type}, ${model.modelPath}, ${model.isActive},
      ${model.priority}, ${model.order}, ${JSON.stringify(model.config)}::jsonb,
      ${model.description}, ${model.createdAt}, ${model.updatedAt})
    ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, type=EXCLUDED.type,
      model_path=EXCLUDED.model_path, is_active=EXCLUDED.is_active, priority=EXCLUDED.priority,
      "order"=EXCLUDED."order", config=EXCLUDED.config, description=EXCLUDED.description,
      updated_at=EXCLUDED.updated_at`;
}

export async function deleteRemoteModel(id: string): Promise<boolean> {
  if (!isRemoteModelStorageEnabled()) return false;
  const { sql } = await import("./db");
  const rows = await sql`DELETE FROM language_models WHERE id=${id}
    AND config->>'provider' IN ('replit', 'openai-compatible') RETURNING id`;
  return rows.length > 0;
}
