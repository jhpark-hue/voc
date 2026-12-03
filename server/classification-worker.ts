import { parentPort, workerData } from 'worker_threads';

interface WorkerMessage {
  type: 'classify_department' | 'classify_category' | 'batch_classify';
  id: string;
  data: any;
}

interface WorkerResult {
  id: string;
  success: boolean;
  result?: any;
  error?: string;
}

let pythonBridge: any = null;
let geminiModule: any = null;

async function initialize() {
  try {
    const pythonBridgeModule = await import('./python-ml-bridge');
    pythonBridge = pythonBridgeModule.pythonMLBridge;
    await pythonBridge.initialize();
    
    geminiModule = await import('./gemini');
    
    parentPort?.postMessage({ type: 'ready' });
  } catch (error) {
    parentPort?.postMessage({ 
      type: 'error', 
      error: error instanceof Error ? error.message : String(error) 
    });
  }
}

async function classifyDepartment(content: string): Promise<any> {
  if (!pythonBridge) {
    throw new Error('Python bridge not initialized');
  }
  return pythonBridge.classifyDepartment(content);
}

async function classifyCategory(content: string): Promise<any> {
  if (!geminiModule) {
    throw new Error('Gemini module not initialized');
  }
  return geminiModule.classifyCategoryHierarchy(content);
}

async function batchClassify(petitions: Array<{ id: string; content: string }>): Promise<any[]> {
  const results = [];
  
  for (const petition of petitions) {
    try {
      const [deptResult, categoryResult] = await Promise.all([
        classifyDepartment(petition.content),
        classifyCategory(petition.content),
      ]);
      
      results.push({
        id: petition.id,
        department: deptResult,
        category: categoryResult,
        success: true,
      });
    } catch (error) {
      results.push({
        id: petition.id,
        success: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  
  return results;
}

async function handleMessage(message: WorkerMessage): Promise<WorkerResult> {
  const startTime = Date.now();
  
  try {
    let result: any;
    
    switch (message.type) {
      case 'classify_department':
        result = await classifyDepartment(message.data.content);
        break;
      case 'classify_category':
        result = await classifyCategory(message.data.content);
        break;
      case 'batch_classify':
        result = await batchClassify(message.data.petitions);
        break;
      default:
        throw new Error(`Unknown message type: ${message.type}`);
    }
    
    return {
      id: message.id,
      success: true,
      result,
    };
  } catch (error) {
    return {
      id: message.id,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

parentPort?.on('message', async (message: WorkerMessage) => {
  const result = await handleMessage(message);
  parentPort?.postMessage(result);
});

initialize();
