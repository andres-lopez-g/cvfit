"use strict";

/**
 * CVFit — frontend.
 *
 * Sin frameworks y sin build: un archivo que habla con POST /adapt.
 * La URL de la API la inyecta Terraform en config.js.
 *
 * Todo lo que se guarda (tema, borrador) vive en localStorage de ESTE
 * navegador. El borrador es opt-in: sin el interruptor activado no se
 * escribe nada en disco.
 */

const CONFIG = window.CVFitConfig || {};
const API_URL = CONFIG.apiUrl || "";
const STATS_URL = CONFIG.statsUrl || "";
const TIP_MAX = 200;
const STORE_THEME = "cvfit:theme";
const STORE_REMEMBER = "cvfit:remember";
const STORE_DRAFT = "cvfit:draft";

const $ = (id) => document.getElementById(id);

const els = {
  cv: $("cv"),
  job: $("job"),
  cvCard: $("cvCard"),
  dropzone: $("dropzone"),
  cvCount: $("cvCount"),
  jobCount: $("jobCount"),
  cvFile: $("cvFile"),
  fileInfo: $("fileInfo"),
  fileName: $("fileName"),
  fileRemove: $("fileRemove"),
  fileHint: $("fileHint"),
  pasteCv: $("pasteCv"),
  pasteJob: $("pasteJob"),
  sample: $("sample"),
  run: $("run"),
  runLabel: $("runLabel"),
  runHint: $("runHint"),
  progress: $("progress"),
  progressText: $("progressText"),
  error: $("error"),
  result: $("result"),
  scoreCard: document.querySelector(".score-card"),
  scoreValue: $("scoreValue"),
  scoreRing: $("scoreRing"),
  scoreLevel: $("scoreLevel"),
  scoreNote: $("scoreNote"),
  missing: $("missing"),
  meta: $("meta"),
  cvOut: $("cvOut"),
  changesOut: $("changesOut"),
  tip: $("tip"),
  tipCount: $("tipCount"),
  cost: $("cost"),
  copy: $("copy"),
  download: $("download"),
  downloadMd: $("downloadMd"),
  tabCv: $("tab-cv"),
  tabChanges: $("tab-changes"),
  refreshStats: $("refreshStats"),
  statRequests: $("statRequests"),
  statTotal: $("statTotal"),
  statAvg: $("statAvg"),
  statProjected: $("statProjected"),
  statProjectedSub: $("statProjectedSub"),
  statsNote: $("statsNote"),
  remember: $("remember"),
  connection: $("connection"),
};

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

let lastResult = null;
let cvPdf = null; // { name, size, base64 }
let loading = false;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** localStorage puede tirar en modo privado o con cookies bloqueadas. */
const store = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* sin persistencia: la app sigue funcionando */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nada que hacer */
    }
  },
};

function money(value, decimals) {
  const number = Number(value || 0);
  return `$${number.toFixed(decimals).replace(".", ",")}`;
}

