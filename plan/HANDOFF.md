# Orchestrator handoff: New Age admissions CRM

Owner: Abhinav (sole owner; never name or credit anyone else). 2026-12-18.

## What exists (all in plan/)
- blueprint.md v3.3: the technical and product blueprint (stack, data model, AI agent, RBAC, PWA, nav, pages and KPIs, releases R1 to R5, India compliance, risks). Source of truth.
- roadmap.md v2: 40 detailed milestones (R1 18, R2 13, R3 9) with dependencies, acceptance criteria, demos, agent-night sizing, lanes, critical path, external dependency tracker, release gates, definition of done.
- audit-blueprint.md: red team of earlier versions (all HIGH findings closed by v3.1; v3.2 and v3.3 changes not yet audited).
- research-*.md, gap-analysis.md, prototype-summary.md: background. diagrams.html: visual summary Abhinav reads.
- Original prototype: C:\Users\abhin\Downloads\New Age CRM & Admissions.html (Malaysian, front end only, reference for look and flows).

## Decisions already made (do not re-open)
Admissions CRM only, India. Real applicant data later, many under 18. Parent-led enquiry for minors (DigiLocker). One Supabase project per college. All-AWS Mumbai hosting, Claude on Bedrock India only. AI: R1 summarise and draft, R3 proposals; no AI scoring until evals pass. Three releases R1 recruitment, R2 admissions, R3 AI and automation. Full scope kept.

## Open items
1. Final audit of blueprint v3.3 and roadmap v2 (master-auditor, oversight mode).
2. Design: master-designer shows three named directions (boldest first) in one private artifact; Abhinav picks; master-auditor runs master-slop-check. Backend milestones R1-M0 to M5 do not need the design.
3. The project folder is not a git repo yet.
4. 11 lawyer items, DigiLocker approval, DLT, WABA, Razorpay KYC, a pilot college: calendar gates owned by Abhinav (roadmap section 4). Remind him to start them; agents cannot.
5. Commercial blueprint (pricing, first ideal customer, cost per college, switching from Meritto/LeadSquared) was recommended, not yet approved.

## How to run the build
- This orchestrator session picks milestones whose dependencies are met and starts one session per milestone (own git worktree and branch). Each runs master-builder (Sonnet) then master-reviewer (Opus); merge only on reviewer PASS. R1-M0 runs alone first.
- At most about 4 build sessions at once. Check get_usage between batches; Abhinav has a Max plan and is willing to spend full 5-hour windows, speed first without dropping quality.
- Abhinav runs a Codex lane himself for `lane: codex` tasks; its output goes through master-reviewer too.
- Keep agent briefs narrow: point at blueprint and roadmap sections, do not paste them. Prefer fresh agents over resuming long ones.

## Abhinav's preferences (also in his global CLAUDE.md)
- Explain with diagrams, not long reads; captions of a line or two.
- Confirm in about 500 characters before building anything bigger than a small edit; once confirmed, finish fully.
- No em or en dashes anywhere. No AI attribution in commits or PRs. Never force-push. Stage files by name.
- Suggest clearly better ideas before building his, then ask.
- Verify agents' claims yourself before reporting.
- Agent briefs: no Codex, OpenRouter or paid outside APIs unless he asks (he runs Codex himself).
