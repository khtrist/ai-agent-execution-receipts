import { ReceiptJournal } from '../dist/sqlite.js';
import { validateReceipt, verifyContentDigest } from '../dist/index.js';
const journal = new ReceiptJournal(':memory:');
try {
  const input = { operationId:'create_record',callId:'call-1',
    correlation:{runId:'run-demo',normalizedSessionId:'session-demo',turnId:'turn-demo',itemId:'item-demo'},
    idempotencyKey:'demo-key',content:{target:'demo',value:42} };
  const intent={scope:'example',...input.content};
  const first=journal.claim(input,intent);
  if(first.state!=='claimed')throw Error('Expected new claim');
  const content={recordRef:'fake-record',applied:true};
  const receipt=journal.complete(first.id,{...input,content,outcome:'succeeded',code:'verified',
    retryable:false,authorizationBoundary:'revision',auditReceiptId:'fixture-readback'});
  console.log(JSON.stringify({receipt,valid:validateReceipt(receipt),digestMatches:verifyContentDigest(receipt,content),retry:journal.claim(input,intent).state},null,2));
} finally {journal.close();}
