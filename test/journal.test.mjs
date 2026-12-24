import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ReceiptJournal } from '../dist/sqlite.js';
import { validateReceiptPair, createSogentSemanticInputReceipt as input } from '../dist/index.js';
const base={operationId:'write',callId:'call-1',correlation:{runId:'run-1',normalizedSessionId:'session',turnId:'turn',itemId:'item'},idempotencyKey:'intent-1',content:{amount:10}};
const intent={scope:'fixture',amount:10};
const terminal={...base,content:{recordRef:'fixture-record'},outcome:'succeeded',code:'verified',retryable:false,authorizationBoundary:'revision',auditReceiptId:'fixture-evidence'};
function fixture(fn){const dir=mkdtempSync(join(tmpdir(),'sogent-receipts-test-'));try{return fn(join(dir,'ledger.sqlite'));}finally{rmSync(dir,{recursive:true,force:true});}}
test('claim then pending then completed; terminal immutable',()=>fixture(path=>{const j=new ReceiptJournal(path);try{const c=j.claim(base,intent);assert.equal(c.state,'claimed');assert.equal(j.claim(base,intent).state,'pending');const receipt=j.complete(c.id,terminal);assert(validateReceiptPair(input(base),receipt));assert.equal(j.claim({...base,callId:'retry'},intent).state,'completed');assert.deepEqual(j.complete(c.id,terminal),receipt);assert.throws(()=>j.complete(c.id,{...terminal,content:{recordRef:'different'}}),/immutable/);}finally{j.close();}}));
test('different intent or public input yields conflict',()=>fixture(path=>{const j=new ReceiptJournal(path);try{j.claim(base,intent);assert.equal(j.claim(base,{...intent,amount:99}).state,'conflict');assert.equal(j.claim({...base,content:{amount:99}},intent).state,'conflict');}finally{j.close();}}));
test('restart preserves unknown attempt and external readback settles original',()=>fixture(path=>{let j=new ReceiptJournal(path);const c=j.claim(base,intent);j.close();j=new ReceiptJournal(path);try{assert.equal(j.claim(base,intent).state,'pending');assert.throws(()=>j.reconcile(c.id,{...terminal,auditReceiptId:undefined}),/evidence/);assert.equal(j.reconcile(c.id,terminal).phase,'reconciled');}finally{j.close();}j=new ReceiptJournal(path);try{assert.equal(j.claim(base,intent).state,'completed');assert.equal(j.lookup(c.id).receipt.phase,'reconciled');}finally{j.close();}}));
test('unknown status and missing positive evidence cannot settle',()=>fixture(path=>{const j=new ReceiptJournal(path);try{const c=j.claim(base,intent);assert.throws(()=>j.complete(c.id,{...terminal,outcome:'unavailable'}),/pending/);assert.throws(()=>j.complete(c.id,{...terminal,auditReceiptId:undefined}),/evidence/);assert.equal(j.lookup(c.id).state,'pending');}finally{j.close();}}));
test('wrong correlation cannot settle',()=>fixture(path=>{const j=new ReceiptJournal(path);try{const c=j.claim(base,intent);assert.throws(()=>j.complete(c.id,{...terminal,callId:'retry'}),/correlation/);assert.equal(j.lookup(c.id).state,'pending');}finally{j.close();}}));
test('missing key and unsafe intent not admitted',()=>fixture(path=>{const j=new ReceiptJournal(path);try{assert.throws(()=>j.claim({...base,idempotencyKey:null},intent));assert.throws(()=>j.claim(base,{token:'fixture'}));}finally{j.close();}}));
test('separate open connections share claim state',()=>fixture(path=>{const a=new ReceiptJournal(path);const b=new ReceiptJournal(path);try{const c=a.claim(base,intent);assert.equal(b.claim(base,intent).state,'pending');a.complete(c.id,terminal);assert.equal(b.claim(base,intent).state,'completed');}finally{a.close();b.close();}}));
test('process exit after claim leaves pending, not permission to repeat',()=>fixture(path=>{const mod=new URL('../dist/sqlite.js',import.meta.url).href;const code='import {ReceiptJournal} from '+JSON.stringify(mod)+';const j=new ReceiptJournal('+JSON.stringify(path)+');j.claim('+JSON.stringify(base)+','+JSON.stringify(intent)+');process.exit(17);';const child=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8'});assert.equal(child.status,17,child.stderr);const j=new ReceiptJournal(path);try{assert.equal(j.claim(base,intent).state,'pending');}finally{j.close();}}));
test('definite denial may be recorded, never automatically re-executed',()=>fixture(path=>{const j=new ReceiptJournal(path);try{const c=j.claim(base,intent);j.complete(c.id,{...terminal,outcome:'denied',code:'policy_denied',auditReceiptId:undefined,authorizationBoundary:'grant'});assert.equal(j.claim(base,intent).receipt.outcome,'denied');}finally{j.close();}}));

test('four simultaneous processes receive exactly one claim',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'sogent-receipts-race-'));const path=join(dir,'ledger.sqlite');
  const bootstrap=new ReceiptJournal(path);bootstrap.close();
  try{
    const mod=new URL('../dist/sqlite.js',import.meta.url).href;
    const code='import {ReceiptJournal} from '+JSON.stringify(mod)+';const j=new ReceiptJournal('+JSON.stringify(path)+');console.log(j.claim('+JSON.stringify(base)+','+JSON.stringify(intent)+').state);j.close();';
    const states=await Promise.all(Array.from({length:4},()=>new Promise((resolve,reject)=>{const p=spawn(process.execPath,['--input-type=module','-e',code]);let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('error',reject);p.on('close',status=>status===0?resolve(out.trim()):reject(new Error(err)));})));
    assert.equal(states.filter(s=>s==='claimed').length,1);assert.equal(states.filter(s=>s==='pending').length,3);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
