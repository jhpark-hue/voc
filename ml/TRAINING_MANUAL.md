# 답변 생성 AI 학습 매뉴얼

AI-PMP VOC 답변 생성 AI의 품질 개선을 위한 학습 데이터 관리 매뉴얼입니다.

## 📋 목차

1. [답변 학습 시스템 개요](#답변-학습-시스템-개요)
2. [답변 길이 설정](#답변-길이-설정)
3. [피드백 수집 프로세스](#피드백-수집-프로세스)
4. [학습 데이터 관리](#학습-데이터-관리)
5. [모델 재학습](#모델-재학습)

---

## 답변 학습 시스템 개요

### 시스템 구조

```
답변 생성 → 피드백 수집 → 데이터 검토 → 학습 데이터 변환 → 모델 재학습
```

### 주요 기능

1. **답변 생성**: AI가 민원에 대한 답변을 자동 생성
2. **피드백 수집**: 생성된 답변에 대한 평가 및 수정 수집
3. **데이터 관리**: 승인된 피드백을 학습 데이터로 변환
4. **모델 재학습**: 새로운 데이터로 AI 모델 성능 개선

---

## 답변 길이 설정

AI 답변 생성 시 3가지 길이 옵션을 선택할 수 있습니다:

### 1. 간단함 (short)
- **글자 수**: 1,000자 이내
- **토큰 수**: 약 500 토큰
- **용도**: 간단한 문의, 안내 사항
- **예시**: "열차 예매 취소 방법 문의", "역사 시설 이용 안내"

### 2. 보통 (medium) - 기본값
- **글자 수**: 1,000~2,000자
- **토큰 수**: 약 1,000 토큰
- **용도**: 일반적인 민원 답변
- **예시**: "열차 지연 배상 절차 설명", "운송약관 해석 안내"

### 3. 상세함 (long)
- **글자 수**: 2,000~5,000자
- **토큰 수**: 약 2,500 토큰
- **용도**: 복잡한 민원, 상세한 설명 필요 시
- **예시**: "환불 절차 전체 가이드", "특별 운임 적용 조건 전체 안내"

### API 사용 예시

```javascript
// 답변 생성 요청
POST /api/petitions/:id/response
{
  "tone": "formal",
  "length": "long"  // short, medium, long 중 선택
}
```

---

## 피드백 수집 프로세스

### 1. 답변 생성 후 피드백

답변을 생성한 후, 담당자가 다음 정보를 제공할 수 있습니다:

#### 피드백 유형
- **positive**: 답변이 적절함 (그대로 사용)
- **negative**: 답변이 부적절함
- **edited**: 답변을 수정하여 사용

#### 피드백 데이터 구조

```json
{
  "responseId": "답변 ID",
  "petitionId": "민원 ID",
  "petitionContent": "민원 내용",
  "department": "담당 부서",
  "category": "카테고리",
  "aiGeneratedResponse": "AI가 생성한 원본 답변",
  "humanEditedResponse": "사람이 수정한 답변 (옵션)",
  "feedbackType": "positive | negative | edited",
  "rating": "1-5점 평가 (옵션)",
  "comments": "코멘트 (옵션)"
}
```

### 2. API를 통한 피드백 저장

```bash
# 피드백 저장
POST /api/responses/:responseId/feedback
```

```javascript
// 요청 예시
{
  "petitionId": "petition-123",
  "petitionContent": "열차 지연 관련 문의입니다...",
  "department": "영업기획처",
  "category": "train-delay",
  "aiGeneratedResponse": "안녕하십니까. 평소 AI-PMP를 이용해 주셔서...",
  "humanEditedResponse": "안녕하십니까. 귀하의 문의사항에 대해...",
  "feedbackType": "edited",
  "rating": "4",
  "comments": "전문 용어를 좀 더 쉽게 풀어서 설명했습니다."
}
```

---

## 학습 데이터 관리

### 1. 피드백 조회

```bash
# 전체 피드백 조회
GET /api/training/feedbacks
```

응답 예시:
```json
[
  {
    "id": "fb-001",
    "petitionContent": "...",
    "aiGeneratedResponse": "...",
    "humanEditedResponse": "...",
    "feedbackType": "edited",
    "usedForTraining": "pending",  // pending | approved | rejected
    "createdAt": "2025-09-30T..."
  }
]
```

### 2. 학습 데이터 승인/거부

피드백 검토 후 학습 데이터로 사용할지 결정:

```bash
# 피드백 상태 업데이트
PATCH /api/training/feedbacks/:id/status
{
  "usedForTraining": "approved"  // approved | rejected
}
```

### 3. 학습 데이터 내보내기

승인된 피드백을 학습 데이터 형식으로 내보내기:

```bash
# 승인된 학습 데이터 내보내기
GET /api/training/export
```

응답:
```json
{
  "totalSamples": 150,
  "samples": [
    {
      "text": "민원 내용",
      "department": "영업기획처",
      "response": "최종 승인된 답변",
      "category": "ticket-booking"
    }
  ]
}
```

### 4. Python 스크립트로 데이터 준비

```bash
# 학습 데이터 자동 준비
python3 ml/scripts/prepare-training-data.py

# 특정 API URL 지정
python3 ml/scripts/prepare-training-data.py http://your-server:5000
```

실행 결과:
- `ml/data/response-training-data.json` 파일 생성
- 부서별, 카테고리별 통계 출력

---

## 모델 재학습

### 1. 학습 데이터 준비

```bash
# 1단계: API에서 학습 데이터 가져오기
python3 ml/scripts/prepare-training-data.py

# 2단계: 기존 데이터와 병합 (필요시)
python3 ml/scripts/merge-training-data.py
```

### 2. 답변 생성 모델 재학습

현재는 부서 분류 모델(Naive Bayes)만 구현되어 있습니다.
답변 생성은 벡터 유사도 검색 기반으로 작동합니다.

#### 벡터 데이터베이스 업데이트

```bash
# Milvus 벡터 DB에 새 학습 데이터 추가
POST /api/admin/import-training-data
```

### 3. 미래: 답변 생성 전용 모델

10,000개 이상의 학습 데이터가 확보되면 답변 생성 전용 모델 학습 가능:

```bash
# LSTM 답변 생성 모델 학습 (미래)
python3 ml/scripts/train-response-lstm.py

# KoBERT 답변 생성 모델 학습 (미래)
python3 ml/scripts/train-response-kobert.py
```

---

## 기관별 답변 특화 학습

### 개요

AI-PMP는 고유한 답변 스타일과 전문 용어를 사용합니다.
피드백 데이터를 통해 AI-PMP 특성을 학습할 수 있습니다.

### 부서별 학습 전략

#### 1. 부서별 데이터 분리

```python
# 부서별 학습 데이터 분리
departments = {}
for sample in training_data:
    dept = sample['department']
    if dept not in departments:
        departments[dept] = []
    departments[dept].append(sample)
```

#### 2. 전문 용어 사전 구축

각 부서의 자주 사용되는 전문 용어를 추출:

```python
# 부서별 키워드 추출
from collections import Counter

dept_keywords = {}
for dept, samples in departments.items():
    words = []
    for s in samples:
        words.extend(s['response'].split())
    dept_keywords[dept] = Counter(words).most_common(50)
```

#### 3. 답변 템플릿 학습

수정된 답변 패턴을 분석하여 템플릿화:

- **시작 인사**: "안녕하십니까. AI-PMP를 이용해 주셔서 감사합니다..."
- **본문 구조**: 운송약관 → 절차 → 참고사항
- **마무리**: "추가 문의사항이 있으시면 고객센터로..."

### 실전 예시

#### 시나리오: 영업기획처 답변 특화

1. **데이터 수집**: 영업기획처 관련 피드백 1,000건 수집
2. **패턴 분석**: 
   - 예매/환불 관련 → 운송약관 인용 비율 높음
   - 요금 관련 → 절차 단계별 설명 많음
3. **모델 적용**:
   - 벡터 검색 시 부서 필터 강화
   - 프롬프트에 부서별 가이드라인 추가

```javascript
// 부서별 프롬프트 커스터마이징
const deptGuidelines = {
  "영업기획처": "관련 운송약관을 반드시 명시하고, 예매/환불 절차를 단계별로 설명하세요.",
  "승무처": "승무원 서비스 기준과 응대 절차를 구체적으로 제시하세요.",
  "차량기술처": "열차 시설 관련 기술적 설명과 점검 절차를 안내하세요.",
  // ...
};
```

---

## 품질 관리 체크리스트

### 피드백 검토 시 확인사항

- [ ] 답변이 정확한 정보를 포함하는가?
- [ ] 관련 운송약관이나 규정이 올바르게 인용되었는가?
- [ ] 절차나 방법이 명확하게 설명되었는가?
- [ ] 전문 용어가 적절하게 사용되었는가?
- [ ] 문장이 자연스럽고 이해하기 쉬운가?
- [ ] 부서의 답변 스타일에 부합하는가?

### 학습 데이터 승인 기준

#### 승인 (approved)
- 수정된 답변이 모범 답변으로 활용 가능
- 정확성과 완성도가 높음
- 유사한 민원에 재사용 가능

#### 거부 (rejected)
- 답변이 부정확하거나 불완전함
- 개인정보나 민감정보 포함
- 특수한 케이스로 일반화 불가

---

## 모니터링 및 평가

### 성능 지표

1. **답변 채택률**: 수정 없이 사용된 답변 비율
2. **평균 평점**: 피드백 평점 평균 (1-5점)
3. **학습 데이터 증가율**: 월별 승인된 학습 데이터 수
4. **부서별 품질**: 부서별 답변 만족도

### 정기 리뷰

- **주간**: 피드백 검토 및 승인
- **월간**: 학습 데이터 업데이트 및 성능 평가
- **분기**: 모델 재학습 및 성능 개선

---

## 문의 및 지원

시스템 관련 문의사항은 다음으로 연락주세요:
- 이메일: jh.park@aiatena.com
- 기술 지원: AI ATENA 개발팀

---

**버전**: 1.5  
**최종 업데이트**: 2025년 11월 25일
