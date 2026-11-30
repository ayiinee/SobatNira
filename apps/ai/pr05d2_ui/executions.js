const root = document.querySelector("#owner-executions");
const field = id => document.querySelector("#execution-" + id);
const endpoint = "/api/ai-executions";
const lifecycle = ["QUEUED","RUNNING","RETRYING","PENDING_REVIEW","SUCCEEDED","FAILED","CANCELLED","UNKNOWN_DELIVERY"];
const summaries = { total:"Total", success:"Berhasil", failed:"Gagal", pending:"Tertunda", cancelled:"Dibatalkan" };
const make = (tag,text,style) => {
  const el = document.createElement(tag);
  if(text !== undefined) el.textContent=String(text);
  if(style) el.className=style;
  return el;
};
let token, cursor, eventCursor, selected, query, generation=0, timelineGeneration=0;
const time = value => value ? new Intl.DateTimeFormat("id-ID", {
  timeZone:"Asia/Jakarta",dateStyle:"medium",timeStyle:"medium",
}).format(new Date(value))+" WIB" : "—";

const statusText = status => ({
  401:"Sesi owner diperlukan atau sudah kedaluwarsa.",
  403:"Sesi tidak memiliki akses owner pada pabrik ini.",
  404:"Catatan eksekusi tidak tersedia.",
  400:"Periksa tanggal dan filter.",
})[status] ?? "Riwayat belum dapat dimuat.";

async function read(path,params) {
  const response=await fetch(path+"?"+params,{cache:"no-store",headers:{Authorization:"Bearer "+token}});
  if(!response.ok) throw new Error(statusText(response.status));
  return response.json();
}

function describe(row) {
  const details=make("dl",undefined,"grid-2");
  const entries=[
    ["Agen",row.agent_name],["Provider",row.provider],["Status",row.lifecycle_status],
    ["Percobaan",row.attempt_number],["Mulai",time(row.started_at)],["Selesai",time(row.completed_at)],
    ["Waktu peristiwa",time(row.event_at)],["Durasi",row.duration_ms==null?"—":row.duration_ms+" ms"],
    ["ID tugas",row.task_id],["ID korelasi",row.correlation_id],["Galat",row.error_code],
    ["Validasi",row.validation_status],["Tinjauan manusia",row.human_review_status],
    ["Masukan",row.input_summary],["Keluaran",row.output_summary],
    ["Bukti",row.evidence_references.map(ref=>ref.source_system+" · "+ref.source_record_id).join(", ")],
  ];
  for(const [label,value] of entries) {
    const group=make("div");
    group.append(make("dt",label,"section-label"),make("dd",value??"—","caption"));
    details.append(group);
  }
  return details;
}

function options(name,values) {
  const select=field("filters").querySelector(`select[name=${name}]`);
  const previous=select.value;
  select.replaceChildren(new Option("Semua",""),...values.map(value=>new Option(value,value)));
  select.value=values.includes(previous)?previous:"";
}

function renderSummary(data) {
  field("counts").replaceChildren(...Object.entries(summaries).map(([key,label])=>{
    const item=make("div",undefined,"metric");
    item.append(make("span",label),make("strong",data.counts[key]));
    return item;
  }));
  field("groups").replaceChildren(...[["Agen",data.agents],["Provider",data.providers]].map(([name,group])=>{
    const list=make("div");
    list.append(make("strong",name));
    for(const [label,states] of Object.entries(group)) {
      const description=Object.entries(states).map(([state,count])=>state+" "+count).join(" · ");
      list.append(make("p",label+" — "+(description||"Tidak ada eksekusi pada filter ini")));
    }
    return list;
  }));
  if (data.ingest?.retrying || data.ingest?.dead_letter) {
    field("groups").append(make("p",`Pencatatan tertunda: ${data.ingest.retrying} · Perlu pemulihan: ${data.ingest.dead_letter}`));
  }
  options("agent",Object.keys(data.agents));
  options("provider",Object.keys(data.providers));
  options("capability",data.capabilities);
}

async function load(more=false) {
  if(!token) return;
  const revision=++generation;
  field("message").textContent="Memuat riwayat…";
  if(!more) {
    cursor=null;
    timelineGeneration++;
    field("timeline").hidden=true;
    query=new URLSearchParams();
    for(const input of field("filters").querySelectorAll("input,select")) {
      if(input.value) query.set(input.name,input.type==="date"?input.value+"T00:00:00+07:00":input.value);
    }
  }
  const parameters=new URLSearchParams(query);
  if(cursor) parameters.set("cursor",cursor);
  try {
    const data=await read(endpoint,parameters);
    if(revision!==generation) return;
    if(!more) {
      renderSummary(data);
      field("rows").replaceChildren();
    }
    for(const row of data.items) {
      const card=make("article",undefined,"card");
      const link=make("button","Lihat linimasa", "table-link");
      link.type="button";
      link.addEventListener("click",()=>{selected=row.execution_id;showTimeline();});
      card.append(make("h3",row.capability+" · "+row.lifecycle_status),describe(row),link);
      field("rows").append(card);
    }
    cursor=data.next_cursor;
    field("next").hidden=!cursor;
    field("data").hidden=false;
    field("message").textContent=data.counts.total+" eksekusi dalam filter";
  } catch(error) {
    if(revision!==generation) return;
    field("message").textContent=error.message;
    field("data").hidden=true;
  }
}

async function showTimeline(more=false) {
  if(!selected || !token) return;
  const revision=++timelineGeneration;
  if(!more) {
    field("events").replaceChildren();
    eventCursor=null;
  }
  field("timeline").hidden=false;
  field("reference").textContent=selected;
  const params=new URLSearchParams();
  if(eventCursor) params.set("after",eventCursor);
  try {
    const page=await read(endpoint+"/"+selected,params);
    if(revision!==timelineGeneration) return;
    for(const row of page.items) {
      const entry=make("article",undefined,"card");
      entry.append(make("h3",row.lifecycle_status+" · "+time(row.event_at)),describe(row));
      field("events").append(entry);
    }
    eventCursor=page.next_cursor;
    field("events-next").hidden=!eventCursor;
    if(!more) field("timeline").scrollIntoView({block:"start"});
  } catch(error) {
    if(revision===timelineGeneration) field("events").append(make("p",error.message));
  }
}

let configured=false;
try {
  const response=await fetch(endpoint+"/config",{cache:"no-store"});
  configured=response.ok && (await response.json()).available;
} catch { /* The synthetic snapshot can be loaded without the ledger. */ }
if(configured) {
  root.hidden=false;
  document.querySelector("#capability-snapshot").hidden=true;
  options("status",lifecycle);
  field("session").addEventListener("submit",event=>{
    event.preventDefault();
    token=field("token").value.trim();
    field("token").value="";
    field("disconnect").hidden=!token;
    if(token) load();
    else field("message").textContent="Masukkan token sesi owner.";
  });
  field("disconnect").addEventListener("click",()=>{
    token=null; selected=null; generation++; timelineGeneration++;
    for(const id of ["rows","events","counts","groups"]) field(id).replaceChildren();
    field("data").hidden=true;
    field("disconnect").hidden=true;
    field("message").textContent="Sesi tampilan ditutup.";
  });
  field("filter").addEventListener("click",()=>load());
  field("next").addEventListener("click",()=>load(true));
  field("events-next").addEventListener("click",()=>showTimeline(true));
} else {
  await import("./capabilities.js");
}
