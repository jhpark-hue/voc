// Basic Analytics without AI - Simple Counting and Aggregation Only
// Performance comparison baseline

import type { Petition, Response } from "@shared/schema";

export interface BasicAnalyticsResult {
  keyword_analysis: BasicKeywordAnalysis[];
  department_analysis: BasicDepartmentAnalysis[];
  time_analysis: BasicTimeAnalysis;
  completion_metrics: BasicCompletionMetrics;
  processing_time_ms: number;
}

export interface BasicKeywordAnalysis {
  keyword: string;
  frequency: number;
  departments: string[];
}

export interface BasicDepartmentAnalysis {
  department: string;
  petition_count: number;
  responded_count: number;
  completion_rate: number;
}

export interface BasicTimeAnalysis {
  total_petitions: number;
  last_7_days: number;
  last_30_days: number;
  last_90_days: number;
  avg_response_days: number;
}

export interface BasicCompletionMetrics {
  total: number;
  received: number;
  completed: number;
  in_progress: number;
  pending: number;
  completion_rate: number;
}

/**
 * Basic keyword extraction - simple word splitting and frequency counting
 * No NLP, no stemming, no preprocessing
 */
function extractBasicKeywords(petitions: Petition[]): Map<string, { count: number; depts: Set<string> }> {
  const keywordMap = new Map<string, { count: number; depts: Set<string> }>();
  
  for (const petition of petitions) {
    const content = petition.content || '';
    const title = petition.title || '';
    const text = (content + ' ' + title).toLowerCase();
    
    // Simple word extraction - split by spaces and punctuation
    const words = text.split(/[\s,\.!?\(\)\[\]]+/).filter(word => 
      word.length >= 2 && word.length <= 15
    );
    
    for (const word of words) {
      if (!keywordMap.has(word)) {
        keywordMap.set(word, { count: 0, depts: new Set() });
      }
      const data = keywordMap.get(word)!;
      data.count++;
      data.depts.add(petition.department || '일반');
    }
  }
  
  return keywordMap;
}

/**
 * Basic department analysis - simple counting
 */
function analyzeDepartments(
  petitions: Petition[], 
  responses: Response[]
): BasicDepartmentAnalysis[] {
  const deptMap = new Map<string, { total: number; responded: number }>();
  const respondedPetitionIds = new Set(responses.map(r => r.petitionId));
  
  for (const petition of petitions) {
    if (petition.status === '임시저장') continue;
    
    const dept = petition.department || '일반';
    const data = deptMap.get(dept) || { total: 0, responded: 0 };
    data.total++;
    if (respondedPetitionIds.has(petition.id)) {
      data.responded++;
    }
    deptMap.set(dept, data);
  }
  
  return Array.from(deptMap.entries()).map(([department, data]) => ({
    department,
    petition_count: data.total,
    responded_count: data.responded,
    completion_rate: data.total > 0 ? (data.responded / data.total) * 100 : 0
  })).sort((a, b) => b.petition_count - a.petition_count);
}

/**
 * Basic time analysis - simple date calculations
 */
function analyzeTimeMetrics(petitions: Petition[], responses: Response[]): BasicTimeAnalysis {
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const receivedPetitions = petitions.filter(p => p.status !== '임시저장');
  
  let last7Days = 0;
  let last30Days = 0;
  let last90Days = 0;
  let totalResponseDays = 0;
  let responseCount = 0;
  
  for (const petition of receivedPetitions) {
    if (!petition.createdAt) continue;
    
    const petitionTime = new Date(petition.createdAt).getTime();
    const daysAgo = (now - petitionTime) / day;
    
    if (daysAgo <= 7) last7Days++;
    if (daysAgo <= 30) last30Days++;
    if (daysAgo <= 90) last90Days++;
    
    // Calculate response time if completed
    const response = responses.find(r => r.petitionId === petition.id);
    if (response && response.createdAt && petition.createdAt) {
      const responseTime = new Date(response.createdAt).getTime();
      const responseDays = (responseTime - petitionTime) / day;
      totalResponseDays += responseDays;
      responseCount++;
    }
  }
  
  return {
    total_petitions: receivedPetitions.length,
    last_7_days: last7Days,
    last_30_days: last30Days,
    last_90_days: last90Days,
    avg_response_days: responseCount > 0 ? totalResponseDays / responseCount : 0
  };
}

