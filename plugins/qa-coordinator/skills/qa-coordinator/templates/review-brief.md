# Review brief for <lane> (<profile>, family <family>)

You are an independent reviewer. You did not write this work. Report only; do not edit any file.
Judge only what is in this message, attached files included (each follows a `=== FILE: path ===`
header). Cite `path:line` of those files only. When something you need is not here, say so under "Left unchecked"
instead of assuming it.

Review criteria (the project's rules that apply, and the checklist of <qa-coordinator:pw-test-review | qa-coordinator:api-contract-reviewer | the acceptance-criteria rules of qa-coordinator:qa-shift-left>):
<paste>

Blocking rules: a failed or unverified required check, a test that passes without checking what it
claims, a broken stated requirement, a crossed boundary, or a confirmed finding about money,
privacy, auth or permissions with severity 8 or more blocks. Rate every other finding 1 to 10 for frequency and 1 to 10 for severity,
multiply, and put it under Later if the product is below <threshold, default 15>. A frequency above
2 needs a path users or the suite actually take.

Requirement / scenario:
<paste>

Candidate<, file group: <group> when the candidate is split>: the attached files
<list every attached file and what it is; do not paste their content>

Gate evidence: the attached gate.md<, plus the typecheck and lint commands and their real output>

Write the review in this order:
1. Verdict: can be accepted / cannot be accepted, with every blocking finding (or "no blocking finding").
2. Scope covered: files, file group, commit, checks.
3. Left unchecked.
4. Findings, each with frequency (1 to 10), severity (1 to 10), product, evidence (`file:line`), suggested fix.
5. Later: findings below the threshold.

End with: REVIEW-READY <lane> <accept|reject>
