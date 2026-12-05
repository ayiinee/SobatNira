import { viewport, sourcePoint, normalizedBox } from "./geometry.js";

const screen = document.querySelector("#screen"), notice = document.querySelector("#notice");
const phaseNames = {pass1:"Pass 1",pass2:"Pass 2",compare:"Perlu finalisasi",final:"Selesai"};
const labels = {production_date:"Tanggal produksi",shift:"Shift",header_information:"Header",
  cane_label:"Label kloter",sticky_boundary:"Batas sticky note",sticky_color:"Warna sticky note",sticky_position:"Posisi sticky note",
  row_boundary:"Batas baris",pan_number:"Nomor wajan",brix:"Brix",isi_kg:"Isi (kg)",gamping:"Gamping",
  jam_turun:"Jam turun",grade:"Grade",hasil_kg:"HASIL (kg)",arrival_date:"Tanggal penerimaan",
  supplier_name:"Pengirim",vehicle_number:"Nomor kendaraan",cane_type:"Jenis tebu",net_weight_kg:"Berat bersih (kg)"};
const numbers = new Set(["brix","isi_kg","hasil_kg","net_weight_kg"]);
const geometry = new Set(["sticky_boundary","row_boundary"]);
const states = ["UNVERIFIED","VERIFIED","AMBIGUOUS","ABSENT"];
const names = {overview:"Ringkasan",queue:"Antrean dokumen",work:"Ruang anotasi",ocr:"Perbandingan OCR",audit:"Riwayat audit"};
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const titleFor = row => labels[row.field] || row.field;
const labelFor = row => [row.block_id,row.row_id].filter(Boolean).join(" / ") || "Header";
const percent = value => value == null ? "NOT EVALUABLE" : new Intl.NumberFormat("id-ID",{style:"percent",maximumFractionDigits:1}).format(value);
const base = image => "/api/images/" + encodeURIComponent(image);
let token, queue, current, currentPhase, navigation = 0, dispose = null, timer;

