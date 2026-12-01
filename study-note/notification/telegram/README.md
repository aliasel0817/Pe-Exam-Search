> Historical M06-M10 candidate instructions. For the integrated M11-M15 candidate, use [M11-M15 release review](M11-M15-RELEASE-REVIEW.md) instead. No deployment is authorized.

# Telegram notification migration — M06–M10 candidate (NO DEPLOY)

## Scope / preservation

Baseline: e8062a08b98fb16ab13e0987ef81f1c950ef735c.
The user reported completing Kakao scheduler shutdown, pause in the study-note UI, bot creation and /start.
The private Kakao journal was read only: settings revision 8, disabled; existing delivery records retained.
No live data, deployment, installed trigger, script property, Kakao OAuth or Pages changes in this phase.

This is an isolated **editor/trigger backend candidate**, not the finished integrated PWA.
The current Kakao message profile remains the default (200 UTF-16 units, original Kakao result classification).
The shared journal adds a separate exact workbook identity for Telegram. Never share a Kakao/Telegram writable journal.
Telegram uses the existing verified plan reader, atomic settings/version CAS, reservation-before-send, per-day/round dedupe, source eligibility checks and bounded runtime ledger. No prior Kakao reservation is imported.
Do not re-enable Kakao auto sending in parallel. The two independent projects cannot enforce each other's properties.

## Build and verification

From this directory:
    node study-notification-telegram.test.cjs
    node build-telegram-gas.cjs <new output directory>

