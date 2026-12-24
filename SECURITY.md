# Security

Report suspected vulnerabilities privately using GitHub's private vulnerability
reporting mechanism if available; do not post secrets or live receipts in issues.

## Trust boundary

This preview is an SDK for trusted application code. Do not expose receipt
construction, journal reads, claims or settlement directly to untrusted users.
Authenticate the caller, authorize the operation and tenant at the application
boundary, and obtain independent provider evidence before settlement. Receipt
hashes are not signatures, authorization, or proof that a remote effect happened.
Do not trust a model-generated success statement.

Use opaque identifiers; never put names, tokens, URLs, customer records, or
credentials in metadata or public intent. Redaction covers common credential
patterns, not every possible secret or personal data. Digests can leak
low-entropy public values by guessing. Keep the database protected, do not share
live receipts publicly, and use explicit non-secret inputs. The local SQLite
adapter is not a distributed exactly-once system; use one durable database on a
supported local filesystem, stable logical run identifiers, and fail closed on
uncertain outcomes. Backups must include SQLite state; do not discard pending
operations to bypass reconciliation.

No independent penetration test or formal verification is claimed.