async function api(url, body) {
  const params = body === undefined ? {} : {method:"POST",headers:{"Content-Type":"application/json","X-Lab-Token":token},body:JSON.stringify(body)};
  const res = await fetch(url,params);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Operasi tidak tersedia.");
  return data;
}
function report(message) {
  notice.textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => notice.textContent = "",6000);
}
function guard(fn) { return async event => { try { await fn(event); } catch(error) { report(error.message); } }; }
function head(title, subtitle, action = "") {
  return '<div class="page-head"><div><h1>' + esc(title) + '</h1><p class="sub">' + esc(subtitle) + '</p></div>' + action + '</div>';
}
function badge(text, kind = "") { return '<span class="tag ' + kind + '">' + esc(text) + '</span>'; }
function button(text, attrs = "", variant = "") { return '<button class="button ' + variant + '" type="button" ' + attrs + '>' + esc(text) + '</button>'; }
function card(title, body, desc = "") {
  return '<section class="card"><div class="card-head"><div><h2>' + esc(title) + '</h2>' +
    (desc ? '<p class="sub">' + esc(desc) + '</p>' : '') + '</div></div>' + body + '</section>';
}
function table(headers, rows) {
  return '<div class="table-wrap"><table><thead><tr>' + headers.map(label=>'<th scope="col">'+esc(label)+'</th>').join('') +
    '</tr></thead><tbody>' + rows.map(cells=>'<tr>'+cells.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('') + '</tbody></table></div>';
}
function metricsTile(label,value,detail) {
  return '<div class="metric"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong><small>'+esc(detail)+'</small></div>';
}
function context() {
  document.querySelector('[data-route="work"]').disabled = !current;
  for (const route of ["ocr","audit"]) document.querySelector('[data-route="'+route+'"]').disabled = !["compare","final"].includes(currentPhase);
}
function identify(meta) {
  return badge(meta.provenance,meta.provenance==="SYNTHETIC"?"warn":"neutral") + " " + badge(phaseNames[meta.phase] || "", "neutral");
}
function overview(model) {
  const items = model.items, work = items.filter(row=>!row.supporting);
  const pass1 = work.filter(row=>row.phase!=="pass1").length;
  const pass2 = work.filter(row=>["compare","final"].includes(row.phase)).length;
  const waiting = work.filter(row=>row.phase==="compare").length;
  const revisions = items.filter(row=>row.revision_order>1).length;
  screen.innerHTML = head("Ringkasan riset","Pantau dua pass anotasi, bukti sumber, dan evaluasi OCR.",button("Buka antrean","id='jump'","primary")) +
    '<section class="banner"><div><h2>Validasi nota produksi</h2><p>Satu reviewer · dua pembacaan terpisah</p></div>' +
    badge(model.field_status) + '</section><div class="metrics">' +
    metricsTile("Dokumen",model.documents,items.length+" foto · "+revisions+" foto revisi") +
    metricsTile("Pass 1",pass1+" / "+work.length,"Review pertama terkunci") +
    metricsTile("Pass 2",pass2+" / "+work.length,"Review ulang terkunci") +
    metricsTile("Perbedaan terbuka",work.reduce((total,row)=>total+row.unresolved_discrepancies,0),waiting+" foto menunggu keputusan") + '</div><div class="grid-2">' +
    card("Aktivitas dokumen",items.length ? table(["Dokumen / foto","Revisi","Tahap"],items.slice(0,7).map(row=>[
      '<button class="button small" data-image="'+esc(row.image_id)+'">'+esc(row.physical_document_id)+'</button><div class="mono">'+esc(row.image_id)+'</div>',
      esc(row.revision_id),identify(row)])) : '<p class="empty">Belum ada foto untuk ditinjau.</p>') +
    card("Evaluasi OCR",'<div id="overview-accuracy" class="empty"><strong>NOT EVALUABLE</strong><br>Menunggu referensi final dan capture OCR.</div>'+
      '<p class="mini-guidance">Hasil dipisahkan berdasarkan asal dataset. Holdout tetap terkunci.</p>') + '</div>';
  screen.querySelector("#jump").onclick = () => navigate("queue");
  bindImages();
  for (const item of work.filter(row=>row.phase==="final")) {
    loadOverviewMetrics(item);
  }
}
async function loadOverviewMetrics(item) {
  try {
    const result = await api(base(item.image_id)+"/ocr");
    if (result.metrics?.raw?.exact?.reference && document.querySelector("#overview-accuracy")) {
      const box = document.querySelector("#overview-accuracy");
      if (!box.querySelector("table")) box.innerHTML = '<div class="table-wrap"><table><thead><tr><th>Asal / foto</th><th>HASIL / Grade</th></tr></thead><tbody></tbody></table></div>';
      const m = result.metrics.fields;
      const row = box.querySelector("tbody").insertRow();
      row.insertCell().textContent = item.provenance+" · "+item.image_id;
      row.insertCell().textContent = Object.entries({HASIL:m.hasil_kg,Grade:m.grade}).map(([name,stat])=>
        name+" "+percent(stat.accuracy)+" (n="+stat.reference+")").join(" · ");
    }
  } catch { /* Availability remains unscored if a private capture is absent or fails validation. */ }
}
function bindImages() {
  screen.querySelectorAll("[data-image]").forEach(node=>node.onclick=()=>{
    current = node.dataset.image; navigate("work");
  });
}
function queuePage(model) {
  screen.innerHTML = head("Antrean dokumen","Cari berdasarkan ID dokumen, foto, atau revisi.",
    '<a class="link-button" href="/api/export/manifest">Ekspor manifest</a>')+
    card("Foto penelitian",'<div class="filter"><label>Pencarian <input class="search" id="search" type="search" placeholder="Cari dokumen atau revisi"></label>'+
      '<label>Tahap <select id="phase-filter"><option value="">Semua tahap</option>'+
      Object.entries(phaseNames).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
      '<label>Asal dataset <select id="scope-filter"><option value="">Semua asal</option>'+
      [...new Set(model.items.map(item=>item.provenance))].map(x=>'<option>'+esc(x)+'</option>').join('')+'</select></label></div><div id="queue-list"></div>');
  const render = () => {
    const query = screen.querySelector("#search").value.trim().toLowerCase();
    const phase = screen.querySelector("#phase-filter").value, scope = screen.querySelector("#scope-filter").value;
    const items = model.items.filter(row=>(!phase || phase===row.phase) && (!scope || scope===row.provenance) &&
      [row.image_id,row.physical_document_id,row.revision_id].join(" ").toLowerCase().includes(query));
    screen.querySelector("#queue-list").innerHTML = items.length ? table(["Dokumen / foto","Tipe & revisi","SHA-256","Kondisi foto","Status"],items.map(row=>[
      '<button class="button small" data-image="'+esc(row.image_id)+'">'+esc(row.physical_document_id)+'</button><div class="mono">'+esc(row.image_id)+'</div>',
      esc(row.document_type)+'<div class="muted">'+esc(row.revision_id)+(row.parent_revision_id?' ← '+esc(row.parent_revision_id):'')+'</div>',
      '<span class="mono" title="'+esc(row.sha256)+'">'+esc(row.sha256.slice(0,14))+'…</span>',
      esc([row.capture_condition.lighting,row.capture_condition.perspective].filter(Boolean).join(" · ") || "Belum dinilai")+
      '<div class="muted">'+esc(row.quality_status)+'</div>',
      identify(row)])) : '<p class="empty">Tidak ada foto yang cocok.</p>';
    bindImages();
  };
  for (const id of ["search","phase-filter","scope-filter"]) screen.querySelector("#"+id).oninput = render;
  render();
}
function viewerMarkup(meta, editable = false) {
  return '<section class="card viewer"><div class="card-head"><div><h2>Foto sumber</h2><div class="muted">'+esc(meta.image_id) +
    '</div></div>'+badge("RGB asli","neutral")+'</div><div class="toolbar">'+button("Perkecil","id='minus'","small")+
    button("Perbesar","id='plus'","small")+button("Putar 90°","id='turn'","small")+button("Setel ulang","id='reset-view'","small")+
    (editable ? button("Gambar kotak","id='draw-mode'","small") : "") +
    '</div><div class="canvas-wrap"><canvas id="photo" tabindex="0" aria-label="Foto sumber dan kotak evidence"></canvas></div>'+
    '<p class="caption"><strong>SHA-256</strong> <span class="mono">'+esc(meta.sha256)+'</span></p></section>';
}
function setupViewer(meta, onBox) {
  const canvas = screen.querySelector("#photo"), ctx = canvas.getContext("2d");
  const img = new Image(), [iw,ih] = meta.image_dimensions;
  let rotation=0, zoom=1, x=0, y=0, matrix, active, ghost, draw=false, mode=false, loaded=false;
  let boxes=[];
  const paint = () => {
    const b = canvas.getBoundingClientRect(), scale = devicePixelRatio || 1;
    if (!b.width || !b.height) return;
    canvas.width=Math.round(b.width*scale);canvas.height=Math.round(b.height*scale);
    matrix=viewport(b.width,b.height,iw,ih,rotation,zoom,x,y);
    const {a,b:bb,c,d,e,f}=matrix;
    ctx.setTransform(a*scale,bb*scale,c*scale,d*scale,e*scale,f*scale);
    if (loaded) ctx.drawImage(img,0,0,iw,ih);
    for (const [box,color] of [...boxes,...(ghost?[[ghost,"#c5821e"]]:[])]) {
      if (!box) continue;
      ctx.strokeStyle=color;ctx.lineWidth=2/Math.hypot(a,bb);
      ctx.strokeRect(box[0]*iw,box[1]*ih,box[2]*iw,box[3]*ih);
    }
  };
  const resize = new ResizeObserver(paint);resize.observe(canvas);
  img.onload = () => { loaded=true;paint(); };
  img.onerror = () => report("Foto tidak dapat dibuka. Periksa hash dan storage sumber.");
  img.src=base(meta.image_id)+"/source";
  function local(event) { const bounds=canvas.getBoundingClientRect();return [event.clientX-bounds.left,event.clientY-bounds.top]; }
  canvas.onpointerdown = event => {
    if (!loaded || !matrix) return;
    const p=local(event);draw=mode&&!!onBox;
    active={p,x,y,source:sourcePoint(matrix,...p,iw,ih)};canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = event => {
    if (!active) return;
    const p=local(event);
    if (draw) ghost=normalizedBox(active.source,sourcePoint(matrix,...p,iw,ih));
    else { x=active.x+p[0]-active.p[0];y=active.y+p[1]-active.p[1]; }
    paint();
  };
  canvas.onpointerup = () => {
    if (draw && ghost && ghost[2]>=.001 && ghost[3]>=.001) onBox(ghost);
    active=null;ghost=null;paint();
  };
  canvas.onpointercancel=()=>{active=null;ghost=null;paint();};
  screen.querySelector("#minus").onclick=()=>{zoom=Math.max(.4,zoom/1.25);paint();};
  screen.querySelector("#plus").onclick=()=>{zoom=Math.min(8,zoom*1.25);paint();};
  screen.querySelector("#turn").onclick=()=>{rotation=(rotation+90)%360;paint();};
  screen.querySelector("#reset-view").onclick=()=>{rotation=0;zoom=1;x=0;y=0;paint();};
  if (onBox) screen.querySelector("#draw-mode").onclick=()=>{
    mode=!mode;canvas.classList.toggle("draw",mode);
    screen.querySelector("#draw-mode").textContent=mode?"Geser foto":"Gambar kotak";
  };
  dispose=()=>resize.disconnect();
  return value=>{boxes=value;paint();};
}
function revisionLine(meta) {
  return meta.document_type+" · "+meta.physical_document_id+" · "+meta.revision_id;
}
function annotationsPage(state) {
  const rows=state.annotations, meta=state.meta;
  screen.innerHTML = head("Ruang anotasi",revisionLine(meta),badge(meta.provenance,"warn"))+
    '<div class="work-grid">'+viewerMarkup(meta,rows.length>0)+
    card(phaseNames[state.phase], rows.length ? '<div class="actions">'+badge("OCR disembunyikan","neutral")+
    (state.phase==="pass2"?badge("Jawaban Pass 1 disembunyikan","neutral"):"")+
    '</div><div id="revision-list" class="mini-guidance"></div><div class="fields" aria-label="Daftar field" id="fields"></div>'+
    '<div id="form"></div><div class="actions">'+button("Simpan draf","id='save'")+
    button("Kunci "+phaseNames[state.phase],"id='submit'","primary")+'</div>'+
    '<p class="mini-guidance">Gambar batas baris sebelum memverifikasi Grade dan HASIL.</p>' : '<p class="empty">Foto ini hanya dokumen pendukung.</p>')+'</div>';
  let index=0,seq=state.seq;
  const boxes = setupViewer(meta,box => {
    rows[index].source_bbox=box;
    screen.querySelector("#box-value").textContent=box.join(", ");
    overlay();
  });
  if (!rows.length) return;
  const links=queue.items.filter(item=>item.physical_document_id===meta.physical_document_id);
  screen.querySelector("#revision-list").innerHTML = 'Revisi '+links.map(item=>item.image_id===meta.image_id ?
    '<strong>'+esc(item.revision_id)+'</strong>' : '<button class="button small" data-image="'+esc(item.image_id)+'">'+esc(item.revision_id)+'</button>').join(" · ");
  bindImages();
  const overlay = () => boxes(rows.filter((row,i)=>row.source_bbox&&(i===index || row.field==="row_boundary")).map(row=>[
    row.source_bbox,row===rows[index]?"#ad5a0c":"#276649"]));
  function drawFields() {
    screen.querySelector("#fields").innerHTML = rows.map((row,i)=>'<button type="button" class="field" aria-pressed="'+(i===index)+
      '" data-field="'+i+'"><span><strong>'+esc(titleFor(row))+'</strong> <small>'+esc(labelFor(row))+'</small></span><small>'+esc(row.status)+'</small></button>').join("");
    screen.querySelectorAll("[data-field]").forEach(el=>el.onclick=()=>{index=Number(el.dataset.field);drawFields();form();});
  }
  function form() {
    const row=rows[index], isGeometry=geometry.has(row.field);
    screen.querySelector("#form").innerHTML='<p class="section-label">'+esc(labelFor(row))+'</p><h3>'+esc(titleFor(row))+
      '</h3><div class="control-grid">'+(isGeometry?"":'<label>Transkripsi mentah <input id="raw-value" maxlength="2000" value="'+
      esc(row.raw_transcription)+'"></label><label>Nilai normalisasi <input id="normal-value" '+(numbers.has(row.field)?'inputmode="decimal" ':"")+
      'maxlength="2000" value="'+esc(row.normalized_value)+'"></label>')+
      '<label>Status <select id="field-status">'+states.map(v=>'<option '+(row.status===v?'selected':'')+'>'+v+'</option>').join("")+
      '</select></label><div class="selection-box"><div class="section-label">Kotak sumber</div><span class="mono" id="box-value">'+
      esc(row.source_bbox?.join(", ") || "Belum ditandai")+'</span></div></div>';
    if (!isGeometry) {
      screen.querySelector("#raw-value").oninput=e=>row.raw_transcription=e.target.value||null;
      screen.querySelector("#normal-value").oninput=e=>row.normalized_value=e.target.value||null;
    }
    screen.querySelector("#field-status").onchange=e=>{row.status=e.target.value;drawFields();};
    overlay();
  }
  function forSave(row) {
    let normalized = row.status==="VERIFIED" ? row.normalized_value : null;
    if (normalized!=null && numbers.has(row.field)) {
      const text=String(normalized).replace(",",".");
      if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) throw new Error(titleFor(row)+" memerlukan angka valid.");
      normalized=Number(text);
    }
    return {raw_transcription:geometry.has(row.field)?null:row.raw_transcription,normalized_value:normalized,
      source_bbox:row.source_bbox,status:row.status};
  }
  const update = action => guard(async () => {
    const outcome=await api(base(meta.image_id)+"/pass/"+state.phase.slice(-1)+"/"+action,{seq,annotations:rows.map(forSave)});
    seq=outcome.seq;
    if (action==="submit") { report("Pass terkunci.");await navigate("work"); }
    else report("Draf tersimpan.");
  });
  screen.querySelector("#save").onclick=update("draft");
  screen.querySelector("#submit").onclick=update("submit");
  drawFields();form();
}
function comparePage(state) {
  const meta=state.meta, all=state.comparison, conflicts=all.filter(item=>item.differences.length);
  const final=state.final;
  const exports = final ? '<div class="actions">'+[["annotations","JSON anotasi"],["fields","CSV field"],["accuracy","Laporan akurasi"],["sha256","SHA-256"]]
    .map(([kind,label])=>'<a class="link-button" href="'+base(meta.image_id)+'/export/'+kind+'">'+label+'</a>').join("")+'</div>' : "";
  const display = row => esc([row.status,row.raw_transcription,row.source_bbox?.join(", ")].filter(Boolean).join(" · "));
  screen.innerHTML=head(final?"Referensi final":"Keputusan akhir",revisionLine(meta),button("Lihat perbandingan OCR","id='open-ocr'","primary"))+
    '<div class="work-grid">'+viewerMarkup(meta)+card("Dua pass terkunci",
      '<div class="actions">'+badge("SINGLE_REVIEWER_REPEAT_PASS","neutral")+badge(conflicts.length+" perbedaan","warn")+
      '</div><p class="mini-guidance">'+all.filter(x=>x.missing.length).length+' slot memiliki bacaan yang belum tersedia di satu atau kedua pass.</p>'+
      '<div class="list-stack">'+(conflicts.length?conflicts.map(item=>'<div class="decision" data-conflict="'+item.index+'"><h3>'+
        esc(titleFor(item.pass1))+' · '+esc(labelFor(item.pass1))+'</h3><p><strong>Pass 1</strong> '+display(item.pass1)+'</p><p><strong>Pass 2</strong> '+display(item.pass2)+
        '</p><p class="muted">'+esc(item.differences.join(", "))+(item.row_pair_discrepancy?' · periksa asosiasi pasangan baris':'')+
        '</p>'+button("Lihat kedua kotak","data-show='"+item.index+"'","small")+
        (final?'<p>'+esc(final.decisions.find(d=>d.index===item.index)?.reason)+'</p>':
          '<div class="control-grid"><label>Pilih keputusan<select data-choice><option value="">Pilih…</option>'+
          '<option value="pass1">Pass 1</option><option value="pass2">Pass 2</option><option value="ambiguous">Tetap ambigu</option></select></label>'+
          '<label>Alasan <input data-reason maxlength="1000"></label></div>')+'</div>').join(""):'<p class="empty">Tidak ada perbedaan antar-pass.</p>')+'</div>'+
      (final?exports:button("Tetapkan referensi","id='mark-final'","primary")))+
    '</div>'+card("Sel yang sama",table(["Field","Lokasi","Status Pass 1","Status Pass 2"],all.filter(item=>!item.differences.length).map(item=>
      [esc(titleFor(item.pass1)),esc(labelFor(item.pass1)),esc(item.pass1.status),esc(item.pass2.status)])));
  const overlay=setupViewer(meta);
  if(final) overlay(final.annotations.filter(r=>r.source_bbox).map(r=>[r.source_bbox,"#276649"]));
  screen.querySelector("#open-ocr").onclick=()=>navigate("ocr");
  screen.querySelectorAll("[data-show]").forEach(el=>el.onclick=()=>{
    const item=all[Number(el.dataset.show)];overlay([[item.pass1.source_bbox,"#267747"],[item.pass2.source_bbox,"#af6415"]]);
  });
  if(!final) screen.querySelector("#mark-final").onclick=guard(async()=>{
    const decisions={};
    for(const box of screen.querySelectorAll("[data-conflict]")) decisions[box.dataset.conflict]={
      choice:box.querySelector("[data-choice]").value,reason:box.querySelector("[data-reason]").value};
    await api(base(meta.image_id)+"/final",{seq:state.seq,decisions});
    report("Referensi final tersimpan.");await navigate("work");
  });
}
function statCells(item) {
  if (!item || item.status==="NOT_EVALUABLE") return ["NOT EVALUABLE",esc(item?.reference ?? 0),"—","—"];
  return [percent(item.f1),esc(item.reference),percent(item.precision),percent(item.recall)].map(esc);
}
function ocrPage(state,result) {
  const meta=state.meta,m=result.metrics;
  const raw=result.raw||[], structure=result.structured;
  const available=result.status==="AVAILABLE";
  screen.innerHTML=head("Perbandingan OCR",revisionLine(meta),'<div class="actions">'+badge(meta.provenance,"warn")+
    button("Siapkan varian","id='prepare-variants'","small")+'</div>')+
    '<div class="work-grid">'+viewerMarkup(meta)+card("Bukti pembacaan",
      !available?'<p class="empty">NOT EVALUABLE · Capture OCR belum tersedia.</p>':
      '<div class="actions">'+badge(result.reference_status,"neutral")+
      '<label>Varian OCR <select id="variant-select">'+result.variants.map(v=>'<option'+(v===result.method?' selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>'+
      button("Kotak raw OCR","id='overlay-raw'","small")+button("Bukti terstruktur","id='overlay-structured'","small")+'</div>'+
      '<p class="mini-guidance">Kotak kuning untuk OCR. Kotak hijau untuk referensi manusia final.</p>'+
      '<p class="empty">'+(m?"Referensi final tersedia. Metrik mengukur sel berreferensi.":"Tetapkan referensi final untuk menghitung akurasi.")+'</p>'+
      '<details><summary>Token OCR mentah ('+raw.length+')</summary>'+
      table(["Token","Confidence","Kotak sumber"],raw.map(t=>[esc(t.text),esc(t.confidence),esc(t.bbox.join(", "))]))+'</details>'+
      '<details><summary>Output terstruktur ('+structure.rows.length+' baris)</summary>'+
      table(["Baris","Grade","HASIL","Blok"],structure.rows.map(row=>[
        esc(row.row_reference),esc(row.fields.grade?.normalized_value),esc(row.fields.hasil_kg?.normalized_value),
        esc(structure.blocks[row.block_index]?.block_reference)]))+'</details>'+
      '<details><summary>Sticky-note ('+structure.stickies.length+')</summary>'+
      table(["Warna","Kotak sumber"],structure.stickies.map(sticky=>[esc(sticky.color),esc(sticky.source_bbox?.join(", "))]))+'</details>')+'</div>'+
    (m? '<div class="metrics">'+metricsTile("Raw exact match",percent(m.raw.exact.accuracy),"n="+m.raw.exact.reference+" sel")+
      metricsTile("CER",percent(m.raw.cer),"n="+m.raw.characters+" karakter")+
      metricsTile("WER",percent(m.raw.wer),"n="+m.raw.words+" kata")+
      metricsTile("Grade–HASIL",percent(m.grade_hasil_pairing.accuracy),"n="+m.grade_hasil_pairing.reference+" pasangan")+'</div>'+
      card("Akurasi terstruktur per field",table(["Field","Exact","n","Precision","Recall","F1","False acceptance","Abstention"],Object.entries(m.fields).map(([key,value])=>
        [esc(labels[key]||key),esc(percent(value.accuracy)),esc(value.reference),esc(percent(value.precision)),esc(percent(value.recall)),
         esc(percent(value.f1)),esc(percent(value.false_acceptance))+" (n="+esc(value.reads??0)+")",esc(percent(value.abstention))+" (n="+esc(value.reference)+")"])),
        m.not_evaluable_fields+" slot belum menjadi referensi.")+
      card("Geometri dan asosiasi",table(["Metrik","F1","n","Precision","Recall"],[
        ["Baris",m.row_detection],["Blok",m.block_detection],["Sticky note",m.sticky_note_detection],["Region warna",m.color_region_detection]].map(([key,v])=>
        [key,...statCells(v)]))+'<p class="mini-guidance">Asosiasi baris ke blok '+esc(percent(m.row_to_block_association.accuracy))+
        ' (n='+esc(m.row_to_block_association.reference??0)+') · Klasifikasi warna '+esc(percent(m.color_classification.accuracy))+
        ' (n='+esc(m.color_classification.reference??0)+')</p>')+
      card("Kecocokan evidence per sel",table(["Field / baris","Referensi","Raw OCR","Raw tepat","Evidence cocok","Ekstraksi tepat"],m.cells.map(cell=>[
        esc((labels[cell.field]||cell.field)+" · "+(cell.row_id||"Header")),
        esc(state.final.annotations.find(row=>row.field===cell.field && row.row_id===cell.row_id)?.raw_transcription || "—"),
        esc(cell.raw || "—"),cell.raw_exact?"Ya":"Tidak",cell.aligned_read?"Ya":"Tidak",cell.structured_exact?"Ya":"Tidak"])))
     : card("Evaluasi akurasi",'<p class="empty">NOT EVALUABLE · n=0 referensi yang dapat dinilai.</p>'))+
     '<div id="variant-output"></div>';
  const overlay=setupViewer(meta);
  const human=(state.final?.annotations||[]).filter(x=>x.source_bbox).map(x=>[x.source_bbox,"#287249"]);
  overlay(human);
  const prepare=screen.querySelector("#prepare-variants");
  prepare.onclick=guard(async()=>{
    prepare.disabled=true;
    try{
      const data=await api(base(meta.image_id)+"/variants",{workers:2});
      const target=screen.querySelector("#variant-output");
      if(target)target.innerHTML=card("Varian preprocessing",table(["Resep","Status","SHA-256 varian","Matriks invers"],data.variants.map(row=>[
        esc(row.method),esc(row.transform_status),'<span class="mono">'+esc(row.derived_sha256)+'</span>',
        '<span class="mono">'+esc(JSON.stringify(row.derived_to_source))+'</span>'])));
      report("Varian privat tersimpan. Foto sumber terverifikasi.");
    }finally{prepare.disabled=false;}
  });
  if (available) {
    screen.querySelector("#variant-select").onchange=e=>navigate("ocr",e.target.value);
    screen.querySelector("#overlay-raw").onclick=()=>overlay([...human,...raw.map(t=>[t.bbox,"#a56913"])]);
    screen.querySelector("#overlay-structured").onclick=()=>overlay([...human,...[...Object.values(structure.header),...structure.rows.flatMap(row=>Object.values(row.fields))]
      .flatMap(field=>(field.evidence||[]).map(e=>[e.bbox,"#a56913"]))]);
  }
}
function auditPage(data) {
  screen.innerHTML=head("Riwayat audit",data.physical_document_id+" · "+data.image_id+" · "+data.revision_id,badge(data.dataset_version,"neutral"))+
    card("Jejak append-only",data.events.map((entry,i)=>'<details class="history-item"><summary><strong>'+esc(entry.kind)+
      '</strong> · '+esc(entry.pass ? "Pass "+entry.pass : "Referensi final")+' · '+esc(entry.at)+'</summary><p>Reviewer '+esc(data.reviewer)+
      ' · SHA-256 <span class="mono">'+esc(data.sha256)+'</span></p><pre>'+esc(JSON.stringify({previous:data.events[i-1]?.annotations||null,updated:entry.annotations,
        decisions:entry.decisions},null,2))+'</pre></details>').join(""));
}
async function navigate(route, method="rgb") {
  const id=++navigation;
  if(dispose){dispose();dispose=null;}
  for (const node of document.querySelectorAll("[data-route]")) {
    node.classList.toggle("current",node.dataset.route===route);
    if(node.dataset.route===route) node.setAttribute("aria-current","page"); else node.removeAttribute("aria-current");
  }
  document.querySelector("#crumb").textContent=names[route];
  screen.innerHTML='<p class="loading">Memuat…</p>';
  try {
    if (route==="overview" || route==="queue") {
      const model=await api("/api/queue");
      if(id!==navigation)return;
      queue=model;(route==="overview"?overview:queuePage)(model);
    } else if(current) {
      const state=await api(base(current)+"/work");
      if(id!==navigation)return;
      currentPhase=state.phase;
      if(route==="work"){
        if(["pass1","pass2"].includes(state.phase)) annotationsPage(state); else comparePage(state);
      } else if(route==="ocr") {
        const value=await api(base(current)+"/ocr?method="+encodeURIComponent(method));
        if(id===navigation)ocrPage(state,value);
      } else {
        const value=await api(base(current)+"/audit");
        if(id===navigation)auditPage(value);
      }
    }
    context();
  } catch(error) {
    if(id===navigation){screen.innerHTML=head(names[route],"Data tidak dapat dimuat.")+'<p class="empty">'+esc(error.message)+'</p>';report(error.message);}
  }
}
for(const node of document.querySelectorAll("[data-route]")) node.onclick=()=>navigate(node.dataset.route);
try {
  const session=await api("/api/session");token=session.token;
  document.querySelector("#reviewer").textContent=session.reviewer;
  await navigate("overview");
} catch(error){screen.textContent="Workspace tidak tersedia.";report(error.message);}
