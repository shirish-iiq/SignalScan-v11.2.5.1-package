from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Optional, Literal

from openai import OpenAI

# IntegrisIQ SignalScan orchestrator v11.2.5
# Changes vs v11_2_4:
#  - FIX: SignalScanJob now defines decision_brief_prompt_file (v11.2.4 referenced
#    job.ic_brief_prompt_file without declaring it -> AttributeError on first run).
#  - RENAME: ic_brief -> decision_brief throughout (family naming).
#  - RENDERING: GammaRenderer removed. TemplateRenderer invokes the deterministic
#    node pipeline (scripts/render_signalscan.js) on FOUNDATION_PACK.render_payload.
#    Markdown artifacts remain as human-readable companions only.
#  - GATE: jobs stop when the pack is non_compliant or browsing-insufficient.

RenderMode = Literal["combined", "separate"]


@dataclass
class SignalScanJob:
    relationship_type: str
    target_entity_name: str
    intake_text: str
    today_date: str
    report_title: str = "IntegrisIQ SignalScan"
    hq_country: Optional[str] = None
    model: str = "gpt-5.4"
    output_dir: str = "output"
    prompts_dir: str = "."
    foundation_prompt_file: str = "signalscan_foundation_v11.2.5.txt"
    decision_brief_prompt_file: str = "signalscan_decision_brief_v11.2.5.txt"
    main_prompt_file: str = "signalscan_main_report_v11.2.5.txt"
    appendix_prompt_file: str = "signalscan_appendix_v11.2.5.txt"
    include_appendix: bool = True
    render_mode: RenderMode = "separate"
    render_script: str = "scripts/render_signalscan.js"  # node pipeline


@dataclass
class PromptBundle:
    foundation: str
    decision_brief: str
    main_report: str
    appendix: str


def read_text_file(path: Path) -> str:
    if not path.exists():
        raise FileNotFoundError(f"Prompt file not found: {path}")
    return path.read_text(encoding="utf-8")


def load_prompts(job: SignalScanJob) -> PromptBundle:
    prompts_dir = Path(job.prompts_dir)
    return PromptBundle(
        foundation=read_text_file(prompts_dir / job.foundation_prompt_file),
        decision_brief=read_text_file(prompts_dir / job.decision_brief_prompt_file),
        main_report=read_text_file(prompts_dir / job.main_prompt_file),
        appendix=read_text_file(prompts_dir / job.appendix_prompt_file),
    )


class SignalScanOrchestrator:
    def __init__(self, prompts: PromptBundle, client: Optional[OpenAI] = None) -> None:
        self.client = client or OpenAI()
        self.prompts = prompts

    def _call_text(self, model: str, system_prompt: str, user_payload: str) -> str:
        response = self.client.responses.create(
            model=model,
            input=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_payload},
            ],
        )
        return response.output_text

    def build_foundation_pack(self, job: SignalScanJob) -> dict:
        payload = {
            "REPORT_TITLE": job.report_title,
            "RELATIONSHIP_TYPE": job.relationship_type,
            "TARGET_ENTITY_NAME": job.target_entity_name,
            "INTAKE_TEXT": job.intake_text,
            "TODAY_DATE": job.today_date,
            "HQ_COUNTRY": job.hq_country,
        }
        raw = self._call_text(job.model, self.prompts.foundation,
                              json.dumps(payload, ensure_ascii=False, indent=2))
        return json.loads(raw)

    def _build_md(self, job: SignalScanJob, prompt: str, foundation_pack: dict) -> str:
        payload = {"job": job.__dict__, "FOUNDATION_PACK": foundation_pack}
        return self._call_text(job.model, prompt, json.dumps(payload, ensure_ascii=False, indent=2))

    def build_decision_brief(self, job, pack) -> str:
        return self._build_md(job, self.prompts.decision_brief, pack)

    def build_main_report(self, job, pack) -> str:
        return self._build_md(job, self.prompts.main_report, pack)

    def build_appendix(self, job, pack) -> str:
        return self._build_md(job, self.prompts.appendix, pack)


