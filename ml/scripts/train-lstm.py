#!/usr/bin/env python3
"""
LSTM 기반 부서 분류 모델 학습
- NVIDIA GPU (CUDA) 자동 감지 → 없으면 CPU 폴백
- NVIDIA T600 (4GB VRAM) 최적화: mixed_float16, 배치 128~256
- CPU 폴백: 배치 32~64, 전체 코어 활용
"""

import os
import sys
import json
import pickle
import numpy as np

cpu_cores = os.cpu_count() or 4
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '2'

import tensorflow as tf

# ── GPU 자동 감지 및 설정 ────────────────────────────────────────────────────
gpus = tf.config.list_physical_devices('GPU')
USE_GPU = False
DEVICE_NAME = f"CPU ({cpu_cores}코어)"

if gpus:
    try:
        for gpu in gpus:
            tf.config.experimental.set_memory_growth(gpu, True)

        gpu_details = []
        try:
            from tensorflow.python.client import device_lib
            local_devices = device_lib.list_local_devices()
            for d in local_devices:
                if d.device_type == 'GPU':
                    desc = d.physical_device_desc
                    name_part = [p for p in desc.split(',') if 'name:' in p]
                    if name_part:
                        gpu_details.append(name_part[0].split(':')[1].strip())
        except Exception:
            pass

        USE_GPU = True
        gpu_name = gpu_details[0] if gpu_details else f"GPU x{len(gpus)}"
        DEVICE_NAME = f"NVIDIA {gpu_name} (CUDA)"

        # T600 / 4GB VRAM 이하: mixed_float16 정밀도로 메모리 절약 + 속도 향상
        try:
            vram_mb = 0
            if gpu_details:
                import subprocess
                result = subprocess.run(
                    ['nvidia-smi', '--query-gpu=memory.total', '--format=csv,noheader,nounits'],
                    capture_output=True, text=True, timeout=5
                )
                if result.returncode == 0:
                    vram_mb = int(result.stdout.strip().split('\n')[0])
            
            if vram_mb <= 4096 or vram_mb == 0:
                tf.keras.mixed_precision.set_global_policy('mixed_float16')
                print(f"  [GPU] mixed_float16 활성화 (VRAM {vram_mb}MB → 메모리 절약)")
            else:
                tf.keras.mixed_precision.set_global_policy('float32')
        except Exception:
            tf.keras.mixed_precision.set_global_policy('mixed_float16')

    except RuntimeError as e:
        print(f"  [GPU] 초기화 실패, CPU 폴백: {e}")
        USE_GPU = False

