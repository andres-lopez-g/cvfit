"use strict";

const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const aws = require("./helpers/aws-stub.cjs");

// El stub debe instalarse antes de requerir el handler.
const { handler } = require("../lambda/index.js");

const event = ({ method = "POST", path = "/adapt", body, isBase64Encoded = false } = {}) => ({
  requestContext: { http: { method, path } },
  body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  isBase64Encoded,
});

const okPayload = {
  match_score: 87.6,
  cv_adapted: "Andrés — Desarrollador con AWS y Python.",
  changes: ["Reordené experiencia", "Prioricé AWS"],
  missing_keywords: ["Terraform"],
  interview_tip: "Prepara un ejemplo concreto de despliegue en AWS.",
};

beforeEach(() => aws.reset());

test("GET /health no llama a Bedrock", async () => {
  const res = await handler(event({ method: "GET", path: "/health" }));
  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(body.ok, true);
  assert.equal(body.model, "amazon.nova-pro-v1:0");
  assert.equal(aws.state.bedrockInputs.length, 0);
});

test("GET /stats agrega puntos de CloudWatch", async () => {
  aws.state.statsPoints = [
    { Timestamp: "2026-12-01T10:00:00Z", SampleCount: 2, Sum: 0.001 },
    { Timestamp: "2026-12-02T11:00:00Z", SampleCount: 1, Sum: 0.002 },
  ];
  const res = await handler(event({ method: "GET", path: "/stats" }));
  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(body.requests, 3);
  assert.equal(body.total_usd, 0.003);
  assert.equal(body.avg_usd, 0.001);
  assert.equal(body.active_days, 2);
  assert.equal(body.projected_requests_month, 45);
  assert.equal(body.projected_usd_month, 0.045);
});

test("POST /adapt valida entrada", async () => {
  const badJson = await handler(event({ body: "{" }));
  assert.equal(badJson.statusCode, 400);

  const noJob = await handler(event({ body: { cv: "CV" } }));
  assert.equal(noJob.statusCode, 400);

  const noCv = await handler(event({ body: { job: "Oferta" } }));
  assert.equal(noCv.statusCode, 400);

  const longCv = await handler(event({ body: { cv: "x".repeat(10001), job: "Oferta" } }));
  assert.equal(longCv.statusCode, 400);

  const longJob = await handler(event({ body: { cv: "CV", job: "x".repeat(6001) } }));
  assert.equal(longJob.statusCode, 400);

  const badPdf = await handler(event({ body: { cvPdf: Buffer.from("hola").toString("base64"), job: "Oferta" } }));
  assert.equal(badPdf.statusCode, 400);
  assert.match(JSON.parse(badPdf.body).error, /PDF valido/);
});

test("método no permitido devuelve 405", async () => {
  const res = await handler(event({ method: "DELETE", path: "/adapt" }));
  assert.equal(res.statusCode, 405);
});

test("POST /adapt feliz: normaliza, calcula costo y no loguea el CV", async () => {
  aws.state.bedrockQueue.push(aws.bedrockResponse(okPayload, { inputTokens: 1000, outputTokens: 500 }));
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => logs.push(args.join(" "));
  let res;
  try {
    res = await handler(event({ body: { cv: "CV con AWS y Python", job: "Piden AWS y Terraform" } }));
  } finally {
    console.log = originalLog;
  }

  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(body.match_score, 88);
  assert.equal(body.missing_keywords[0], "Terraform");
  assert.equal(body.meta.input_tokens, 1000);
  assert.equal(body.meta.output_tokens, 500);
  assert.equal(body.meta.cost_usd, 0.0024);
  assert.equal(body.meta.repairs, 0);

  const emf = JSON.parse(logs.find((line) => line.includes('"_aws"')));
  assert.equal(emf.CostUsd, 0.0024);
  assert.equal(emf.cvChars, "CV con AWS y Python".length);
  assert.ok(!logs.join("\n").includes("CV con AWS y Python"));
});

test("guardarrail: reintenta si el CV adaptado menciona un faltante inventado", async () => {
  const leaked = {
    ...okPayload,
    cv_adapted: "Desarrollador con AWS, Python y Terraform.",
    missing_keywords: ["Terraform"],
  };
  const clean = {
    ...okPayload,
    cv_adapted: "Desarrollador con AWS y Python.",
    missing_keywords: ["Terraform"],
  };
  aws.state.bedrockQueue.push(aws.bedrockResponse(leaked), aws.bedrockResponse(clean));

  const res = await handler(event({ body: { cv: "CV con AWS y Python", job: "Piden AWS y Terraform" } }));
  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(body.meta.repairs, 1);
  assert.equal(aws.state.bedrockInputs.length, 2);
  assert.ok(!body.cv_adapted.includes("Terraform"));
  const secondMessages = aws.state.bedrockInputs[1].messages;
  assert.match(secondMessages.at(-1).content[0].text, /Terraform/);
});

test("PDF: manda bloque document y no aplica guardarrail textual", async () => {
  const pdf = Buffer.from("%PDF-1.4 contenido falso").toString("base64");
  aws.state.bedrockQueue.push(aws.bedrockResponse({ ...okPayload, missing_keywords: ["Terraform"] }));

  const res = await handler(event({ body: { cvPdf: pdf, job: "Piden Terraform" } }));
  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(body.meta.source, "pdf");
  assert.equal(aws.state.bedrockInputs.length, 1);
  const content = aws.state.bedrockInputs[0].messages[0].content;
  assert.equal(content[0].document.format, "pdf");
  assert.ok(Buffer.isBuffer(content[0].document.source.bytes));
});

test("errores de Bedrock se traducen a códigos claros", async () => {
  aws.state.bedrockQueue.push(aws.modelError("AccessDeniedException"));
  let res = await handler(event({ body: { cv: "CV", job: "Oferta" } }));
  assert.equal(res.statusCode, 502);
  assert.match(JSON.parse(res.body).error, /Model access/);

  aws.reset();
  aws.state.bedrockQueue.push(aws.modelError("ThrottlingException"));
  res = await handler(event({ body: { cv: "CV", job: "Oferta" } }));
  assert.equal(res.statusCode, 429);

  aws.reset();
  aws.state.bedrockQueue.push(aws.bedrockResponse("no es json"), aws.bedrockResponse("tampoco"));
  res = await handler(event({ body: { cv: "CV", job: "Oferta" } }));
  assert.equal(res.statusCode, 502);
  assert.equal(aws.state.bedrockInputs.length, 2);
});
