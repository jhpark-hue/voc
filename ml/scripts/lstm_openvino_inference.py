#!/usr/bin/env python3
"""
LSTM 추론 모듈
추론 우선순위: NVIDIA CUDA → OpenVINO CPU → TensorFlow CPU

지원 하드웨어:
- NVIDIA GPU (CUDA) — T600 포함
- Intel CPU/GPU (OpenVINO 가속, 선택)
- Intel/AMD CPU (TensorFlow 기본)

stdin으로 JSON 입력:
  {"action": "predict", "text": "민원 내용", "top_k": 3, "device": "AUTO"}
  {"action": "info"}
  {"action": "convert"}

stdout으로 JSON 출력:
  {"department": "부서명", "confidence": 0.95, "top_predictions": [...]}
"""

import sys
import json
import os
import pickle
import subprocess
from pathlib import Path

cpu_cores = os.cpu_count() or 4
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '3'

MODEL_DIR = Path(__file__).parent.parent / "models"
TOKENIZER_PATH = MODEL_DIR / "lstm_tokenizer.pkl"
LABEL_ENCODER_PATH = MODEL_DIR / "lstm_label_encoder.pkl"
METADATA_PATH = MODEL_DIR / "lstm_metadata.json"
KERAS_MODEL_PATH = MODEL_DIR / "lstm_classifier.h5"
OPENVINO_MODEL_PATH = MODEL_DIR / "lstm_openvino"


# ── 하드웨어 감지 헬퍼 ───────────────────────────────────────────────────────

