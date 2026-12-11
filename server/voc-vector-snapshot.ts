import { createReadStream } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { createInterface } from 'node:readline';

export async function writeVocVectorSnapshot<T extends { embedding: number[] }>(file: string, model: string, dimension: number, vectors: T[]) {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify({ version: 2, model, dimension, count: vectors.length })+'\n');
    for (const vector of vectors) {
      if (vector.embedding.length !== dimension || vector.embedding.some(n=>!Number.isFinite(n))) throw new Error('Invalid VOC vector dimension or value');
      await handle.writeFile(JSON.stringify(vector)+'\n');
    }
    await handle.sync(); await handle.close();
    await rename(temporary, file);
  } catch(error) {
    await handle.close().catch(()=>{}); await unlink(temporary).catch(()=>{}); throw error;
  }
}

export async function readVocVectorSnapshot<T extends { embedding: number[] }>(file: string, expectedModel: string, dimension: number): Promise<T[]> {
  const input = createReadStream(file);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let header: { version: number; model: string; dimension: number; count: number } | undefined;
  const vectors: T[] = [];
  try {
    for await (const line of lines) {
      if (!header) {
        header = JSON.parse(line);
        if (!header || header.version!==2 || header.dimension!==dimension || header.model!==expectedModel) throw new Error('VOC snapshot model or dimension mismatch');
      } else {
        const vector = JSON.parse(line) as T;
        if (!Array.isArray(vector.embedding) || vector.embedding.length!==dimension || vector.embedding.some(n=>!Number.isFinite(n))) throw new Error('Invalid stored VOC vector');
        vectors.push(vector);
      }
    }
    if (!header || vectors.length!==header.count) throw new Error('Incomplete VOC vector snapshot');
    return vectors;
  } finally { lines.close(); input.destroy(); }
}
