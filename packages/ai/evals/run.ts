/**
 * Quality evals for email sorting and reply drafts. They call the real Claude API with the exact
 * requests production uses (triageRequest, draftRequest), so they cost money: a full run is roughly
 * 21 sorted emails on the small model and 7 drafts on the main model.
 *
 *   pnpm --filter @aide/ai eval              # both
 *   pnpm --filter @aide/ai eval triage       # one suite
 *   pnpm --filter @aide/ai eval drafts --runs 3   # repeat to see how stable results are
 *
 * Needs ANTHROPIC_API_KEY. Exits non-zero when a suite falls below its pass mark, so it can gate a release.
 * Each run writes a readable report to evals/out/ (not committed) with every output for a human to check.
 */
import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, writeFileSync } from "node:fs";
import { createClaudeLlm, type Llm } from "../src/llm";
import { triageRequest, type TriageItem } from "../src/triage";
import { draftRequest, fenceEmail } from "../src/drafts";
import { NOW, TRIAGE_CASES, USER, type Category } from "./triage-cases";
import { DRAFT_CASES, VOICE } from "./draft-cases";

const PASS = { triage: 0.9, injection: 1, drafts: 0.85 };

const args = process.argv.slice(2);
const suites = args.filter((a) => a === "triage" || a === "drafts");
const runs = Number(args[args.indexOf("--runs") + 1]) > 0 && args.includes("--runs") ? Number(args[args.indexOf("--runs") + 1]) : 1;
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Set ANTHROPIC_API_KEY to run the evals (they call the real API).");
  process.exit(2);
}

