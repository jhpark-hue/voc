/**
 * LSTM / KoBERT 추론 서비스 (CPU 최적화 버전)
 * 폐쇄망 CPU 64GB RAM 환경 기본 지원
 *
 * 지원 모델:
 * - LSTM (Bidirectional): TensorFlow/Keras CPU (+ OpenVINO CPU 선택)
 * - KoBERT: PyTorch CPU / ONNX Runtime CPU
 */

import { spawn } from 'child_process';
import path from 'path';

export interface LSTMPrediction {
  department: string;
  confidence: number;
}

export interface LSTMPredictionResult {
  department: string;
  confidence: number;
  top_predictions: LSTMPrediction[];
  device?: string;
  init_message?: string;
  error?: string;
}

export interface LSTMSystemInfo {
  openvino_available: boolean;
  devices: string[];
  intel_gpu_available: boolean;
  nvidia_gpu_available: boolean;
  nvidia_gpu_name?: string;
  nvidia_vram_mb?: number;
  keras_model_exists: boolean;
  openvino_model_exists: boolean;
  tokenizer_exists: boolean;
  label_encoder_exists: boolean;
  gpu_message?: string;
  cpu_cores?: number;
  default_mode?: string;
}

export interface KoBERTSystemInfo {
  onnx_available: boolean;
  onnx_providers: string[];
  pt_model_exists: boolean;
  onnx_model_exists: boolean;
  label_encoder_exists: boolean;
  metadata_exists: boolean;
  cpu_cores?: number;
  model_info?: Record<string, unknown>;
  preferred_mode?: string;
}

export interface KoBERTPredictionResult {
  department: string;
  confidence: number;
  top_predictions: LSTMPrediction[];
  device?: string;
  init_message?: string;
  error?: string;
}

let cachedLSTMSystemInfo: LSTMSystemInfo | null = null;
let lstmSystemInfoFetchedAt: number = 0;
let cachedKoBERTSystemInfo: KoBERTSystemInfo | null = null;
let kobertSystemInfoFetchedAt: number = 0;
const CACHE_TTL = 60000;

async function runPythonScript(scriptPath: string, input: object): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const pythonProcess = spawn('python3', [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutData = '';
    let stderrData = '';
    const timeout = setTimeout(() => {
      pythonProcess.kill();
      reject(new Error(`Python script timeout (30s): ${scriptPath}`));
    }, 30000);

    pythonProcess.stdout.on('data', (data) => {
      stdoutData += data.toString();
    });

    pythonProcess.stderr.on('data', (data) => {
      stderrData += data.toString();
    });

    pythonProcess.on('close', (code) => {
      clearTimeout(timeout);

      if (code !== 0) {
        console.error(`[ml-service] Python script failed with code ${code}`);
        console.error(`[ml-service] stderr: ${stderrData}`);
        reject(new Error(`Script failed: ${stderrData || 'Unknown error'}`));
        return;
      }

      try {
        resolve(JSON.parse(stdoutData));
      } catch (error) {
        console.error(`[ml-service] Failed to parse output:`, stdoutData);
        reject(new Error(`Failed to parse output: ${error}`));
      }
    });

    pythonProcess.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    try {
      pythonProcess.stdin.write(JSON.stringify(input));
      pythonProcess.stdin.end();
    } catch (error) {
      clearTimeout(timeout);
      reject(error);
    }
  });
}

function getLSTMScriptPath(): string {
  return path.join(process.cwd(), 'ml', 'scripts', 'lstm_openvino_inference.py');
}

function getKoBERTScriptPath(): string {
  return path.join(process.cwd(), 'ml', 'scripts', 'kobert_cpu_inference.py');
}

// ─── LSTM ──────────────────────────────────────────────────────────────────

export async function getLSTMSystemInfo(): Promise<LSTMSystemInfo> {
  const now = Date.now();
  if (cachedLSTMSystemInfo && (now - lstmSystemInfoFetchedAt) < CACHE_TTL) {
    return cachedLSTMSystemInfo;
  }

  try {
    const result = await runPythonScript(getLSTMScriptPath(), { action: 'info' });
    cachedLSTMSystemInfo = result as LSTMSystemInfo;
    lstmSystemInfoFetchedAt = now;
    return cachedLSTMSystemInfo;
  } catch (error) {
    console.error('[lstm-service] Failed to get system info:', error);
    return {
      openvino_available: false,
      devices: [],
      intel_gpu_available: false,
      nvidia_gpu_available: false,
      keras_model_exists: false,
      openvino_model_exists: false,
      tokenizer_exists: false,
      label_encoder_exists: false,
      gpu_message: `Error: ${error}`,
      default_mode: 'CPU (Keras)'
    };
  }
}

export async function convertKerasToOpenVINO(): Promise<{ success: boolean; message: string }> {
  try {
    const result = await runPythonScript(getLSTMScriptPath(), { action: 'convert' }) as { success: boolean; message: string };
    if (result.success) {
      cachedLSTMSystemInfo = null;
    }
    return result;
  } catch (error) {
    return { success: false, message: `Conversion failed: ${error}` };
  }
}