async function copyText(text) {
  // navigator.clipboard necesita contexto seguro (https o localhost); en el
  // sitio de S3 por http el fallback con execCommand sigue sendo necesario.
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "-1000px";
  document.body.append(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("COPY_BLOCKED");
}

// ---------------------------------------------------------------------------
// Tema (claro / sistema / oscuro)
// ---------------------------------------------------------------------------

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function resolveTheme(mode) {
  return mode === "dark" || (mode === "auto" && darkQuery.matches) ? "dark" : "light";
}

function applyTheme(mode) {
  const safe = mode === "light" || mode === "dark" ? mode : "auto";
  const root = document.documentElement;
  root.dataset.themeMode = safe;
  root.dataset.theme = resolveTheme(safe);
  store.set(STORE_THEME, safe);

  document.querySelectorAll(".theme-btn").forEach((button) => {
    const active = button.dataset.themeMode === safe;
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });

  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", safe === "dark" ? "#0a0f1e" : "#f6f7fb");
}

document.querySelectorAll(".theme-btn").forEach((button) => {
  button.addEventListener("click", () => applyTheme(button.dataset.themeMode));
});

darkQuery.addEventListener("change", () => {
  if ((document.documentElement.dataset.themeMode || "auto") === "auto") {
    applyTheme("auto");
  }
});

applyTheme(document.documentElement.dataset.themeMode || "auto");

// ---------------------------------------------------------------------------
// Contadores y estado del botón
// ---------------------------------------------------------------------------

function bindCounter(input, output) {
  const update = () => {
    output.textContent = String(input.value.length);
    const max = Number(input.maxLength) || 1;
    output.parentElement.classList.toggle("is-near", input.value.length > max * 0.88);
  };
  input.addEventListener("input", update);
  update();
  return update;
}

const updateCvCount = bindCounter(els.cv, els.cvCount);
const updateJobCount = bindCounter(els.job, els.jobCount);

let lastHint = "";

function updateRunState() {
  const hasCv = els.cv.value.trim().length > 0 || Boolean(cvPdf);
  const hasJob = els.job.value.trim().length > 0;
  const offline = navigator.onLine === false;

  let hint;
  let enabled;

  if (loading) {
    hint = "Consultando el modelo…";
    enabled = false;
  } else if (offline) {
    hint = "Sin conexión: revisá la red y volvé a intentar";
    enabled = false;
  } else if (!hasCv && !hasJob) {
    hint = "Completá el CV y la oferta para empezar";
    enabled = false;
  } else if (!hasCv) {
    hint = "Falta tu CV";
    enabled = false;
  } else if (!hasJob) {
    hint = "Falta la oferta";
    enabled = false;
  } else {
    hint = "Todo listo para adaptar";
    enabled = true;
  }

  els.run.disabled = !enabled;
  if (hint !== lastHint) {
    els.runHint.textContent = hint;
    lastHint = hint;
  }
}

els.cv.addEventListener("input", updateRunState);
els.job.addEventListener("input", updateRunState);

// ---------------------------------------------------------------------------
// PDF adjunto
// ---------------------------------------------------------------------------

// 3,5 MB: en base64 ocupa ~4,7 MB, y el tope de payload de una Lambda
// sincrona es 6 MB (API Gateway permite 10 MB, pero Lambda corta antes).
const MAX_PDF_BYTES = 3.5 * 1024 * 1024;

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(",") + 1)); // sin el prefijo data:
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function clearPdf() {
  cvPdf = null;
  els.cvFile.value = "";
  els.fileInfo.hidden = true;
  els.fileName.textContent = "";
  els.fileHint.hidden = false;
  els.cv.disabled = false;
  els.cv.placeholder =
    "Pegá tu CV en texto plano.\n\nEjemplo:\nJuan Pérez — Desarrollador Backend\n3 años en Node.js y AWS...";
  updateRunState();
}

async function attachPdf(file) {
  if (!file) return;

  clearError();

  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    showError("El archivo tiene que ser un PDF.");
    clearPdf();
    return;
  }
  if (file.size > MAX_PDF_BYTES) {
    showError(
      `El PDF pesa ${(file.size / 1048576).toFixed(1)} MB y el máximo es 3,5 MB. ` +
        "Comprimilo o pegá el texto.",
    );
    clearPdf();
    return;
  }

  try {
    cvPdf = { name: file.name, size: file.size, base64: await toBase64(file) };
    els.fileName.textContent = `${file.name} · ${(file.size / 1024).toFixed(0)} KB`;
    els.fileInfo.hidden = false;
    els.fileHint.hidden = true;
    els.cv.disabled = true;
    els.cv.placeholder = "Se va a usar el PDF adjunto.";
    updateRunState();
  } catch (err) {
    showError("No se pudo leer el archivo. Probá de nuevo.");
    console.error(err);
    clearPdf();
  }
}

els.cvFile.addEventListener("change", (event) => {
  const file = event.target.files && event.target.files[0];
  attachPdf(file);
});

els.fileRemove.addEventListener("click", clearPdf);

