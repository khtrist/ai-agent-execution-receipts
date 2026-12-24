// Standalone SQLite adapter, newly implemented for the open-source package.
// It preserves an uncertain mutation fence. It does not execute tools or authenticate evidence.
import { DatabaseSync } from "node:sqlite";
import { canonicalJson,createSogentSemanticInputReceipt,createSogentSemanticResultReceipt,createSogentSemanticReconciledReceipt,digestPublicIntent,deriveReceiptId,validateReceipt,validateReceiptPair,safeId } from "./receipts.js";
import type { ReceiptInput,InputReceipt,ResultInput,TerminalReceipt } from "./types.js";
export type Claim = {state:"claimed"|"pending"|"conflict"; id:string} | {state:"completed";id:string;receipt:TerminalReceipt};
type Row={input_json:string;intent_digest:string;state:string;receipt_json:string|null};
export class ReceiptJournal {
  private db:DatabaseSync;
  constructor(filename:string){
    this.db=new DatabaseSync(filename);
    try{this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, input_json TEXT NOT NULL, intent_digest TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','completed')), receipt_json TEXT, CHECK ((state='pending' AND receipt_json IS NULL) OR (state='completed' AND receipt_json IS NOT NULL)))");}catch(e){this.db.close();throw e;}
  }
  close(){this.db.close();}
  private read(id:string):Row|undefined{return this.db.prepare("SELECT input_json,intent_digest,state,receipt_json FROM receipts WHERE id=?").get(id) as Row|undefined;}
  private parsed(row:Row):TerminalReceipt{
    const receipt=JSON.parse(row.receipt_json??"null");
    const input=JSON.parse(row.input_json);
    if(!validateReceipt(receipt)||receipt.phase==="input"||!validateReceiptPair(input,receipt))throw new Error("Invalid stored receipt");
    return receipt;
  }
  /** Transactional claim. Pass a non-secret, complete intent including target, operation, amount, tenant/account scope etc. */
  claim(input:ReceiptInput, publicIntent:unknown):Claim{
    const i=createSogentSemanticInputReceipt(input);
    if(i.idempotencyKey===null)throw new TypeError("A stable idempotency key is required");
    // Both public intent and redacted input digest participate in conflict detection.
    const intent=digestPublicIntent(publicIntent);
    const id=deriveReceiptId(i);
    const fingerprint=digestPublicIntent({intent,inputDigest:i.content.digest});
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const row=this.read(id);
      let result:Claim;
      if(!row){this.db.prepare("INSERT INTO receipts(id,input_json,intent_digest,state) VALUES(?,?,?,'pending')").run(id,canonicalJson(i),fingerprint);result={state:"claimed",id};}
      else if(row.intent_digest!==fingerprint)result={state:"conflict",id};
      else if(row.state==="completed")result={state:"completed",id,receipt:this.parsed(row)};
      else result={state:"pending",id};
      this.db.exec("COMMIT");return result;
    }catch(e){this.db.exec("ROLLBACK");throw e;}
  }
  /** Store externally verified terminal outcome once. A repeat of the identical receipt is harmless. */
  complete(id:string, result:ResultInput):TerminalReceipt{return this.settle(id,result,false);}
  /** After an interrupted attempt, reconcile only through authoritative readback. No automatic retry. */
  reconcile(id:string,result:ResultInput):TerminalReceipt{
    if(!result.auditReceiptId)throw new TypeError("Reconciliation requires an authoritative evidence reference");
    return this.settle(id,result,true);
  }
  private settle(id:string,result:ResultInput,reconcile:boolean):TerminalReceipt{
    safeId(id);
    const receipt=reconcile?createSogentSemanticReconciledReceipt(result):createSogentSemanticResultReceipt(result);
    if(receipt.operationReceiptId!==id)throw new Error("Receipt identity mismatch");
    if(receipt.outcome==="unavailable")throw new Error("Unknown outcomes must remain pending");
    if(["succeeded","duplicate"].includes(receipt.outcome)&&!receipt.auditReceiptId)throw new Error("Successful effects require an evidence reference");
    this.db.exec("BEGIN IMMEDIATE");
    try{
      const row=this.read(id);if(!row)throw new Error("No claimed operation");
      const input:InputReceipt=JSON.parse(row.input_json);
      if(!validateReceiptPair(input,receipt))throw new Error("Receipt correlation mismatch");
      if(row.state==="completed"){
        const prior=this.parsed(row);if(canonicalJson(prior)!==canonicalJson(receipt))throw new Error("Terminal receipt is immutable");
        this.db.exec("COMMIT");return prior;
      }
      this.db.prepare("UPDATE receipts SET state='completed',receipt_json=? WHERE id=? AND state='pending'").run(canonicalJson(receipt),id);
      this.db.exec("COMMIT");return receipt;
    }catch(e){this.db.exec("ROLLBACK");throw e;}
  }
  lookup(id:string):Claim|undefined{
    const row=this.read(safeId(id));if(!row)return undefined;
    return row.state==="completed"?{state:"completed",id,receipt:this.parsed(row)}:{state:"pending",id};
  }
}