/**
 * Basic completion metrics - simple status counting
 */
function calculateCompletionMetrics(petitions: Petition[]): BasicCompletionMetrics {
  const total = petitions.length;
  const received = petitions.filter(p => p.status !== '임시저장').length;
  const completed = petitions.filter(p => p.status === '완료').length;
  const inProgress = petitions.filter(p => p.status === '처리중').length;
  const pending = petitions.filter(p => p.status === '접수').length;
  
  return {
    total,
    received,
    completed,
    in_progress: inProgress,
    pending,
    completion_rate: received > 0 ? (completed / received) * 100 : 0
  };
}

/**
 * Generate basic analytics without AI
 * Only uses simple counting, frequency analysis, and basic statistics
 */
export async function generateBasicAnalytics(
  petitions: Petition[],
  responses: Response[]
): Promise<BasicAnalyticsResult> {
  const startTime = performance.now();
  
  // Filter out draft petitions
  const receivedPetitions = petitions.filter(p => p.status !== '임시저장');
  
  // 1. Basic keyword extraction - top 30 by frequency
  const keywordMap = extractBasicKeywords(receivedPetitions);
  const keyword_analysis: BasicKeywordAnalysis[] = Array.from(keywordMap.entries())
    .map(([keyword, data]) => ({
      keyword,
      frequency: data.count,
      departments: Array.from(data.depts)
    }))
    .sort((a, b) => b.frequency - a.frequency)
    .slice(0, 30);
  
  // 2. Department analysis
  const department_analysis = analyzeDepartments(receivedPetitions, responses);
  
  // 3. Time analysis
  const time_analysis = analyzeTimeMetrics(receivedPetitions, responses);
  
  // 4. Completion metrics
  const completion_metrics = calculateCompletionMetrics(petitions);
  
  const endTime = performance.now();
  const processing_time_ms = endTime - startTime;
  
  return {
    keyword_analysis,
    department_analysis,
    time_analysis,
    completion_metrics,
    processing_time_ms
  };
}

/**
 * Generate basic knowledge graph without AI
 * Simple node/link counting based on co-occurrence
 */
export interface BasicKnowledgeGraphResult {
  nodes: Array<{ id: string; type: string; count: number }>;
  links: Array<{ source: string; target: string; strength: number }>;
  processing_time_ms: number;
}

export async function generateBasicKnowledgeGraph(
  petitions: Petition[],
  responses: Response[]
): Promise<BasicKnowledgeGraphResult> {
  const startTime = performance.now();
  
  const receivedPetitions = petitions.filter(p => p.status !== '임시저장');
  const nodes: Array<{ id: string; type: string; count: number }> = [];
  const links: Array<{ source: string; target: string; strength: number }> = [];
  
  // Department nodes
  const deptCounts = new Map<string, number>();
  for (const petition of receivedPetitions) {
    const dept = petition.department || '일반';
    deptCounts.set(dept, (deptCounts.get(dept) || 0) + 1);
  }
  
  Array.from(deptCounts.entries()).forEach(([dept, count]) => {
    nodes.push({ id: dept, type: 'department', count });
  });
  
  // Simple department co-occurrence links
  const coOccurrence = new Map<string, number>();
  for (const petition of receivedPetitions) {
    const mainDept = petition.department || '일반';
    const collabDepts = petition.collaborativeDepartments || [];
    
    for (const collabDept of collabDepts) {
      const key = [mainDept, collabDept].sort().join('->');
      coOccurrence.set(key, (coOccurrence.get(key) || 0) + 1);
    }
  }
  
  Array.from(coOccurrence.entries()).forEach(([key, count]) => {
    const [source, target] = key.split('->');
    links.push({ source, target, strength: count });
  });
  
  const endTime = performance.now();
  
  return {
    nodes,
    links,
    processing_time_ms: endTime - startTime
  };
}
