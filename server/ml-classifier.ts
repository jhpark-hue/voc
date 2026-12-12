import { spawn } from 'child_process';

export interface MLClassificationResult {
  success: boolean;
  department: string;
  confidence: number;
  topDepartments?: Array<{
    department: string;
    confidence: number;
  }>;
  method?: string;
  error?: string;
  collaborativeDepartments?: string[];
}

/**
 * ML 모델을 사용하여 부서 분류
 * Python ML 모델 (Naive Bayes + TF-IDF)을 호출하여 92% 정확도로 분류
 */
export async function classifyDepartmentML(petitionContent: string): Promise<MLClassificationResult> {
  return new Promise((resolve) => {
    try {
      // Python 스크립트 실행
      const python = spawn('python3', ['ml/scripts/ml-predict.py', petitionContent]);
      
      let stdout = '';
      let stderr = '';
      
      python.stdout.on('data', (data) => {
        stdout += data.toString();
      });
      
      python.stderr.on('data', (data) => {
        stderr += data.toString();
      });
      
      python.on('close', (code) => {
        if (code !== 0) {
          console.error('[ML] Python 종료 코드:', code);
          console.error('[ML] stderr:', stderr);
          console.error('[ML] stdout:', stdout);
          resolve({
            success: false,
            department: '영업기획처',
            confidence: 0,
            error: `ML 모델 실행 실패 (exit code: ${code})`
          });
          return;
        }
        
        try {
          console.log('[ML] Python stdout:', stdout);
          const result = JSON.parse(stdout) as MLClassificationResult;
          
          // 협의 부서 식별 (신뢰도 0.60 이상인 부서들 - 정확도 향상을 위해 상향 조정)
          if (result.success && result.topDepartments) {
            const collaborativeDepartments = result.topDepartments
              .filter(d => d.confidence >= 0.60 && d.department !== result.department)
              .map(d => d.department);
            
            result.collaborativeDepartments = collaborativeDepartments;
          }
          
          resolve(result);
        } catch (error) {
          console.error('ML 결과 파싱 실패:', error);
          resolve({
            success: false,
            department: '영업기획처',
            confidence: 0,
            error: 'ML 결과 파싱 실패'
          });
        }
      });
      
      // 타임아웃 설정 (5초)
      setTimeout(() => {
        python.kill();
        resolve({
          success: false,
          department: '영업기획처',
          confidence: 0,
          error: 'ML 모델 응답 시간 초과'
        });
      }, 5000);
      
    } catch (error) {
      console.error('ML 분류 오류:', error);
      resolve({
        success: false,
        department: '영업기획처',
        confidence: 0,
        error: String(error)
      });
    }
  });
}

/**
 * ML 모델 기반 부서 추천 (기존 getDepartmentRecommendation 대체)
 */
export async function getDepartmentRecommendationML(petitionContent: string) {
  if (process.env.MINON_MODEL) {
    const { getDepartmentRecommendation } = await import('./milvus-vector-store');
    const result = await getDepartmentRecommendation(petitionContent);
    return { ...result, collaborativeDepartments: result.collaborativeDepartments || [],
      method: 'MINON distance-weighted nearest-neighbor recommendation' };
  }
  const mlResult = await classifyDepartmentML(petitionContent);
  
  return {
    department: mlResult.department,
    confidence: mlResult.confidence,
    collaborativeDepartments: mlResult.collaborativeDepartments || [],
    reasoning: mlResult.success 
      ? `ML 모델 분류 (정확도: 92%, 신뢰도: ${(mlResult.confidence * 100).toFixed(1)}%)`
      : `ML 모델 실패, 기본 부서로 폴백`,
    method: mlResult.method || 'ML Fallback'
  };
}
