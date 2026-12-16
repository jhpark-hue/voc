# ML 부서 분류 시스템

AI-PMP VOC 부서 자동 분류를 위한 머신러닝 시스템입니다.

## 📊 현재 모델 성능

| 모델 | 정확도 | 학습 데이터 | 상태 |
|------|--------|-------------|------|
| **Naive Bayes** | **92%** | 5,000개+ | ✅ 운영 중 |
| LSTM | 예상 93-96% | 10,000개+ 필요 | ⏳ 준비 완료 |
| KoBERT | 예상 94-97% | 10,000개+ 필요 | ⏳ 준비 완료 |

## 📁 디렉토리 구조

```
ml/
├── scripts/           # 학습 및 예측 스크립트
│   ├── train-aipmp-classifier.py # AI-PMP 분류기 학습
│   ├── train-lstm.py             # LSTM 학습 (GPU 권장)
│   ├── train-kobert.py           # KoBERT 학습 (GPU 필수)
│   └── ml-predict.py             # 운영용 예측 스크립트
├── models/            # 학습된 모델 저장
│   └── ml_classifier.pkl         # 현재 Naive Bayes 모델
├── data/              # 학습 데이터
│   └── training-data.json        # JSON 형식 학습 데이터
└── docker/            # Docker 설정
    ├── Dockerfile.ml-training    # ML 학습용 Dockerfile (GPU)
    └── requirements-ml.txt       # Python 패키지
```

## 🚀 빠른 시작

### 1. Naive Bayes 모델 학습 (현재 운영 중)

```bash
# 학습 데이터 준비 (CSV → JSON 변환 필요)
python3 ml/scripts/train-aipmp-classifier.py
```

### 2. LSTM 모델 학습 (10,000개 이상 데이터 필요)

```bash
# Docker GPU 환경에서 실행 (권장)
docker-compose --profile training run --rm ml-trainer /app/ml/scripts/train-lstm.py

# 또는 로컬 환경
python3 ml/scripts/train-lstm.py
```

### 3. KoBERT 모델 학습 (10,000개 이상 데이터 필요)

```bash
# Docker GPU 환경에서 실행 (필수)
docker-compose --profile training run --rm ml-trainer /app/ml/scripts/train-kobert.py

# 또는 로컬 환경 (GPU 필수)
python3 ml/scripts/train-kobert.py
```

## 🐳 Docker 기반 학습 환경

### GPU 지원 Docker 설정

```bash
# ML 학습 이미지 빌드
docker-compose --profile training build ml-trainer

# LSTM 학습 실행
docker-compose --profile training run --rm ml-trainer /app/ml/scripts/train-lstm.py

# KoBERT 학습 실행
docker-compose --profile training run --rm ml-trainer /app/ml/scripts/train-kobert.py
```

### 필수 요구사항

- **NVIDIA GPU**: CUDA 11.8 이상
- **Docker**: 20.10 이상
- **nvidia-docker2**: GPU 컨테이너 지원
- **학습 데이터**: 최소 10,000개 (LSTM/KoBERT)

## 📈 모델 업그레이드 로드맵

### Phase 1: Naive Bayes (완료 ✅)
- ✅ 92% 정확도 달성
- ✅ 5,000개 데이터로 학습
- ✅ 운영 환경 배포

### Phase 2: LSTM (데이터 수집 중 ⏳)
- 목표: 10,000개 이상 학습 데이터 확보
- 예상 정확도: 93-96%
- GPU 학습 환경 준비 완료

### Phase 3: KoBERT (미래 계획 🎯)
- 목표: 50,000개 이상 학습 데이터
- 예상 정확도: 94-97%
- 한국어 최적화 사전학습 모델 활용

## 📊 학습 데이터 형식

### training-data.json 예시

```json
[
  {
    "text": "열차 예매 취소하고 싶습니다",
    "department": "영업기획처"
  },
  {
    "text": "승무원 서비스가 매우 친절했습니다",
    "department": "승무처"
  }
]
```

### CSV → JSON 변환

```python
import json
import pandas as pd

# CSV 로드
df = pd.read_csv('petitions.csv')

# JSON 형식으로 변환
training_data = []
for _, row in df.iterrows():
    training_data.append({
        'text': row['content'],
        'department': row['department']
    })

# 저장
with open('ml/data/training-data.json', 'w', encoding='utf-8') as f:
    json.dump(training_data, f, ensure_ascii=False, indent=2)
```

## 🔧 모델 통합 가이드

### Node.js에서 ML 모델 사용

```typescript
import { classifyDepartmentML } from './ml-classifier';

const result = await classifyDepartmentML('민원 내용 텍스트');
console.log(result);
// {
//   success: true,
//   department: '영업기획처',
//   confidence: 0.92,
//   topDepartments: [...],
//   method: 'ML (Naive Bayes)'
// }
```

## 📝 라이센스

AI-PMP 내부 사용 전용

---

**작성자**: jh.park@aiatena.com  
**최종 업데이트**: 2025-11-25
