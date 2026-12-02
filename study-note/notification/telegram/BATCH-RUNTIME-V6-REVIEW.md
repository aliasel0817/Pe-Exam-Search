# Telegram batch v6 — runtime stabilization

## Scope
- Telegram-only policy: 08:00–20:00 KST, 30-minute wall-clock slots, at most 12 distinct topics per admitted run (continuations first), 20 message-part ceiling, existing 1.2-second pacing, 60-minute rolling local budget and full killed-run reservation retained.
- Keep the existing five-minute wake-up trigger: a property-backed, lock-protected admission gate avoids expensive journal/plan reads and runtime reservations between batch slots. No additional trigger or OAuth scope, no trigger migration required.
- Batch exact assigned topic ID/row reads and one atomic reservation write. Retain per-message fresh plan/eligibility/time/private binding checks and durable sending marker/readback before I/O. If cutoff is reached, safely pending parts resume later the same day. Only verified Telegram HTTP 429 rejections may retry (at most two retries); permanent/ambiguous/old rejected records are never blindly resent.
- Old 5-minute/2-topic settings read as the new policy without overwriting their stored record, and old clients can still save/pause. Separate batch slot key preserves old slot history and the shared daily/round dedupe. No runtime ledger reset. No automatic previous-day backfill: old assignments and ambiguous outcomes must not be replayed without a separate verified carryover policy.
- No change to Kakao policy, MASTER, planner, credentials, PDF, attachment, TTS, or main Apps Script. Manifest/scopes unchanged.

## Verified before release
- All 13 notification test files passed; 38 Telegram and 9 signed integration groups, including 204 synthetic topics in 17 batches, 204 confirmed, zero duplicates, simulated max 103800 ms and total 1764600 ms (not actual GAS timing).
- Actual isolated Chrome PWA checks at 1280, 820 and 390 pixels passed: both channel labels/settings, pairing, CAS, pause, preview, history, no live writes.
- Existing technical readability 53/53, attachment cache, signed reference PDF, personal note cloud/production gate, planner bridge and offline cache, page-reference browser matrix, learning sync and security device filter passed.
- Prior deployed Telegram HEAD matches main build; immutable v5 retained. Candidate source hash d8eb437676391d512022ef18a5d4ce7ac3ffbe5f523856d81a6f4bc0a8c3d81b. Live release and delivery verification reported separately; no physical device claim.
