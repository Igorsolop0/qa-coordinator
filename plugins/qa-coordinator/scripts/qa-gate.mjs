#!/usr/bin/env node
// Zero-dependency CLI for the QA Gate Ledger. Used by CI and stop-gate hooks.
// Usage:
//   node qa-gate.mjs start --run-id ID [--ticket TEXT] [--risk-tier high] [--lanes a,b]
//   node qa-gate.mjs record --run-id ID --step STEP [--status pass] [--command CMD] [--exit-code N] [--output TEXT]
//   node qa-gate.mjs verify --run-id ID --step STEP
//   node qa-gate.mjs finalize --run-id ID
// finalize exits 1 when the verdict is BLOCKED.

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { qaGateFinalize, qaGateStart, qaRecordEvidence, qaVerifyStep } from "../mcp/ledger.mjs";

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  }
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      out._.push(token);
      continue;
    }
    const key = token.slice(2).replaceAll("-", "_");
    const next = argv[i + 1];
    if (next == null || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function fail(message, code = 1) {
  console.error(`qa-gate: ${message}`);
  process.exit(code);
}

if (isMainModule()) {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  try {
    if (command === "start") {
      const result = await qaGateStart({
        run_id: args.run_id,
        ticket: args.ticket,
        risk_tier: args.risk_tier,
        lanes: typeof args.lanes === "string" ? args.lanes.split(",").map((s) => s.trim()).filter(Boolean) : [],
        frozen_baseline_sha: args.frozen_baseline_sha,
        frozen_test_files: typeof args.frozen_test_files === "string" ? args.frozen_test_files.split(",").map((s) => s.trim()).filter(Boolean) : [],
        restart: args.restart === true,
      });
      console.log(JSON.stringify(result, null, 2));
    } else if (command === "record") {
      const result = await qaRecordEvidence({
        run_id: args.run_id,
        step: args.step,
        status: args.status,
        commit_sha: args.commit_sha,
        command: args.command,
        exit_code: args.exit_code !== undefined ? Number(args.exit_code) : undefined,
        output: args.output,
        artifacts: typeof args.artifacts === "string" ? args.artifacts.split(",").map((s) => s.trim()).filter(Boolean) : [],
      });
      console.log(JSON.stringify(result, null, 2));
    } else if (command === "verify") {
      const result = await qaVerifyStep({
        run_id: args.run_id,
        step: args.step,
        status: args.status,
        commit_sha: args.commit_sha,
        command: args.command,
        exit_code: args.exit_code !== undefined ? Number(args.exit_code) : undefined,
        output: args.output,
      });
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exit(1);
    } else if (command === "finalize") {
      const result = await qaGateFinalize({ run_id: args.run_id });
      console.log(JSON.stringify(result, null, 2));
      if (result.verdict !== "PASS") process.exit(1);
    } else {
      fail("usage: qa-gate.mjs start|record|verify|finalize --run-id ID [...]", 2);
    }
  } catch (err) {
    fail(err.message);
  }
}
