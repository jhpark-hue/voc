#!/usr/bin/env python3
"""
KoBERT 기반 부서 분류 모델 학습
- NVIDIA GPU (CUDA) 자동 감지 → 없으면 CPU 폴백
- NVIDIA T600 (4GB VRAM): AMP(혼합 정밀도) + 배치 16~32
- CPU 폴백: 배치 8~16, Intel/AMD 전 코어 활용
- 학습 후 ONNX 변환으로 빠른 추론 지원
"""

import os
import sys
import json
import pickle
import subprocess
import numpy as np

# 스레드 최적화 (CPU/GPU 공통)
cpu_cores = os.cpu_count() or 4
os.environ['OMP_NUM_THREADS'] = str(cpu_cores)
os.environ['MKL_NUM_THREADS'] = str(cpu_cores)
os.environ['OPENBLAS_NUM_THREADS'] = str(cpu_cores)
os.environ['TOKENIZERS_PARALLELISM'] = 'false'

import torch
import torch.nn as nn
from torch.utils.data import Dataset, DataLoader
from transformers import (
    BertTokenizer,
    BertForSequenceClassification,
    AdamW,
    get_linear_schedule_with_warmup
)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder
from sklearn.metrics import accuracy_score, classification_report
from tqdm import tqdm

# ── NVIDIA GPU 자동 감지 ────────────────────────────────────────────────────
USE_GPU = False
GPU_NAME = ""
GPU_VRAM_MB = 0
DEVICE_NAME = f"CPU ({cpu_cores}코어)"