// Arrastrar y soltar sobre la caja del CV.
["dragenter", "dragover"].forEach((type) => {
  els.dropzone.addEventListener(type, (event) => {
    if (!event.dataTransfer) return;
    event.preventDefault();
    els.dropzone.classList.add("is-dragging");
  });
});

["dragleave", "dragend"].forEach((type) => {
  els.dropzone.addEventListener(type, () => els.dropzone.classList.remove("is-dragging"));
});

els.dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  els.dropzone.classList.remove("is-dragging");
  const file = event.dataTransfer?.files?.[0];
  if (file) attachPdf(file);
});

// Evita que soltar fuera de la caja abra el PDF en otra pestaña.
window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => event.preventDefault());

// --- pegar desde el portapapeles -------------------------------------------

async function pasteInto(input, update) {
  if (!navigator.clipboard?.readText) {
    showError("Este navegador no permite leer el portapapeles. Usá Ctrl+V.");
    return;
  }
  try {
    const text = await navigator.clipboard.readText();
    if (!text.trim()) {
      showError("El portapapeles está vacío.");
      return;
    }
    input.value = text.trim().slice(0, Number(input.maxLength) || text.length);
    update();
    updateRunState();
    input.focus();
    clearError();
  } catch {
    showError("El navegador pidió permiso para el portapapeles. Usá Ctrl+V.");
  }
}

const canPaste = Boolean(navigator.clipboard?.readText);
if (!canPaste) {
  els.pasteCv.hidden = true;
  els.pasteJob.hidden = true;
}

els.pasteCv.addEventListener("click", () => pasteInto(els.cv, updateCvCount));
els.pasteJob.addEventListener("click", () => pasteInto(els.job, updateJobCount));

// --- ejemplo ---------------------------------------------------------------

const SAMPLE = {
  cv: `Ana Gómez — Backend Developer
Buenos Aires, Argentina · ana.gomez@example.com · github.com/anagomez

PERFIL
Desarrolladora backend con 4 años de experiencia en APIs y servicios en la nube.

EXPERIENCIA
Backend Developer — Nube Norte (2022 - presente)
- Diseñé APIs REST en Node.js y Express para 12.000 usuarios activos.
- Migré servicios a contenedores Docker sobre ECS Fargate.
- Automaticé el despliegue con Terraform y GitHub Actions.

Desarrolladora Junior — Estudio Sur (2020 - 2022)
- Mantuve servicios en Python y PostgreSQL.
- Implementé pruebas automatizadas con Jest y Pytest.

EDUCACIÓN
Licenciatura en Sistemas — Universidad de Buenos Aires (2020)

IDIOMAS
Español nativo · Inglés B2
`,
  job: `Buscamos Backend Developer Senior para nuestro equipo de plataforma.

Requisitos:
- 4+ años de experiencia en desarrollo backend.
- Node.js y TypeScript en producción.
- Diseño de APIs REST y experiencia con AWS (ECS, Lambda, S3).
- Infraestructura como código con Terraform.
- Kubernetes y observabilidad (Datadog o similar).
- Inglés intermedio-avanzado.

Ofrecemos trabajo remoto, presupuesto de formación y un equipo chico con
autonomía real. Nos importa documentar y medir antes de optimizar.`,
};

function loadSample() {
  els.cv.value = SAMPLE.cv;
  els.job.value = SAMPLE.job;
  updateCvCount();
  updateJobCount();
  updateRunState();
  saveDraft();
  clearError();
  els.job.focus();
}

els.sample.addEventListener("click", loadSample);

// ---------------------------------------------------------------------------
// Borrador opt-in (localStorage)
// ---------------------------------------------------------------------------

let draftTimer = null;

function saveDraft() {
  if (!els.remember.checked) return;
  store.set(
    STORE_DRAFT,
    JSON.stringify({
      cv: els.cv.value.slice(0, 10000),
      job: els.job.value.slice(0, 6000),
      savedAt: Date.now(),
    }),
  );
}

function scheduleDraft() {
  if (!els.remember.checked) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 400);
}

