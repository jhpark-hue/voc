#!/usr/bin/env python3
"""
KoBERT CPU 추론 모듈
- PyTorch CPU 기반 기본 추론
- ONNX Runtime CPU 가속 (설치된 경우 자동 사용, 약 2~3배 빠름)

사용법:
  python kobert_cpu_inference.py

stdin으로 JSON 입력:
  {"action": "predict", "text": "민원 내용", "top_k": 3}
  {"action": "info"}

stdout으로 JSON 출력:
  {"department": "부서명", "confidence": 0.95, "top_predictions": [...]}

소프트웨어공학 연구소 (Software Engineering Research Institute)
"""

import sys
import json
import os
import pickle
from pathlib import Path

# CPU 스레드 최적화
cpu_cores = os.cpu_count() or 4
os.environ['OMP_NUM_THREADS'] = str(cpu_cores)
os.environ['MKL_NUM_THREADS'] = str(cpu_cores)
os.environ['TOKENIZERS_PARALLELISM'] = 'false'

MODEL_DIR = Path(__file__).parent.parent / "models"
PT_MODEL_PATH = MODEL_DIR / "kobert_classifier.pt"
ONNX_MODEL_PATH = MODEL_DIR / "kobert_classifier.onnx"
LABEL_ENCODER_PATH = MODEL_DIR / "kobert_label_encoder.pkl"
METADATA_PATH = MODEL_DIR / "kobert_metadata.json"


def check_onnxruntime_available():
    """ONNX Runtime 사용 가능 여부 확인"""
    try:
        import onnxruntime as ort
        providers = ort.get_available_providers()
        return True, providers
    except ImportError:
        return False, []