def check_nvidia_gpu() -> tuple[bool, str, int]:
    """NVIDIA GPU 감지. (available, device_name, vram_mb)"""
    try:
        result = subprocess.run(
            ['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
            capture_output=True, text=True, timeout=5
        )
        if result.returncode != 0:
            return False, "", 0
        first_line = result.stdout.strip().split('\n')[0]
        parts = first_line.split(',')
        name = parts[0].strip()
        vram_mb = int(parts[1].strip()) if len(parts) > 1 else 0
        return True, name, vram_mb
    except Exception:
        return False, "", 0


def check_tensorflow_cuda() -> bool:
    """TensorFlow에서 CUDA GPU가 실제로 사용 가능한지 확인"""
    try:
        import tensorflow as tf
        gpus = tf.config.list_physical_devices('GPU')
        return len(gpus) > 0
    except Exception:
        return False


def check_openvino_available() -> tuple[bool, list]:
    """OpenVINO 사용 가능 여부"""
    try:
        import openvino as ov
        core = ov.Core()
        return True, list(core.available_devices)
    except ImportError:
        return False, []


def check_intel_gpu_available() -> tuple[bool, str]:
    """Intel GPU (OpenVINO) 감지 — 레거시 호환"""
    available, devices = check_openvino_available()
    if not available:
        return False, "OpenVINO not installed"
    if "GPU" in devices or "GPU.0" in devices:
        return True, "Intel GPU available"
    return False, f"No Intel GPU. Devices: {devices}"


# ── 추론 클래스들 ─────────────────────────────────────────────────────────────

class LSTMBaseInference:
    def __init__(self):
        self.tokenizer = None
        self.label_encoder = None
        self.metadata = None
        self.is_initialized = False
        self.actual_device = "unknown"

    def _load_common(self) -> tuple[bool, str]:
        try:
            if not TOKENIZER_PATH.exists():
                return False, f"Tokenizer not found: {TOKENIZER_PATH}"
            if not LABEL_ENCODER_PATH.exists():
                return False, f"Label encoder not found: {LABEL_ENCODER_PATH}"
            if not METADATA_PATH.exists():
                return False, f"Metadata not found: {METADATA_PATH}"

            with open(TOKENIZER_PATH, 'rb') as f:
                self.tokenizer = pickle.load(f)
            with open(LABEL_ENCODER_PATH, 'rb') as f:
                self.label_encoder = pickle.load(f)
            with open(METADATA_PATH, 'r', encoding='utf-8') as f:
                self.metadata = json.load(f)
            return True, "OK"
        except Exception as e:
            return False, str(e)

    def _preprocess(self, text: str):
        from tensorflow.keras.preprocessing.sequence import pad_sequences
        max_len = self.metadata.get('max_len', 200)
        sequences = self.tokenizer.texts_to_sequences([text])
        return pad_sequences(sequences, maxlen=max_len, padding='post', truncating='post')

    def predict(self, text: str, top_k: int = 3) -> dict:
        raise NotImplementedError

    def _format_result(self, predictions, top_k: int) -> dict:
        top_indices = predictions.argsort()[-top_k:][::-1]
        top_preds = [
            {
                "department": self.label_encoder.classes_[idx],
                "confidence": round(float(predictions[idx]), 4)
            }
            for idx in top_indices
        ]
        return {
            "department": top_preds[0]["department"],
            "confidence": top_preds[0]["confidence"],
            "top_predictions": top_preds,
            "device": self.actual_device
        }


class LSTMCudaInference(LSTMBaseInference):
    """NVIDIA CUDA GPU 추론 (최우선)"""

    def __init__(self):
        super().__init__()
        self.keras_model = None

    def initialize(self) -> tuple[bool, str]:
        ok, msg = self._load_common()
        if not ok:
            return False, msg
        if not KERAS_MODEL_PATH.exists():
            return False, f"Keras model not found: {KERAS_MODEL_PATH}"
        try:
            import tensorflow as tf

            gpus = tf.config.list_physical_devices('GPU')
            if not gpus:
                return False, "No CUDA GPU detected by TensorFlow"

            for gpu in gpus:
                tf.config.experimental.set_memory_growth(gpu, True)

            self.keras_model = tf.keras.models.load_model(str(KERAS_MODEL_PATH))
            _, gpu_name, vram_mb = check_nvidia_gpu()
            self.actual_device = f"NVIDIA {gpu_name} (CUDA, {vram_mb}MB VRAM)" if gpu_name else "NVIDIA GPU (CUDA)"
            self.is_initialized = True
            return True, f"Model loaded on {self.actual_device}"
        except Exception as e:
            return False, str(e)

    def predict(self, text: str, top_k: int = 3) -> dict:
        if not self.is_initialized:
            return {"error": "Model not initialized"}
        try:
            input_data = self._preprocess(text)
            preds = self.keras_model.predict(input_data, verbose=0)[0]
            return self._format_result(preds, top_k)
        except Exception as e:
            return {"error": str(e)}


class LSTMOpenVINOInference(LSTMBaseInference):
    """OpenVINO CPU 추론 (2순위)"""

    def __init__(self):
        super().__init__()
        self.compiled_model = None

    def initialize(self) -> tuple[bool, str]:
        ok, msg = self._load_common()
        if not ok:
            return False, msg

        openvino_xml = OPENVINO_MODEL_PATH / "lstm_model.xml"
        if not openvino_xml.exists():
            return False, f"OpenVINO model not found: {openvino_xml}"
        try:
            import openvino as ov
            core = ov.Core()
            model = core.read_model(str(openvino_xml))
            config = {
                "PERFORMANCE_HINT": "THROUGHPUT",
                "NUM_STREAMS": str(max(1, cpu_cores // 4))
            }
            self.compiled_model = core.compile_model(model, "CPU", config)
            self.actual_device = "CPU (OpenVINO)"
            self.is_initialized = True
            return True, "OpenVINO model loaded on CPU"
        except Exception as e:
            return False, str(e)

    def predict(self, text: str, top_k: int = 3) -> dict:
        if not self.is_initialized:
            return {"error": "Model not initialized"}
        try:
            import numpy as np
            input_data = self._preprocess(text)
            infer_request = self.compiled_model.create_infer_request()
            infer_request.infer({0: input_data.astype(np.float32)})
            output_layer = self.compiled_model.output(0)
            preds = infer_request.get_output_tensor(output_layer.index).data[0]
            return self._format_result(preds, top_k)
        except Exception as e:
            return {"error": str(e)}


class LSTMKerasCPUInference(LSTMBaseInference):
    """TensorFlow Keras CPU 추론 (3순위 폴백)"""

    def __init__(self):
        super().__init__()
        self.keras_model = None

    def initialize(self) -> tuple[bool, str]:
        ok, msg = self._load_common()
        if not ok:
            return False, msg
        if not KERAS_MODEL_PATH.exists():
            return False, f"Keras model not found: {KERAS_MODEL_PATH}"
        try:
            import tensorflow as tf
            tf.config.set_visible_devices([], 'GPU')
            tf.config.threading.set_intra_op_parallelism_threads(cpu_cores)
            tf.config.threading.set_inter_op_parallelism_threads(max(1, cpu_cores // 2))
            self.keras_model = tf.keras.models.load_model(str(KERAS_MODEL_PATH))
            self.actual_device = f"CPU (TensorFlow, {cpu_cores}코어)"
            self.is_initialized = True
            return True, f"Keras model loaded on CPU ({cpu_cores} cores)"
        except Exception as e:
            return False, str(e)

    def predict(self, text: str, top_k: int = 3) -> dict:
        if not self.is_initialized:
            return {"error": "Model not initialized"}
        try:
            input_data = self._preprocess(text)
            preds = self.keras_model.predict(input_data, verbose=0)[0]
            return self._format_result(preds, top_k)
        except Exception as e:
            return {"error": str(e)}


# ── 공통 유틸 ────────────────────────────────────────────────────────────────

def convert_keras_to_openvino() -> tuple[bool, str]:
    """Keras LSTM 모델 → OpenVINO IR 변환"""
    try:
        import tensorflow as tf
        import openvino as ov

        if not KERAS_MODEL_PATH.exists():
            return False, f"Keras model not found: {KERAS_MODEL_PATH}"

        with open(METADATA_PATH, 'r', encoding='utf-8') as f:
            metadata = json.load(f)
        max_len = metadata.get('max_len', 200)

        model = tf.keras.models.load_model(str(KERAS_MODEL_PATH))
        OPENVINO_MODEL_PATH.mkdir(parents=True, exist_ok=True)
        ov_model = ov.convert_model(model, input=[(ov.PartialShape([1, max_len]),)])
        ov.save_model(ov_model, str(OPENVINO_MODEL_PATH / "lstm_model.xml"))
        return True, f"Model converted to OpenVINO: {OPENVINO_MODEL_PATH}"
    except Exception as e:
        return False, f"Conversion failed: {str(e)}"


def get_system_info() -> dict:
    """시스템 정보 반환"""
    nvidia_available, nvidia_name, nvidia_vram = check_nvidia_gpu()
    cuda_tf = check_tensorflow_cuda() if nvidia_available else False
    openvino_available, ov_devices = check_openvino_available()
    intel_gpu_available, intel_gpu_msg = check_intel_gpu_available()

    # 최적 추론 모드 결정
    if cuda_tf:
        default_mode = f"NVIDIA {nvidia_name} (CUDA)"
    elif openvino_available:
        default_mode = "CPU (OpenVINO)"
    else:
        default_mode = f"CPU (TensorFlow, {cpu_cores}코어)"

    return {
        "nvidia_gpu_available": cuda_tf,
        "nvidia_gpu_name": nvidia_name,
        "nvidia_vram_mb": nvidia_vram,
        "openvino_available": openvino_available,
        "devices": ov_devices,
        "intel_gpu_available": intel_gpu_available,
        "gpu_message": f"NVIDIA {nvidia_name} ({nvidia_vram}MB)" if cuda_tf else intel_gpu_msg,
        "keras_model_exists": KERAS_MODEL_PATH.exists(),
        "openvino_model_exists": (OPENVINO_MODEL_PATH / "lstm_model.xml").exists(),
        "tokenizer_exists": TOKENIZER_PATH.exists(),
        "label_encoder_exists": LABEL_ENCODER_PATH.exists(),
        "cpu_cores": cpu_cores,
        "default_mode": default_mode,
    }


def create_inference(device_param: str) -> LSTMBaseInference:
    """device_param에 따라 추론 객체 선택"""
    device_upper = device_param.upper()

    if device_upper in ("CUDA", "GPU", "NVIDIA"):
        return LSTMCudaInference()
    if device_upper in ("OPENVINO_CPU", "OPENVINO"):
        return LSTMOpenVINOInference()
    if device_upper == "CPU":
        return LSTMKerasCPUInference()

    # AUTO: CUDA → OpenVINO → Keras CPU
    if device_upper == "AUTO":
        nvidia_ok, _, _ = check_nvidia_gpu()
        if nvidia_ok and check_tensorflow_cuda():
            return LSTMCudaInference()
        ov_ok, _ = check_openvino_available()
        if ov_ok and (OPENVINO_MODEL_PATH / "lstm_model.xml").exists():
            return LSTMOpenVINOInference()
        return LSTMKerasCPUInference()

    return LSTMKerasCPUInference()


def main():
    try:
        input_data = sys.stdin.read().strip()
        if not input_data:
            print(json.dumps({"error": "No input", "usage": "echo JSON | python lstm_openvino_inference.py"}))
            return

        request = json.loads(input_data)
        action = request.get("action", "predict")

        if action == "info":
            result = get_system_info()

        elif action == "convert":
            success, message = convert_keras_to_openvino()
            result = {"success": success, "message": message}

        elif action == "predict":
            text = request.get("text", "")
            if not text:
                result = {"error": "No text provided"}
            else:
                top_k = request.get("top_k", 3)
                device_param = request.get("device", "AUTO")

                inference = create_inference(device_param)
                success, message = inference.initialize()

                if not success:
                    result = {"error": message, "system_info": get_system_info()}
                else:
                    result = inference.predict(text, top_k)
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