if torch.cuda.is_available():
    try:
        result = subprocess.run(
            ['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
            capture_output=True, text=True, timeout=5
        )
        if result.returncode == 0:
            parts = result.stdout.strip().split('\n')[0].split(',')
            GPU_NAME = parts[0].strip()
            GPU_VRAM_MB = int(parts[1].strip()) if len(parts) > 1 else 0
        USE_GPU = True
        DEVICE_NAME = f"NVIDIA {GPU_NAME} (CUDA, {GPU_VRAM_MB}MB VRAM)" if GPU_NAME else "NVIDIA GPU (CUDA)"
    except Exception as e:
        print(f"  [GPU] nvidia-smi 조회 실패 (무시): {e}")
        USE_GPU = True
        DEVICE_NAME = "NVIDIA GPU (CUDA)"

device = torch.device('cuda' if USE_GPU else 'cpu')

if not USE_GPU:
    torch.set_num_threads(cpu_cores)
    torch.set_num_interop_threads(max(1, cpu_cores // 2))

# AMP (Automatic Mixed Precision) — T600 이하 VRAM 절약 + 속도 향상
USE_AMP = USE_GPU and GPU_VRAM_MB <= 6144  # 6GB 이하에서 AMP 활성화
scaler = torch.cuda.amp.GradScaler() if USE_AMP else None

print("=" * 80)
if USE_GPU:
    print("KoBERT 기반 부서 분류 모델 학습 (NVIDIA GPU 가속)")
else:
    print("KoBERT 기반 부서 분류 모델 학습 (CPU 최적화 버전)")
print("=" * 80)
print()
print(f"실행 환경: {DEVICE_NAME}")
print(f"PyTorch 버전: {torch.__version__}")
if USE_GPU:
    print(f"AMP (혼합 정밀도): {'활성화' if USE_AMP else '비활성화'}")
    print(f"예상 학습 시간: 3,000건 × 10 epoch 기준 약 10~30분")
else:
    print(f"사용 코어: {cpu_cores}개")
    print(f"예상 학습 시간: 3,000건 × 10 epoch 기준 약 2~4시간 ({cpu_cores}코어 기준)")
print("   학습 중 Ctrl+C로 중단 가능 (진행된 epoch까지 저장)")
print()

# 1. 데이터 로드
print("📊 학습 데이터 로딩...")
data_path = 'ml/data/training-data.json'
if not os.path.exists(data_path):
    print(f"❌ 학습 데이터 파일 없음: {data_path}")
    sys.exit(1)

with open(data_path, 'r', encoding='utf-8') as f:
    training_data = json.load(f)

texts = [item['text'] for item in training_data]
labels = [item['department'] for item in training_data]

print(f"✅ 학습 데이터 {len(texts)}개 로드 완료")
print(f"   부서 수: {len(set(labels))}개")
print()

if len(texts) < 500:
    print("⚠️  경고: KoBERT 모델은 최소 500개 이상의 학습 데이터를 권장합니다.")
    print(f"   현재 데이터: {len(texts)}개")
    print()

# 2. 라벨 인코딩
print("🔤 라벨 인코딩...")
label_encoder = LabelEncoder()
encoded_labels = label_encoder.fit_transform(labels)
num_classes = len(label_encoder.classes_)
print(f"✅ {num_classes}개 클래스")
print()

# 3. KoBERT 토크나이저 로드
print("🤖 KoBERT 토크나이저 로딩...")
model_name = 'skt/kobert-base-v1'
try:
    tokenizer = BertTokenizer.from_pretrained(model_name)
    print(f"✅ 토크나이저 로드 완료: {model_name}")
except Exception as e:
    print(f"❌ 토크나이저 로드 실패: {e}")
    print("   폐쇄망 환경에서는 모델을 미리 다운로드해야 합니다:")
    print("   pip install transformers && python -c \"from transformers import BertTokenizer; BertTokenizer.from_pretrained('skt/kobert-base-v1')\"")
    sys.exit(1)
print()

# 4. 데이터셋 클래스
class PetitionDataset(Dataset):
    def __init__(self, texts, labels, tokenizer, max_len=128):
        self.texts = texts
        self.labels = labels
        self.tokenizer = tokenizer
        self.max_len = max_len

    def __len__(self):
        return len(self.texts)

    def __getitem__(self, idx):
        encoding = self.tokenizer.encode_plus(
            str(self.texts[idx]),
            add_special_tokens=True,
            max_length=self.max_len,
            return_token_type_ids=False,
            padding='max_length',
            truncation=True,
            return_attention_mask=True,
            return_tensors='pt',
        )
        return {
            'text': str(self.texts[idx]),
            'input_ids': encoding['input_ids'].flatten(),
            'attention_mask': encoding['attention_mask'].flatten(),
            'label': torch.tensor(self.labels[idx], dtype=torch.long)
        }

# 5. 데이터 분할
print("📊 데이터 분할 중...")
X_train, X_val, y_train, y_val = train_test_split(
    texts, encoded_labels, test_size=0.2, random_state=42
)
print(f"✅ 학습 세트: {len(X_train)}개")
print(f"✅ 검증 세트: {len(X_val)}개")
print()

# 6. 하이퍼파라미터 (GPU/CPU 자동 결정)
max_len = 128
epochs = 10

if USE_GPU:
    # T600 (4GB): batch_size=16, 8GB+: batch_size=32
    batch_size = 16 if GPU_VRAM_MB <= 4096 else 32
    num_workers = min(4, cpu_cores)
else:
    batch_size = 8
    num_workers = 0    # CPU: 멀티프로세스 DataLoader 불필요

print(f"⚙️  {'GPU' if USE_GPU else 'CPU'} 최적화 설정:")
print(f"   배치 크기: {batch_size}")
print(f"   시퀀스 길이: {max_len}")
print(f"   에폭 수: {epochs}")
if USE_GPU:
    print(f"   DataLoader workers: {num_workers}")
print()

train_dataset = PetitionDataset(X_train, y_train, tokenizer, max_len)
val_dataset = PetitionDataset(X_val, y_val, tokenizer, max_len)

train_loader = DataLoader(train_dataset, batch_size=batch_size, shuffle=True, num_workers=num_workers)
val_loader = DataLoader(val_dataset, batch_size=batch_size, num_workers=num_workers)

# 7. KoBERT 모델 로드
print(f"🤖 KoBERT 모델 로딩 ({'NVIDIA GPU' if USE_GPU else 'CPU'})...")
try:
    model = BertForSequenceClassification.from_pretrained(
        model_name,
        num_labels=num_classes
    )
    model = model.to(device)

    if not USE_GPU:
        # CPU: BFloat16 지원 여부 확인 (Intel Sapphire Rapids+)
        try:
            if hasattr(torch.backends, 'cpu') and hasattr(torch.backends.cpu, 'supports_bfloat16') \
               and torch.backends.cpu.supports_bfloat16:
                print("   CPU BFloat16 가속 감지 - 최적화 활성화")
        except Exception:
            pass

    print(f"✅ 모델 로드 완료 ({sum(p.numel() for p in model.parameters()):,} 파라미터, device={device})")
except Exception as e:
    print(f"❌ 모델 로드 실패: {e}")
    sys.exit(1)
print()

# 8. 옵티마이저 및 스케줄러
total_steps = len(train_loader) * epochs

optimizer = AdamW(model.parameters(), lr=2e-5, eps=1e-8)
scheduler = get_linear_schedule_with_warmup(
    optimizer,
    num_warmup_steps=int(total_steps * 0.1),
    num_training_steps=total_steps
)

# 9. 학습 함수
def train_epoch(model, data_loader, optimizer, device, scheduler):
    model.train()
    losses = []
    correct_predictions = 0

    for batch in tqdm(data_loader, desc="Training"):
        input_ids = batch['input_ids'].to(device)
        attention_mask = batch['attention_mask'].to(device)
        labels = batch['label'].to(device)

        if USE_AMP and scaler is not None:
            with torch.cuda.amp.autocast():
                outputs = model(input_ids=input_ids, attention_mask=attention_mask, labels=labels)
                loss = outputs.loss
                logits = outputs.logits
            _, preds = torch.max(logits, dim=1)
            correct_predictions += torch.sum(preds == labels)
            losses.append(loss.item())
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            scaler.step(optimizer)
            scaler.update()
        else:
            outputs = model(input_ids=input_ids, attention_mask=attention_mask, labels=labels)
            loss = outputs.loss
            logits = outputs.logits
            _, preds = torch.max(logits, dim=1)
            correct_predictions += torch.sum(preds == labels)
            losses.append(loss.item())
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()

        scheduler.step()
        optimizer.zero_grad()

    return correct_predictions.double() / len(data_loader.dataset), np.mean(losses)


def eval_model(model, data_loader, device):
    model.eval()
    losses = []
    correct_predictions = 0

    with torch.no_grad():
        for batch in tqdm(data_loader, desc="Evaluating"):
            input_ids = batch['input_ids'].to(device)
            attention_mask = batch['attention_mask'].to(device)
            labels = batch['label'].to(device)

            outputs = model(input_ids=input_ids, attention_mask=attention_mask, labels=labels)

            _, preds = torch.max(outputs.logits, dim=1)
            correct_predictions += torch.sum(preds == labels)
            losses.append(outputs.loss.item())

    return correct_predictions.double() / len(data_loader.dataset), np.mean(losses)


# 10. 학습 시작
print("🚀 KoBERT Fine-tuning 시작 (CPU 모드)...")
print()

os.makedirs('ml/models', exist_ok=True)
best_accuracy = 0
best_epoch = 0

try:
    for epoch in range(epochs):
        print(f'Epoch {epoch + 1}/{epochs}')
        print('-' * 80)

        train_acc, train_loss = train_epoch(model, train_loader, optimizer, device, scheduler)
        print(f'Train loss: {train_loss:.4f}, accuracy: {float(train_acc):.4f}')

        val_acc, val_loss = eval_model(model, val_loader, device)
        print(f'Val   loss: {val_loss:.4f}, accuracy: {float(val_acc):.4f}')
        print()

        if val_acc > best_accuracy:
            torch.save(model.state_dict(), 'ml/models/kobert_classifier.pt')
            best_accuracy = val_acc
            best_epoch = epoch + 1
            print(f'✅ 베스트 모델 저장 (epoch {best_epoch}, accuracy: {float(val_acc):.4f})')
            print()

except KeyboardInterrupt:
    print()
    print("⚠️  학습 중단됨. 현재까지의 베스트 모델이 저장되어 있습니다.")

# 11. ONNX 변환 (CPU 추론 최적화)
print()
print("🔄 ONNX 형식으로 변환 중 (CPU 추론 최적화)...")
try:
    # 베스트 모델 로드
    model.load_state_dict(torch.load('ml/models/kobert_classifier.pt', map_location='cpu'))
    model.eval()

    dummy_input_ids = torch.zeros(1, max_len, dtype=torch.long)
    dummy_attention_mask = torch.ones(1, max_len, dtype=torch.long)

    torch.onnx.export(
        model,
        (dummy_input_ids, dummy_attention_mask),
        'ml/models/kobert_classifier.onnx',
        opset_version=14,
        input_names=['input_ids', 'attention_mask'],
        output_names=['logits'],
        dynamic_axes={
            'input_ids': {0: 'batch_size'},
            'attention_mask': {0: 'batch_size'},
            'logits': {0: 'batch_size'}
        }
    )
    print("✅ ONNX 변환 완료: ml/models/kobert_classifier.onnx")
    print("   (ONNX Runtime을 사용하면 CPU 추론 속도 약 2~3배 향상)")
except Exception as e:
    print(f"⚠️  ONNX 변환 실패 (PyTorch 모델로 추론 가능): {e}")

# 12. 메타데이터 저장
metadata = {
    'model_type': f'KoBERT (skt/kobert-base-v1, {"GPU" if USE_GPU else "CPU"} Optimized)',
    'accuracy': float(best_accuracy),
    'num_classes': num_classes,
    'classes': label_encoder.classes_.tolist(),
    'max_len': max_len,
    'training_samples': len(texts),
    'epochs_trained': best_epoch,
    'batch_size': batch_size,
    'device': DEVICE_NAME,
    'amp_used': USE_AMP,
    'onnx_available': os.path.exists('ml/models/kobert_classifier.onnx')
}

with open('ml/models/kobert_label_encoder.pkl', 'wb') as f:
    pickle.dump(label_encoder, f)

with open('ml/models/kobert_metadata.json', 'w', encoding='utf-8') as f:
    json.dump(metadata, f, ensure_ascii=False, indent=2)

print()
print("=" * 80)
print("💾 모델 저장 완료:")
print("   - ml/models/kobert_classifier.pt  (PyTorch)")
print("   - ml/models/kobert_classifier.onnx (ONNX, 빠른 CPU 추론)")
print("   - ml/models/kobert_label_encoder.pkl")
print("   - ml/models/kobert_metadata.json")
print()
print(f"최고 검증 정확도: {float(best_accuracy):.4f} ({float(best_accuracy)*100:.2f}%)")
print()
print("=" * 80)
print("✅ KoBERT 모델 학습 완료! (CPU 최적화 버전)")
print("=" * 80)
