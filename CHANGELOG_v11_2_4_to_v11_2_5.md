# SignalScan v11.2.4 → v11.2.5 Implementation Change Log
**June 2026 · Purpose: replace Gamma with deterministic template rendering; fix blocking defects; harmonize the product family**

## Files updated / added
- **signalscan_foundation_v11.2.5.txt** — Index canon harmonized (LC/T&A/IC; LCI/TAI/ICI prohibited); recommendation lock (Proceed / Conditional Proceed / Park); confidence lock (High / Medium / Low); composite = weighted mean of nine (±0.05 before rounding); `page_one_summary` gains `composite_execution_risk` and `collaboration_jv_risk`; NEW PHASE 11.5 emits `render_payload` per schema `signalscan-payload-1.0`; PHASE 12 upgraded to a hard-stop COMPLETENESS GATE (≥8 sources, all nine indices scored, six gates, recency integrity, payload validates) — the root-cause fix for the v11.2.1 "not available" appendix.
- **signalscan_decision_brief_v11.2.5.txt** — NEW. Replaces the IC Brief prompt referenced by the v11.2.4 changelog but missing from the handover set. 600–950 words, Head-of-Due-Diligence voice, exact 8-section order (verdict, thesis, 3 risks, 3 strengths, patterns, six gates, 3 management questions, boundary note), hard precondition on a compliant pack. Renamed "Decision Brief" to match the artifact SignalCard §9 promises clients.
- **signalscan_main_report_v11.2.5.txt** — Canon/vocabulary locks; scorecard must show ALL NINE indices with numeric Risk + Confidence (fixes the v11.2.1 "Five Index Assessment"); composite always co-located with weights provenance; render lock (markdown = companion, render_payload = authoritative); precondition gate.
- **signalscan_appendix_v11.2.5.txt** — Title standardized "Technical Appendix & Traceability Pack"; GRACEFUL DEGRADATION rule (absent categories declared once in a Coverage Limitations block, never NA-filled tables); source register mandatory; empty matrix cells = declared no-linkage; canon locks; render lock; precondition gate.
- **signalscan_orchestrator_v11_2_5.py** — FIX (blocking): v11.2.4's `load_prompts()` referenced `job.ic_brief_prompt_file`, which `SignalScanJob` never defined → `AttributeError` on first run. Now `decision_brief_prompt_file` is declared with a default. `GammaRenderer` removed; `TemplateRenderer` invokes the node pipeline on `render_payload.json`. Completeness gate enforced before any artifact generation. Default prompt filenames bumped to v11.2.5.
- **schema/signalscan_payload.schema.json** — NEW. `signalscan-payload-1.0`: strict render contract (exact cardinalities, canonical enums, length ceilings that keep the fixed page maps safe).
- **scripts/render_signalscan.js** — NEW. Validate → deterministic gate → derive → merge three templates → three Letter PDFs → post-render verification (page counts 2/10/6, master header/footer per page). Same architecture as the SignalCard render package.
- **templates/*.template.hbs** — NEW. Three pure-substitution merge templates in the IntegrisIQ family design system (Decision Brief 2pp; Main Decision Report 10pp with structural Page-1 Hard Rule; Appendix 6pp, slate engine-room register).

## Behavior changes a reviewer will notice
1. Jobs with thin packs now FAIL FAST at the foundation stage instead of producing hollow reports.
2. Every SignalScan renders with identical layout for every entity; only content varies.
3. The brief artifact is titled "Decision Brief", with the masthead "IntegrisIQ SignalScan — Decision Brief".
4. LCI/TAI/ICI no longer appear anywhere; any payload containing them is rejected at render time.
5. Recommendations like "Proceed Only with Conditions" are rejected; the label is Conditional Proceed with qualifications in narrative.

## Validation / consistency checks to run
- Run the sample: `node scripts/render_signalscan.js sample/sample_payload_barclaycard.json out/` → three PDFs, `RENDER_QA_STATUS: PASS`.
- Run every negative test in README §Acceptance tests → every mutation rejected.
- Run the orchestrator end-to-end on one real entity; confirm `render_payload.json` validates and markdown companions reconcile to the rendered PDFs.
- Confirm combined mode ordering remains Brief → Main → Appendix in `combined_report.md`.

## Addendum (palette differentiation)
- All three SignalScan templates and reference renders re-themed from family teal to the SignalScan marine-blue accent (#1B5C8C / #123F61 / #DEE9F3) per the family color architecture in README. Risk colors, ink, paper, type and layout unchanged. Violet (#54428E) reserved for Multi-Entity SignalScan.

## Addendum (paper + fonts — European page-clipping fix)
- render_signalscan.js: paper auto-switch Letter/A4 (CLI > job.paper > IIQ_PAPER > hq_country heuristic > letter); A4 geometry injected post-merge; Playwright format follows; PAPER logged.
- schema: optional job.paper enum (letter|a4|auto).
- render_signalscan.js: FONT INTEGRITY GATE - render fails with FONT_FALLBACK if brand fonts do not load (blocked Google Fonts reflows text and the fixed pages clip it between pages). Override: IIQ_ALLOW_FONT_FALLBACK=1. Production fix: self-host fonts.
