import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {emailBodyToEditor,emailBodyFromEditor,emailInlineToEditor,emailInlineFromEditor,publicEditorLink,stableEmailValue} from '../src/features/template-studio/email-editor-codec.ts';
const text=value=>({type:'text',text:value,marks:[]});
const paragraph=content=>({type:'paragraph',id:randomUUID(),align:'start',content});
test('portable rich document round-trips actual editor JSON without losing stable IDs or typed fields',()=>{
 const body=[paragraph([text('Željeni susret '),{type:'field',id:randomUUID(),key:'booking.reference',marks:[]}]),
  {type:'heading',id:randomUUID(),level:2,align:'center',content:[{type:'text',text:'Synthetic heading',marks:[{type:'bold'},{type:'link',href:'https://example.invalid/public'}]}]},
  {type:'orderedList',id:randomUUID(),content:[{type:'listItem',id:randomUUID(),content:[paragraph([text('First')])]}]}];
 assert.deepEqual(emailBodyFromEditor(emailBodyToEditor(body)),body);
});
test('header and plain alternatives retain typed identity and literal text without evaluating HTML',()=>{
 const value=[text('<b>literal</b> {{booking.reference}}'),{type:'field',id:randomUUID(),key:'booking.reference',marks:[]}];
 assert.deepEqual(emailInlineFromEditor(emailInlineToEditor(value)),value);
 const multiline=[...value,{type:'hardBreak'},text('Another line')];assert.deepEqual(emailInlineFromEditor(emailInlineToEditor(multiline,true),true),multiline);
 assert.throws(()=>emailInlineToEditor(multiline),TypeError);
});
test('unsupported editor nodes/attributes and nondefault numbering are rejected instead of silently converted',()=>{
 const id=randomUUID();
 for(const content of [[{type:'image',attrs:{id,src:'https://example.invalid/image'}}],[{type:'codeBlock',attrs:{id},content:[]}],
  [{type:'paragraph',attrs:{id,align:'start',style:'unapproved'},content:[]}],
  [{type:'orderedList',attrs:{id,start:3},content:[]}],
  [{type:'paragraph',attrs:{id,align:'start'},content:[{type:'emailField',attrs:{id:randomUUID(),key:'guest.private_notes'}}]}]]){
  assert.throws(()=>emailBodyFromEditor({type:'doc',content}),TypeError);
 }
});
test('source equality ignores JSONB object-key order while preserving array order and IDs',()=>{
 assert.equal(stableEmailValue({type:'paragraph',id:'a',content:[]}),stableEmailValue({content:[],id:'a',type:'paragraph'}));
 assert.notEqual(stableEmailValue(['a','b']),stableEmailValue(['b','a']));
});
test('editor links remain a bounded public protocol and reject recipient credentials, fragments and active schemes',()=>{
 assert.equal(publicEditorLink('https://example.invalid/public'),'https://example.invalid/public');
 assert.equal(publicEditorLink('HTTPS://EXAMPLE.invalid/info'),'HTTPS://EXAMPLE.invalid/info');
 for(const value of ['https://example.invalid/\\path','mailto:group:team@example.invalid','mailto:"team"@example.invalid'])assert.throws(()=>publicEditorLink(value),TypeError);
 for(const value of ['javascript:invalid','data:text/html,invalid','https://user:password@example.invalid/','https://example.invalid/?token=sample','https://example.invalid/#sample'])assert.throws(()=>publicEditorLink(value),TypeError);
});
