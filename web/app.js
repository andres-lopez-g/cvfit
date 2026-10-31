"use strict";

/**
 * CVFit — frontend.
 *
 * Sin frameworks y sin build: un archivo que habla con POST /adapt.
 * La URL de la API la inyecta Terraform en config.js.
 */

const API_URL = (window.CVFitConfig || {}).apiUrl || "";
const STATS_URL = (window.CVFitConfig || {}).statsUrl || "";
const TIP_MAX = 200;

const $ = (id) => document.getElementById(id);

const els = {
  cv: $("cv"),
  job: $("job"),
  cvCount: $("cvCount"),
  jobCount: $("jobCount"),
  cvFile: $("cvFile"),
  fileInfo: $("fileInfo"),
  fileName: $("fileName"),
  fileRemove: $("fileRemove"),
  run: $("run"),
  error: $("error"),
  result: $("result"),
  scoreValue: $("scoreValue"),
  scoreBar: $("scoreBar"),
  missing: $("missing"),
  cvOut: $("cvOut"),
  changesOut: $("changesOut"),
  tip: $("tip"),
  tipCount: $("tipCount"),
  cost: $("cost"),
  copy: $("copy"),
  download: $("download"),
  refreshStats: $("refreshStats"),
  statRequests: $("statRequests"),
  statTotal: $("statTotal"),
  statAvg: $("statAvg"),
  statProjected: $("statProjected"),
  statProjectedSub: $("statProjectedSub"),
  statsNote: $("statsNote"),
};

let lastResult = null;

// --- contadores ------------------------------------------------------------

function bindCounter(input, output) {
  const update = () => {
    output.textContent = String(input.value.length);
  };
  input.addEventListener("input", update);
  update();
}

bindCounter(els.cv, els.cvCount);
bindCounter(els.job, els.jobCount);

// --- PDF adjunto -----------------------------------------------------------

// 3,5 MB: en base64 ocupa ~4,7 MB, y el tope de payload de una Lambda
// sincrona es 6 MB (API Gateway permite 10 MB, pero Lambda corta antes).
const MAX_PDF_BYTES = 3.5 * 1024 * 1024;

let cvPdf = null; // { name, size, base64 }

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
  els.cv.disabled = false;
  els.cv.placeholder = "Pegá tu CV en texto plano.";
}

els.cvFile.addEventListener("change", async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  clearError();

  if (file.type !== "application/pdf") {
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
    els.cv.disabled = true;
    els.cv.placeholder = "Se va a usar el PDF adjunto.";
  } catch (err) {
    showError("No se pudo leer el archivo. Probá de nuevo.");
    console.error(err);
    clearPdf();
  }
});

els.fileRemove.addEventListener("click", clearPdf);

// --- estado ----------------------------------------------------------------

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = false;
}

function clearError() {
  els.error.hidden = true;
  els.error.textContent = "";
}

function setLoading(loading) {
  els.run.disabled = loading;
  els.run.textContent = loading ? "Analizando…" : "Adaptar mi CV";
}

// --- render ----------------------------------------------------------------

function renderTabs() {
  const tabs = document.querySelectorAll(".tab");
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => t.classList.toggle("active", t === tab));
      const showCv = tab.dataset.tab === "cv";
      els.cvOut.hidden = !showCv;
      els.changesOut.hidden = showCv;
    });
  });
}

function render(result) {
  lastResult = result;

  const score = Number(result.match_score) || 0;
  els.scoreValue.textContent = String(score);
  els.scoreBar.style.width = `${score}%`;

  els.missing.replaceChildren();
  if (result.missing_keywords.length === 0) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = "Sin faltantes: el CV cubre lo que pide la oferta";
    chip.style.background = "#ecfdf5";
    chip.style.borderColor = "#a7f3d0";
    chip.style.color = "#047857";
    els.missing.append(chip);
  } else {
    const label = document.createElement("span");
    label.className = "muted";
    label.textContent = "Falta en el CV:";
    els.missing.append(label);
    result.missing_keywords.forEach((keyword) => {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = keyword;
      els.missing.append(chip);
    });
  }

  // textContent, nunca innerHTML: la salida del modelo es texto no confiable.
  els.cvOut.textContent = result.cv_adapted;

  els.changesOut.replaceChildren();
  (result.changes || []).forEach((change) => {
    const li = document.createElement("li");
    li.textContent = change;
    els.changesOut.append(li);
  });

  els.tip.textContent = result.interview_tip || "—";
  const tipLength = (result.interview_tip || "").length;
  els.tipCount.textContent = `${tipLength}/${TIP_MAX}`;
  els.tipCount.style.color = tipLength > TIP_MAX ? "var(--err)" : "var(--muted)";

  const meta = result.meta || {};
  const cost = Number(meta.cost_usd || 0);
  els.cost.textContent = `costo de esta consulta: $${cost.toFixed(4).replace(".", ",")} · ${meta.input_tokens || 0} in / ${meta.output_tokens || 0} out`;

  els.result.hidden = false;
  els.result.scrollIntoView({ behavior: "smooth", block: "start" });

  // El costo recién publicado tarda ~1 minuto en aparecer en CloudWatch.
  loadStats();
}

// --- costos reales (CloudWatch) -------------------------------------------

function money(value, decimals) {
  const number = Number(value || 0);
  return `$${number.toFixed(decimals).replace(".", ",")}`;
}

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
        : `CloudWatch · ${stats.requests} consultas en ${stats.active_days} ${stats.active_days === 1 ? "día" : "días"} de actividad.`;
  } catch (err) {
    els.statsNote.textContent = "No se pudieron leer las métricas. Probá de nuevo en un minuto.";
    console.error(err);
  } finally {
    els.refreshStats.disabled = false;
  }
}

els.refreshStats.addEventListener("click", loadStats);

// --- consulta --------------------------------------------------------------

async function run() {
  const cv = els.cv.value.trim();
  const job = els.job.value.trim();

  clearError();

  if (!job) {
    showError("Pegá la oferta antes de continuar.");
    return;
  }
  if (!cv && !cvPdf) {
    showError("Pegá tu CV o subí un PDF antes de continuar.");
    return;
  }
  if (!API_URL) {
    showError("Falta config.js con la URL de la API. Corré terraform apply de nuevo.");
    return;
  }

  // Con PDF, el texto del textarea no viaja: el documento va en base64.
  const payload = cvPdf
    ? { cvPdf: cvPdf.base64, cvPdfName: cvPdf.name, job }
    : { cv, job };

  setLoading(true);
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
    setLoading(false);
  }
}

els.run.addEventListener("click", run);

// --- copiar / descargar ----------------------------------------------------

els.copy.addEventListener("click", async () => {
  if (!lastResult) return;
  try {
    await navigator.clipboard.writeText(lastResult.cv_adapted);
    els.copy.textContent = "Copiado";
    setTimeout(() => (els.copy.textContent = "Copiar"), 1500);
  } catch {
    showError("El navegador bloqueó el portapapeles. Usá el botón .txt.");
  }
});

els.download.addEventListener("click", () => {
  if (!lastResult) return;
  const blob = new Blob([lastResult.cv_adapted], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "cv-adaptado.txt";
  link.click();
  URL.revokeObjectURL(url);
});

renderTabs();
loadStats();

// Atajo: Ctrl/Cmd + Enter para ejecutar.
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    if (!els.run.disabled) run();
  }
});