Run all eleven ../*.test.cjs files separately as legacy regression.
17 Telegram assertion groups cover synthetic transport and storage, strict private pairing, full original text recovery, message limit, topic link, two-topic cadence, persistent budget, no paid broadcasts, cooldown, uncertain holds, disabled gates, journal identity, deterministic/inert GAS build.
The generated two files are Code.gs and appsscript.json. No clasp configuration or secrets are generated.
Initial candidate Code.gs SHA-256: cae9ff5b142b697bacab8b642e0624f357cd83ed14a2c4f1a318d61048cc429b.
Production build hash must be recalculated from final reviewed commit.
No live GAS runtime, actual Telegram account, actual message, actual browser/device or full-volume runtime has been verified by these tests.

## Proposed separate editor-only GAS setup (only after explicit release approval)

1. Confirm Kakao PE_NOTIFICATION_SCHEDULER_APPROVED=NO and saved enabled=false. Preserve existing Kakao project, token, journal, links and UI. Verify no in-flight execution.
2. Create a distinct Telegram-only GAS project; install ONLY the reviewed Telegram Code.gs and appsscript.json. Never paste them into the existing main/Kakao project. This stage does not need an HTTP web app deployment or public endpoint.
3. Create a new nonshared spreadsheet named exactly PeExamTelegramNotificationPrivate, one sheet named NotificationJournal, six header cells A1:F1:
   transactionId | index | count | key | payloadJson | sha256
   No formulas, additional headers, or content. Keep the existing MASTER/Kakao journal unchanged. Verify private ownership/sharing.
4. In the new project's Script Properties, set the following explicitly. The Bot Token is entered by the owner only, never in chat, repo, spreadsheet, or screenshot.

| Key | Value |
| --- | --- |
| PE_TELEGRAM_PROJECT_MODE | DEDICATED_TELEGRAM |
| PE_TELEGRAM_EXPECTED_SCRIPT_ID | new Telegram project's script ID, exact |
| PE_TELEGRAM_MASTER_ID | existing verified LIVE MASTER spreadsheet ID |
| PE_TELEGRAM_PRIVATE_STORE_ID | new Telegram-only spreadsheet ID |
| PE_TELEGRAM_BOT_TOKEN | token from BotFather (secret) |
| PE_TELEGRAM_DAILY_BUDGET | 600 |
| PE_TELEGRAM_MONTHLY_BUDGET | 18600 |
| PE_TELEGRAM_RELEASE_APPROVED | NO |
| PE_TELEGRAM_SCHEDULER_APPROVED | NO |
| PE_TELEGRAM_TEST_APPROVED | NO |

Optional PE_TELEGRAM_FIELDS_JSON is a JSON array, default ["concept","keywords"]; the existing 8 selectable field keys are concept, background, necessity, features, technicalComponents, keywords, mnemonic, relatedTopics.
Optional PE_TELEGRAM_TARGET_PLAN_ID is an explicit verified plan ID. If absent the only allowed default is a unique verified exact-name 3-round plan. Do not use a guessed ID.
The 600/18600 counts are conservative local send attempt limits, not official Telegram quotas. The manifest requires Sheets and external request scopes; source code uses MASTER read-only and writes only the separate journal. Review OAuth permissions and verify actual workbook isolation before authorizing.

## Owner pairing and test sequence

- Run telegramPreflight. Require ok=true and project/source/journal/plan verified, all flags disabled.
- Run telegramBeginPairing. It verifies getMe and stores a random 10-minute challenge in PE_TELEGRAM_PAIRING_CODE, no token or user ID returned. Open the exact private bot chat created by the owner, send /start followed by a space and that fresh code. Previous plain /start alone does not bind an account.
- Run telegramFinishPairing. It accepts exactly one fresh private non-bot sender matching that code and chat/user ID. No arbitrary first update, no group chat, no client destination. Verify connected=true. Pairing code is deleted after success. Token rotation holds sends; no automatic rebind. If getUpdates is blocked by a webhook/backlog, stop and investigate; never delete an unrelated webhook.
- Run telegramPrepareSettings while all flags NO. This saves disabled settings, CAS protected. Verify telegramStatus. Default 3-round plan starts Dec 2; actual test must run with an eligible assigned topic during 08:00–18:00 KST. Do not alter MASTER dates for testing.
- Set PE_TELEGRAM_TEST_APPROVED=YES only, run telegramTestConnection once, confirm real message and link in the private chat. API accepted is not proof of device receipt. Set test flag NO after confirmation. An uncertain result is held rather than resent.
- Verify actual GAS execution durations/quotas and private storage capacity under representative workload before activating. Current scheduler has 30-second soft deadline, conservative rolling 60-minute budget; account-wide trigger quota is separate. Full-volume capacity and 204-topic daily completion require empirical validation.
- With test/scheduler flags NO, set RELEASE_APPROVED=YES and run telegramArmSchedule. Verify enabled=true and schedulerEnabled=false. Only then, with explicit approval, install one 5-minute time-driven Head trigger for telegramScheduledTick and set SCHEDULER_APPROVED=YES. No duplicate triggers. Test actual receipt, topic link and PC-off delivery. The Head trigger executes editable source, so protect edits and verify candidate source.
- To stop: set PE_TELEGRAM_SCHEDULER_APPROVED=NO immediately, run telegramPauseSchedule and set RELEASE_APPROVED=NO. Do not delete journal, binding or other project triggers. In-flight sends may already be accepted.
- Use telegramStatus and GAS execution logs; results contain aggregate states. 401/403/404 block transport, 429 imposes cooldown and holds the rejected part; ambiguous/failed parts are not automatically resent. Recovery controls, explicit safe replay policy and log diagnostics need review before release. Never reset state blindly.

## Remaining M11–M20

- Design and implement signed ACTIVE/HMAC PWA integration with distinct Telegram actions and a separate permission/route; no unsigned server endpoint and no client tokens.
- Keep existing Kakao UI and service. Current main search found no standalone per-topic Kakao send UI/route; do not claim manual send exists. Confirm intended manual-send UX, then implement explicit authenticated manual action if necessary, separately gated from scheduler and history. No arbitrary text/destination.
- Channel-specific settings, preview, history, test and pause UI; prevent simultaneous schedules; explicit migration/cutover/reversion. Preserve all existing data and functions.
- Add actual isolated runtime verification, browser responsive regressions, actual devices; perform PR review and separate approval before any main merge, Pages or GAS deployment.
- No release dates or full operation promised by this candidate.
