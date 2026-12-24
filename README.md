# AI Agent Execution Receipts — Sogent SDK

**Sogent project:** [sogent.az](https://sogent.az/en/) · [Agent security and audit history](https://sogent.az/en/product/security/) · [Documentation](https://docs.sogent.az/)

**Don't trust an agent's statement. Verify its execution.**

A small, provider-neutral TypeScript SDK that separates an intended operation,
its recorded outcome and a durable retry decision. Extracted and adapted from
the Sogent agent runner's receipt architecture, with a new SQLite reference
adapter. Zero runtime npm dependencies; Node.js 24+.

## Why?

A tool response can be lost after the remote system performs an action. Blind
retry can send a duplicate email, create a second record, or apply the same
change twice. A claimed action with no verified terminal result is **pending**,
not evidence of failure and not permission to retry.

```mermaid
flowchart LR
    A[Agent requests operation] --> B[Authorize in host app]
    B --> C[Claim stable intent in journal]
    C -->|new claim| D[Execute once using provider API]
    C -->|same intent completed| E[Read recorded receipt]
    C -->|different intent| F[Conflict]
    C -->|uncertain| G[Read authoritative provider state]
    D -->|verified outcome| H[Store terminal receipt]
    D -->|lost response| G
    G -->|verified original effect| H
    G -->|unknown| I[Remain pending; no blind retry]
```

### Features

- Input, result and reconciled receipts with explicit phases, provider-neutral
  correlation, typed evidence references and authorization-boundary labels.
- Deterministic SHA-256 canonical JSON digest after credential redaction.
- Stable **tuple-based** receipt IDs, strict shape and pair validation.
- SQLite transactional claims, conflict detection, persisted pending claims,
  immutable terminal outcomes and readback after restart. Positive effects
  require an evidence reference. A duplicate completed claim returns the prior
  receipt; a pending claim never automatically executes again.
- No account, external API, live Sogent installation or provider credentials needed.

## Install and run

```sh
git clone https://github.com/khtrist/ai-agent-execution-receipts.git
cd ai-agent-execution-receipts
npm ci
npm test
npm run demo
npm pack
```

The repository is a GitHub source release; no npm registry release is claimed.
A local consumer can install the generated tarball using
`npm install ./sogent-execution-receipts-0.1.0.tgz`.

## Example

```js
import { ReceiptJournal } from 'sogent-execution-receipts/sqlite';
import { validateReceipt, verifyContentDigest } from 'sogent-execution-receipts';

const journal = new ReceiptJournal('receipts.sqlite');
const input = {
  operationId: 'create_invoice',
  callId: 'call-1',
  correlation: {runId: 'logical-run-1', normalizedSessionId: 'session-1',
    turnId: 'turn-1', itemId: 'item-1'},
  idempotencyKey: 'invoice-request-1',
  content: {customerRef: 'demo-customer', amount: 100}
};
const claim = journal.claim(input, {tenantRef: 'demo-tenant', ...input.content});
if (claim.state === 'claimed') {
  // Replace these synthetic values with the result of your authorized provider
  // action AND independently verified provider readback. Keep the same intent.
  const verifiedResult = {invoiceRef: 'demo-invoice-1', applied: true};
  const receipt = journal.complete(claim.id, {
    ...input, content: verifiedResult, code: 'verified', outcome: 'succeeded',
    retryable: false, authorizationBoundary: 'revision',
    auditReceiptId: 'demo-provider-receipt-1'
  });
  console.log(validateReceipt(receipt)); // true: correct structure and identity
  console.log(verifyContentDigest(receipt, verifiedResult)); // true: redacted digest matches
} else if (claim.state === 'completed') {
  console.log(claim.receipt); // Do not execute again.
} else if (claim.state === 'pending') {
  // Uncertain previous attempt: query provider, then reconcile with evidence.
  // If still unknown, leave pending.
} else {
  // Same key, different intent: reject.
}
journal.close();
```

## Important limits

- Receipts record evidence supplied by trusted application code. A SHA-256
  digest is **not** a signature, a remote execution proof, nor proof of identity.
  Verification checks structure and redacted content integrity. Redaction means
  distinct secret values may yield the same digest.
- The idempotency fingerprint additionally hashes an explicitly non-secret,
  lossless public intent. Supply all effect-defining inputs and stable logical
  run/operation/key across restarts and retries. Separate tenant/account scope
  in run IDs and the intent; the journal does not authorize users. Changing the
  logical run ID changes the receipt identity.
- The public profile retains the semantic receipt envelope shape, but uses
  stricter metadata and collision-resistant tuple encoding, and is not a
  drop-in byte-compatible implementation of all Sogent PRP events.
- The journal never runs the effect: callers must honor claim decisions,
  distinguish definite failure from unknown outcomes, and validate remote
  evidence. Uncertain operations remain pending. Exactly-once execution across
  external systems cannot be guaranteed. The SQLite reference is for a local
  durable filesystem, not distributed execution.
- This is a preview, not an independently certified security product. Review
  [SECURITY.md](SECURITY.md) and [NOTICE](NOTICE). No private Sogent data is shipped.

## API

| API | Purpose |
| --- | --- |
| createSogentSemanticInputReceipt | Build input evidence without raw payload |
| createSogentSemanticResultReceipt | Record a terminal outcome |
| createSogentSemanticReconciledReceipt | Record a recovered outcome |
| validateReceipt / validateReceiptPair | Strict public-profile validation |
| verifyContentDigest | Compare redacted digest |
| digestPublicIntent | Lossless, non-secret idempotency intent digest |
| ReceiptJournal | claim, complete, reconcile, lookup, close |

MIT license; see NOTICE for upstream attribution and standalone changes.
