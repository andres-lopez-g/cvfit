"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const core = require("../lambda/core.js");

test("extractJson tolera bloques markdown y texto alrededor", () => {
  assert.deepEqual(core.extractJson('```json\n{"a": 1}\n```'), { a: 1 });
  assert.deepEqual(core.extractJson('Aquí está: {"a": {"b": 2}} gracias'), { a: { b: 2 } });
  assert.throws(() => core.extractJson("sin json"), /NO_JSON_IN_RESPONSE/);
});

test("clampTip recorta a 200 caracteres sin partir palabras", () => {
  const short = core.clampTip("  consejo   breve  ");
  assert.equal(short, "consejo breve");

  const long = core.clampTip("palabra ".repeat(60));
  assert.ok(long.length <= core.MAX_TIP_CHARS);
  assert.ok(long.endsWith("…"));
  assert.ok(!long.includes("palabr…"));
});

test("normalize sanea score, listas y campos faltantes", () => {
  const out = core.normalize({
    match_score: 145.6,
    cv_adapted: "  CV adaptado  ",
    changes: ["uno", "", 3, null, "dos", "tres", "cuatro", "cinco", "seis", "siete"],
    missing_keywords: "no-es-lista",
    interview_tip: "Tip",
  });

  assert.equal(out.match_score, 100);
  assert.equal(out.cv_adapted, "CV adaptado");
  assert.deepEqual(out.changes, ["uno", "dos", "tres", "cuatro", "cinco"]);
  assert.deepEqual(out.missing_keywords, []);
  assert.equal(out.interview_tip, "Tip");
  assert.throws(() => core.normalize({ match_score: 10, cv_adapted: " " }), /EMPTY_CV/);
});

test("findFabrications ignora acentos/mayúsculas y palabras muy cortas", () => {
  const cv = "Experiencia con AWS y Python. Inglés B2+.";
  const adapted = "Experiencia con AWS, Python, Terraform y Kubernetes. Inglés B2+.";
  const invented = core.findFabrications(cv, adapted, ["Terraform", "Kubernetes", "AI", "ingles b2"]);
  assert.deepEqual(invented, ["Terraform", "Kubernetes"]);
});

test("buildUserPrompt delimita oferta y CV", () => {
  const prompt = core.buildUserPrompt("MI CV", "MI OFERTA", false);
  assert.ok(prompt.includes("<<<OFERTA\nMI OFERTA\nOFERTA>>>"));
  assert.ok(prompt.includes("<<<CV\nMI CV\nCV>>>"));

  const pdfPrompt = core.buildUserPrompt("", "OFERTA", true);
  assert.ok(pdfPrompt.includes("documento PDF adjunto"));
  assert.ok(!pdfPrompt.includes("<<<CV"));
});

test("parseBody soporta base64", () => {
  const raw = JSON.stringify({ job: "dev" });
  const event = { body: Buffer.from(raw).toString("base64"), isBase64Encoded: true };
  assert.deepEqual(core.parseBody(event), { job: "dev" });
});
