# Free local TTS — Supertonic 3 / Web Speech

## Scope
- Production study-note.html loads only controller.js for the existing listen and 1/2-repeat buttons. Existing natural-tts.js, cloud-config.json, MP3 trial pages, original popup markup, and cloud data are unchanged. The original cloud controller is not initialized.
- New settings key: peStudyNote.freeLocalTts.options.v1. Voice defaults to local browser default, never the old paid/cloud voice. On first use, prior reading mode, rate, repeat, gap and selected fields are read without modifying the old key. Settings are per browser/device.
- The existing topic bridge and raw topic fields are used read-only; home and N topics are excluded. Reading order, continuous playlist, 1/2 repeats, rate, gap, title and field selection, highlight, manual topic/filter stop remain.
- Supertonic M1–M5/F1–F5 selectable in one responsive dialog. First AI listen fetches the fixed official model release (~398 MB plus the selected ~0.3 MB voice style). No model files are in Git. Runtime files (~29 MB) are lazy-loaded from Pages. Static files are fetched without account credentials or synthesis requests; text never leaves the browser for synthesis.
- Model files and runtime cache have separate namespaces. SHA-256 and exact length checked before model cache use. Model deletion affects only the TTS model/runtime caches. Generated waveform cache is in memory, bounded at 64 MiB, not persistent user data.
- Inference in a module Worker; WebGPU attempted when available on non-iOS, WASM CPU fallback; if AI synthesis fails, explicitly report fallback to a confirmed local Web Speech voice. If no local voice is exposed, stop rather than using remote or cloud voices.
- Browser default voices may differ by OS; localService is required. If the default is remote, a local Korean voice is preferred. No paid API fallback. A mobile browser may reclaim model cache or terminate a high-memory worker; if unsupported use default local speech. Background/lock-screen playback not guaranteed.

## Provenance
- Official model: https://huggingface.co/supertone-oss-archive/supertonic-3/tree/aafc6e32416a594460b32413efc49d7fe4ce6d46
- Official code: https://github.com/supertone-oss-archive/supertonic/tree/1e9799e964ea4c0dad7cde993b65c3c813a7b373 (web/helper.js, import path adapted; whitespace-only lines normalized). MIT license and OpenRAIL-M model license are included. The project is archived; downstream maintenance is our responsibility.
- ONNX Runtime Web npm 1.31.1, exact tarball SRI verified against npm registry. Runtime distribution files are unmodified, their SHA-256 hashes are asserted in free-local-tts.test.mjs. MIT license and Microsoft ThirdPartyNotices from release v1.31.1 are included (jsDelivr GitHub release mirror).
- No private credentials, study text, actual user records, cloud endpoint, or model binary in this directory. No Apps Script or LIVE MASTER changes.
- Update policy: change model revision AND hashes together; change ORT version, exact runtime hashes, runtime cache name, and shell version together. Do not substitute unverified assets.

## Reproducible QA
Node 24: `node --test study-note/tts/free-local/free-local-tts.test.mjs`.
Browser QA uses actual production HTML/bridge in an isolated synthetic test, a fresh Chrome context, mock local speech engine for control-flow checks, and the actual ONNX/WASM runtime and model files for real synthesis. Install playwright-core in a separate QA folder, set NODE_PATH to its node_modules, CHROME_BIN to a Chrome executable, and PE_TTS_MODEL_DIR to the verified official model folder; run `node study-note/tts/free-local/browser-qa.cjs`. The test redirects only pinned model URLs to local files; all other external traffic is blocked.
- 2026-12-02: Windows Chrome 158.0.8127.38 actual WASM M1 playback and all ten M/F voices produced nonzero finite 44.1 kHz waveforms. First short title playback finished in ~9 seconds using local model delivery. Model cache retained across reload; 16 asset fetches for all 10 voices (only nine extra voice style requests after first voice). No page errors or other external requests in that isolated QA. Basic speech playback control verified with mocked local voices, not actual audible OS voice quality.
- Model integrity: all 16 files matched the official pinned model metadata. ONNX npm dependency audit: zero reported advisories. This is not a whole-project security audit.
- Physical Galaxy Tab/iPhone and actual audible OS voice quality are not certified by desktop emulation. Verify with user devices; browser fallback prevents any paid requests.

## Existing regression baseline
- Static/readability/notification and planner offline tests passed; PDF multi-page split/navigation passed after normalizing the isolated Windows checkout to LF; security device filter, study planner, personal-note full-app and reference collapse real Chrome synthetic tests passed.
- Existing visibility-browser favorite-reset cancelPromptIncludesCount assertion fails identically at baseline 738fdcb and feature branch. This unrelated existing issue was not changed; do not report the whole visibility suite as PASS.

## Rollback
Revert this feature PR only (including service worker version change). Legacy controller/config and stored preferences remain untouched. Do not reset the production branch or overwrite subsequent work. The old cloud controller is deliberately inactive in this feature; revert restores original behavior, not a new paid contract.