class TemplateRenderer:
    """Deterministic render layer. Replaces Gamma entirely.

    Invokes the node pipeline which validates render_payload against
    signalscan-payload-1.0, merges the three locked .hbs templates, renders
    Letter PDFs, and runs post-render checks. Markdown is never rendered."""

    def __init__(self, render_script: str) -> None:
        self.render_script = render_script

    def render(self, payload_path: Path, out_dir: Path) -> None:
        result = subprocess.run(
            ["node", self.render_script, str(payload_path), str(out_dir)],
            capture_output=True, text=True,
        )
        print(result.stdout)
        if result.returncode != 0:
            raise RuntimeError(f"Render pipeline failed:\n{result.stderr or result.stdout}")


def write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def slugify(value: str) -> str:
    return "".join(c.lower() if c.isalnum() else "-" for c in value).strip("-")


def build_combined_report(brief_md: str, main_md: str, appendix_md: Optional[str],
                          target_entity_name: str) -> str:
    parts = [brief_md.rstrip(), "\n\n---\n\n", main_md.rstrip()]
    if appendix_md and appendix_md.strip():
        parts.append(
            "\n\n---\n\n# TECHNICAL APPENDIX & TRACEABILITY PACK\n\n"
            f"**{target_entity_name}**\n\n"
            "This appendix is a separate technical artifact merged here for review "
            "convenience. The rendered PDFs are produced from render_payload by the "
            "template pipeline, never from this markdown.\n\n---\n"
        )
        parts.append(appendix_md.strip())
    return "\n".join(parts) + "\n"


def run_job(job: SignalScanJob, renderer: Optional[TemplateRenderer] = None) -> dict[str, Path]:
    prompts = load_prompts(job)
    orchestrator = SignalScanOrchestrator(prompts=prompts)

    out_dir = Path(job.output_dir) / slugify(job.target_entity_name)
    out_dir.mkdir(parents=True, exist_ok=True)

    foundation_pack = orchestrator.build_foundation_pack(job)
    foundation_path = out_dir / "foundation_pack.json"
    write_json(foundation_path, foundation_pack)

    # COMPLETENESS GATE — hard stop before any artifact generation
    if foundation_pack.get("non_compliant") or foundation_pack.get("insufficient_browsing_trace"):
        raise RuntimeError(
            "Foundation Pack failed the completeness gate "
            "(non_compliant or insufficient_browsing_trace). Job stopped; "
            "no reports or renders were generated."
        )
    if "render_payload" not in foundation_pack:
        raise RuntimeError("Foundation Pack missing render_payload (v11.2.5 PHASE 11.5). Job stopped.")

    payload_path = out_dir / "render_payload.json"
    write_json(payload_path, foundation_pack["render_payload"])

    # Human-readable companions (never render sources)
    brief_md = orchestrator.build_decision_brief(job, foundation_pack)
    brief_path = out_dir / "decision_brief.md"
    write_text(brief_path, brief_md)

    main_md = orchestrator.build_main_report(job, foundation_pack)
    main_path = out_dir / "main_report.md"
    write_text(main_path, main_md)

    appendix_path = None
    appendix_md = None
    if job.include_appendix:
        appendix_md = orchestrator.build_appendix(job, foundation_pack)
        appendix_path = out_dir / "appendix.md"
        write_text(appendix_path, appendix_md)

    combined_path = None
    if job.render_mode == "combined":
        combined_md = build_combined_report(brief_md, main_md, appendix_md, job.target_entity_name)
        combined_path = out_dir / "combined_report.md"
        write_text(combined_path, combined_md)

    # Deterministic rendering (the only client-facing output path)
    if renderer is not None:
        renderer.render(payload_path, out_dir)

    result = {
        "foundation_pack": foundation_path,
        "render_payload": payload_path,
        "decision_brief": brief_path,
        "main_report": main_path,
    }
    if appendix_path is not None:
        result["appendix"] = appendix_path
    if combined_path is not None:
        result["combined_report"] = combined_path
    return result


if __name__ == "__main__":
    demo_job = SignalScanJob(
        relationship_type="Private Equity/Corporate Development",
        target_entity_name="Barclaycard Merchant Services",
        intake_text="Investment thesis test run.",
        today_date=datetime.utcnow().strftime("%Y-%m-%d"),
        hq_country="UK",
        prompts_dir="prompts",
        output_dir="output",
        include_appendix=True,
        render_mode="separate",
    )
    artifacts = run_job(demo_job, renderer=TemplateRenderer(demo_job.render_script))
    print("Artifacts written:")
    for name, path in artifacts.items():
        print(f" - {name}: {path}")
