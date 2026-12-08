
/* ===================================
   SYNORA PERSONAL ASSISTANT
   Version 1.0
=================================== */

const $ = id => document.getElementById(id);

function loadData(key){
  try{
    return JSON.parse(localStorage.getItem("synora_"+key)) || [];
  }catch(e){
    return [];
  }
}

function saveData(key,data){
  localStorage.setItem("synora_"+key,JSON.stringify(data));
}

let tasks = loadData("tasks");
let notes = loadData("notes");
let plans = loadData("plans");
let currentFilter = "All";
let uploadedFiles = [];

/* NAVIGATION */

function showPage(page,button){

  document.querySelectorAll(".page").forEach(p=>{
    p.classList.remove("active");
  });

  const target=$(page);
  if(!target) return;

  target.classList.add("active");

  document.querySelectorAll(".nav-btn").forEach(b=>{
    b.classList.toggle("active",b.dataset.page===page);
  });

  $("pageName").textContent =
    page==="tasks"?"Tasks":
    page==="notes"?"Smart Notes":
    page==="planner"?"Study Planner":
    page==="files"?"File Manager":"Dashboard";

  $("sidebar").classList.remove("open");

  renderAll();
}

function toggleSidebar(){
  $("sidebar").classList.toggle("open");
}

/* TOAST */

let toastTimer;

function toast(message){

  const t=$("toast");
  t.textContent=message;
  t.classList.add("show");

  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{
    t.classList.remove("show");
  },2500);
}

/* SAFE TEXT */

function escapeHTML(value){
  return String(value).replace(/[&<>"']/g,c=>({
    "&":"&amp;",
    "<":"&lt;",
    ">":"&gt;",
    '"':"&quot;",
    "'":"&#39;"
  })[c]);
}

/* DASHBOARD */

function renderDashboard(){

  const done=tasks.filter(t=>t.done).length;
  const pending=tasks.length-done;
  const percentage=tasks.length?
    Math.round(done/tasks.length*100):0;

  $("dashTasks").textContent=tasks.length;
  $("dashDone").textContent=done;
  $("dashNotes").textContent=notes.length;
  $("dashPlans").textContent=plans.length;

  $("completionText").textContent=percentage+"%";
  $("completionBar").style.width=percentage+"%";

  $("pendingOverview").textContent=pending;
  $("completedOverview").textContent=done;
  $("notesOverview").textContent=notes.length;

  const recent=$("recentTasks");

  const latest=tasks.slice(0,5);

  if(!latest.length){
    recent.innerHTML='<div class="empty-state">No tasks yet. Start by adding one!</div>';
    return;
  }

  recent.innerHTML=latest.map(t=>`
    <div class="recent-row">
      <span>${t.done?"✓":"○"} ${escapeHTML(t.title)}</span>
      <span>${t.done?"Completed":"Pending"}</span>
    </div>
  `).join("");
}

/* TASK MANAGER */

$("taskForm").addEventListener("submit",e=>{

  e.preventDefault();

  const title=$("taskTitle").value.trim();
  if(!title) return;

  tasks.unshift({
    id:Date.now(),
    title:title,
    priority:$("taskPriority").value,
    date:$("taskDate").value,
    done:false
  });

  saveData("tasks",tasks);

  $("taskForm").reset();

  renderAll();
  toast("New task added successfully!");
});

function filterTasks(filter,button){

  currentFilter=filter;

  document.querySelectorAll(".filter").forEach(b=>{
    b.classList.remove("active");
  });

  if(button) button.classList.add("active");

  renderTasks();
}

function toggleTask(id){

  tasks=tasks.map(t=>
    t.id===id?{...t,done:!t.done}:t
  );

  saveData("tasks",tasks);
  renderAll();
}

function deleteTask(id){

  if(!confirm("Delete this task?")) return;

  tasks=tasks.filter(t=>t.id!==id);

  saveData("tasks",tasks);
  renderAll();
  toast("Task deleted.");
}

function renderTasks(){

  const filtered=tasks.filter(t=>
    currentFilter==="All" ||
    (currentFilter==="Completed"&&t.done) ||
    (currentFilter==="Pending"&&!t.done)
  );

  const list=$("taskList");

  if(!filtered.length){
    list.innerHTML='<div class="empty-state">No tasks found. Add a new task to get started.</div>';
    return;
  }

  list.innerHTML=filtered.map(t=>`

    <div class="task-item ${t.done?"done":""}">

      <div class="task-main">
        <input type="checkbox"
          ${t.done?"checked":""}
          onchange="toggleTask(${t.id})">

        <div>
          <b>${escapeHTML(t.title)}</b>
          <small>${t.date?escapeHTML(t.date):"No deadline"}</small>
        </div>
      </div>

      <span class="priority ${escapeHTML(t.priority)}">
        ${escapeHTML(t.priority)}
      </span>

      <button class="delete-btn" onclick="deleteTask(${t.id})">✕</button>

    </div>

  `).join("");
}

