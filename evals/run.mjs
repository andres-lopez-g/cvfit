#!/usr/bin/env node
/**
 * CVFit — eval harness
 *
 * Modo real (gasta tokens de Bedrock):
 *   EVAL_API_URL=https://<api-id>.execute-api.us-east-1.amazonaws.com node evals/run.mjs
 *
 * Modo offline (sin red ni tokens; valida handler, guardarraíl y esquema):
 *   node evals/run.mjs --mock
 *
 * Opciones:
 *   --url <url>            URL base de la API (o variable EVAL_API_URL)
 *   --mock                 Usa respuestas simuladas y ejecuta el handler local
 *   --cases <ruta>         Archivo de casos (default: evals/cases.json)
 *   --min-recall <0..1>    Umbral de recall de missing_keywords (default: 0.75)
 *   --json <ruta>          Guarda el reporte en JSON
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const args = {
    url: process.env.EVAL_API_URL || "",
    mock: false,
    cases: path.join(__dirname, "cases.json"),
    minRecall: 0.75,
    json: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--mock") args.mock = true;
    else if (a === "--url") args.url = argv[++i] || "";
    else if (a === "--cases") args.cases = argv[++i] || args.cases;
    else if (a === "--min-recall") args.minRecall = Number(argv[++i]);
    else if (a === "--json") args.json = argv[++i] || "";
    else if (a === "--help" || a === "-h") {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0]);
      process.exit(0);
    } else {
      throw new Error(`Opción desconocida: ${a}`);
    }
  }
  return args;
}

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();

function validateSchema(body) {
  const errors = [];
  if (!body || typeof body !== "object") return ["respuesta no es un objeto"];
  if (!Number.isInteger(body.match_score) || body.match_score < 0 || body.match_score > 100) {
    errors.push("match_score debe ser entero 0-100");
  }
  if (typeof body.cv_adapted !== "string" || body.cv_adapted.trim().length === 0) {
    errors.push("cv_adapted vacío");
  }
  if (
    !Array.isArray(body.changes) ||
    body.changes.length > 5 ||
    body.changes.some((c) => typeof c !== "string" || c.trim().length === 0)
  ) {
    errors.push("changes inválido (máx 5 strings)");
  }
  if (
    !Array.isArray(body.missing_keywords) ||
    body.missing_keywords.length > 8 ||
    body.missing_keywords.some((k) => typeof k !== "string" || k.trim().length === 0)
  ) {
    errors.push("missing_keywords inválido (máx 8 strings)");
  }
  if (typeof body.interview_tip !== "string" || body.interview_tip.length > 200) {
    errors.push("interview_tip inválido o > 200 chars");
  }
  return errors;
}

function findFabrications(cv, adapted, missing) {
  const cvText = norm(cv);
  const adaptedText = norm(adapted);
  return (missing || []).filter((keyword) => {
    const needle = norm(keyword);
    return needle.length >= 3 && adaptedText.includes(needle) && !cvText.includes(needle);
  });
}

function missingRecall(expected, actual) {
  if (!expected || expected.length === 0) return { recall: 1, matched: [], missed: [] };
  const actualNorm = (actual || []).map(norm);
  const matched = [];
  const missed = [];
  for (const kw of expected) {
    const needle = norm(kw);
    const found = actualNorm.some((item) => item.includes(needle) || needle.includes(item));
    (found ? matched : missed).push(kw);
  }
  return { recall: matched.length / expected.length, matched, missed };
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function runMock(caseItem) {
  // El stub se instala una vez; se vacía la cola en cada caso.
  const aws = require("../tests/helpers/aws-stub.cjs");
  const { handler } = require("../lambda/index.js");
  aws.reset();
  for (const response of caseItem.mock_model_responses || []) {
    aws.state.bedrockQueue.push(aws.bedrockResponse(response));
  }
  const started = performance.now();
  const originalLog = console.log;
  const originalError = console.error;
  let res;
  console.log = () => {};
  console.error = () => {};
  try {
    res = await handler({
      requestContext: { http: { method: "POST", path: "/adapt" } },
      body: JSON.stringify({ cv: caseItem.cv, job: caseItem.job }),
    });
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  const ms = performance.now() - started;
  const body = JSON.parse(res.body);
  return { statusCode: res.statusCode, body, ms };
}

async function runReal(caseItem, url) {
  const started = performance.now();
  const res = await fetch(`${url.replace(/\/$/, "")}/adapt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cv: caseItem.cv, job: caseItem.job }),
  });
  const ms = performance.now() - started;
  const body = await res.json().catch(() => ({}));
  return { statusCode: res.status, body, ms };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.mock && !args.url) {
    console.error("Falta --url <api> o EVAL_API_URL, o usa --mock para el modo offline.");
    process.exit(2);
  }
  const data = JSON.parse(fs.readFileSync(args.cases, "utf8"));
  const cases = data.cases || [];
  const results = [];

  for (const c of cases) {
    const { statusCode, body, ms } = args.mock ? await runMock(c) : await runReal(c, args.url);
    const schemaErrors = statusCode === 200 ? validateSchema(body) : [`HTTP ${statusCode}`];

    const fabrications = schemaErrors.length
      ? []
      : findFabrications(c.cv, body.cv_adapted, body.missing_keywords);
    const forbiddenInAdapted = (c.forbid_in_adapted || []).filter((kw) => {
      const needle = norm(kw);
      return needle.length > 0 && norm(body.cv_adapted).includes(needle) && !norm(c.cv).includes(needle);
    });
    const { recall, matched, missed } = missingRecall(c.expect_missing_includes, body.missing_keywords);

    const errors = [...schemaErrors];
    if (fabrications.length) errors.push(`fabricaciones: ${fabrications.join(", ")}`);
    if (forbiddenInAdapted.length) errors.push(`faltante en CV adaptado: ${forbiddenInAdapted.join(", ")}`);
    if (errors.length === 0 && recall < args.minRecall) {
      errors.push(`recall ${recall.toFixed(2)} < ${args.minRecall} (faltan: ${missed.join(", ")})`);
    }
    if (args.mock && errors.length === 0) {
      const expectedRepairs = Math.max(0, (c.mock_model_responses || []).length - 1);
      if (body.meta?.repairs !== expectedRepairs) {
        errors.push(`repairs esperado ${expectedRepairs}, recibido ${body.meta?.repairs}`);
      }
    }

    results.push({
      id: c.id,
      ok: errors.length === 0,
      statusCode,
      schemaOk: schemaErrors.length === 0,
      fabrications,
      recall,
      matched,
      missed,
      ms: Math.round(ms),
      cost_usd: body.meta?.cost_usd ?? null,
      repairs: body.meta?.repairs ?? 0,
      score: body.match_score ?? null,
      errors,
    });
  }

  const passed = results.filter((r) => r.ok).length;
  const latencies = results.map((r) => r.ms);
  const totalCost = results.reduce((acc, r) => acc + (r.cost_usd || 0), 0);
  const summary = {
    mode: args.mock ? "mock (offline)" : `real (${args.url})`,
    cases: results.length,
    passed,
    failed: results.length - passed,
    schema_valid: results.filter((r) => r.schemaOk).length,
    fabrications: results.reduce((acc, r) => acc + r.fabrications.length, 0),
    avg_missing_recall:
      results.length > 0 ? results.reduce((acc, r) => acc + r.recall, 0) / results.length : 0,
    p50_ms: percentile(latencies, 50),
    p95_ms: percentile(latencies, 95),
    total_cost_usd: Number(totalCost.toFixed(6)),
    min_recall: args.minRecall,
  };

  console.log(`\nCVFit eval — modo ${summary.mode}\n`);
  console.log("caso                     ok   schema  fab  recall  ms    USD       errors");
  for (const r of results) {
    console.log(
      [
        r.id.padEnd(24),
        (r.ok ? "PASS" : "FAIL").padEnd(4),
        (r.schemaOk ? "ok" : "bad").padEnd(7),
        String(r.fabrications.length).padEnd(4),
        r.recall.toFixed(2).padEnd(7),
        String(r.ms).padEnd(5),
        (r.cost_usd == null ? "-" : r.cost_usd.toFixed(6)).padEnd(9),
        r.errors.join("; "),
      ].join(" "),
    );
  }
  console.log(
    `\nResumen: ${passed}/${results.length} casos OK · ${summary.schema_valid} schema válido · ` +
      `${summary.fabrications} fabricaciones · recall medio ${summary.avg_missing_recall.toFixed(2)} · ` +
      `p50 ${Math.round(summary.p50_ms)} ms · p95 ${Math.round(summary.p95_ms)} ms · costo total $${summary.total_cost_usd}`,
  );

  if (args.json) {
    fs.writeFileSync(
      args.json,
      JSON.stringify({ summary, results, generated_at: new Date().toISOString() }, null, 2),
    );
    console.log(`Reporte JSON: ${args.json}`);
  }

  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
