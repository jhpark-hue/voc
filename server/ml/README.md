# GPU 기반 임베딩 모델 학습

이 디렉토리는 LSTM과 KoBERT 임베딩 모델을 GPU로 학습하기 위한 스크립트를 포함합니다.

## 준비사항

### 1. 학습 데이터 준비

관리자 대시보드에서 "학습 데이터 내보내기" 기능을 사용하여 `training_data.json` 파일을 생성합니다.

### 2. Docker GPU 환경 설정

```bash
# Docker 이미지 빌드
cd server/ml
docker build -f Dockerfile.gpu -t acrm-gpu-trainer .
```

## 사용 방법

### Option 1: Docker로 실행 (권장)

```bash
# LSTM 모델 학습
docker run --gpus all -v $(pwd)/data:/data -v $(pwd)/models:/models \
  acrm-gpu-trainer bash train.sh /data/training_data.json lstm 10 16 0.001 /models

# KoBERT 모델 학습
docker run --gpus all -v $(pwd)/data:/data -v $(pwd)/models:/models \
  acrm-gpu-trainer bash train.sh /data/training_data.json kobert 5 16 0.00002 /models
```

### Option 2: 직접 Python 스크립트 실행

```bash
# 의존성 설치
pip install -r requirements.txt

# LSTM 모델 학습
python3 train_embeddings.py \
  --data ./data/training_data.json \
  --model lstm \
  --epochs 10 \
  --batch-size 16 \
  --lr 0.001 \
  --gpu \
  --output ./models

# KoBERT 모델 학습
python3 train_embeddings.py \
  --data ./data/training_data.json \
  --model kobert \
  --epochs 5 \
  --batch-size 16 \
  --lr 0.00002 \
  --gpu \
  --output ./models
```

## 학습 파라미터

### LSTM 모델
- **epochs**: 10-20 (기본값: 10)
- **batch_size**: 16-32 (기본값: 16)
- **learning_rate**: 0.001-0.01 (기본값: 0.001)
- **embedding_dim**: 256 (코드 내 설정)
- **hidden_dim**: 256 (코드 내 설정)

### KoBERT 모델
- **epochs**: 3-5 (기본값: 5)
- **batch_size**: 8-16 (기본값: 16)
- **learning_rate**: 1e-5 ~ 5e-5 (기본값: 2e-5)

## 출력 파일

학습이 완료되면 다음 파일들이 생성됩니다:

- `lstm_final.pth` 또는 `kobert_final.pth`: 최종 학습된 모델
- `lstm_best.pth` 또는 `kobert_best.pth`: 검증 정확도가 가장 높은 모델
- `label_encoder.json`: 부서 레이블 인코딩 정보

## GPU 요구사항

- NVIDIA GPU with CUDA support
- CUDA 11.8 이상
- cuDNN 8.0 이상
- 최소 8GB GPU 메모리 (KoBERT의 경우 권장 12GB 이상)

## 학습 데이터 형식

```json
[
  {
    "content": "민원 내용...",
    "department": "기획조정실"
  },
  {
    "petitionContent": "민원 내용...",
    "department": "정보화담당관"
  }
]
```

## 모델 통합

학습된 모델을 시스템에 통합하려면:

1. 학습된 `.pth` 파일을 적절한 위치에 배치
2. 모델 로딩 코드를 백엔드에 추가
3. 추론 API 구현
4. 정확도 재측정으로 성능 검증

## 문제 해결

### GPU 메모리 부족
- `--batch-size`를 줄이세요 (예: 8 또는 4)
- 그래디언트 누적 사용 고려

### 학습 속도가 느림
- GPU가 제대로 인식되었는지 확인: `nvidia-smi`
- CUDA와 PyTorch 버전 호환성 확인

### 과적합 문제
- 에폭 수를 줄이세요
- 드롭아웃 비율을 높이세요
- 학습 데이터를 더 확보하세요
