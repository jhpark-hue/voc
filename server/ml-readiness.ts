import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
export async function lstmTrainingReadiness(){
 const python=process.env.LSTM_TRAINING_PYTHON||'python3';
 if(!existsSync(path.join(process.cwd(),'ml/scripts/train-lstm.py')))return {trainingAvailable:false,trainingReason:'LSTM 학습 스크립트가 없습니다.'};
 return new Promise<{trainingAvailable:boolean;trainingReason:string}>(resolve=>execFile(python,['-c',"import importlib.util,json; print(json.dumps([m for m in ['tensorflow','numpy','sklearn'] if importlib.util.find_spec(m) is None]))"],{timeout:5000},(error,stdout)=>{
  if(error)return resolve({trainingAvailable:false,trainingReason:'학습용 Python 실행 환경을 확인할 수 없습니다.'});
  try{const missing=JSON.parse(stdout);resolve({trainingAvailable:missing.length===0,trainingReason:missing.length?'학습 의존성 미설치: '+missing.join(', '):'서버 CPU 학습 실행 가능. 운영 모델 적용 전 별도 검증이 필요합니다.'});}catch{resolve({trainingAvailable:false,trainingReason:'학습 환경 응답 형식 오류'});}
 }));
}
