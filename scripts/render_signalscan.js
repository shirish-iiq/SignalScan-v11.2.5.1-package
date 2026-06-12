#!/usr/bin/env node
/**
 * IntegrisIQ SignalScan render pipeline — reference implementation (v1.0).
 * Same pattern as the SignalCard package:
 *   render_payload.json -> validate (signalscan-payload-1.0, Ajv)
 *     -> deterministic gate -> derive presentation -> merge THREE .hbs templates
 *     -> three Letter PDFs -> post-render checks.
 *
 * Usage:  node render_signalscan.js <render_payload.json> <output_dir> [letter|a4|auto]
 * Deps:   npm i handlebars ajv playwright   (npx playwright install chromium)
 *
 * Outputs: decision_brief.pdf (2pp) · main_report.pdf (10pp) · appendix.pdf (6pp)
 * The renderer never rewrites analytical content. Templates are pure substitution;
 * ALL logic lives in this script. A failed payload is rejected, never patched.
 */
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
const Ajv = require('ajv');

const ROOT = path.join(__dirname, '..');
const SCHEMA = path.join(ROOT, 'schema', 'signalscan_payload.schema.json');
const TPL = n => path.join(ROOT, 'templates', n);
const ARTIFACTS = [
  { tpl: 'signalscan_decision_brief.template.hbs', out: 'decision_brief', pages: 2 },
  { tpl: 'signalscan_main_report.template.hbs',   out: 'main_report',   pages: 10 },
  { tpl: 'signalscan_appendix.template.hbs',      out: 'appendix',      pages: 6 },
];

const CANON = ['SMI','CPI','NHI','PFC','CMR','LC','T&A','IC','DVI'];
const DOMAIN_TITLES = ['Regulatory / Governance / Accountability',
  'Delivery / Transition / Go-Live Execution',
  'Customer / Partner / Commercial Resilience'];
const PROHIBITED = [/\bLCI\b/, /\bTAI\b/, /\bICI\b/, /Proceed Only with Conditions/i,
  /\bNo-Go\b/i, /\bPostpone\b/i, /SignalCard/];

function fail(msg){ console.error('RENDER_QA_STATUS: FAIL\nFAIL_REASON: ' + msg); process.exit(1); }

// ---------- 1. LOAD + SCHEMA ----------
const payload = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const outDir = process.argv[3] || '.';
fs.mkdirSync(outDir, { recursive: true });
const ajv = new Ajv({ allErrors: true });
if (!ajv.compile(JSON.parse(fs.readFileSync(SCHEMA, 'utf8')))(payload))
  fail('SCHEMA_INVALID — ' + ajv.errorsText());

// ---------- 2. DETERMINISTIC GATE ----------
payload.scorecard.forEach((r, i) => {
  if (r.code !== CANON[i]) fail(`INDEX_ORDER — row ${i+1} is ${r.code}, expected ${CANON[i]}`);
});
payload.decision_domains.forEach((d, i) => {
  if (d.title !== DOMAIN_TITLES[i]) fail(`DOMAIN_ORDER — D${i+1} title mismatch`);
});
payload.gates.forEach((g, i) => { if (g.id !== 'G' + (i+1)) fail('GATE_ORDER — ' + g.id); });
payload.appendix.factor_ledger.forEach((f, i) => { if (f.id !== 'F' + (i+1)) fail('FACTOR_ORDER — ' + f.id); });
// composite reconciliation (equal weights)
if (payload.job.weights_provenance === 'DEFAULT EQUAL') {
  const mean = payload.scorecard.reduce((a, r) => a + r.risk, 0) / 9;
  if (Math.abs(payload.verdict.composite_execution_risk - mean) > 0.05 + 1e-9)
    fail(`COMPOSITE — ${payload.verdict.composite_execution_risk} != equal-weight mean ${mean.toFixed(2)}`);
}
// page-one calibration: material risks must be among top scorecard risks
const ranked = [...payload.scorecard].sort((a, b) => b.risk - a.risk);
const topSet = new Set(ranked.slice(0, 5).map(r => r.code));
payload.page_one.most_material_risks.forEach(c => {
  if (!topSet.has(c)) fail(`CALIBRATION — page-one material risk ${c} not supported by scorecard`);
});
// prohibited terms anywhere
const whole = JSON.stringify(payload);
for (const rx of PROHIBITED) if (rx.test(whole)) fail('PROHIBITED_TERM — ' + rx);

