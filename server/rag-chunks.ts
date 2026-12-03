export const RAG_TEXT_MAX_BYTES = 2000;

// Milvus VARCHAR limits count UTF-8 bytes. Preserve every code point and page
// reference instead of truncating Korean text to a character count.
export function splitRagChunks<T extends { text: string; chunkIndex: number; startPage: number; endPage: number }>(chunks: T[]): T[] {
  const output: T[] = [];
  for (const chunk of chunks) {
    let text = "", bytes = 0;
    const append = () => { if (text) output.push({ ...chunk, text, chunkIndex: output.length }); };
    for (const character of chunk.text) {
      const size = Buffer.byteLength(character, "utf8");
      if (bytes + size > RAG_TEXT_MAX_BYTES) { append(); text = ""; bytes = 0; }
      text += character; bytes += size;
    }
    append();
  }
  return output;
}
