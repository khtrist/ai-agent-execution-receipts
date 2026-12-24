// Adapted from Sogent runner semantic-tools/receipts.ts and protocol/semantic-tool-receipts.ts.
// See NOTICE and LICENSE. The public profile validates JSON and metadata and uses tuple-based receipt identities.
import { createHash, timingSafeEqual } from "node:crypto";
import { redactSogentSemanticValue, inspectSogentSemanticValue } from "./redaction.js";
import { REFERENCE_KINDS, type JsonValue, type Correlation, type Reference, type ReceiptInput, type ResultInput, type ReceiptBase, type InputReceipt, type TerminalReceipt, type Receipt } from "./types.js";

const OUTCOMES = ["succeeded","denied","conflict","duplicate","unavailable","failed"];
const BOUNDARIES = ["company","actor","active_task","grant","governed_action","lock","revision"];
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/;
function fail(message: string): never { throw new TypeError(message); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("Expected a plain object");
  for (const key of Reflect.ownKeys(value)) { const d=Object.getOwnPropertyDescriptor(value,key)!;if(!("value" in d)||!d.enumerable)fail("Accessor or hidden metadata is not allowed"); }
  return value as Record<string, unknown>;
}
function only(obj: Record<string, unknown>, allowed: readonly string[]) {
  if (Reflect.ownKeys(obj).some(key => typeof key !== "string" || !allowed.includes(key))) fail("Unknown metadata field");
  for (const key of Reflect.ownKeys(obj)) { const d=Object.getOwnPropertyDescriptor(obj,key)!;if(!("value" in d)||!d.enumerable)fail("Accessor or hidden metadata is not allowed"); }
}
export function safeId(value: unknown): string {
  if (typeof value !== "string" || !ID.test(value) || inspectSogentSemanticValue(value).containsProtectedData) fail("Expected a non-secret opaque identifier");
  return value;
}
function correlation(value: unknown): Correlation {
  const obj=record(value); only(obj,["runId","normalizedSessionId","turnId","itemId","requestId"]);
  return {runId:safeId(obj.runId),normalizedSessionId:safeId(obj.normalizedSessionId),turnId:safeId(obj.turnId),itemId:safeId(obj.itemId),...(obj.requestId===undefined?{}:{requestId:safeId(obj.requestId)})};
}
// Reject ambiguous/non-JSON input before hashing. Limits match the extracted redactor.
export function canonicalJson(value: unknown): string {
  let nodes=0; let chars=0; const seen=new Set<object>();
  function walk(v: unknown, depth: number): string {
    if (++nodes>10000 || depth>16) fail("JSON limits exceeded");
    if (v===null || typeof v==="boolean") return JSON.stringify(v);
    if (typeof v==="number" && Number.isFinite(v)) return JSON.stringify(v);
    if (typeof v==="string") { chars+=v.length; if(v.length>200000||chars>1000000) fail("JSON limits exceeded"); return JSON.stringify(v); }
    if (!v || typeof v!=="object") fail("Only finite JSON data is supported");
    if(seen.has(v)) fail("Cyclic JSON data"); seen.add(v);
    let result:string;
    if(Array.isArray(v)) {
      if(v.length>512 || Reflect.ownKeys(v).length!==v.length+1) fail("Invalid JSON array");
      const entries=[]; for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!("value" in d))fail("Sparse/accessor array");entries.push(walk(d.value,depth+1));}
      result="["+entries.join(",")+"]";
    } else {
      const o=record(v); const properties=Reflect.ownKeys(o);
      if(properties.length>512||properties.some(k=>typeof k!=="string")) fail("Invalid JSON object");
      result="{"+(properties as string[]).sort().map(k=>{if(k.length>200000)fail("JSON limits exceeded");chars+=k.length;if(chars>1000000)fail("JSON limits exceeded");const d=Object.getOwnPropertyDescriptor(o,k)!;if(!("value" in d)||!d.enumerable)fail("Non-JSON property");return JSON.stringify(k)+":"+walk(d.value,depth+1);}).join(",")+"}";
    }
    seen.delete(v); return result;
  }
  return walk(value,0);
}
function sha(value:string):string {return "sha256:"+createHash("sha256").update(value,"utf8").digest("hex");}
export function digestSogentSemanticContent(value: unknown): string {
  const canonical=canonicalJson(value);
  return sha(canonicalJson(redactSogentSemanticValue(JSON.parse(canonical))));
}
/** For idempotency use an explicitly non-secret intent, not a redacted payload. */
export function digestPublicIntent(value: unknown): string {
  const canonical=canonicalJson(value);
  const normalized=JSON.parse(canonical) as JsonValue;
  if(inspectSogentSemanticValue(normalized).containsProtectedData) fail("Intent must not contain credentials");
  if(canonicalJson(redactSogentSemanticValue(normalized))!==canonical)fail("Intent is not losslessly representable");
  return sha(canonical);
}
export function normalizeReferences(value: unknown = []): Reference[] {
  if(!Array.isArray(value)||value.length>200) fail("Invalid references");
  canonicalJson(value);
  const result:Reference[]=[]; const found=new Set<string>();
  for(const entry of value){const r=record(entry);only(r,["kind","id"]);if(typeof r.kind!=="string"||!(REFERENCE_KINDS as readonly string[]).includes(r.kind))fail("Invalid reference kind");const id=safeId(r.id);const key=JSON.stringify([r.kind,id]);if(!found.has(key)){found.add(key);result.push({kind:r.kind as Reference["kind"],id});}}
  return result;
}
export function deriveReceiptId(input: Pick<ReceiptBase,"correlation"|"operationId"|"callId"|"idempotencyKey">): string {
  const scope=correlation(input.correlation);
  const operation=safeId(input.operationId), call=safeId(input.callId);
  const identity=input.idempotencyKey===null?["call",scope.runId,operation,call]:["key",scope.runId,operation,safeId(input.idempotencyKey)];
  return "semantic_receipt:"+createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}