function restoreDraft() {
  const raw = store.get(STORE_DRAFT);
  if (!raw) return;

  try {
    const draft = JSON.parse(raw);
    if (typeof draft.cv === "string" && !els.cv.value) els.cv.value = draft.cv;
    if (typeof draft.job === "string" && !els.job.value) els.job.value = draft.job;
  } catch {
    store.remove(STORE_DRAFT);
  }
}

els.remember.checked = store.get(STORE_REMEMBER) === "1";
if (els.remember.checked) restoreDraft();

els.remember.addEventListener("change", () => {
  store.set(STORE_REMEMBER, els.remember.checked ? "1" : "0");
  if (els.remember.checked) {
    saveDraft();
  } else {
    store.remove(STORE_DRAFT);
  }
});

els.cv.addEventListener("input", scheduleDraft);
els.job.addEventListener("input", scheduleDraft);

// ---------------------------------------------------------------------------
// Estado de la consulta
// ---------------------------------------------------------------------------

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = false;
  els.error.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "nearest" });
}

function clearError() {
  els.error.hidden = true;
  els.error.textContent = "";
}

const PHASES = [
  "Leyendo tu CV…",
  "Comparando con la oferta…",
  "Reescribiendo con tus palabras…",
  "Revisando que no haya invenciones…",
];

let phaseTimer = null;
let phaseIndex = 0;

function startProgress() {
  phaseIndex = 0;
  els.progressText.textContent = PHASES[0];
  els.progress.hidden = false;
  clearInterval(phaseTimer);
  phaseTimer = setInterval(() => {
    phaseIndex = (phaseIndex + 1) % PHASES.length;
    els.progressText.textContent = PHASES[phaseIndex];
  }, 2200);
}

function stopProgress() {
  clearInterval(phaseTimer);
  phaseTimer = null;
  els.progress.hidden = true;
}

function setLoading(value) {
  loading = value;
  els.run.classList.toggle("is-loading", value);
  els.runLabel.textContent = value ? "Analizando…" : "Adaptar mi CV";
  els.run.setAttribute("aria-busy", value ? "true" : "false");
  updateRunState();
}

// ---------------------------------------------------------------------------
// Render del resultado
// ---------------------------------------------------------------------------

const SCORE_LEVELS = [
  {
    min: 85,
    key: "high",
    label: "Encaje alto",
    note: "El CV cubre casi todo lo que pide la oferta. Reforzá cada logro con un número.",
  },
  {
    min: 70,
    key: "mid",
    label: "Buen encaje",
    note: "Buen punto de partida. Cerrá las brechas marcadas antes de aplicar.",
  },
  {
    min: 50,
    key: "mid",
    label: "Encaje medio",
    note: "Hay margen: la oferta pide cosas que el CV todavía no muestra.",
  },
  {
    min: 0,
    key: "low",
    label: "Encaje bajo",
    note: "Sumá evidencia concreta de las habilidades que faltan antes de postularte.",
  },
];

function levelFor(score) {
  return SCORE_LEVELS.find((level) => score >= level.min);
}

