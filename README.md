# SignalScan v11.2.5 Production Package — Developer Integration Guide
**Version 1.0 · June 2026 · Pairs with: SignalScan prompts v11.2.5 (included) and the SignalCard Render Package v2 (same architecture)**

## What this package is
The complete non-Gamma production chain for the single-entity SignalScan product. The Foundation Pack prompt now emits a `render_payload` (schema `signalscan-payload-1.0`); a deterministic Node pipeline merges it into three locked templates and produces three fixed-page Letter PDFs. The LLM-generated markdown artifacts remain as human-readable companions and are never rendered.

## Package contents
```
ss125/
├── README.md                                   ← this guide
├── CHANGELOG_v11_2_4_to_v11_2_5.md             ← every change, with rationale
├── prompts/
│   ├── signalscan_foundation_v11.2.5.txt       ← single-call Foundation Pack (emits render_payload)
│   ├── signalscan_decision_brief_v11.2.5.txt   ← NEW — replaces the missing IC Brief prompt
│   ├── signalscan_main_report_v11.2.5.txt
│   └── signalscan_appendix_v11.2.5.txt
├── scripts/
│   ├── signalscan_orchestrator_v11_2_5.py      ← fixed dataclass; TemplateRenderer replaces Gamma
│   └── render_signalscan.js                    ← validate → gate → derive → merge ×3 → PDF ×3 → verify
├── schema/signalscan_payload.schema.json       ← signalscan-payload-1.0 (the render contract)
├── templates/
│   ├── signalscan_decision_brief.template.hbs  ← 2 fixed pages
│   ├── signalscan_main_report.template.hbs     ← 10 fixed pages
│   └── signalscan_appendix.template.hbs        ← 6 fixed pages
├── sample/sample_payload_barclaycard.json      ← valid demo payload (illustrative content)
└── reference/                                  ← static reference renders (what "correct" looks like)
```

