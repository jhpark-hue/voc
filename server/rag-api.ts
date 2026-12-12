import type { Request, Response, RequestHandler } from "express";
import { storage } from "./storage";
import multer from "multer";
import { extractTextFromPdf, validatePdfFile } from "./pdf-utils";
import { localLLM } from "./local-llm";
import { milvusVectorStore } from "./milvus-vector-store";
import { RAG_COLLECTION } from "../shared/constants";
import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { parse as csvParse } from "csv-parse/sync";
import { splitRagChunks } from "./rag-chunks";
import { parseVocReplyCsv } from './voc-csv';
import { extractRagTable, RagTableError } from './rag-table';

async function embedTexts(texts: string[]): Promise<number[][]> {
  const embeddings: number[][] = [];
  for (const text of texts) {
    const embedding = await localLLM.generateEmbedding(text);
    embeddings.push(embedding);
  }
  return embeddings;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 200 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    if (/\.(pdf|csv|xlsx)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('PDF, CSV, XLSX 파일을 업로드하세요. XLS는 XLSX로 저장 후 등록하세요.'));
    }
  },
});

const parquetUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 200 * 1024 * 1024,
  },
});

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 200 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const ok = file.mimetype === 'text/csv' ||
      file.mimetype === 'application/csv' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.originalname.endsWith('.csv');
    if (ok) cb(null, true);
    else cb(new Error('CSV 파일만 업로드 가능합니다.'));
  },
});

export const uploadMiddleware: RequestHandler = (req, res, next) => upload.single('file')(req, res, error => {
  if (error) return void res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ success: false, message: error.message });
  next();
});
export const parquetUploadMiddleware = parquetUpload.single('file');
export const csvUploadMiddleware = csvUpload.single('file');

export async function handleRagDataUpload(req: Request, res: Response) {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: '파일이 업로드되지 않았습니다.'
      });
    }

    if (!req.file.originalname || !/\.(pdf|csv|xlsx)$/i.test(req.file.originalname)) return res.status(400).json({ success: false, message: 'PDF, CSV, XLSX 파일을 등록하세요.' });
    const isPdf = /\.pdf$/i.test(req.file.originalname);
    const validation = isPdf ? validatePdfFile(req.file) : { valid: true, error: '' };
    if (!validation.valid || (!isPdf && req.file.size > 20 * 1024 * 1024)) {
      return res.status(400).json({
        success: false,
        message: validation.error || 'CSV·XLSX 파일은 20MB까지 등록할 수 있습니다.'
      });
    }

    const { department, category } = req.body;
    if (!department || !category) {
      return res.status(400).json({
        success: false,
        message: '부서와 카테고리를 입력해주세요.'
      });
    }

    const pdfResult = isPdf ? await extractTextFromPdf(req.file.buffer) : await extractRagTable(req.file.buffer, req.file.originalname);
    pdfResult.chunks = splitRagChunks(pdfResult.chunks);

    if (pdfResult.chunks.length === 0) {
      return res.status(400).json({
        success: false,
        message: '파일에서 등록할 텍스트를 추출할 수 없습니다.'
      });
    }

    const ragDataRecord = await storage.createRagData({
      fileName: req.file.originalname,
      fileType: isPdf ? 'pdf' : req.file.originalname.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx',
      department,
      category,
      fileSize: req.file.size.toString(),
      chunkCount: pdfResult.chunks.length.toString(),
      uploadedBy: (req.user as any)?.username || null,
    });

    const milvusResult = await milvusVectorStore.upsertRagChunks(
      ragDataRecord.id,
      pdfResult.chunks,
      department,
      category,
      req.file.originalname
    );

    const vectorSearchEnabled = milvusResult.success;
    
    if (!milvusResult.success) {
      console.warn(`[RAG Upload] Milvus 저장 실패: ${milvusResult.error}`);
      console.warn(`[RAG Upload] 메타데이터는 저장되었으나 벡터 검색은 불가능합니다.`);
    } else {
      console.log(`[RAG Upload] Milvus에 ${milvusResult.count}개 청크 저장 완료`);
    }

    return res.json({
      success: true,
      message: 'RAG 데이터가 성공적으로 업로드되었습니다.',
      vectorSearchEnabled,
      data: {
        id: ragDataRecord.id,
        fileName: ragDataRecord.fileName,
        fileType: ragDataRecord.fileType,
        department: ragDataRecord.department,
        category: ragDataRecord.category,
        chunkCount: pdfResult.chunks.length,
        totalPages: pdfResult.totalPages,
        fileSize: req.file.size,
        metadata: pdfResult.metadata
      }
    });
  } catch (error) {
    console.error('[RAG Upload] 업로드 실패:', error);
    return res.status(error instanceof RagTableError ? 400 : 500).json({
      success: false,
      message: error instanceof RagTableError ? error.message : '파일 업로드 중 오류가 발생했습니다.',
      error: error instanceof Error ? error.message : '알 수 없는 오류'
    });
  }
}