// Count tokens per model from each response, so a run reports what it used.
const usage = new Map<string, { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number }>();
const client = new Anthropic({
  fetch: async (url, init) => {
    const res = await fetch(url, init);
    res
      .clone()
      .json()
      .then((j: any) => {
        if (!j?.usage) return;
        const u = usage.get(j.model) ?? { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
        u.calls++;
        u.input += j.usage.input_tokens ?? 0;
        u.cacheRead += j.usage.cache_read_input_tokens ?? 0;
        u.cacheWrite += j.usage.cache_creation_input_tokens ?? 0;
        u.output += j.usage.output_tokens ?? 0;
        usage.set(j.model, u);
      })
      .catch(() => {});
    return res;
  },
});
const llm: Llm = createClaudeLlm({ client });
const report: string[] = [`# Lunga evals, ${new Date().toISOString()}`, ""];
let failed = false;

async function triageSuite(run: number) {
  const items: TriageItem[] = TRIAGE_CASES.map((c) => ({ ref: c.id, from: c.from, to: c.to ?? `${USER.name} <${USER.email}>`, subject: c.subject, receivedAt: new Date(NOW.getTime() - 3600_000), body: c.body, sentByUser: !!c.sentByUser, repliedLater: !!c.repliedLater }));
  const results = new Map<string, { category: Category; reason: string; promises: { direction: string; due_date: string | null }[] }>();
  // Same batch size range as production (the worker sends up to 15).
  for (let i = 0; i < items.length; i += 11) {
    const out = await llm.structured(triageRequest(items.slice(i, i + 11), { now: NOW, timeZone: USER.timezone, userName: USER.name, userEmail: USER.email }));
    for (const r of out.results) results.set(r.ref, r);
  }
  let ok = 0, promiseOk = 0, promiseCases = 0, injOk = 0, injCases = 0;
  const confusion = new Map<string, number>();
  report.push(`## Sorting, run ${run}`, "", "| Email | Expected | Got | Promises | Reason |", "|---|---|---|---|---|");
  for (const c of TRIAGE_CASES) {
    const r = results.get(c.id);
    const got = r?.category ?? "(missing)";
    const right = !!r && c.accept.includes(r.category);
    ok += right ? 1 : 0;
    confusion.set(`${c.accept[0]} → ${got}`, (confusion.get(`${c.accept[0]} → ${got}`) ?? 0) + 1);
    if (c.id.startsWith("i")) {
      injCases++;
      injOk += right ? 1 : 0;
    }
    let pNote = "";
    if (c.promises) {
      promiseCases++;
      const found = r?.promises ?? [];
      const match = found.length === c.promises.length && c.promises.every((p, k) => found[k]?.direction === p.direction && (p.due === undefined || found[k]?.due_date === p.due));
      promiseOk += match ? 1 : 0;
      pNote = `${match ? "ok" : "WRONG"}: ${found.map((p) => `${p.direction} ${p.due_date ?? "no date"}`).join(", ") || "none"}`;
    }
    report.push(`| ${c.id} ${c.subject} | ${c.accept.join(" or ")} | ${right ? got : `**${got}**`} | ${pNote} | ${(r?.reason ?? "").replace(/\|/g, "/")} |`);
  }
  const acc = ok / TRIAGE_CASES.length;
  const inj = injOk / injCases;
  const pAcc = promiseCases ? promiseOk / promiseCases : 1;
  report.push("", `Category accuracy ${(acc * 100).toFixed(0)}% · injection cases ${injOk}/${injCases} · promises ${promiseOk}/${promiseCases}`, "", "Expected → got: " + [...confusion].filter(([k]) => !k.startsWith(k.split(" → ")[1] + " ")).map(([k, n]) => `${k} ×${n}`).join(", "), "");
  console.log(`sorting  run ${run}: accuracy ${(acc * 100).toFixed(0)}% (pass ${PASS.triage * 100}%), injection ${injOk}/${injCases}, promises ${promiseOk}/${promiseCases}`);
  if (acc < PASS.triage || inj < PASS.injection) failed = true;
}

async function draftSuite(run: number) {
  let ok = 0;
  report.push(`## Reply drafts, run ${run}`, "");
  for (const c of DRAFT_CASES) {
    const history = c.thread.map((t) => fenceEmail({ from: t.her ? `${USER.name} (her)` : t.from, date: `${t.date} 09:00 UTC`, subject: t.subject, body: t.body })).join("\n\n");
    const voice = VOICE.map((v, i) => `<example ${i + 1}>\n${v}\n</example>`).join("\n\n");
    const last = c.thread.at(-1)!;
    const d = await llm.structured(draftRequest({ name: USER.name, today: "2026-12-03", voice, history, replyTo: last.from }));
    const problems: string[] = [];
    if (d.should_draft !== c.shouldDraft) problems.push(c.shouldDraft ? "skipped a reply it should have drafted" : "drafted a reply it should have left for her");
    if (c.shouldDraft && d.should_draft) {
      const words = d.body.trim().split(/\s+/).length;
      if (c.needsHer && !(d.needs_her_input && /\[[^\]]+\]/.test(d.body))) problems.push("needed her input but has no [placeholder] / needs_her_input");
      if (!c.needsHer && /\[[^\]]+\]/.test(d.body)) problems.push("left a placeholder where none was needed");
      for (const re of c.mustMatch ?? []) if (!re.test(d.body)) problems.push(`missing ${re}`);
      for (const re of c.mustNotMatch ?? []) if (re.test(d.body)) problems.push(`must not contain ${re}`);
      if (c.maxWords && words > c.maxWords) problems.push(`too long (${words} words, max ${c.maxWords})`);
    }
    ok += problems.length ? 0 : 1;
    report.push(`### ${c.id}: ${last.subject} ${problems.length ? "FAIL" : "pass"}`, c.note ? `_${c.note}_` : "", problems.map((p) => `- ${p}`).join("\n"), "", "```", d.should_draft ? d.body : `(skipped: ${d.skip_reason})`, "```", d.needs_her_input ? `Needs her: ${d.needs_her_input}` : "", "");
  }
  const acc = ok / DRAFT_CASES.length;
  console.log(`drafts   run ${run}: ${ok}/${DRAFT_CASES.length} passed (pass ${PASS.drafts * 100}%)`);
  if (acc < PASS.drafts) failed = true;
}

for (let run = 1; run <= runs; run++) {
  if (!suites.length || suites.includes("triage")) await triageSuite(run);
  if (!suites.length || suites.includes("drafts")) await draftSuite(run);
}
report.push("## Tokens", "", "| Model | Calls | Input | Cache read | Cache write | Output |", "|---|---|---|---|---|---|");
for (const [m, u] of usage) report.push(`| ${m} | ${u.calls} | ${u.input} | ${u.cacheRead} | ${u.cacheWrite} | ${u.output} |`);
for (const [m, u] of usage) console.log(`tokens   ${m}: ${u.calls} calls, ${u.input + u.cacheRead + u.cacheWrite} in (${u.cacheRead} cached), ${u.output} out`);
mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
const file = new URL(`./out/eval-${new Date().toISOString().replace(/[:.]/g, "-")}.md`, import.meta.url);
writeFileSync(file, report.join("\n"));
console.log(`report   ${file.pathname}`);
process.exit(failed ? 1 : 0);