// ---------- 3. DERIVE PRESENTATION (all logic lives here) ----------
const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const anchors = s => esc(s)
  .replace(/\[E01-S(\d{3})\]/g, '<span class="s">E01-S$1</span>')
  .replace(/\[S(\d{3})\]/g, '<span class="s">S$1</span>');
const fillClass = r => { const v = Math.round(r); return v <= 3 ? 'pos' : v <= 6 ? 'mix' : 'neg'; };
const confClass = c => c === 'H' ? 'H' : (c === 'L' ? 'L' : '');
const W = 1 / 9;

const top = ranked[0];
const view = {
  // job / entity / verdict
  report_date: esc(payload.job.report_date),
  report_date_upper: esc(payload.job.report_date.toUpperCase()),
  lens_label_upper: esc(payload.job.lens_label.toUpperCase()),
  weights_provenance: esc(payload.job.weights_provenance),
  entity_name: esc(payload.entity.canonical_name === payload.entity.input_name
    ? payload.entity.input_name : payload.entity.input_name),
  entity_input_name: esc(payload.entity.input_name),
  entity_canonical: esc(payload.entity.canonical_name),
  entity_name_upper: esc(payload.entity.input_name.toUpperCase()),
  entity_descriptor: esc(payload.entity.descriptor),
  hq_country: esc(payload.entity.hq_country || ''),
  recommendation: esc(payload.verdict.recommendation),
  recommendation_html: payload.verdict.recommendation === 'Conditional Proceed'
    ? 'Conditional<br>Proceed' : esc(payload.verdict.recommendation),
  verdict_qualifier: esc(payload.verdict.qualifier),
  composite: payload.verdict.composite_execution_risk.toFixed(1),
  composite_pct: Math.round(payload.verdict.composite_execution_risk * 10),
  composite_fill: fillClass(payload.verdict.composite_execution_risk),
  jv_line: payload.verdict.collaboration_jv_risk == null
    ? 'COLLABORATION/JV · N/A (' + esc(payload.job.relationship_type.split('/')[0].trim().toUpperCase()) + ')'
    : 'COLLABORATION/JV · ' + payload.verdict.collaboration_jv_risk.toFixed(1) + '/10',
  confidence_upper: esc(payload.verdict.overall_confidence.toUpperCase()),
  identity_upper: esc(payload.verdict.identity_confidence.toUpperCase()),
  // most acute index
  acute_code: esc(top.code), acute_name_upper: esc(top.name.toUpperCase()),
  acute_risk: top.risk, acute_pct: top.risk * 10, acute_fill: fillClass(top.risk),
  // recency
  newest_upper: esc(payload.recency.newest_source_date.toUpperCase()),
  newest: esc(payload.recency.newest_source_date),
  s60: payload.recency.sources_60d, s180: payload.recency.sources_180d,
  total_sources: payload.recency.total_sources,
  auth_count: payload.recency.authoritative_count,
  recency_gap: payload.recency.recency_gap ? esc(payload.recency.recency_gap) : 'NONE DECLARED',
  // page one
  thesis_html: anchors(payload.page_one.thesis_line),
  why_html: anchors(payload.page_one.why_can_work),
  breaks_html: anchors(payload.page_one.what_breaks),
  prove_html: anchors(payload.page_one.must_prove),
  agenda_html: anchors(payload.page_one.operating_agenda),
  material_risks: esc(payload.page_one.most_material_risks.join(' · ')),
  supporting_upside: esc(payload.page_one.supporting_upside),
  failure_modes: esc(payload.page_one.top_3_failure_modes.join(' · ')),
  critical_gates: esc(payload.page_one.critical_gates.join(' · ')),
  conf_recency_html: anchors(payload.page_one.confidence_recency_note),
  // domains
  domains: payload.decision_domains.map(d => ({
    id: d.id, title: esc(d.title), synthesis_html: anchors(d.synthesis),
    indices: esc(d.indices.join(' · ')), unmanaged: esc(d.unmanaged_risk),
    gates: esc(d.gates.join(' · ')),
    evidence_gap: d.evidence_gap ? esc(d.evidence_gap) : '' })),
  // human layer
  pe_happening_html: anchors(payload.human_layer.plain_english.happening),
  pe_why_html: anchors(payload.human_layer.plain_english.why_matters),
  pe_downside: payload.human_layer.plain_english.downside_bullets.map(b => ({ html: anchors(b) })),
  tone_guidance: esc(payload.human_layer.discussion_brief.tone_guidance),
  topics: payload.human_layer.discussion_brief.topics.map((t, i) => ({
    n: i + 1, title: esc(t.title), understand_html: anchors(t.understand),
    observed_html: anchors(t.observed),
    questions: esc(t.questions.join(' · ')),
    strong: esc(t.strong_advances.join(', ')), weak: esc(t.weak_reduces.join(', ')) })),
  // brief: first three topics as questions
  brief_questions: payload.human_layer.discussion_brief.topics.slice(0, 3).map(t => ({
    title: esc(t.questions[0]), body_html: anchors(t.understand + ' ' + t.observed),
    strong: esc(t.strong_advances.join(', ')) })),
  // profile / scorecard
  entity_profile_html: anchors(payload.entity_profile),
  lens_short: esc(payload.job.relationship_type),
  scorecard: payload.scorecard.map(r => ({
    code: esc(r.code), name: esc(r.name), risk: r.risk,
    pct: r.risk * 10, fill: fillClass(r.risk),
    conf: esc(r.confidence), conf_class: confClass(r.confidence),
    why_now: esc(r.why_now), gate_implication: esc(r.gate_implication),
    consequence: esc(r.business_consequence), anchors: esc(r.anchors),
    weight: W.toFixed(3), contribution: (r.risk * W).toFixed(2) })),
  calibration_note: esc(payload.scorecard_calibration_note),
  implications: payload.index_implications.map(x => ({
    label: esc(x.label), heading: esc(x.heading), body_html: anchors(x.body) })),
  key_combinations: esc(payload.key_combinations),
  // brief risk/strength cards: top 3 risks from implications? No — derive from scorecard ranking + implications
  brief_risks: ranked.slice(0, 3).map((r, i) => ({
    n: String(i + 1).padStart(2, '0'), code: esc(r.code), name_upper: esc(r.name.toUpperCase()),
    risk: r.risk, why_html: anchors(r.why_now), test: esc(r.gate_implication) })),
  // red flags section
  vl_summary_html: anchors(payload.red_flags_section.value_leakage_summary),
  leverage: payload.red_flags_section.leverage_points.map((p, i) => ({ n: i + 1, text: esc(p) })),
  bucket_pre: esc(payload.red_flags_section.buckets.pre_commit),
  bucket_con: esc(payload.red_flags_section.buckets.contractual),
  bucket_go: esc(payload.red_flags_section.buckets.go_live),
  bucket_val: esc(payload.red_flags_section.buckets.value_expansion),
  red_flags: payload.red_flags_section.red_flags.map(f => ({
    flag: esc(f.flag), why: esc(f.why), mitigations: esc(f.mitigations) })),
  // strengths (Decision Brief uses first three)
  brief_strengths: payload.strengths.slice(0, 3).map((s, i) => ({
    n: String(i + 1).padStart(2, '0'), anchor: esc(s.anchor_label.toUpperCase()),
    title: esc(s.title), body_html: anchors(s.body) })),
  // gates / failure
  gates: payload.gates.map(g => ({
    id: g.id, requirement: esc(g.requirement), why: esc(g.why_matters),
    protects: esc(g.protects), domain: g.domain,
    backfill_avail_html: anchors(g.backfill_available),
    backfill_req: esc(g.backfill_required) })),
  failure_chain_html: payload.failure_chain
    .map(s => `<span>${esc(s.toUpperCase())}</span>`).join('<i>→</i>'),
  fps: payload.failure_pathways.map(f => ({
    id: f.id, name: esc(f.name), trigger_html: anchors(f.trigger),
    gates: esc(f.gates.join(' ')) })),
  fp_summary: esc(payload.failure_pathways.map(f => `${f.id} ${f.name}`).join(' · ')),
  // culture / engagement / tier b
  culture_intro: esc(payload.culture.intro),
  culture_dims: payload.culture.dimensions.map((d, i) => ({
    n: i + 1, title: esc(d.title), body: esc(d.body) })),
  culture_closing: esc(payload.culture.closing),
  engagement_title: esc(payload.engagement.section_title),
  options: payload.engagement.options.map((o, i) => ({
    n: i + 1, title: esc(o.title), body: esc(o.body) })),
  close_plain: esc(payload.engagement.final_close.plain_english),
  close_up: esc(payload.engagement.final_close.increases),
  close_down: esc(payload.engagement.final_close.reduces),
  close_agenda: esc(payload.engagement.final_close.first_agenda),
  tier_b: payload.tier_b.map(b => ({ label: esc(b.label.toUpperCase()), body: esc(b.body) })),
  // appendix
  has_limitations: payload.appendix.coverage_limitations.length > 0,
  limitations: payload.appendix.coverage_limitations.map(l => ({ text: esc(l) })),
  sources: payload.appendix.sources.map(s => ({
    id: s.id, title: esc(s.title), venue: esc(s.venue), date: esc(s.date),
    why: esc(s.why), factors: esc(s.factors), rel: s.reliability })),
  assumptions: payload.appendix.assumptions.map(a => ({
    id: a.id, statement: esc(a.statement), td: esc(a.td),
    failure_mode: esc(a.failure_mode), factors: esc(a.factors), indices: esc(a.indices) })),
  intake_provenance: esc(payload.appendix.intake_provenance),
  factor_ledger: payload.appendix.factor_ledger.map(f => ({
    id: f.id, name: esc(f.name), coverage: f.coverage,
    evidence_html: anchors(f.evidence), counter: esc(f.counter) })),
  matrix: payload.appendix.matrix.map(m => ({
    factor_label: esc(m.factor_label),
    cells_html: m.cells.map(c => c === ''
      ? '<td></td>' : `<td class="on">${esc(c)}</td>`).join('') })),
  patterns: payload.appendix.patterns.map(p => ({
    id: p.id, name: esc(p.name), basis_html: anchors(p.basis), indices: esc(p.indices) })),
  brief_patterns: payload.appendix.patterns.slice(0, 3).map(p => ({
    id: p.id, name: esc(p.name), basis_html: anchors(p.basis) })),
  vls: payload.appendix.value_leakage.map(v => ({
    id: v.id, vector: esc(v.vector), basis_html: anchors(v.basis), leverage: esc(v.leverage) })),
  // appendix summary (derived)
  highest_risk: esc(ranked.slice(0, 2).map(r => `${r.code} ${r.risk}`).join(' · ')),
  positives: esc([...payload.scorecard].sort((a, b) => a.risk - b.risk).slice(0, 2)
    .map(r => `${r.code} ${r.risk}`).join(' · ')),
};