class KoBERTONNXInference:
    """ONNX Runtime 기반 KoBERT 추론 (빠름)"""

    def __init__(self):
        self.session = None
        self.tokenizer = None
        self.label_encoder = None
        self.metadata = None
        self.is_initialized = False
        self.max_len = 128

    def initialize(self):
        try:
            if not ONNX_MODEL_PATH.exists():
                return False, f"ONNX model not found: {ONNX_MODEL_PATH}"
            if not LABEL_ENCODER_PATH.exists():
                return False, f"Label encoder not found: {LABEL_ENCODER_PATH}"

            import onnxruntime as ort
            from transformers import BertTokenizer

            # CPU 최적화 세션 설정
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = cpu_cores
            opts.inter_op_num_threads = max(1, cpu_cores // 2)
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL

            self.session = ort.InferenceSession(
                str(ONNX_MODEL_PATH),
                sess_options=opts,
                providers=['CPUExecutionProvider']
            )

            self.tokenizer = BertTokenizer.from_pretrained('skt/kobert-base-v1')

            with open(LABEL_ENCODER_PATH, 'rb') as f:
                self.label_encoder = pickle.load(f)

            with open(METADATA_PATH, 'r', encoding='utf-8') as f:
                self.metadata = json.load(f)

            self.max_len = self.metadata.get('max_len', 128)
            self.is_initialized = True
            return True, f"ONNX Runtime loaded on CPU ({cpu_cores} cores)"

        except Exception as e:
            return False, str(e)

    def predict(self, text, top_k=3):
        if not self.is_initialized:
            return {"error": "Model not initialized"}

        try:
            import numpy as np

            encoding = self.tokenizer.encode_plus(
                text,
                add_special_tokens=True,
                max_length=self.max_len,
                padding='max_length',
                truncation=True,
                return_attention_mask=True,
                return_tensors='np'
            )

            ort_inputs = {
                'input_ids': encoding['input_ids'].astype(np.int64),
                'attention_mask': encoding['attention_mask'].astype(np.int64)
            }

            logits = self.session.run(['logits'], ort_inputs)[0][0]

            exp_logits = np.exp(logits - logits.max())
            probs = exp_logits / exp_logits.sum()

            top_indices = probs.argsort()[-top_k:][::-1]
            top_predictions = [
                {
                    "department": self.label_encoder.classes_[idx],
                    "confidence": round(float(probs[idx]), 4)
                }
                for idx in top_indices
            ]

            return {
                "department": top_predictions[0]["department"],
                "confidence": top_predictions[0]["confidence"],
                "top_predictions": top_predictions,
                "device": f"CPU (ONNX Runtime, {cpu_cores} cores)"
            }

        except Exception as e:
            return {"error": str(e)}


class KoBERTPyTorchInference:
    """PyTorch 기반 KoBERT 추론 (ONNX 없을 때 폴백)"""

    def __init__(self):
        self.model = None
        self.tokenizer = None
        self.label_encoder = None
        self.metadata = None
        self.is_initialized = False
        self.max_len = 128

    def initialize(self):
        try:
            if not PT_MODEL_PATH.exists():
                return False, f"PyTorch model not found: {PT_MODEL_PATH}"
            if not LABEL_ENCODER_PATH.exists():
                return False, f"Label encoder not found: {LABEL_ENCODER_PATH}"

            import torch
            from transformers import BertTokenizer, BertForSequenceClassification

            torch.set_num_threads(cpu_cores)

            with open(METADATA_PATH, 'r', encoding='utf-8') as f:
                self.metadata = json.load(f)

            num_classes = self.metadata.get('num_classes', 25)
            self.max_len = self.metadata.get('max_len', 128)

            self.model = BertForSequenceClassification.from_pretrained(
                'skt/kobert-base-v1',
                num_labels=num_classes
            )
            self.model.load_state_dict(
                torch.load(str(PT_MODEL_PATH), map_location='cpu')
            )
            self.model.eval()

            self.tokenizer = BertTokenizer.from_pretrained('skt/kobert-base-v1')

            with open(LABEL_ENCODER_PATH, 'rb') as f:
                self.label_encoder = pickle.load(f)

            self.is_initialized = True
            return True, f"PyTorch model loaded on CPU ({cpu_cores} cores)"

        except Exception as e:
            return False, str(e)

    def predict(self, text, top_k=3):
        if not self.is_initialized:
            return {"error": "Model not initialized"}

        try:
            import torch
            import torch.nn.functional as F

            encoding = self.tokenizer.encode_plus(
                text,
                add_special_tokens=True,
                max_length=self.max_len,
                padding='max_length',
                truncation=True,
                return_attention_mask=True,
                return_tensors='pt'
            )

            with torch.no_grad():
                outputs = self.model(
                    input_ids=encoding['input_ids'],
                    attention_mask=encoding['attention_mask']
                )

            probs = F.softmax(outputs.logits, dim=-1)[0].numpy()
            top_indices = probs.argsort()[-top_k:][::-1]

            top_predictions = [
                {
                    "department": self.label_encoder.classes_[idx],
                    "confidence": round(float(probs[idx]), 4)
                }
                for idx in top_indices
            ]

            return {
                "department": top_predictions[0]["department"],
                "confidence": top_predictions[0]["confidence"],
                "top_predictions": top_predictions,
                "device": f"CPU (PyTorch, {cpu_cores} cores)"
            }

        except Exception as e:
            return {"error": str(e)}


def get_system_info():
    """시스템 정보 반환"""
    onnx_available, onnx_providers = check_onnxruntime_available()

    metadata = {}
    if METADATA_PATH.exists():
        with open(METADATA_PATH, 'r', encoding='utf-8') as f:
            metadata = json.load(f)

    return {
        "onnx_available": onnx_available,
        "onnx_providers": onnx_providers,
        "pt_model_exists": PT_MODEL_PATH.exists(),
        "onnx_model_exists": ONNX_MODEL_PATH.exists(),
        "label_encoder_exists": LABEL_ENCODER_PATH.exists(),
        "metadata_exists": METADATA_PATH.exists(),
        "cpu_cores": cpu_cores,
        "model_info": metadata,
        "preferred_mode": "ONNX Runtime" if (onnx_available and ONNX_MODEL_PATH.exists()) else "PyTorch CPU"
    }


def main():
    try:
        input_data = sys.stdin.read().strip()

        if not input_data:
            print(json.dumps({
                "error": "No input provided",
                "usage": "echo JSON | python kobert_cpu_inference.py",
                "example": '{"action": "predict", "text": "민원내용"}'
            }))
            return

        request = json.loads(input_data)
        action = request.get("action", "predict")

        if action == "info":
            result = get_system_info()

        elif action == "predict":
            text = request.get("text", "")
            if not text:
                result = {"error": "No text provided"}
            else:
                top_k = request.get("top_k", 3)
                info = get_system_info()

                # ONNX Runtime 우선 (빠름), 없으면 PyTorch 폴백
                if info["onnx_available"] and info["onnx_model_exists"]:
                    inference = KoBERTONNXInference()
                    success, message = inference.initialize()
                    if not success:
                        # ONNX 실패 시 PyTorch 폴백
                        inference = KoBERTPyTorchInference()
                        success, message = inference.initialize()
                elif info["pt_model_exists"]:
                    inference = KoBERTPyTorchInference()
                    success, message = inference.initialize()
                else:
                    result = {
                        "error": "No KoBERT model found. Train first: python ml/scripts/train-kobert.py"
                    }
                    print(json.dumps(result, ensure_ascii=False))
                    return

                if not success:
                    result = {"error": message, "system_info": info}
                else:
                    result = inference.predict(text, top_k=top_k)
                    result["init_message"] = message

        else:
            result = {"error": f"Unknown action: {action}"}

        print(json.dumps(result, ensure_ascii=False))

    except json.JSONDecodeError as e:
        print(json.dumps({"error": f"Invalid JSON: {str(e)}"}))
    except Exception as e:
        print(json.dumps({"error": str(e)}))


if __name__ == "__main__":
    main()