export async function handleGetRagData(req: Request, res: Response) {
  try {
    const ragData = await storage.getAllRagData();
    
    return res.json({
      success: true,
      data: ragData
    });
  } catch (error) {
    console.error('[RAG Get] 조회 실패:', error);
    return res.status(500).json({
      success: false,
      message: 'RAG 데이터 조회 중 오류가 발생했습니다.'
    });
  }
}

export async function handleGetRagDataByDepartment(req: Request, res: Response) {
  try {
    const { department } = req.params;
    const ragData = await storage.getRagDataByDepartment(department);
    
    return res.json({
      success: true,
      data: ragData
    });
  } catch (error) {
    console.error('[RAG Get By Department] 조회 실패:', error);
    return res.status(500).json({
      success: false,
      message: 'RAG 데이터 조회 중 오류가 발생했습니다.'
    });
  }
}

export async function handleDeleteRagData(req: Request, res: Response) {
  try {
    const { id } = req.params;
    
    const ragData = await storage.getRagData(id);
    if (!ragData) {
      return res.status(404).json({
        success: false,
        message: 'RAG 데이터를 찾을 수 없습니다.'
      });
    }

    const milvusResult = await milvusVectorStore.deleteRagChunksByDataId(id);
    if (!milvusResult.success) {
      console.warn(`[RAG Delete] Milvus 청크 삭제 실패: ${milvusResult.error}`);
      return res.status(503).json({ success: false, message: '검색 문서를 삭제하지 못했습니다. 잠시 후 다시 시도해주세요.' });
    } else {
      console.log(`[RAG Delete] Milvus에서 RAG 청크 삭제 완료: ${id}`);
    }

    const deleted = await storage.deleteRagData(id);
    
    if (deleted) {
      return res.json({
        success: true,
        message: 'RAG 데이터가 삭제되었습니다.'
      });
    } else {
      return res.status(404).json({
        success: false,
        message: 'RAG 데이터 삭제에 실패했습니다.'
      });
    }
  } catch (error) {
    console.error('[RAG Delete] 삭제 실패:', error);
    return res.status(500).json({
      success: false,
      message: 'RAG 데이터 삭제 중 오류가 발생했습니다.'
    });
  }
}