// ---------- 4. MERGE + 5. RENDER + 6. POST-RENDER CHECKS ----------
// PAPER RESOLUTION (auto-switch Letter/A4). Priority:
//   CLI arg 3 > payload.job.paper > env IIQ_PAPER > hq_country heuristic > letter
const LETTER_COUNTRIES = new Set(['USA','US','UNITED STATES','CANADA','MEXICO']);
function resolvePaper() {
  const explicit = (process.argv[4] || payload.job.paper || process.env.IIQ_PAPER || 'auto').toLowerCase();
  if (explicit === 'a4' || explicit === 'letter') return explicit;
  if (explicit !== 'auto') fail('PAPER — unknown paper "' + explicit + '" (use letter | a4 | auto)');
  const hq = (payload.entity.hq_country || '').toUpperCase();
  return hq && !LETTER_COUNTRIES.has(hq) ? 'a4' : 'letter';
}
const paper = resolvePaper();
// A4 override injected AFTER the template's own styles so it wins the cascade.
// Templates stay Letter-native; geometry is overridden, never duplicated.
const A4_CSS = '<style>/* paper override: A4 */ .page{width:210mm;height:297mm;}' +
  ' @media print{@page{size:A4;margin:0;}}</style>';

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  for (const a of ARTIFACTS) {
    let html = Handlebars.compile(fs.readFileSync(TPL(a.tpl), 'utf8'))(view);
    if (/\{\{[^}]+\}\}/.test(html)) fail(a.out + ' — unmerged template fields remain');
    if (paper === 'a4') html = html.replace('</head>', A4_CSS + '</head>');
    const htmlPath = path.join(outDir, a.out + '.html');
    fs.writeFileSync(htmlPath, html);
    const page = await browser.newPage();
    await page.goto('file://' + path.resolve(htmlPath), { waitUntil: 'networkidle' });
    // FONT INTEGRITY GATE: fallback fonts reflow text and the fixed pages clip it
    // ("text cut off between pages"). Fail loudly rather than ship a clipped PDF.
    await page.evaluate(() => document.fonts.ready);
    const fontsOk = await page.evaluate(() =>
      ['Fraunces', 'Schibsted Grotesk', 'IBM Plex Mono'].every(f => document.fonts.check('12px "' + f + '"')));
    if (!fontsOk && process.env.IIQ_ALLOW_FONT_FALLBACK !== '1')
      fail(a.out + ' — FONT_FALLBACK: brand fonts did not load (network-blocked Google Fonts?). ' +
        'Self-host Fraunces/Schibsted Grotesk/IBM Plex Mono (see README) or set IIQ_ALLOW_FONT_FALLBACK=1 to override.');
    await page.pdf({ path: path.join(outDir, a.out + '.pdf'),
      format: paper === 'a4' ? 'A4' : 'Letter',
      printBackground: true, margin: { top: 0, bottom: 0, left: 0, right: 0 } });
    const stats = await page.evaluate(() => ({
      pages: document.querySelectorAll('.page').length,
      heads: Array.from(document.querySelectorAll('.masthead')).every(h => /IntegrisIQ SignalScan/.test(h.innerText)),
      feet: Array.from(document.querySelectorAll('.foot')).every(f => /© 2026 IntegrisIQ Inc\./.test(f.innerText)),
    }));
    await page.close();
    if (stats.pages !== a.pages) fail(`${a.out} — expected ${a.pages} pages, got ${stats.pages}`);
    if (!stats.heads) fail(a.out + ' — master header missing on a page');
    if (!stats.feet) fail(a.out + ' — master footer missing on a page');
    console.log(`RENDERED: ${a.out}.pdf (${a.pages} pages, ${paper === 'a4' ? 'A4 210x297mm' : 'Letter 612x792pt'})`);
  }
  await browser.close();
  console.log('RENDER_QA_STATUS: PASS');
  console.log('JOB: ' + payload.job.job_id + ' · SCHEMA: signalscan-payload-1.0 · PROMPTS: v11.2.5 · PAPER: ' + paper.toUpperCase());
})().catch(e => fail('RENDER_ERROR — ' + e.message));