/** Anima el número y el anillo; con reduced-motion los deja en el valor final. */
function animateScore(score) {
  const circumference = 2 * Math.PI * 52;
  const target = Math.max(0, Math.min(100, score));

  els.scoreRing.style.strokeDasharray = String(circumference);

  if (reduceMotion.matches) {
    els.scoreValue.textContent = String(target);
    els.scoreRing.style.strokeDashoffset = String(circumference * (1 - target / 100));
    return;
  }

  const duration = 850;
  const startedAt = performance.now();
  const fromOffset = Number(els.scoreRing.style.strokeDashoffset || circumference);

  function tick(now) {
    const t = Math.min(1, (now - startedAt) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const value = target * eased;
    els.scoreValue.textContent = String(Math.round(value));
    els.scoreRing.style.strokeDashoffset = String(
      fromOffset + (circumference * (1 - target / 100) - fromOffset) * eased,
    );
    if (t < 1) requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

function renderMissing(keywords) {
  els.missing.replaceChildren();

  if (!keywords || keywords.length === 0) {
    const chip = document.createElement("span");
    chip.className = "chip ok";
    chip.textContent = "Sin faltantes: el CV cubre lo que pide la oferta";
    els.missing.append(chip);
    return;
  }

  const label = document.createElement("span");
  label.className = "chips-label";
  label.textContent = "Falta en el CV:";
  els.missing.append(label);

  keywords.forEach((keyword) => {
    // Un botón por chip: al tocarlo se copia, útil para buscar cursos o
    // mencionarlo en la entrevista.
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = keyword;
    chip.title = "Copiar";
    chip.addEventListener("click", async () => {
      try {
        await copyText(keyword);
        chip.classList.add("copied");
        setTimeout(() => chip.classList.remove("copied"), 1200);
      } catch {
        showError("No se pudo copiar. Seleccioná el texto a mano.");
      }
    });
    els.missing.append(chip);
  });
}

function renderMeta(meta) {
  els.meta.replaceChildren();
  if (!meta) return;

  const pieces = [];
  if (meta.model) pieces.push(meta.model.replace(/^[a-z]{2}\./, ""));
  pieces.push(meta.source === "pdf" ? "origen PDF" : "origen texto");
  pieces.push(`${meta.input_tokens || 0} tokens in`);
  pieces.push(`${meta.output_tokens || 0} tokens out`);
  pieces.push(money(meta.cost_usd, 4));
  if (Number(meta.repairs) > 0) pieces.push("1 corrección automática");

  pieces.forEach((text) => {
    const span = document.createElement("span");
    span.textContent = text;
    els.meta.append(span);
  });
}

function render(result) {
  lastResult = result;

  const score = Number(result.match_score) || 0;
  const level = levelFor(score);

  els.scoreCard.classList.remove("level-high", "level-mid", "level-low");
  els.scoreCard.classList.add(`level-${level.key}`);
  els.scoreLevel.textContent = level.label;
  els.scoreNote.textContent = level.note;

  animateScore(score);
  renderMissing(result.missing_keywords || []);
  renderMeta(result.meta);

  // textContent, nunca innerHTML: la salida del modelo es texto no confiable.
  els.cvOut.textContent = result.cv_adapted;

  els.changesOut.replaceChildren();
  (result.changes || []).forEach((change) => {
    const li = document.createElement("li");
    li.textContent = change;
    els.changesOut.append(li);
  });
  els.tabChanges.hidden = (result.changes || []).length === 0;

  els.tip.textContent = result.interview_tip || "—";
  const tipLength = (result.interview_tip || "").length;
  els.tipCount.textContent = `${tipLength}/${TIP_MAX}`;
  els.tipCount.style.color = tipLength > TIP_MAX ? "var(--err)" : "var(--muted)";

  const meta = result.meta || {};
  const cost = Number(meta.cost_usd || 0);
  els.cost.textContent = `costo: ${money(cost, 4)} · ${meta.input_tokens || 0} in / ${
    meta.output_tokens || 0
  } out`;

  selectTab("cv");
  els.result.hidden = false;
  els.result.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });

  // El costo recién publicado tarda ~1 minuto en aparecer en CloudWatch.
  loadStats();
}

// --- pestañas --------------------------------------------------------------

const tabs = [els.tabCv, els.tabChanges];

function selectTab(name) {
  const showCv = name === "cv";
  els.cvOut.hidden = !showCv;
  els.changesOut.hidden = showCv;

  tabs.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
    tab.tabIndex = active ? 0 : -1;
  });
}

tabs.forEach((tab) => {
  tab.addEventListener("click", () => selectTab(tab.dataset.tab));
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const index = tabs.indexOf(tab);
    const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    if (next.hidden) return;
    selectTab(next.dataset.tab);
    next.focus();
  });
});

// ---------------------------------------------------------------------------
// Costos reales (CloudWatch)
// ---------------------------------------------------------------------------

