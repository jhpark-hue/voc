import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from 'node:http';import {once} from 'node:events';import {OllamaClient} from './ollama-client';
test('detailed CPU requests preserve stop reason and token counts; text API stays compatible',async()=>{
 const requests:any[]=[];const server=createServer(async(req,res)=>{
  res.setHeader('content-type','application/json');if(req.url==='/api/tags'){res.end(JSON.stringify({models:[{name:'fixture'}]}));return;}
  let body='';for await(const chunk of req)body+=chunk;requests.push(JSON.parse(body));res.end(JSON.stringify({model:'fixture',created_at:'',response:'검증 문장',done:true,done_reason:'length',prompt_eval_count:100,eval_count:8}));
 });server.listen(0,'127.0.0.1');await once(server,'listening');
 try{const address=server.address() as {port:number};const client=new OllamaClient('http://127.0.0.1:'+address.port,'fixture');const r=await client.generateDetailed('합성 입력',{num_gpu:0,num_ctx:4096,num_predict:8});assert.equal(r.done_reason,'length');assert.equal(r.eval_count,8);assert.equal(r.prompt_eval_count,100);assert.equal(requests[0].options.num_gpu,0);assert.equal(requests[0].options.num_ctx,4096);assert.equal(await client.generateText('합성 입력'),'검증 문장');}
 finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
