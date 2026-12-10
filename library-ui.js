import {escapeHtml as esc} from "./dialogs.js";
import {decodeLibraryZip} from "./library-zip.js";
import {parseBackup,starterData} from "./library-data.js";

const $=s=>document.querySelector(s);
const today=()=>new Date().toISOString().slice(0,10);
function download(blob,name){
  const a=document.createElement("a"),url=URL.createObjectURL(blob);
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function manageLibrary(dialogs,actions){
  let token=0,locked=false;
  function diskStatus(){
    const state=actions.disk.snapshot(),status=$("#library-disk-status");if(!status)return;
    status.textContent=state.status||(state.supported?"Automatic backup is off.":"Use Export ZIP to keep a copy outside this browser.");
    status.classList.toggle("library-error",state.problem);
    $("#library-disk-now").hidden=!state.linked;
    $("#library-disk-unlink").hidden=!state.linked;
    $("#library-disk-link").hidden=!state.supported;
    $("#library-disk-reconnect").hidden=!state.supported||typeof showOpenFilePicker!=="function";
  }
  async function run(task){
    if(locked)return;
    locked=true;const current=token,status=$("#library-result");
    const text=(message,error=false)=>{
      if(current!==token||!status?.isConnected)return;
      status.classList.toggle("library-error",error);status.textContent=message;
    };
    text("Working…");
    try{await task(text);}
    catch(error){text(error?.message||"Unable to complete the library action.",true);}
    finally{locked=false;}
  }
  function show(note=""){
    const scores=actions.scores(),imported=scores.filter(s=>s.imported),bundled=scores.filter(s=>!s.imported);
    dialogs.show("Manage library",`<section aria-label="Personal library backup">
      <h3>Personal library</h3><p>Back up imported scores and corrections, bookmarks, and hidden built-ins. This does not include recordings, practice history, or the original PDF/MusicXML files.</p>
      <div class="modal-actions left library-actions">
        <button type="button" class="btn primary" id="export-library">Export ZIP</button>
        <label class="btn file-button">Restore / merge ZIP<input id="restore-library" aria-label="Restore / merge ZIP" type="file" accept=".zip,application/zip"></label>
      </div>
      <div class="modal-actions left library-actions">
        <button type="button" class="btn" id="library-disk-link" hidden>Keep a disk backup</button>
        <button type="button" class="btn" id="library-disk-reconnect" hidden>Reconnect backup ZIP</button>
        <button type="button" class="btn" id="library-disk-now" hidden>Back up now</button>
        <button type="button" class="text-btn" id="library-disk-unlink" hidden>Unlink backup</button>
      </div>
      <p id="library-disk-status" role="status"></p>
      <p>Automatic backup updates the ZIP you choose after library changes. If you clear site data, use Reconnect backup ZIP (or Restore / merge ZIP).</p>
      <p id="library-result" role="status">${esc(note)}</p>
    </section><hr>
    <details open><summary>Scores in this library</summary>
      <ul class="library-rows">
      ${imported.concat(bundled).map(s=>`<li><span><strong>${esc(s.title)}</strong> <small>${s.imported?"Imported":actions.hidden(s.id)?"Built-in · hidden":"Built-in"}</small></span>
        <button type="button" class="btn" data-library-item="${esc(s.id)}" aria-label="${s.imported?"Delete":actions.hidden(s.id)?"Restore":"Hide"} ${esc(s.title)}">${s.imported?"Delete":actions.hidden(s.id)?"Restore":"Hide"}</button></li>`).join("")||
          "<li>No scores in this library yet.</li>"}
      </ul>
    </details><hr>
    <details id="starter-options"><summary>Export starter library for publishing</summary>
      <p>Select only pieces you want to ship with the app. These scores will be public if you publish them. This exports playable scores, not your private settings or review images.</p>
      <ul class="library-rows">${scores.map(s=>`<li><label><input type="checkbox" name="starter-score" value="${esc(s.id)}"> ${esc(s.title)}</label></li>`).join("")||"<li>Import a score to start a collection.</li>"}</ul>
      <div class="modal-actions left"><button type="button" class="btn" id="export-starter" disabled>Export selected starter library</button></div>
      <p>Save the exported <code>starter-library.json</code> in <code>studio/dist/assets/</code> in your source checkout, replacing the old one. Test locally before you publish.</p>
    </details>`,()=>{token++;});
    diskStatus();
    void actions.disk.load().then(diskStatus);
    $("#export-library").onclick=()=>run(async text=>{
      download(await actions.makeZip(),"Cadenza-Library-"+today()+".zip");
      text("Library ZIP exported. Keep it outside the browser.");
    });
    $("#restore-library").onchange=e=>{
      const file=e.currentTarget.files[0];e.currentTarget.value="";if(!file)return;
      void run(async text=>{
        const result=await actions.restore(parseBackup(await decodeLibraryZip(file)));
        text(`Added ${result.added} imported ${result.added===1?"score":"scores"}; kept ${result.skipped} existing ${result.skipped===1?"match":"matches"}. Bookmarks and hidden built-ins were merged.`);
        if($("#dialog").open&&$("#library-result")?.textContent.startsWith("Added "))show($("#library-result").textContent);
      });
    };
    $("#library-disk-reconnect").onclick=()=>run(async text=>{
      const result=await actions.disk.reconnect(async file=>actions.restore(parseBackup(await decodeLibraryZip(file)),false));
      if(result&&$("#library-disk-reconnect"))show(`Reconnected backup and added ${result.added} imported ${result.added===1?"score":"scores"}.`);
      else text("");
    });
    $("#library-disk-link").onclick=()=>{if(!locked)void actions.disk.choose();};
    $("#library-disk-now").onclick=()=>{if(!locked)void actions.disk.now();};
    $("#library-disk-unlink").onclick=()=>{if(!locked)void actions.disk.forget();};
    for(const b of document.querySelectorAll("[data-library-item]"))b.onclick=()=>{
      if(locked)return;
      const item=scores.find(s=>s.id===b.dataset.libraryItem);if(!item)return;
      if(item.imported){confirmDelete(item);return;}
      const hidden=actions.toggle(item.id);show(hidden?"Built-in score hidden.":"Built-in score restored.");
    };
    const checks=[...document.querySelectorAll('[name="starter-score"]')],save=$("#export-starter");
    for(const check of checks)check.onchange=()=>{save.disabled=!checks.some(c=>c.checked);};
    save.onclick=()=>run(async text=>{
      const ids=checks.filter(c=>c.checked).map(c=>c.value);
      const data=starterData(await actions.starter(ids));
      download(new Blob([JSON.stringify(data,null,2)+"\n"],{type:"application/json"}),"starter-library.json");
      text("Starter library exported. Nothing has been published.");
    });
  }
  function confirmDelete(score){
    dialogs.show("Delete imported score?",`<p>Delete <strong>${esc(score.title)}</strong> and its review from this library? A linked ZIP will reflect the deletion. Any original score files, recordings, and older exported ZIPs are unchanged.</p>
      <p id="library-result" role="status"></p><div class="modal-actions"><button class="btn" id="keep-library-score">Keep score</button><button class="btn primary" id="delete-library-score">Delete score</button></div>`,()=>{token++;});
    $("#keep-library-score").onclick=()=>{if(!locked)show();};
    $("#delete-library-score").onclick=()=>run(async text=>{
      await actions.remove(score.id);
      if($("#delete-library-score"))show("Imported score deleted.");else text("Imported score deleted.");
    });
  }
  return {show,diskStatus};
}
