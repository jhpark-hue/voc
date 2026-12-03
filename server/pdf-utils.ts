import { PDFParse } from 'pdf-parse';

export interface PdfTextChunk {
  text: string;
  chunkIndex: number;
  startPage: number;
  endPage: number;
}

export interface PdfParseResult {
  chunks: PdfTextChunk[];
  totalPages: number;
  totalChunks: number;
  metadata: {
    title?: string;
    author?: string;
    creator?: string;
    producer?: string;
    creationDate?: string;
  };
}

const DEFAULT_CHUNK_SIZE = 1000;
const DEFAULT_CHUNK_OVERLAP = 200;

export async function extractTextFromPdf(
  buffer: Buffer,
  options: {
    chunkSize?: number;
    chunkOverlap?: number;
  } = {}
): Promise<PdfParseResult> {
  const chunkSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options.chunkOverlap || DEFAULT_CHUNK_OVERLAP;

  const parser = new PDFParse({ data: buffer });
  const result = await parser.getText();
  const info = await parser.getInfo();
  await parser.destroy();

  const chunks = chunkText(result.text, chunkSize, chunkOverlap);

  const pdfChunks: PdfTextChunk[] = chunks.map((text, index) => ({
    text,
    chunkIndex: index,
    startPage: 1,
    endPage: result.total || 0,
  }));

  return {
    chunks: pdfChunks,
    totalPages: result.total || 0,
    totalChunks: pdfChunks.length,
    metadata: {
      title: info.info?.Title,
      author: info.info?.Author,
      creator: info.info?.Creator,
      producer: info.info?.Producer,
      creationDate: info.info?.CreationDate,
    },
  };
}

function chunkText(text: string, chunkSize: number, overlap: number): string[] {
  const chunks: string[] = [];
  let startIndex = 0;

  text = text.replace(/\s+/g, ' ').trim();

  while (startIndex < text.length) {
    let endIndex = startIndex + chunkSize;

    if (endIndex >= text.length) {
      chunks.push(text.slice(startIndex).trim());
      break;
    }

    let splitIndex = text.lastIndexOf('. ', endIndex);
    if (splitIndex === -1 || splitIndex <= startIndex) {
      splitIndex = text.lastIndexOf(' ', endIndex);
    }
    if (splitIndex === -1 || splitIndex <= startIndex) {
      splitIndex = endIndex;
    }

    chunks.push(text.slice(startIndex, splitIndex).trim());

    startIndex = splitIndex - overlap;
    if (startIndex < 0) startIndex = 0;
  }

  return chunks.filter(chunk => chunk.length > 0);
}

export function validatePdfFile(file: Express.Multer.File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: '파일이 업로드되지 않았습니다.' };
  }

  if (file.mimetype !== 'application/pdf') {
    return { valid: false, error: 'PDF 파일만 업로드 가능합니다.' };
  }

  const maxSize = 50 * 1024 * 1024;
  if (file.size > maxSize) {
    return { valid: false, error: '파일 크기는 50MB를 초과할 수 없습니다.' };
  }

  return { valid: true };
}
