const statuses = ["PASS", "FAIL", "BLOCKED", "NOT_RUN", "NOT_IMPLEMENTED"];
const filter = document.querySelector("#status");
const list = document.querySelector("#capability-list");
const message = document.querySelector("#result");
const executionPanel = document.querySelector("#execution-panel");
const executionList = document.querySelector("#execution-list");
const node = (tag, text, classes) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (classes) element.className = classes;
  return element;
};

for (const status of statuses) filter.add(new Option(status, status));
const info = [
  ["Provider", row => row.provider + " · " + row.provider_status],
  ["ID eksekusi", row => row.execution_id],
  ["Masukan", row => row.input],
  ["Keluaran", row => row.output],
  ["Bukti", row => row.evidence.join(", ")],
  ["Confidence", row => row.confidence === null ? null : row.confidence.toLocaleString("id-ID", { style: "percent" })],
  ["Validasi", row => row.validation],
  ["Durasi", row => row.duration_ms === null ? null : row.duration_ms.toLocaleString("id-ID") + " ms"],
  ["Galat", row => row.error],
  ["Tinjauan manusia", row => row.human_review],
];

const time = value => value ? new Date(value).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB" : null;
const executionInfo = [
  ["Provider", row => row.provider],
  ["Status tugas", row => row.lifecycle_status],
  ["ID tugas", row => row.task_id],
  ["ID eksekusi", row => row.execution_id],
  ["ID korelasi", row => row.correlation_id],
  ["Mulai", row => time(row.started_at)],
  ["Selesai", row => time(row.completed_at)],
  ["Percobaan ulang", row => row.retry_count],
  ...info.filter(([label]) => !["Provider", "ID eksekusi", "Confidence"].includes(label)),
];
const matching = rows => filter.value ? rows.filter(row => row.status === filter.value) : rows;

function renderCards(target, visible, title, fields, heading) {
  target.replaceChildren();
  for (const row of visible) {
    const card = node("article", undefined, "card");
    const head = node("div", undefined, "card-head");
    const style = row.status === "PASS" ? "tag" : row.status === "FAIL" || row.status === "BLOCKED" ? "tag warn" : "tag neutral";
    head.append(node(heading, row[title]), node("span", row.status, style));
    const details = node("dl", undefined, "grid-2");
    for (const [label, value] of fields) {
      const group = node("div");
      const detail = value(row);
      group.append(node("dt", label, "section-label"), node("dd",
        detail === null || detail === undefined || detail === "" ? "Tidak tersedia" : String(detail), "caption"));
      details.append(group);
    }
    card.append(head, details);
    target.append(card);
  }
}

try {
  const response = await fetch("/api/ai-capabilities", { cache: "no-store" });
  if (!response.ok) throw new Error("CAPABILITY_MATRIX_UNAVAILABLE");
  const { capabilities, executions = [] } = await response.json();
  const render = () => {
    const visible = matching(capabilities);
    const visibleExecutions = matching(executions);
    message.textContent = visible.length + " dari " + capabilities.length + " kapabilitas" +
      (executions.length ? " · " + visibleExecutions.length + " dari " + executions.length + " eksekusi" : "");
    executionPanel.hidden = visibleExecutions.length === 0;
    renderCards(executionList, visibleExecutions, "agent", executionInfo, "h3");
    renderCards(list, visible, "name", info, "h2");
  };
  filter.addEventListener("change", render);
  render();
} catch {
  message.textContent = "NOT_RUN · Hasil validasi AI belum tersedia.";
  filter.disabled = true;
}