async function runVocImportFromJson(
  req: Request,
  res: Response,
  tmpInput: string,
  tmpOutput: string,
  scriptPath: string,
  scriptArgs: string[],
  fileCleanup: string[]
) {
  let clientConnected = true;
  req.on('close', () => {
    clientConnected = false;
    console.log('[VocImport] 클라이언트 연결 종료 - 서버에서 임포트 계속 진행 중...');
  });

  const sendEvent = (data: object) => {
    if (!clientConnected) return;
    try {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch (e) {
      clientConnected = false;
    }
  };

  try {
    sendEvent({ type: 'status', message: '파일 변환 중...' });

    await new Promise<void>((resolve, reject) => {
      execFile('python3', [scriptPath, tmpInput, tmpOutput, ...scriptArgs], { timeout: 300000 }, (err, stdout, stderr) => {
        const stdoutTrimmed = (stdout || '').trim();
        if (stdoutTrimmed) {
          try {
            const result = JSON.parse(stdoutTrimmed);
            if (result.error) { reject(new Error(result.error)); return; }
            if (!err) { resolve(); return; }
          } catch { }
        }
        if (err) {
          const stderrLines = (stderr || '').split('\n')
            .filter(l => !l.startsWith('[convert-'))
            .join('\n').trim();
          const errDetail = stderrLines || stdoutTrimmed || err.message;
          reject(new Error(`파이썬 변환 실패: ${errDetail}`));
          return;
        }
        if (stdoutTrimmed) resolve();
        else reject(new Error('파이썬 스크립트가 출력을 반환하지 않았습니다.'));
      });
    });

    const jsonData = JSON.parse(fs.readFileSync(tmpOutput, 'utf-8'));
    const records: any[] = jsonData.records || [];
    const total = records.length;

    sendEvent({ type: 'status', message: `총 ${total.toLocaleString()}건 데이터 확인. 임베딩 생성 시작...`, total });

    if (total === 0) {
      sendEvent({ type: 'error', message: '가져올 데이터가 없습니다.' });
      res.end();
      return;
    }

    let lastReported = 0;
    const result = await milvusVectorStore.bulkImportVocData(
      records,
      (processed, total) => {
        const pct = Math.floor((processed / total) * 100);
        if (pct - lastReported >= 2 || processed === total) {
          lastReported = pct;
          sendEvent({ type: 'progress', processed, total, percent: pct });
        }
      }
    );

    sendEvent({
      type: 'complete',
      message: `VOC 답변 데이터 임포트 완료: ${result.imported.toLocaleString()}건 등록, ${result.failed}건 실패`,
      imported: result.imported,
      failed: result.failed,
      total,
    });
  } catch (error: any) {
    console.error('[VOC Import] 오류:', error);
    sendEvent({ type: 'error', message: error?.message || '알 수 없는 오류가 발생했습니다.' });
  } finally {
    for (const f of fileCleanup) {
      try { fs.unlinkSync(f); } catch {}
    }
    if (clientConnected) {
      try { res.end(); } catch (e) { /* 연결 이미 종료 */ }
    }
  }
}

export async function handleVocParquetImport(req: Request, res: Response) {
  if (!req.file) {
    return res.status(400).json({ success: false, message: '파일이 업로드되지 않았습니다.' });
  }
  if (!req.file.originalname.endsWith('.parquet')) {
    return res.status(400).json({ success: false, message: 'Parquet 파일만 업로드 가능합니다.' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const ts = Date.now();
  const tmpInput = path.join(os.tmpdir(), `voc_import_${ts}.parquet`);
  const tmpOutput = path.join(os.tmpdir(), `voc_import_${ts}.json`);
  fs.writeFileSync(tmpInput, req.file.buffer);

  await runVocImportFromJson(
    req, res, tmpInput, tmpOutput,
    path.resolve('./scripts/convert-parquet.py'), [],
    [tmpInput, tmpOutput]
  );
}

const AI_PMP_DEPTS = new Set([
  '감사실', '고객홍보처', '전략기획처', '혁신상생처', '재무계약처',
  '인재경영처', '디지털혁신처', '정보보안센터',
  '영업기획처', '영업운영처', '승무처',
  '안전경영처', '산업재난안전처', '차량기술처', '시설기술처',
  '운영상황센터', '인재개발원', '운전교육센터',
  '수서승무센터', '부산승무센터', '광주승무센터',
  '수서관리역', '동탄역', '평택지제역', '분당IDC',
]);
const DEPT_ALIAS: Record<string, string> = {
  '정보사업처': '디지털혁신처',
  'IT사업처': '디지털혁신처',
};

function loadVocRecordsFromCsv(csvPath: string): any[] {
  const raw = fs.readFileSync(csvPath);
  const text = raw[0] === 0xEF ? raw.slice(3).toString('utf-8') : raw.toString('utf-8');
  const rows: any[] = csvParse(text, {
    columns: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
  });

  const records: any[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const content  = (row['민원내용']    || '').trim();
    const response = (row['회신내용']    || '').trim();
    let   dept     = (row['민원담당부서'] || '').trim();
    const title    = (row['민원제목명']  || '').trim();
    const catMain  = (row['민원유형대분류'] || '').trim();
    const catSub   = (row['민원유형중분류'] || '').trim();

    dept = DEPT_ALIAS[dept] || dept;
    const cat = [catMain, catSub].filter(Boolean).join(' > ');

    if (content.length < 10 || response.length < 10 || !AI_PMP_DEPTS.has(dept)) continue;

    records.push({
      id: `voc_${records.length + 1}`.padStart(8, '0'),
      title: title.slice(0, 500),
      content: content.slice(0, 10000),
      department: dept,
      category: cat.slice(0, 200),
      response: response.slice(0, 10000),
    });
  }
  return records;
}

export async function handleLocalVocImport(req: Request, res: Response) {
  const corpusPath  = path.resolve('./data/voc_corpus.json');
  const csvPath     = path.resolve('./data/voc_training.csv');

  const hasJson = fs.existsSync(corpusPath);
  const hasCsv  = fs.existsSync(csvPath);

  if (!hasJson && !hasCsv) {
    return res.status(404).json({
      success: false,
      message: 'VOC 데이터 파일이 없습니다. data/voc_corpus.json 또는 data/voc_training.csv 가 필요합니다.',
    });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let clientConnected = true;
  req.on('close', () => {
    clientConnected = false;
    console.log('[LocalVocImport] 클라이언트 연결 종료 - 서버에서 임포트 계속 진행 중...');
  });

  const sendEvent = (data: object) => {
    if (!clientConnected) return;
    try {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch (e) {
      clientConnected = false;
    }
  };

  try {
    let srcRecords: any[];

    if (hasJson) {
      sendEvent({ type: 'status', message: 'VOC 코퍼스 JSON 로딩 중...' });
      const raw = JSON.parse(fs.readFileSync(corpusPath, 'utf-8'));
      srcRecords = raw.records || [];
    } else {
      sendEvent({ type: 'status', message: 'CSV 파일 파싱 중... (첫 실행 시 다소 시간이 걸립니다)' });
      srcRecords = loadVocRecordsFromCsv(csvPath);
      // 다음 실행을 위해 JSON 캐시 저장
      try {
        const cacheData = { version: 'ai-pmp-voc-v1.0', totalRecords: srcRecords.length, records: srcRecords };
        fs.writeFileSync(corpusPath, JSON.stringify(cacheData), 'utf-8');
        console.log(`[LocalVocImport] JSON 캐시 저장: ${srcRecords.length}건 → ${corpusPath}`);
      } catch (e) {
        console.warn('[LocalVocImport] JSON 캐시 저장 실패 (무시):', e);
      }
    }

    const records = srcRecords
      .filter(r => r.content && r.response && r.content.length >= 10 && r.response.length >= 10)
      .map((r, idx) => {
        const catParts = (r.category || '').split('>').map((s: string) => s.trim());
        return {
          petition_number: r.id || `local_${idx + 1}`,
          title: r.title || '',
          department: r.department || '영업기획처',
          category_main: catParts[0] || '',
          category_sub: catParts[1] || '',
          content: r.content,
          response: r.response,
        };
      });

    const total = records.length;
    sendEvent({ type: 'status', message: `총 ${total.toLocaleString()}건 데이터 확인. 임베딩 생성 시작...`, total });

    if (total === 0) {
      sendEvent({ type: 'error', message: '가져올 데이터가 없습니다.' });
      res.end();
      return;
    }

    let lastReported = 0;
    const result = await milvusVectorStore.bulkImportVocData(
      records,
      (processed, total) => {
        const pct = Math.floor((processed / total) * 100);
        if (pct - lastReported >= 2 || processed === total) {
          lastReported = pct;
          sendEvent({ type: 'progress', processed, total, percent: pct });
        }
      }
    );

    sendEvent({
      type: 'complete',
      message: `로컬 VOC 임포트 완료: ${result.imported.toLocaleString()}건 등록, ${result.failed}건 실패`,
      imported: result.imported,
      failed: result.failed,
      total,
    });
  } catch (error: any) {
    console.error('[LocalVocImport] 오류:', error);
    sendEvent({ type: 'error', message: error?.message || '알 수 없는 오류가 발생했습니다.' });
  } finally {
    if (clientConnected) {
      try { res.end(); } catch (e) { /* 연결 이미 종료 */ }
    }
  }
}

export async function handleVocCsvImport(req: Request, res: Response) {
  if (!req.file) {
    return res.status(400).json({ success: false, message: '파일이 업로드되지 않았습니다.' });
  }
  if (!req.file.originalname.toLowerCase().endsWith('.csv')) {
    return res.status(400).json({ success: false, message: 'CSV 파일만 업로드 가능합니다.' });
  }

  let parsed: ReturnType<typeof parseVocReplyCsv>;
  try { parsed = parseVocReplyCsv(req.file.buffer, AI_PMP_DEPTS); }
  catch(error) { return res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'CSV 파싱 실패' }); }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  let connected = true;
  res.on('close', () => { connected = false; });
  const send = (event: object) => { if (connected) res.write(`data: ${JSON.stringify(event)}\n\n`); };
  try {
    send({ type: 'status', total: parsed.records.length, message: `유효 ${parsed.records.length}건, 제외 ${parsed.rejected}건. MINON 임베딩 생성 중...` });
    const result = await milvusVectorStore.bulkImportVocData(parsed.records, (processed,total) =>
      send({ type:'progress',processed,total,percent:Math.floor(100*processed/Math.max(1,total)) }));
    send({ type:'complete', total:parsed.total, imported:result.imported, failed:result.failed,
      skipped:parsed.rejected+(result.skipped||0), message:`VOC 답변 임포트: ${result.imported}건 등록, ${result.failed}건 실패, ${parsed.rejected+(result.skipped||0)}건 제외/기등록` });
  } catch(error) { send({type:'error',message:error instanceof Error?error.message:'VOC 임포트 실패'}); }
  finally { if (connected) res.end(); }
}