## Architecture (one rule)
**Templates compute nothing.** All presentation logic — scale widths, risk-color classes (rounded value ≤3 green, ≤6 amber, else red), confidence tags, uppercase variants, [E01-S###] anchor spans, equal-weight contributions, the failure-chain and matrix-cell HTML — is derived in `render_signalscan.js` before merge. Templates are pure substitution with one-level each-blocks. If you port to another engine, keep this rule.

## Pipeline
1. **Orchestrator** runs the Foundation prompt → `foundation_pack.json`. The **completeness gate** stops the job if `non_compliant` or `insufficient_browsing_trace` is true, or `render_payload` is missing — incomplete packs can no longer produce "not available" skeleton reports.
2. Orchestrator writes `render_payload.json` and generates the three companion markdowns (Decision Brief, Main Report, Appendix prompts).
3. `node scripts/render_signalscan.js render_payload.json <out_dir>`:
   - **Ajv validation** against `signalscan-payload-1.0` (exact cardinalities: 9 indices canonical order, 3 domains, 6 gates, 5 failure pathways, 7 factors, 7×9 matrix, 8–18 sources).
   - **Deterministic gate**: canonical ordering; composite = equal-weight mean ±0.05 (when weights provenance is DEFAULT EQUAL); page-one material risks must be supported by the scorecard (calibration integrity); prohibited-term scan (LCI/TAI/ICI, hybrid recommendation labels, "SignalCard").
   - **Derive → merge → render**: three Letter PDFs (612×792pt, zero margins, printBackground).
   - **Post-render checks**: exact page counts (2/10/6); master header `IntegrisIQ SignalScan` and footer `© 2026 IntegrisIQ Inc. | www.integrisiq.com | Confidential | Page X of Y` on every page. Emits `RENDER_QA_STATUS: PASS`.

## Setup & run
```bash
npm i handlebars ajv playwright
npx playwright install chromium
node scripts/render_signalscan.js sample/sample_payload_barclaycard.json out/          # paper auto-resolved
node scripts/render_signalscan.js sample/sample_payload_barclaycard.json out/ a4       # force A4
```

## Paper size (Letter / A4 auto-switch)
Templates are Letter-native; the script overrides geometry for A4 in exactly one place (an injected CSS block + Playwright `format:'A4'`). Resolution order: CLI arg > `job.paper` in the payload > `IIQ_PAPER` env > **auto** (entity `hq_country` outside US/CA/MX → A4) > letter. Never mix sizes within one job. The post-render log prints `PAPER: A4|LETTER`.

## Font integrity gate (fixes "text cut off between pages")
Fallback fonts have different metrics: if the Google Fonts request is blocked (common on European corporate networks post-GDPR rulings), text reflows longer than the fixed pages and `overflow:hidden` clips it at page boundaries. The script now waits for `document.fonts.ready` and **fails with FONT_FALLBACK** if the three brand fonts did not load, rather than shipping a clipped PDF. Production fix: self-host Fraunces, Schibsted Grotesk and IBM Plex Mono as WOFF2 and replace the `@import` in the templates. Emergency override: `IIQ_ALLOW_FONT_FALLBACK=1`.
Outputs `decision_brief.pdf`, `main_report.pdf`, `appendix.pdf` plus the merged `.html` files — diff those against `reference/` on first runs.

## Family color architecture (product differentiation)
The IntegrisIQ family shares its structural identity — paper `#FBFBF8`, ink `#13202E`, the ink decision panel, typography (Fraunces / Schibsted Grotesk / IBM Plex Mono), ruled 0–10 scales, and the **risk colors, which are semantic and never vary by product**: positive `#2E7D5B`, mixed `#C0871E`, negative `#B23B2A`. Each product is themed by ONE accent hue applied through the CSS tokens `--brand`, `--brand-deep`, `--brand-tint` (plus four derived light-on-dark accents in panel chrome):

| Product | --brand | --brand-deep | --brand-tint | Status |
|---|---|---|---|---|
| SignalCard | `#0E6E62` teal | `#0A4A43` | `#DEEFE7` | live (SignalCard Render Package v2) |
| SignalScan | `#1B5C8C` marine blue | `#123F61` | `#DEE9F3` | this package |
| Multi-Entity SignalScan | `#54428E` deep violet | `#3A2D66` | `#E6E1F3` | RESERVED — do not use elsewhere |

Re-theming a product = swapping these token values only; layout and templates never change. The SignalScan appendix additionally keeps its slate spine (`#3C4954`/`#2A343D`) as an artifact-level distinction within the product.

## Deliberate product decisions encoded here (see CHANGELOG for full list)
- **Index canon harmonized family-wide**: LC, T&A, IC (LCI/TAI/ICI prohibited everywhere, matching SignalCard v4.7.2).
- **Recommendation lock**: Proceed / Conditional Proceed / Park — same three labels as SignalCard.
- **Confidence lock**: High / Medium / Low.
- **"IC Brief" renamed "Decision Brief"** — the artifact SignalCard §9 promises clients.
- **Graceful degradation**: absent data renders once as a Coverage Limitations panel, never as NA-filled tables; the appendix template has no NA pathway.
- **All-nine scorecard**: the template structurally cannot render a subset.

## Acceptance tests (definition of done)
1. Sample payload renders three PDFs matching the reference renders (2/10/6 pages).
2. Negative tests — each mutation must be REJECTED, not rendered: change a scorecard code to `"LCI"`; set `composite_execution_risk` to a non-reconciling value; set `recommendation` to `"Proceed Only with Conditions"`; delete a gate; put an index in `page_one.most_material_risks` that is not in the scorecard's top five.
3. Two different entities render byte-identical layout (only content differs).
4. PDF text is selectable; anchors render as mint tags; appendix shows a Coverage Limitations panel when `coverage_limitations` is non-empty and omits it when empty.

## Caveats for first run
- The Node script and orchestrator follow standard patterns but were authored outside your environment; the merge logic, gate math, and templates were verified end-to-end with an equivalent harness, so expect at most minor syntax touch-ups, not design issues.
- Fonts load from Google Fonts at render time; self-host Fraunces, Schibsted Grotesk, and IBM Plex Mono as WOFF2 before production (same note as SignalCard).
- Demo payload content is illustrative (built from the v11.2.1 Barclaycard sample); numeric scores demonstrate the target state, not analytical claims.

## Change control
Prompts, schema, script, and templates version together. Any change to one = version bump + re-baseline of reference renders + rerun of acceptance tests. The prompt set names the schema (`signalscan-payload-1.0`); the schema names the prompt version (`v11.2.5`); neither can drift silently.