export async function predictWithLSTM(
  text: string,
  options: {
    topK?: number;
    device?: 'CPU' | 'OPENVINO_CPU' | 'AUTO';
  } = {}
): Promise<LSTMPredictionResult> {
  const { topK = 3, device = 'CPU' } = options;

  try {
    const result = await runPythonScript(getLSTMScriptPath(), {
      action: 'predict',
      text,
      top_k: topK,
      device
    });
    return result as LSTMPredictionResult;
  } catch (error) {
    console.error('[lstm-service] Prediction failed:', error);
    return {
      department: '',
      confidence: 0,
      top_predictions: [],
      error: `Prediction failed: ${error}`
    };
  }
}

export async function isLSTMAvailable(): Promise<boolean> {
  const info = await getLSTMSystemInfo();
  return (info.keras_model_exists || info.openvino_model_exists) &&
    info.tokenizer_exists &&
    info.label_encoder_exists;
}

export async function initializeLSTMService(): Promise<void> {
  console.log('[lstm-service] Initializing LSTM service (CPU mode)...');

  const info = await getLSTMSystemInfo();

  console.log('[lstm-service] System info:');
  console.log(`  - CPU cores: ${info.cpu_cores ?? 'unknown'}`);
  console.log(`  - Default mode: ${info.default_mode ?? 'CPU (Keras)'}`);
  console.log(`  - OpenVINO available: ${info.openvino_available} (optional)`);
  console.log(`  - Keras model exists: ${info.keras_model_exists}`);
  console.log(`  - OpenVINO model exists: ${info.openvino_model_exists}`);
  console.log(`  - Tokenizer exists: ${info.tokenizer_exists}`);
  console.log(`  - Label encoder exists: ${info.label_encoder_exists}`);

  if (!info.keras_model_exists && !info.openvino_model_exists) {
    console.log('[lstm-service] ⚠ No LSTM model found. Train: python ml/scripts/train-lstm.py');
  } else {
    console.log('[lstm-service] ✓ LSTM model ready (CPU mode)');
    if (info.openvino_available && !info.openvino_model_exists && info.keras_model_exists) {
      console.log('[lstm-service] Converting Keras → OpenVINO for CPU acceleration...');
      const { success, message } = await convertKerasToOpenVINO();
      console.log(`[lstm-service] ${success ? '✓' : '⚠'} ${message}`);
    }
  }
}

// ─── KoBERT ────────────────────────────────────────────────────────────────

export async function getKoBERTSystemInfo(): Promise<KoBERTSystemInfo> {
  const now = Date.now();
  if (cachedKoBERTSystemInfo && (now - kobertSystemInfoFetchedAt) < CACHE_TTL) {
    return cachedKoBERTSystemInfo;
  }

  try {
    const result = await runPythonScript(getKoBERTScriptPath(), { action: 'info' });
    cachedKoBERTSystemInfo = result as KoBERTSystemInfo;
    kobertSystemInfoFetchedAt = now;
    return cachedKoBERTSystemInfo;
  } catch (error) {
    console.error('[kobert-service] Failed to get system info:', error);
    return {
      onnx_available: false,
      onnx_providers: [],
      pt_model_exists: false,
      onnx_model_exists: false,
      label_encoder_exists: false,
      metadata_exists: false,
      preferred_mode: 'PyTorch CPU'
    };
  }
}

export async function predictWithKoBERT(
  text: string,
  options: { topK?: number } = {}
): Promise<KoBERTPredictionResult> {
  const { topK = 3 } = options;

  try {
    const result = await runPythonScript(getKoBERTScriptPath(), {
      action: 'predict',
      text,
      top_k: topK
    });
    return result as KoBERTPredictionResult;
  } catch (error) {
    console.error('[kobert-service] Prediction failed:', error);
    return {
      department: '',
      confidence: 0,
      top_predictions: [],
      error: `KoBERT prediction failed: ${error}`
    };
  }
}

export async function isKoBERTAvailable(): Promise<boolean> {
  const info = await getKoBERTSystemInfo();
  return (info.pt_model_exists || info.onnx_model_exists) && info.label_encoder_exists;
}

export async function initializeKoBERTService(): Promise<void> {
  console.log('[kobert-service] Initializing KoBERT service (CPU mode)...');

  const info = await getKoBERTSystemInfo();

  console.log('[kobert-service] System info:');
  console.log(`  - CPU cores: ${info.cpu_cores ?? 'unknown'}`);
  console.log(`  - Preferred mode: ${info.preferred_mode ?? 'PyTorch CPU'}`);
  console.log(`  - ONNX Runtime available: ${info.onnx_available}`);
  console.log(`  - PyTorch model exists: ${info.pt_model_exists}`);
  console.log(`  - ONNX model exists: ${info.onnx_model_exists}`);
  console.log(`  - Label encoder exists: ${info.label_encoder_exists}`);

  if (!info.pt_model_exists && !info.onnx_model_exists) {
    console.log('[kobert-service] ⚠ No KoBERT model found. Train: python ml/scripts/train-kobert.py');
  } else {
    console.log(`[kobert-service] ✓ KoBERT model ready (${info.preferred_mode})`);
  }
}