function base(input: ReceiptInput): ReceiptBase {
  const obj=record(input);
  if(obj.redacted!==undefined&&typeof obj.redacted!=="boolean")fail("Invalid redaction disposition");
  const common={schema:"sogent.prp.semantic_tool.v1",schemaVersion:1,operationId:safeId(input.operationId),callId:safeId(input.callId),correlation:correlation(input.correlation),idempotencyKey:input.idempotencyKey==null?null:safeId(input.idempotencyKey),content:{digest:digestSogentSemanticContent(input.content),redactionDisposition:input.redacted?"redacted":"digest_only",references:normalizeReferences(input.references)}} as const;
  return common;
}
const INPUT_KEYS=["operationId","callId","correlation","idempotencyKey","content","references","redacted"];
const RESULT_KEYS=[...INPUT_KEYS,"outcome","code","retryable","authorizationBoundary","auditReceiptId","currentRevision","duplicateOfReceiptId"];
export function createSogentSemanticInputReceipt(input:ReceiptInput):InputReceipt {
  only(record(input),INPUT_KEYS);return {...base(input),phase:"input"};
}
function terminal(input:ResultInput,phase:"result"|"reconciled"):TerminalReceipt {
  only(record(input),RESULT_KEYS);
  if(!(OUTCOMES as string[]).includes(input.outcome)||!BOUNDARIES.includes(input.authorizationBoundary)||typeof input.retryable!=="boolean")fail("Invalid outcome metadata");
  if(input.currentRevision!==undefined && !(typeof input.currentRevision==="number"&&Number.isSafeInteger(input.currentRevision)&&input.currentRevision>=0))safeId(input.currentRevision);
  const b=base(input);
  return {...b,phase,outcome:input.outcome,code:safeId(input.code),retryable:input.retryable,authorizationBoundary:input.authorizationBoundary,operationReceiptId:deriveReceiptId(b),...(input.auditReceiptId===undefined?{}:{auditReceiptId:safeId(input.auditReceiptId)}),...(input.currentRevision===undefined?{}:{currentRevision:input.currentRevision}),...(input.duplicateOfReceiptId===undefined?{}:{duplicateOfReceiptId:safeId(input.duplicateOfReceiptId)})};
}
export const createSogentSemanticResultReceipt=(input:ResultInput)=>terminal(input,"result");
export const createSogentSemanticReconciledReceipt=(input:ResultInput)=>terminal(input,"reconciled");
/** Strictly validate the standalone profile; this is not authentication. */
export function validateReceipt(value:unknown): value is Receipt {
  try {
    const r=record(value);const common=["schema","schemaVersion","phase","operationId","callId","correlation","idempotencyKey","content"];
    if(r.schema!=="sogent.prp.semantic_tool.v1"||r.schemaVersion!==1||!["input","result","reconciled"].includes(r.phase as string))return false;
    only(r,r.phase==="input"?common:[...common,"outcome","code","retryable","authorizationBoundary","operationReceiptId","auditReceiptId","currentRevision","duplicateOfReceiptId"]);
    safeId(r.operationId);safeId(r.callId);correlation(r.correlation);if(r.idempotencyKey!==null)safeId(r.idempotencyKey);
    const c=record(r.content);only(c,["digest","redactionDisposition","references"]);
    if(typeof c.digest!=="string"||!DIGEST.test(c.digest)||!["digest_only","redacted"].includes(c.redactionDisposition as string)||!Array.isArray(c.references))return false;
    if(canonicalJson(normalizeReferences(c.references))!==canonicalJson(c.references))return false;
    if(r.phase==="input")return true;
    if(!OUTCOMES.includes(r.outcome as string)||!BOUNDARIES.includes(r.authorizationBoundary as string)||typeof r.retryable!=="boolean")return false;
    safeId(r.code);if(r.operationReceiptId!==deriveReceiptId(r as unknown as ReceiptBase))return false;
    for(const key of ["auditReceiptId","duplicateOfReceiptId"])if(r[key]!==undefined)safeId(r[key]);
    if(r.currentRevision!==undefined&&!(typeof r.currentRevision==="number"&&Number.isSafeInteger(r.currentRevision)&&r.currentRevision>=0))safeId(r.currentRevision);
    return true;
  }catch{return false;}
}
export function verifyContentDigest(receipt:unknown, content:unknown):boolean{
  try{if(!validateReceipt(receipt))return false;return timingSafeEqual(Buffer.from(receipt.content.digest),Buffer.from(digestSogentSemanticContent(content)));}catch{return false;}
}
export function validateReceiptPair(input:unknown,result:unknown):boolean{
  if(!validateReceipt(input)||!validateReceipt(result)||input.phase!=="input"||result.phase==="input")return false;
  return input.operationId===result.operationId&&input.callId===result.callId&&input.idempotencyKey===result.idempotencyKey&&canonicalJson(input.correlation)===canonicalJson(result.correlation);
}
