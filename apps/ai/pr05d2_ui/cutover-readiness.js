const section=document.querySelector("#cutover-readiness");
const labels={ocr:"OCR",reports:"Ekspor laporan",whatsapp:"WhatsApp",report_notices:"Notifikasi laporan",fcm:"FCM"};

async function renderReadiness() {
  const response=await fetch("/api/cutover-readiness",{cache:"no-store"});
  if (!response.ok) return;
  const {available,report}=await response.json();
  if (!available) return;
  section.querySelector("#cutover-status").textContent=`Pratinjau sintetis · ${report.status}`;
  const checked=new Date(report.checkedAt).toLocaleString("id-ID",{timeZone:"Asia/Jakarta"});
  section.querySelector("#cutover-detail").textContent=
    `Diperiksa ${checked} WIB · Indeks ${report.index??"belum diperiksa"} · Migrasi tertunda bisnis ${report.pending.business}, OCR ${report.pending.ocr}`;
  const rows=report.queues.map(queue=>{
    const row=document.createElement("tr");
    const label=document.createElement("th");
    label.scope="row";
    label.textContent=labels[queue.name];
    row.append(label);
    if (queue.state!=="PRESENT") {
      const unavailable=document.createElement("td");
      unavailable.colSpan=8;
      unavailable.textContent=queue.state==="ABSENT"?"Antrean belum tersedia":"Skema antrean tidak kompatibel";
      row.append(unavailable);
    } else {
      for (const key of ["queued","active","expired","legacyActive","legacyExpired","markedExpired","unknown","missingDeadline"]) {
        const cell=document.createElement("td");
        cell.textContent=queue[key];
        row.append(cell);
      }
    }
    return row;
  });
  section.querySelector("#cutover-queues").replaceChildren(...rows);
  section.hidden=false;
}

renderReadiness().catch(()=>{});
