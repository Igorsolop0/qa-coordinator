{
  "lane": "test-gen",
  "requested": "test-gen",
  "skill": "e2e-writer / api-contract-writer",
  "summary": "Generate Playwright API or E2E tests via qa-skills, then independently review.",
  "sensitive": false,
  "dual_review_possible": true,
  "reason": null,
  "reviewers": ["gpt"],
  "recommended": {
    "author": "claude",
    "reviewer": "gpt",
    "reviewers": ["gpt"],
    "bias_reader": "gpt"
  },
  "ready_profiles": ["claude", "gpt"],
  "scoring": {
    "formula": "frequency (1-10) * severity (1-10)",
    "blocking_threshold": 15,
    "sensitive_override": "Money, auth, permissions, or privacy findings with severity >= 8 always block."
  },
  "note": "Default routing based on currently ready providers; the user's explicit choice wins."
}