if not USE_GPU:
    tf.config.set_visible_devices([], 'GPU')
    os.environ['TF_NUM_INTRAOP_THREADS'] = str(cpu_cores)
    os.environ['TF_NUM_INTEROP_THREADS'] = str(max(1, cpu_cores // 2))
    os.environ['OMP_NUM_THREADS'] = str(cpu_cores)
    tf.config.threading.set_intra_op_parallelism_threads(cpu_cores)
    tf.config.threading.set_inter_op_parallelism_threads(max(1, cpu_cores // 2))

from tensorflow.keras.models import Sequential
from tensorflow.keras.layers import Embedding, LSTM, Dense, Dropout, Bidirectional
from tensorflow.keras.preprocessing.text import Tokenizer
from tensorflow.keras.preprocessing.sequence import pad_sequences
from tensorflow.keras.callbacks import EarlyStopping, ModelCheckpoint
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder

print("=" * 80)
if USE_GPU:
    print("LSTM 기반 부서 분류 모델 학습 (NVIDIA GPU 가속)")
else:
    print("LSTM 기반 부서 분류 모델 학습 (CPU 최적화 버전)")
print("=" * 80)
print()
print(f"실행 환경: {DEVICE_NAME}")
print(f"TF 버전: {tf.__version__}")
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
    print("⚠️  경고: LSTM 모델은 최소 500개 이상의 학습 데이터를 권장합니다.")
    print(f"   현재 데이터: {len(texts)}개")
    auto_confirm = os.environ.get('LSTM_AUTO_CONFIRM', 'false').lower() == 'true'
    if not auto_confirm and sys.stdin.isatty():
        response = input("계속 진행하시겠습니까? (y/n): ")
        if response.lower() != 'y':
            print("학습을 중단합니다.")
            sys.exit(0)
    print()

# 2. 데이터 전처리
print("🔤 텍스트 토큰화 및 인코딩...")

label_encoder = LabelEncoder()
encoded_labels = label_encoder.fit_transform(labels)
num_classes = len(label_encoder.classes_)

max_words = 10000
max_len = 200

# GPU: 배치 크기 대폭 증가 (T600 기준 128~256)
# CPU: 32~64
if USE_GPU:
    batch_size = 256 if len(texts) >= 5000 else 128
else:
    batch_size = 64 if len(texts) >= 5000 else 32

tokenizer = Tokenizer(num_words=max_words, oov_token='<OOV>')
tokenizer.fit_on_texts(texts)

sequences = tokenizer.texts_to_sequences(texts)
padded_sequences = pad_sequences(sequences, maxlen=max_len, padding='post', truncating='post')

print(f"✅ 토큰화 완료")
print(f"   어휘 크기: {len(tokenizer.word_index)}개")
print(f"   시퀀스 길이: {max_len}")
print(f"   배치 크기: {batch_size} ({'GPU 가속' if USE_GPU else 'CPU 최적화'})")
print()

# 3. 데이터 분할
print("📊 데이터 분할 중...")
X_train, X_val, y_train, y_val = train_test_split(
    padded_sequences, encoded_labels, test_size=0.2, random_state=42
)
print(f"✅ 학습 세트: {len(X_train)}개")
print(f"✅ 검증 세트: {len(X_val)}개")
print()

# 4. LSTM 모델 구축
# GPU: LSTM 유닛 증가 (256/128), CPU: 128/64
if USE_GPU:
    lstm_units_1 = 256
    lstm_units_2 = 128
    embedding_dim = 256
    dense_units = 128
    print("🤖 LSTM 모델 구축 중 (NVIDIA GPU 최적화 - 대용량 모델)...")
else:
    lstm_units_1 = 128
    lstm_units_2 = 64
    embedding_dim = 128
    dense_units = 64
    print("🤖 LSTM 모델 구축 중 (CPU 최적화)...")

model = Sequential([
    Embedding(max_words, embedding_dim, input_length=max_len),
    Bidirectional(LSTM(lstm_units_1, return_sequences=True)),
    Dropout(0.4),
    Bidirectional(LSTM(lstm_units_2)),
    Dropout(0.4),
    Dense(dense_units, activation='relu'),
    Dropout(0.3),
    Dense(num_classes, activation='softmax', dtype='float32'),
])

model.compile(
    optimizer=tf.keras.optimizers.Adam(learning_rate=0.001),
    loss='sparse_categorical_crossentropy',
    metrics=['accuracy']
)

print("✅ 모델 구조:")
model.summary()
print()

# 5. 콜백 설정
os.makedirs('ml/models', exist_ok=True)

callbacks = [
    EarlyStopping(
        monitor='val_loss',
        patience=5,
        restore_best_weights=True,
        verbose=1
    ),
    ModelCheckpoint(
        'ml/models/lstm_classifier.h5',
        monitor='val_accuracy',
        save_best_only=True,
        verbose=1
    )
]

# 6. 모델 학습
if USE_GPU:
    est_minutes = max(2, 10 // len(gpus))
    print(f"🚀 LSTM 모델 학습 시작... (NVIDIA GPU {len(gpus)}개, 예상 {est_minutes}~{est_minutes*3}분)")
else:
    print(f"🚀 LSTM 모델 학습 시작... (CPU {cpu_cores}코어, 예상 {max(5, 30 // cpu_cores * 3)}~{max(10, 60 // cpu_cores * 3)}분)")
print()

history = model.fit(
    X_train, y_train,
    validation_data=(X_val, y_val),
    epochs=50,
    batch_size=batch_size,
    callbacks=callbacks,
    verbose=1
)

# 7. 모델 평가
print()
print("=" * 80)
print("📈 모델 평가")
print("=" * 80)
print()

val_loss, val_accuracy = model.evaluate(X_val, y_val, verbose=0)
print(f"검증 정확도: {val_accuracy:.4f} ({val_accuracy*100:.2f}%)")
print(f"검증 손실: {val_loss:.4f}")
print()

# 8. 메타데이터 저장
metadata = {
    'model_type': f'LSTM (Bidirectional, {"GPU" if USE_GPU else "CPU"} Optimized)',
    'accuracy': float(val_accuracy),
    'max_words': max_words,
    'max_len': max_len,
    'num_classes': num_classes,
    'classes': label_encoder.classes_.tolist(),
    'training_samples': len(texts),
    'epochs_trained': len(history.history['loss']),
    'batch_size': batch_size,
    'device': DEVICE_NAME,
    'lstm_units_1': lstm_units_1,
    'lstm_units_2': lstm_units_2,
}

with open('ml/models/lstm_tokenizer.pkl', 'wb') as f:
    pickle.dump(tokenizer, f)

with open('ml/models/lstm_label_encoder.pkl', 'wb') as f:
    pickle.dump(label_encoder, f)

with open('ml/models/lstm_metadata.json', 'w', encoding='utf-8') as f:
    json.dump(metadata, f, ensure_ascii=False, indent=2)

print("💾 모델 저장 완료:")
print("   - ml/models/lstm_classifier.h5")
print("   - ml/models/lstm_tokenizer.pkl")
print("   - ml/models/lstm_label_encoder.pkl")
print("   - ml/models/lstm_metadata.json")
print()

print("=" * 80)
print(f"✅ LSTM 모델 학습 완료! ({DEVICE_NAME})")
print("=" * 80)
