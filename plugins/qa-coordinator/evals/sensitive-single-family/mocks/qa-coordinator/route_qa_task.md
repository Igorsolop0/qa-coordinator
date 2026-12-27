{
  "lane": "e2e-review",
  "skill": "pw-test-review",
  "summary": "Independent Playwright E2E review + optional visual/screenshot bias check.",
  "sensitive": true,
  "dual_review_possible": false,
  "reason": "dual review needs two ready model families distinct from the author; found 1",
  "reviewers": [
    "gpt"
  ],
  "recommended": {
    "author": null,
    "reviewer": "gpt",
    "reviewers": [
      "gpt"
    ],
    "bias_reader": null
  },
  "bias_reader_note": "no ready profile of a known family is left outside the author's family and the reviewers",
  "skipped": [],
  "ready_profiles": [
    "gpt"
  ],
  "scoring": {
    "formula": "frequency (1-10) * severity (1-10)",
    "blocking_threshold": 15,
    "sensitive_override": "Money, auth, permissions, or privacy findings with severity >= 8 always block."
  },
  "note": "dual review needs two ready model families distinct from the author; found 1"
}
