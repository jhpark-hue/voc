import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVocGroundedPrompt } from './voc-grounded-prompt';
test('Grounded prompt includes the actual reply tail and excludes invented contact/menu examples',()=>{
 const tail='실제 원문 후반의 처리 안내';
 const prompt=buildVocGroundedPrompt({question:'앱 문의',department:'디지털혁신처',tone:'formal',length:'medium',cases:[{title:'사례',content:'민원 내용',department:'디지털혁신처',response:'기존 회신입니다. '.repeat(150)+tail}],documents:[],templateText:''});
 assert.ok(prompt.includes(tail));assert.ok(prompt.includes('추가 확인'));
 assert.ok(!prompt.includes('1800-1472'));assert.ok(!prompt.includes('etk.aipmp.example.com'));
 assert.ok(prompt.includes('만들어 내지 마세요'));assert.ok(prompt.includes('복사하지 마세요'));
});
