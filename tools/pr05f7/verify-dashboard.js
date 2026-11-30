async page => {
  const checks={};
  const verify=(name,condition)=>{
    if(!condition) throw new Error(name);
    checks[name]=true;
  };
  const requests=[];
  page.on("request",request=>requests.push(request));
  await page.reload();
  const readiness=page.getByRole("region",{name:"Kesiapan cutover"});
  await readiness.getByText("Pratinjau sintetis · PASS").waitFor();
  const table=readiness.getByRole("table",{name:"Antrean cutover"});
  verify("Five verified queue families",await table.locator("tbody tr").count()===5);
  for(const label of ["WhatsApp","Notifikasi laporan"]) {
    const held=table.getByRole("row",{name:new RegExp("^"+label)});
    verify(label+" uncertainty is visible",(await held.locator("td").nth(6).textContent())==="1");
  }
  verify("Verified snapshot index and no pending migrations",
    (await readiness.textContent()).includes("Indeks MATCH · Migrasi tertunda bisnis 0, OCR 0"));
  verify("Dashboard does not assert operational approval",await readiness.getByText("Inventaris proses dan persetujuan operasional belum diuji.").isVisible());

  const token=page.getByRole("textbox",{name:"Sesi owner"});
  await token.fill("owner");
  await token.press("Enter");
  await page.locator("#execution-rows article").first().waitFor();
  verify("Owner execution history still reads persisted data",(await page.locator("#execution-message").innerText()).startsWith("39 "));
  await page.getByRole("combobox",{name:"Status",exact:true}).selectOption("UNKNOWN_DELIVERY");
  await page.getByRole("button",{name:"Terapkan filter"}).click();
  await page.locator("#execution-message").getByText("1 eksekusi dalam filter",{exact:true}).waitFor();
  verify("Owner can filter uncertain execution events",
    (await page.locator("#execution-rows article").first().textContent()).includes("whatsapp_notice · UNKNOWN_DELIVERY"));
  verify("Readiness and execution requests are GET only",requests
    .filter(request=>/\/api\/(cutover-readiness|ai-executions)/.test(request.url()))
    .every(request=>request.method()==="GET"));
  verify("Ready view has no controls",await readiness.locator("input,form,button").count()===0);
  await page.getByRole("button",{name:"Tutup sesi tampilan"}).click();
  await token.fill("admin");
  const denied=page.waitForResponse(response=>response.url().includes("/api/ai-executions")&&response.status()===403);
  await page.getByRole("button",{name:"Muat riwayat"}).click();
  await denied;
  verify("Non-owner access remains denied",await page.locator("#execution-rows article").count()===0);
  return checks;
}
