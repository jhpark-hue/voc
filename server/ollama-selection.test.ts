import test from 'node:test';
import assert from 'node:assert/strict';
import {OllamaClient} from './ollama-client';

test('Ollama transmits the selection schema at top level and preserves zero temperature and CPU context',async t=>{
 const bodies:any[]=[];
 t.mock.method(globalThis,'fetch',async(url:any,init:any)=>{
  if(String(url).endsWith('/api/tags'))return new Response(JSON.stringify({models:[]}),{status:200});
  bodies.push(JSON.parse(init.body));
  return new Response(JSON.stringify({model:'synthetic',response:'{"selected":["E1"]}',done:true,done_reason:'stop'}),{status:200});
 });
 const schema={type:'object',properties:{selected:{type:'array',items:{enum:['E1']}}},required:['selected'],additionalProperties:false};
 const client=new OllamaClient('http://127.0.0.1:11434','synthetic');
 assert.equal(await client.generateText('synthetic selection',{format:schema,temperature:0,num_ctx:8192,num_gpu:0,num_predict:96}),' {"selected":["E1"]}'.trim());
 assert.deepEqual(bodies[0].format,schema);assert.equal(bodies[0].options.format,undefined);
 assert.equal(bodies[0].options.temperature,0);assert.equal(bodies[0].options.num_ctx,8192);assert.equal(bodies[0].options.num_gpu,0);assert.equal(bodies[0].options.num_predict,96);
});