/* SMART NOTES */

$("noteForm").addEventListener("submit",e=>{

  e.preventDefault();

  const title=$("noteTitle").value.trim();
  const content=$("noteContent").value.trim();

  if(!title||!content) return;

  notes.unshift({
    id:Date.now(),
    title:title,
    content:content,
    category:$("noteCategory").value,
    date:new Date().toLocaleDateString()
  });

  saveData("notes",notes);

  $("noteForm").reset();

  renderAll();
  toast("Your note has been saved!");
});

function deleteNote(id){

  if(!confirm("Delete this note?")) return;

  notes=notes.filter(n=>n.id!==id);

  saveData("notes",notes);
  renderAll();
  toast("Note deleted.");
}

function renderNotes(){

  const list=$("notesList");

  if(!notes.length){
    list.innerHTML='<div class="empty-state">Your notebook is empty. Create your first note!</div>';
    return;
  }

  list.innerHTML=notes.map(n=>`

    <div class="note-card">

      <small>✦ ${escapeHTML(n.category)} · ${escapeHTML(n.date)}</small>

      <h3>${escapeHTML(n.title)}</h3>

      <p>${escapeHTML(n.content)}</p>

      <button class="delete-btn" onclick="deleteNote(${n.id})">
        Delete Note
      </button>

    </div>

  `).join("");
}

/* STUDY PLANNER */

$("planForm").addEventListener("submit",e=>{

  e.preventDefault();

  plans.unshift({
    id:Date.now(),
    subject:$("planSubject").value.trim(),
    topic:$("planTopic").value.trim(),
    date:$("planDate").value,
    time:$("planTime").value
  });

  saveData("plans",plans);

  $("planForm").reset();

  renderAll();
  toast("Study session scheduled!");
});

function deletePlan(id){

  if(!confirm("Delete this study session?")) return;

  plans=plans.filter(p=>p.id!==id);

  saveData("plans",plans);
  renderAll();
}

function renderPlans(){

  const list=$("planList");

  if(!plans.length){
    list.innerHTML='<div class="empty-state">No study sessions scheduled yet.</div>';
    return;
  }

  const sorted=[...plans].sort((a,b)=>
    (a.date+a.time).localeCompare(b.date+b.time)
  );

  list.innerHTML=sorted.map(p=>`

    <div class="plan-item">

      <div class="task-main">
        <div class="ai-avatar">▦</div>
        <div>
          <b>${escapeHTML(p.subject)}</b>
          <small>${escapeHTML(p.topic)} · ${escapeHTML(p.date)} · ${escapeHTML(p.time)}</small>
        </div>
      </div>

      <button class="delete-btn" onclick="deletePlan(${p.id})">✕</button>

    </div>

  `).join("");
}

/* FILE MANAGER */

$("fileInput").addEventListener("change",function(){

  const files=Array.from(this.files);

  files.forEach(file=>{

    uploadedFiles.push({
      id:Date.now()+Math.random(),
      name:file.name,
      size:file.size,
      type:file.type,
      url:URL.createObjectURL(file)
    });

  });

  renderFiles();
  toast(files.length+" file(s) added to this session.");

  this.value="";
});

function renderFiles(){

  const list=$("fileList");

  if(!uploadedFiles.length){
    list.innerHTML='<div class="empty-state">No files uploaded yet.</div>';
    return;
  }

  list.innerHTML=uploadedFiles.map(f=>`

    <div class="file-item">

      <div class="file-info">
        <b>📄 ${escapeHTML(f.name)}</b>
        <small>${(f.size/1024).toFixed(1)} KB · ${escapeHTML(f.type||"Unknown type")}</small>
      </div>

      <div>
        <button class="text-button" onclick="openFile('${f.id}')">Open</button>
        <button class="delete-btn" onclick="removeFile('${f.id}')">✕</button>
      </div>

    </div>

  `).join("");
}

function openFile(id){

  const file=uploadedFiles.find(f=>String(f.id)===id);
  if(file) window.open(file.url,"_blank");
}

function removeFile(id){

  const index=uploadedFiles.findIndex(f=>String(f.id)===id);

  if(index===-1) return;

  URL.revokeObjectURL(uploadedFiles[index].url);
  uploadedFiles.splice(index,1);

  renderFiles();
}

/* REFRESH ALL MODULES */

function renderAll(){

  renderDashboard();
  renderTasks();
  renderNotes();
  renderPlans();
  renderFiles();
}

renderAll();