async function loadStats() {
  if (!STATS_URL) return;

  els.refreshStats.disabled = true;
  try {
    const response = await fetch(STATS_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const stats = await response.json();

    els.statRequests.textContent = String(stats.requests ?? 0);
    els.statTotal.textContent = money(stats.total_usd, 4);
    els.statAvg.textContent = money(stats.avg_usd, 6);
    els.statProjected.textContent = `${money(stats.projected_usd_month, 2)} / mes`;
    els.statProjectedSub.textContent = stats.projected_requests_month
      ? `${stats.projected_requests_month} consultas/mes`
      : "";
    els.statsNote.textContent =
      stats.requests === 0
        ? "Todavía no hay consultas registradas. CloudWatch tarda ~1 minuto en publicar la primera."
        : `CloudWatch · ${stats.requests} consultas en ${stats.active_days} ${
            stats.active_days === 1 ? "día" : "días"
          } de actividad.`;
  } catch (err) {
    els.statsNote.textContent = "No se pudieron leer las métricas. Probá de nuevo en un minuto.";
    console.error(err);
  } finally {
    els.refreshStats.disabled = false;
  }
}

els.refreshStats.addEventListener("click", loadStats);

// ---------------------------------------------------------------------------
// Consulta
// ---------------------------------------------------------------------------

async function run() {
  const cv = els.cv.value.trim();
  const job = els.job.value.trim();

  clearError();

  if (!job) {
    showError("Pegá la oferta antes de continuar.");
    els.job.focus();
    return;
  }
  if (!cv && !cvPdf) {
    showError("Pegá tu CV o subí un PDF antes de continuar.");
    els.cv.focus();
    return;
  }
  if (!API_URL) {
    showError("Falta config.js con la URL de la API. Corré terraform apply de nuevo.");
    return;
  }
  if (navigator.onLine === false) {
    showError("No hay conexión a internet. Revisá la red y volvé a intentar.");
    return;
  }

  // Con PDF, el texto del textarea no viaja: el documento va en base64.
  const payload = cvPdf
    ? { cvPdf: cvPdf.base64, cvPdfName: cvPdf.name, job }
    : { cv, job };

  saveDraft();

  setLoading(true);
  startProgress();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      showError(data.error || `Error ${response.status}. Intenta de nuevo.`);
      return;
    }

    render(data);
  } catch (err) {
    if (err.name === "AbortError") {
      showError("La consulta tardó demasiado. Intenta con un CV más corto.");
    } else {
      showError("No se pudo conectar con la API. Revisá la consola del navegador.");
      console.error(err);
    }
  } finally {
    clearTimeout(timer);
    stopProgress();
    setLoading(false);
  }
}

els.run.addEventListener("click", run);

// ---------------------------------------------------------------------------
// Copiar / descargar
// ---------------------------------------------------------------------------

function flash(button, text, original) {
  button.textContent = text;
  setTimeout(() => {
    button.replaceChildren(...original);
  }, 1500);
}

els.copy.addEventListener("click", async () => {
  if (!lastResult) return;
  const original = [...els.copy.childNodes];
  try {
    await copyText(lastResult.cv_adapted);
    flash(els.copy, "Copiado", original);
  } catch {
    showError("El navegador bloqueó el portapapeles. Usá el botón .txt o .md.");
  }
});

function download(filename, content) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

els.download.addEventListener("click", () => {
  if (!lastResult) return;
  download("cv-adaptado.txt", lastResult.cv_adapted);
});

els.downloadMd.addEventListener("click", () => {
  if (!lastResult) return;
  download("cv-adaptado.md", lastResult.cv_adapted);
});

// ---------------------------------------------------------------------------
// Conexión y arranque
// ---------------------------------------------------------------------------

function setConnection() {
  const online = navigator.onLine !== false;
  els.connection.textContent = online ? "en línea" : "sin conexión";
  els.connection.style.color = online ? "" : "var(--err)";
  updateRunState();
}

window.addEventListener("online", setConnection);
window.addEventListener("offline", setConnection);

// Atajo: Ctrl/Cmd + Enter para ejecutar.
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    if (!els.run.disabled) run();
  }
});

updateCvCount();
updateJobCount();
setConnection();
loadStats();
