import { Pool, QueryResult } from "pg";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set");
}

const databaseUrl = process.env.DATABASE_URL;

console.log("[db] Using local PostgreSQL connection (pg)");

const pgPool = new Pool({
  connectionString: databaseUrl,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pgPool.on("error", (err) => {
  console.error("[db] PostgreSQL pool error:", err);
});

type SqlTemplateFunction = (
  strings: TemplateStringsArray,
  ...values: any[]
) => Promise<any[]>;

function createPgTemplateLiteral(pool: Pool): SqlTemplateFunction {
  return async (strings: TemplateStringsArray, ...values: any[]): Promise<any[]> => {
    let query = "";
    let paramIndex = 1;
    const params: any[] = [];

    for (let i = 0; i < strings.length; i++) {
      query += strings[i];
      if (i < values.length) {
        query += `$${paramIndex}`;
        params.push(values[i]);
        paramIndex++;
      }
    }

    try {
      const result: QueryResult = await pool.query(query, params);
      return result.rows;
    } catch (error) {
      console.error("[db] PostgreSQL query error:", error);
      throw error;
    }
  };
}

export const sql: SqlTemplateFunction = createPgTemplateLiteral(pgPool);

export async function closeDatabaseConnection(): Promise<void> {
  await pgPool.end();
  console.log("[db] PostgreSQL pool closed");
}

export function isDatabaseAvailable(): boolean {
  return pgPool !== null;
}

export async function initializeTables(): Promise<void> {
  const client = await pgPool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS department_change_history (
        id VARCHAR PRIMARY KEY DEFAULT gen_random_uuid()::text,
        old_department TEXT NOT NULL,
        new_department TEXT NOT NULL,
        changed_by VARCHAR NOT NULL,
        change_reason TEXT,
        effective_date TIMESTAMPTZ,
        status TEXT NOT NULL DEFAULT 'completed',
        affected_data JSONB,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    console.log("[db] Tables verified/initialized successfully");
  } catch (error) {
    console.error("[db] Table initialization error:", error);
  } finally {
    client.release();
  }
}

export { pgPool };
