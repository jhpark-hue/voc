// 학습 데이터 로더 및 관리 시스템
import { readFileSync, existsSync } from 'fs';
import { type ResponseTemplate, type InsertResponseTemplate } from "../shared/schema";
import { generateTextEmbedding } from "./similarity-search";
import { randomUUID } from "crypto";
import { parse as csvParse } from 'csv-parse/sync';
import * as iconv from 'iconv-lite';
import { getAllVocTemplates, type VocTemplateData } from "../shared/voc-standard-templates";

// 학습 데이터 캐시
let trainingDataCache: ResponseTemplate[] | null = null;

// AI-PMP VOC 표준 템플릿 기반 기본 학습 데이터
function getDefaultTrainingData(): InsertResponseTemplate[] {
  const vocTemplates = getAllVocTemplates();
  return vocTemplates.map(template => ({
    inquiryContent: template.inquiryContent,
    department: template.department,
    responseContent: template.responseContent,
    category: template.category,
    keywords: template.keywords
  }));
}

// 학습 데이터 로드
export function loadTrainingData(): ResponseTemplate[] {
  // 캐시에서 반환
  if (trainingDataCache) {
    return trainingDataCache;
  }

  let trainingData: ResponseTemplate[] = [];

  // CSV 파일에서 학습 데이터 로드 시도
  try {
    const csvPath = 'data/answer_templates.csv';
    if (existsSync(csvPath)) {
      // 한국어 인코딩으로 파일 읽기 (안전한 fallback 포함)
      const buffer = readFileSync(csvPath);
      let csvContent: string;
      try {
        csvContent = iconv.decode(buffer, 'euc-kr');
      } catch (iconvError) {
        // iconv 실패시 UTF-8로 시도
        console.warn('EUC-KR decoding failed, trying UTF-8:', iconvError);
        csvContent = buffer.toString('utf-8');
      }
      
      const records = csvParse(csvContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true
      });
      
      trainingData = records.map((record: any) => {
        const inquiryContent = record['문의내용'] || record['질의내용'] || record['내용'] || '';
        const responseContent = record['답변내용'] || record['답변'] || record['응답'] || '';
        const department = record['담당부서'] || record['부서'] || '영업기획처';
        const category = record['분류'] || record['카테고리'] || '일반';
        
        if (inquiryContent && responseContent) {
          return {
            id: randomUUID(),
            inquiryContent: inquiryContent.trim(),
            responseContent: responseContent.trim(),
            department: department.trim(),
            category: category.trim(),
            keywords: extractKeywordsFromContent(inquiryContent),
            embedding: generateTextEmbedding(inquiryContent),
            createdAt: new Date(),
            updatedAt: new Date()
          } as ResponseTemplate;
        }
        return null;
      }).filter((item): item is ResponseTemplate => item !== null);
      
      console.log(`CSV 파일에서 ${trainingData.length}개의 학습 데이터를 로드했습니다.`);
    }
    
    // JSON 백업 파일도 확인
    if (trainingData.length === 0 && existsSync('data/training-data.json')) {
      const fileContent = readFileSync('data/training-data.json', 'utf-8');
      const loadedData = JSON.parse(fileContent);
      trainingData = loadedData.map((item: any) => ({
        id: item.id || randomUUID(),
        ...item,
        embedding: item.embedding || generateTextEmbedding(item.inquiryContent)
      }));
      console.log(`JSON 파일에서 ${trainingData.length}개의 학습 데이터를 로드했습니다.`);
    }
  } catch (error) {
    console.warn('학습 데이터 파일 로드 실패, VOC 표준 템플릿 사용:', error);
  }

  // 파일에서 로드 실패 시 VOC 표준 템플릿 사용
  if (trainingData.length === 0) {
    const defaultData = getDefaultTrainingData();
    trainingData = defaultData.map(item => ({
      id: randomUUID(),
      ...item,
      keywords: item.keywords || null,
      embedding: generateTextEmbedding(item.inquiryContent),
      createdAt: new Date(),
      updatedAt: new Date()
    } as ResponseTemplate));
    console.log(`VOC 표준 템플릿에서 ${trainingData.length}개의 학습 데이터를 로드했습니다.`);
  }

  // 캐시에 저장
  trainingDataCache = trainingData;
  return trainingData;
}

// 새로운 학습 데이터 추가
export function addTrainingData(newData: InsertResponseTemplate): ResponseTemplate {
  const template: ResponseTemplate = {
    id: randomUUID(),
    inquiryContent: newData.inquiryContent,
    department: newData.department,
    responseContent: newData.responseContent,
    category: newData.category,
    keywords: newData.keywords && Array.isArray(newData.keywords) ? [...newData.keywords] : null,
    embedding: generateTextEmbedding(newData.inquiryContent),
    createdAt: new Date(),
    updatedAt: new Date()
  };

  if (trainingDataCache) {
    trainingDataCache.push(template);
  }

  return template;
}

// 학습 데이터 통계
export function getTrainingDataStats() {
  const data = loadTrainingData();
  const stats = {
    total: data.length,
    byDepartment: {} as Record<string, number>,
    byCategory: {} as Record<string, number>
  };

  data.forEach(item => {
    stats.byDepartment[item.department] = (stats.byDepartment[item.department] || 0) + 1;
    stats.byCategory[item.category] = (stats.byCategory[item.category] || 0) + 1;
  });

  return stats;
}

// 학습 데이터 캐시 초기화
export function clearTrainingDataCache() {
  trainingDataCache = null;
}

// AI-PMP VOC 관련 키워드 추출
function extractKeywordsFromContent(text: string): string[] {
  const keywords: string[] = [];
  
  // AI-PMP VOC 관련 키워드 패턴
  const patterns = [
    /승차권[가-힣]*/g,
    /환불[가-힣]*/g,
    /예약[가-힣]*/g,
    /결제[가-힣]*/g,
    /지연[가-힣]*/g,
    /배차[가-힣]*/g,
    /할인[가-힣]*/g,
    /정기권[가-힣]*/g,
    /회수권[가-힣]*/g,
    /마일리지[가-힣]*/g,
    /회원[가-힣]*/g,
    /열차[가-힣]*/g,
    /좌석[가-힣]*/g,
    /운행[가-힣]*/g,
    /수수료[가-힣]*/g,
    /카드[가-힣]*/g,
    /취소[가-힣]*/g,
    /변경[가-힣]*/g,
    /AI-PMP[가-힣]*/gi,
    /AI-PMP[가-힣]*/gi,
    /고객[가-힣]*/g,
    /문의[가-힣]*/g,
    /안내[가-힣]*/g,
    /서비스[가-힣]*/g,
    /이용[가-힣]*/g
  ];
  
  patterns.forEach(pattern => {
    const matches = text.match(pattern);
    if (matches) {
      keywords.push(...matches);
    }
  });
  
  return Array.from(new Set(keywords)); // 중복 제거
}
