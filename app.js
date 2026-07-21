/* =========================================================================
   ГорАналитика — app.js
   Работает автономно (локальное хранилище в памяти + localStorage),
   либо подключается к Supabase, если заданы URL и Anon Key в Настройках.
   ========================================================================= */

/* ---------------------------------------------------------------------- */
/* 0. Демонстрационные данные (взяты из загруженных вами файлов)          */
/* ---------------------------------------------------------------------- */
const SEED_SERVICES = [
  { period:"Декабрь", date:"2026-07-20", name:"Выдача разрешения на установку и эксплуатацию рекламной конструкции на территории г. Махачкала, аннулирование такого разрешения", count:5 },
  { period:"Декабрь", date:"2026-07-20", name:"Выдача или продление (отказ в выдаче или продлении) разрешения на право организации розничных рынков на территории г.Махачкала", count:4 },
  { period:"Декабрь", date:"2026-07-21", name:"Подготовка и (или) утверждение схемы расположения земельного участка или земельных участков на кадастровом плане территории г.Махачкала", count:5 },
  { period:"Декабрь", date:"2026-07-21", name:"Предоставление в собственность, безвозмездное пользование земельных участков, находящихся в муниципальной собственности или государственная собственность на которые не разграничена, членам садоводческого, огороднического или дачного некоммерческого объединениям без проведения торгов", count:8 }
];

const SEED_INCIDENTS = [
  { date:"2026-07-20", time:"09:00", department:"Заместитель Главы - Айдиев А.Н.", room:"415", problem:"Нет Интернета", solution:"Проводка нового кабеля, обжим", executor:"Муталибов Г.С.", resolution_time:"" },
  { date:"2026-07-20", time:"11:30", department:"Управление делами", room:"318", problem:"Установка принтера", solution:"Установка принтера", executor:"Муталибов Г.С.", resolution_time:"" },
  { date:"2026-07-20", time:"12:30", department:"Правовое управление", room:"225", problem:"Установка ПК", solution:"Установка ПК", executor:"Муталибов Г.С.", resolution_time:"" },
  { date:"2026-07-20", time:"15:00-17:00", department:"Конференц зал на 1", room:"109", problem:"ВКС", solution:"", executor:"Муталибов Г.С.", resolution_time:"" },
  { date:"2026-07-21", time:"11:30", department:"Управление делами", room:"318", problem:"Установка принтера", solution:"Установка принтера", executor:"Магомедов А.Ш.", resolution_time:"" },
  { date:"2026-07-21", time:"12:30", department:"Правовое управление", room:"225", problem:"Установка ПК", solution:"Установка ПК", executor:"Магомедов А.Ш.", resolution_time:"" },
  { date:"2026-07-21", time:"15:00-17:00", department:"Конференц зал на 1", room:"109", problem:"ВКС", solution:"", executor:"Магомедов А.Ш.", resolution_time:"" }
];

const SEED_EXECUTORS = ["Джамалов Ш.Б.","Дадаев Р.А.","Муталибов Г.С.","Магомедов А.Ш.","Алейдаров М.С.","Асхабова А. А.","Абасова Г.И."];

const SQL_SCHEMA = `CREATE TABLE IF NOT EXISTS service_requests (
  id                  BIGSERIAL PRIMARY KEY,
  report_date         DATE,
  period_label        TEXT,
  service_name        TEXT NOT NULL,
  applications_count  INTEGER NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_requests_date ON service_requests(report_date);

CREATE TABLE IF NOT EXISTS incident_reports (
  id                BIGSERIAL PRIMARY KEY,
  incident_date     DATE,
  incident_time     TEXT,
  department        TEXT,
  room              TEXT,
  problem           TEXT,
  solution          TEXT,
  executor          TEXT,
  resolution_time   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_incident_reports_date ON incident_reports(incident_date);

CREATE TABLE IF NOT EXISTS incident_executors (
  id          BIGSERIAL PRIMARY KEY,
  full_name   TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE service_requests   ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_reports   ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_executors ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anon read"   ON service_requests   FOR SELECT USING (true);
CREATE POLICY "Allow anon insert" ON service_requests   FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow anon delete" ON service_requests   FOR DELETE USING (true);

CREATE POLICY "Allow anon read"   ON incident_reports   FOR SELECT USING (true);
CREATE POLICY "Allow anon insert" ON incident_reports   FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow anon delete" ON incident_reports   FOR DELETE USING (true);

CREATE POLICY "Allow anon read"   ON incident_executors FOR SELECT USING (true);
CREATE POLICY "Allow anon insert" ON incident_executors FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow anon delete" ON incident_executors FOR DELETE USING (true);`;

/* ---------------------------------------------------------------------- */
/* 1. Состояние приложения                                                */
/* ---------------------------------------------------------------------- */
const state = {
  services: [],
  incidents: [],
  executors: [],
  pendingServiceUpload: [],
  pendingIncidentUpload: [],
  supabase: null,
  connected: false,
  charts: {},
  sort: { services: { key:null, dir:1 }, incidents: { key:null, dir:1 } },
  pendingDelete: null // {type, id}
};

let idCounter = 1;
function nextId(){ return idCounter++; }

/* ---------------------------------------------------------------------- */
/* 2. Utilities                                                           */
/* ---------------------------------------------------------------------- */
function toast(msg){
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(()=>el.classList.remove('show'), 2600);
}

function fmtDate(d){
  if(!d) return '—';
  const dt = new Date(d);
  if(isNaN(dt)) return String(d);
  return dt.toLocaleDateString('ru-RU');
}

function escapeHtml(s){
  if(s===null||s===undefined) return '';
  return String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// Robust date parsing: accepts Date objects (from SheetJS), 'YYYY-MM-DD', 'DD.MM.YYYY',
// and tolerates typo'd years (extra digit) by trimming to 4 digits.
function parseFlexibleDate(v){
  if(v===undefined || v===null || v==='') return null;
  if(v instanceof Date && !isNaN(v)) return v.toISOString().slice(0,10);
  if(typeof v === 'number'){
    // Excel serial date
    const d = XLSX.SSF.parse_date_code(v);
    if(d) return `${d.y}-${String(d.m).padStart(2,'0')}-${String(d.d).padStart(2,'0')}`;
    return null;
  }
  let s = String(v).trim();
  let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4,6})$/);
  if(m){
    let [_, dd, mm, yyyy] = m;
    if(yyyy.length > 4) yyyy = yyyy.slice(0,4); // fix typo'd extra digit
    dd = dd.padStart(2,'0'); mm = mm.padStart(2,'0');
    return `${yyyy}-${mm}-${dd}`;
  }
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if(m){
    let [_, yyyy, mm, dd] = m;
    return `${yyyy}-${mm.padStart(2,'0')}-${dd.padStart(2,'0')}`;
  }
  const d = new Date(s);
  if(!isNaN(d)) return d.toISOString().slice(0,10);
  return null; // unparseable — caller keeps raw label separately if needed
}

function excelTimeToString(v){
  if(v===undefined||v===null||v==='') return '';
  if(typeof v === 'number' && v < 1){
    const totalMin = Math.round(v*24*60);
    const h = Math.floor(totalMin/60), m = totalMin%60;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
  }
  if(v instanceof Date) return v.toTimeString().slice(0,5);
  return String(v).trim();
}

function findKey(rowObj, candidates){
  const keys = Object.keys(rowObj);
  for(const cand of candidates){
    const hit = keys.find(k => k.toLowerCase().trim().includes(cand));
    if(hit) return hit;
  }
  return null;
}

/* ---------------------------------------------------------------------- */
/* 3. Navigation                                                          */
/* ---------------------------------------------------------------------- */
const viewTitles = {
  overview:'Обзор',
  'services-dashboard':'Дашборд услуг',
  'services-upload':'Загрузить Excel — Услуги',
  'services-add':'Добавить запись — Услуги',
  'services-all':'Все заявки на услуги',
  'incidents-dashboard':'Дашборд инцидентов',
  'incidents-upload':'Загрузить Excel — Инциденты',
  'incidents-add':'Добавить запись — Инциденты',
  'incidents-all':'Все инциденты',
  settings:'Настройки'
};

function goto(view){
  document.querySelectorAll('.nav-item[data-view]').forEach(b=>b.classList.toggle('active', b.dataset.view===view));
  document.querySelectorAll('.view[data-view]').forEach(s=>s.classList.toggle('active', s.dataset.view===view));
  document.getElementById('viewTitle').textContent = viewTitles[view] || view;
  document.querySelector('.sidebar').classList.remove('open');
  if(view==='services-dashboard') renderServicesDashboard();
  if(view==='incidents-dashboard') renderIncidentsDashboard();
  if(view==='overview') renderOverview();
  if(view==='services-all') renderServicesTable();
  if(view==='incidents-all') renderIncidentsTable();
}

document.querySelectorAll('.nav-item[data-view]').forEach(btn=>{
  btn.addEventListener('click', ()=>goto(btn.dataset.view));
});
document.querySelectorAll('[data-goto]').forEach(btn=>{
  btn.addEventListener('click', ()=>goto(btn.dataset.goto));
});
document.getElementById('burger').addEventListener('click', ()=>{
  document.querySelector('.sidebar').classList.toggle('open');
});
document.getElementById('refreshBtn').addEventListener('click', async ()=>{
  await loadAll();
  toast('Данные обновлены');
});

/* ---------------------------------------------------------------------- */
/* 4. Supabase connection                                                 */
/* ---------------------------------------------------------------------- */
function updateConnStatus(){
  const dot = document.getElementById('connDot');
  const label = document.getElementById('connLabel');
  dot.classList.toggle('on', state.connected);
  dot.classList.toggle('off', !state.connected);
  label.textContent = state.connected ? 'Подключено к Supabase' : 'Локальный режим';
}

function initSupabaseFromStorage(){
  const url = localStorage.getItem('ga_sb_url');
  const key = localStorage.getItem('ga_sb_key');
  if(url && key){
    document.getElementById('sbUrl').value = url;
    document.getElementById('sbKey').value = key;
    try{
      state.supabase = window.supabase.createClient(url, key);
      state.connected = true;
    }catch(e){ state.connected = false; }
  }
  updateConnStatus();
}

document.getElementById('sbConnect').addEventListener('click', async ()=>{
  const url = document.getElementById('sbUrl').value.trim();
  const key = document.getElementById('sbKey').value.trim();
  if(!url || !key){ toast('Укажите URL и Anon Key'); return; }
  try{
    state.supabase = window.supabase.createClient(url, key);
    const { error } = await state.supabase.from('service_requests').select('id').limit(1);
    if(error) throw error;
    localStorage.setItem('ga_sb_url', url);
    localStorage.setItem('ga_sb_key', key);
    state.connected = true;
    updateConnStatus();
    toast('Подключено к Supabase');
    await loadAll();
  }catch(e){
    state.connected = false;
    updateConnStatus();
    toast('Не удалось подключиться: проверьте URL/ключ и SQL-схему');
  }
});

document.getElementById('sbDisconnect').addEventListener('click', ()=>{
  localStorage.removeItem('ga_sb_url');
  localStorage.removeItem('ga_sb_key');
  state.supabase = null;
  state.connected = false;
  document.getElementById('sbUrl').value = '';
  document.getElementById('sbKey').value = '';
  updateConnStatus();
  toast('Supabase отключён — локальный режим');
});

document.getElementById('sbToggleKey').addEventListener('click', (e)=>{
  const inp = document.getElementById('sbKey');
  const showing = inp.type === 'text';
  inp.type = showing ? 'password' : 'text';
  e.target.textContent = showing ? 'Показать ключ' : 'Скрыть ключ';
});

/* ---------------------------------------------------------------------- */
/* 5. Data load / save (Supabase-aware, falls back to local state)        */
/* ---------------------------------------------------------------------- */
async function loadAll(){
  if(state.connected && state.supabase){
    try{
      const [{data:sv, error:e1}, {data:inc, error:e2}, {data:ex, error:e3}] = await Promise.all([
        state.supabase.from('service_requests').select('*').order('report_date',{ascending:false}),
        state.supabase.from('incident_reports').select('*').order('incident_date',{ascending:false}),
        state.supabase.from('incident_executors').select('*')
      ]);
      if(e1||e2||e3) throw (e1||e2||e3);
      state.services = (sv||[]).map(r=>({ id:r.id, period:r.period_label, date:r.report_date, name:r.service_name, count:r.applications_count }));
      state.incidents = (inc||[]).map(r=>({ id:r.id, date:r.incident_date, time:r.incident_time, department:r.department, room:r.room, problem:r.problem, solution:r.solution, executor:r.executor, resolution_time:r.resolution_time }));
      state.executors = (ex||[]).map(r=>r.full_name);
      if(state.executors.length===0) state.executors = [...SEED_EXECUTORS];
    }catch(e){
      toast('Ошибка загрузки из Supabase — показаны локальные данные');
    }
  }else{
    if(state.services.length===0) state.services = SEED_SERVICES.map(s=>({...s, id:nextId()}));
    if(state.incidents.length===0) state.incidents = SEED_INCIDENTS.map(s=>({...s, id:nextId()}));
    if(state.executors.length===0) state.executors = [...SEED_EXECUTORS];
  }
  renderAllViews();
}

function renderAllViews(){
  renderOverview();
  renderServicesDashboard();
  renderServicesTable();
  renderIncidentsDashboard();
  renderIncidentsTable();
  refreshDatalists();
}

function refreshDatalists(){
  const svNames = [...new Set(state.services.map(s=>s.name).filter(Boolean))];
  document.getElementById('svServiceNames').innerHTML = svNames.map(n=>`<option value="${escapeHtml(n)}">`).join('');
  document.getElementById('inExecutorNames').innerHTML = state.executors.map(n=>`<option value="${escapeHtml(n)}">`).join('');
}

/* ---------------------------------------------------------------------- */
/* 6. Charts                                                              */
/* ---------------------------------------------------------------------- */
const PALETTE = ['#2563eb','#f59e0b','#16a34a','#dc2626','#7c3aed','#0891b2','#db2777','#65a30d','#ea580c','#4338ca'];

function makeChart(id, config){
  const canvas = document.getElementById(id);
  if(!canvas) return;
  if(state.charts[id]) state.charts[id].destroy();
  state.charts[id] = new Chart(canvas.getContext('2d'), config);
}

function aggregate(arr, keyFn, valFn){
  const map = new Map();
  arr.forEach(item=>{
    const k = keyFn(item);
    if(k===undefined||k===null||k==='') return;
    map.set(k, (map.get(k)||0) + (valFn ? valFn(item) : 1));
  });
  return map;
}

function topN(map, n){
  return [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,n);
}

function truncateLabel(s, n=34){
  s = String(s);
  return s.length > n ? s.slice(0,n-1)+'…' : s;
}

/* ---------------------------------------------------------------------- */
/* 7. Overview                                                            */
/* ---------------------------------------------------------------------- */
function renderOverview(){
  const totalReq = state.services.reduce((a,s)=>a+(Number(s.count)||0),0);
  const svTypes = new Set(state.services.map(s=>s.name)).size;
  const totalInc = state.incidents.length;
  const execSet = new Set([...state.services.map(()=>null), ...state.incidents.map(i=>i.executor)].filter(Boolean));

  document.getElementById('ovServiceRequests').textContent = totalReq.toLocaleString('ru-RU');
  document.getElementById('ovServiceTypes').textContent = svTypes.toLocaleString('ru-RU');
  document.getElementById('ovIncidents').textContent = totalInc.toLocaleString('ru-RU');
  document.getElementById('ovExecutors').textContent = execSet.size.toLocaleString('ru-RU');

  const topServices = topN(aggregate(state.services, s=>s.name, s=>Number(s.count)||0), 6);
  makeChart('ovServicesChart', {
    type:'bar',
    data:{ labels: topServices.map(([k])=>truncateLabel(k,26)), datasets:[{ data: topServices.map(([,v])=>v), backgroundColor:'#2563eb', borderRadius:6 }]},
    options:{ indexAxis:'y', plugins:{legend:{display:false}}, scales:{x:{beginAtZero:true}} }
  });

  const byDept = topN(aggregate(state.incidents, i=>i.department), 6);
  makeChart('ovIncidentsChart', {
    type:'doughnut',
    data:{ labels: byDept.map(([k])=>truncateLabel(k,22)), datasets:[{ data: byDept.map(([,v])=>v), backgroundColor: PALETTE }]},
    options:{ plugins:{legend:{position:'bottom', labels:{boxWidth:10,font:{size:11}}}} }
  });
}

/* ---------------------------------------------------------------------- */
/* 8. Services dashboard                                                  */
/* ---------------------------------------------------------------------- */
function renderServicesDashboard(){
  const total = state.services.reduce((a,s)=>a+(Number(s.count)||0),0);
  const types = new Set(state.services.map(s=>s.name)).size;
  const periods = new Set(state.services.map(s=>s.period).filter(Boolean)).size;

  document.getElementById('svTotalCount').textContent = total.toLocaleString('ru-RU');
  document.getElementById('svTotalTypes').textContent = types.toLocaleString('ru-RU');
  document.getElementById('svTotalPeriods').textContent = periods.toLocaleString('ru-RU');
  document.getElementById('svTotalRows').textContent = state.services.length.toLocaleString('ru-RU');

  const byPeriod = aggregate(state.services, s=>s.period||'—', s=>Number(s.count)||0);
  const periodEntries = [...byPeriod.entries()];
  makeChart('svDynamicsChart', {
    type:'line',
    data:{ labels: periodEntries.map(([k])=>k), datasets:[{ label:'Заявлений', data: periodEntries.map(([,v])=>v), borderColor:'#2563eb', backgroundColor:'rgba(37,99,235,.12)', fill:true, tension:.3 }]},
    options:{ plugins:{legend:{display:false}}, scales:{y:{beginAtZero:true}} }
  });

  const top = topN(aggregate(state.services, s=>s.name, s=>Number(s.count)||0), 10);
  makeChart('svTopChart', {
    type:'bar',
    data:{ labels: top.map(([k])=>truncateLabel(k,30)), datasets:[{ data: top.map(([,v])=>v), backgroundColor:'#2563eb', borderRadius:6 }]},
    options:{ indexAxis:'y', plugins:{legend:{display:false}}, scales:{x:{beginAtZero:true}} }
  });

  const recent = [...state.services].sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,8);
  const tbody = document.querySelector('#svRecentTable tbody');
  tbody.innerHTML = recent.length ? recent.map(r=>`
    <tr><td>${escapeHtml(r.period||'—')}</td><td>${fmtDate(r.date)}</td><td>${escapeHtml(r.name)}</td><td>${r.count}</td></tr>
  `).join('') : `<tr class="empty-row"><td colspan="4">Нет данных</td></tr>`;
}

function renderServicesTable(){
  const search = (document.getElementById('svSearch').value||'').toLowerCase();
  const from = document.getElementById('svFromDate').value;
  const to = document.getElementById('svToDate').value;
  let rows = state.services.filter(r=>{
    if(search && !(r.name||'').toLowerCase().includes(search)) return false;
    if(from && r.date && r.date < from) return false;
    if(to && r.date && r.date > to) return false;
    return true;
  });
  const { key, dir } = state.sort.services;
  if(key){
    rows = [...rows].sort((a,b)=>{
      let av=a[key], bv=b[key];
      if(key==='count'){ av=Number(av)||0; bv=Number(bv)||0; return (av-bv)*dir; }
      av=String(av||''); bv=String(bv||'');
      return av.localeCompare(bv)*dir;
    });
  }
  const tbody = document.querySelector('#svAllTable tbody');
  tbody.innerHTML = rows.length ? rows.map(r=>`
    <tr>
      <td>${escapeHtml(r.period||'—')}</td>
      <td>${fmtDate(r.date)}</td>
      <td>${escapeHtml(r.name)}</td>
      <td>${r.count}</td>
      <td class="row-actions"><button class="icon-btn" title="Удалить" onclick="requestDelete('service', ${r.id})">🗑</button></td>
    </tr>
  `).join('') : `<tr class="empty-row"><td colspan="5">Нет данных</td></tr>`;
}

document.querySelectorAll('#svAllTable thead th[data-sort]').forEach(th=>{
  th.addEventListener('click', ()=>{
    const key = th.dataset.sort;
    const s = state.sort.services;
    s.dir = (s.key===key) ? -s.dir : 1;
    s.key = key;
    renderServicesTable();
  });
});
['svSearch','svFromDate','svToDate'].forEach(id=>document.getElementById(id).addEventListener('input', renderServicesTable));
document.getElementById('svResetFilters').addEventListener('click', ()=>{
  document.getElementById('svSearch').value='';
  document.getElementById('svFromDate').value='';
  document.getElementById('svToDate').value='';
  renderServicesTable();
});
document.getElementById('svExport').addEventListener('click', ()=>{
  const ws = XLSX.utils.json_to_sheet(state.services.map(r=>({
    'Период': r.period, 'Дата': r.date, 'Наименование услуги': r.name, 'Количество заявлений': r.count
  })));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Услуги');
  XLSX.writeFile(wb, 'услуги_экспорт.xlsx');
});

/* ---------------------------------------------------------------------- */
/* 9. Incidents dashboard                                                 */
/* ---------------------------------------------------------------------- */
function renderIncidentsDashboard(){
  document.getElementById('inTotal').textContent = state.incidents.length.toLocaleString('ru-RU');
  document.getElementById('inDepts').textContent = new Set(state.incidents.map(i=>i.department).filter(Boolean)).size;
  document.getElementById('inRooms').textContent = new Set(state.incidents.map(i=>i.room).filter(Boolean)).size;
  document.getElementById('inExecutors').textContent = new Set(state.incidents.map(i=>i.executor).filter(Boolean)).size;

  const byDept = topN(aggregate(state.incidents, i=>i.department||'—'), 8);
  makeChart('inDeptChart', {
    type:'bar',
    data:{ labels: byDept.map(([k])=>truncateLabel(k,24)), datasets:[{ data: byDept.map(([,v])=>v), backgroundColor:'#f59e0b', borderRadius:6 }]},
    options:{ indexAxis:'y', plugins:{legend:{display:false}}, scales:{x:{beginAtZero:true, ticks:{stepSize:1}}} }
  });

  const byExec = topN(aggregate(state.incidents, i=>i.executor||'—'), 8);
  makeChart('inExecChart', {
    type:'doughnut',
    data:{ labels: byExec.map(([k])=>k), datasets:[{ data: byExec.map(([,v])=>v), backgroundColor: PALETTE }]},
    options:{ plugins:{legend:{position:'bottom', labels:{boxWidth:10,font:{size:11}}}} }
  });

  const byProblem = topN(aggregate(state.incidents, i=>i.problem||'—'), 8);
  makeChart('inProblemChart', {
    type:'bar',
    data:{ labels: byProblem.map(([k])=>truncateLabel(k,26)), datasets:[{ data: byProblem.map(([,v])=>v), backgroundColor:'#7c3aed', borderRadius:6 }]},
    options:{ plugins:{legend:{display:false}}, scales:{y:{beginAtZero:true, ticks:{stepSize:1}}} }
  });

  const recent = [...state.incidents].sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,8);
  const tbody = document.querySelector('#inRecentTable tbody');
  tbody.innerHTML = recent.length ? recent.map(r=>`
    <tr><td>${fmtDate(r.date)}</td><td>${escapeHtml(r.department)}</td><td>${escapeHtml(r.room)}</td><td>${escapeHtml(r.problem)}</td><td>${escapeHtml(r.executor)}</td></tr>
  `).join('') : `<tr class="empty-row"><td colspan="5">Нет данных</td></tr>`;
}

function renderIncidentsTable(){
  const search = (document.getElementById('inSearch').value||'').toLowerCase();
  const from = document.getElementById('inFromDate').value;
  const to = document.getElementById('inToDate').value;
  let rows = state.incidents.filter(r=>{
    const hay = `${r.problem||''} ${r.department||''} ${r.executor||''}`.toLowerCase();
    if(search && !hay.includes(search)) return false;
    if(from && r.date && r.date < from) return false;
    if(to && r.date && r.date > to) return false;
    return true;
  });
  const { key, dir } = state.sort.incidents;
  if(key){
    rows = [...rows].sort((a,b)=>{
      const av=String(a[key]||''), bv=String(b[key]||'');
      return av.localeCompare(bv)*dir;
    });
  }
  const tbody = document.querySelector('#inAllTable tbody');
  tbody.innerHTML = rows.length ? rows.map(r=>`
    <tr>
      <td>${fmtDate(r.date)}</td>
      <td>${escapeHtml(r.time)}</td>
      <td>${escapeHtml(r.department)}</td>
      <td>${escapeHtml(r.room)}</td>
      <td>${escapeHtml(r.problem)}</td>
      <td>${escapeHtml(r.executor)}</td>
      <td class="row-actions"><button class="icon-btn" title="Удалить" onclick="requestDelete('incident', ${r.id})">🗑</button></td>
    </tr>
  `).join('') : `<tr class="empty-row"><td colspan="7">Нет данных</td></tr>`;
}

document.querySelectorAll('#inAllTable thead th[data-sort]').forEach(th=>{
  th.addEventListener('click', ()=>{
    const key = th.dataset.sort;
    const s = state.sort.incidents;
    s.dir = (s.key===key) ? -s.dir : 1;
    s.key = key;
    renderIncidentsTable();
  });
});
['inSearch','inFromDate','inToDate'].forEach(id=>document.getElementById(id).addEventListener('input', renderIncidentsTable));
document.getElementById('inResetFilters').addEventListener('click', ()=>{
  document.getElementById('inSearch').value='';
  document.getElementById('inFromDate').value='';
  document.getElementById('inToDate').value='';
  renderIncidentsTable();
});
document.getElementById('inExport').addEventListener('click', ()=>{
  const ws = XLSX.utils.json_to_sheet(state.incidents.map(r=>({
    'Дата': r.date, 'Время': r.time, 'Подразделение': r.department, 'Кабинет': r.room,
    'Проблема': r.problem, 'Решение проблемы': r.solution, 'Исполнитель': r.executor, 'Время решения': r.resolution_time
  })));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Инциденты');
  XLSX.writeFile(wb, 'инциденты_экспорт.xlsx');
});

/* ---------------------------------------------------------------------- */
/* 10. Add record forms                                                   */
/* ---------------------------------------------------------------------- */
async function saveServiceRecord(rec){
  if(state.connected && state.supabase){
    const { data, error } = await state.supabase.from('service_requests').insert({
      report_date: rec.date || null, period_label: rec.period || null,
      service_name: rec.name, applications_count: rec.count
    }).select().single();
    if(error){ toast('Ошибка сохранения в Supabase'); return; }
    state.services.unshift({ id:data.id, period:data.period_label, date:data.report_date, name:data.service_name, count:data.applications_count });
  }else{
    state.services.unshift({ ...rec, id:nextId() });
  }
  renderAllViews();
}

async function saveIncidentRecord(rec){
  if(state.connected && state.supabase){
    const { data, error } = await state.supabase.from('incident_reports').insert({
      incident_date: rec.date || null, incident_time: rec.time || null, department: rec.department,
      room: rec.room || null, problem: rec.problem, solution: rec.solution || null,
      executor: rec.executor || null, resolution_time: rec.resolution_time || null
    }).select().single();
    if(error){ toast('Ошибка сохранения в Supabase'); return; }
    state.incidents.unshift({ id:data.id, date:data.incident_date, time:data.incident_time, department:data.department, room:data.room, problem:data.problem, solution:data.solution, executor:data.executor, resolution_time:data.resolution_time });
  }else{
    state.incidents.unshift({ ...rec, id:nextId() });
  }
  renderAllViews();
}

document.getElementById('svfSave').addEventListener('click', async ()=>{
  const name = document.getElementById('svfName').value.trim();
  const count = Number(document.getElementById('svfCount').value)||0;
  if(!name){ toast('Укажите наименование услуги'); return; }
  await saveServiceRecord({
    date: document.getElementById('svfDate').value,
    period: document.getElementById('svfPeriod').value.trim(),
    name, count
  });
  ['svfDate','svfPeriod','svfName'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('svfCount').value = 1;
  toast('Запись сохранена');
});
document.getElementById('svfClear').addEventListener('click', ()=>{
  ['svfDate','svfPeriod','svfName'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('svfCount').value = 1;
});

document.getElementById('infSave').addEventListener('click', async ()=>{
  const dept = document.getElementById('infDept').value.trim();
  const problem = document.getElementById('infProblem').value.trim();
  if(!dept || !problem){ toast('Заполните обязательные поля'); return; }
  await saveIncidentRecord({
    date: document.getElementById('infDate').value,
    time: document.getElementById('infTime').value.trim(),
    department: dept,
    room: document.getElementById('infRoom').value.trim(),
    problem,
    solution: document.getElementById('infSolution').value.trim(),
    executor: document.getElementById('infExecutor').value.trim(),
    resolution_time: document.getElementById('infResTime').value.trim()
  });
  ['infDate','infTime','infDept','infRoom','infProblem','infSolution','infExecutor','infResTime'].forEach(id=>document.getElementById(id).value='');
  toast('Запись сохранена');
});
document.getElementById('infClear').addEventListener('click', ()=>{
  ['infDate','infTime','infDept','infRoom','infProblem','infSolution','infExecutor','infResTime'].forEach(id=>document.getElementById(id).value='');
});

/* ---------------------------------------------------------------------- */
/* 11. Delete with confirmation                                           */
/* ---------------------------------------------------------------------- */
window.requestDelete = function(type, id){
  state.pendingDelete = { type, id };
  document.getElementById('confirmOverlay').classList.remove('hidden');
};
document.getElementById('confirmCancel').addEventListener('click', ()=>{
  state.pendingDelete = null;
  document.getElementById('confirmOverlay').classList.add('hidden');
});
document.getElementById('confirmOk').addEventListener('click', async ()=>{
  const pd = state.pendingDelete;
  document.getElementById('confirmOverlay').classList.add('hidden');
  if(!pd) return;
  if(pd.type==='service'){
    if(state.connected && state.supabase) await state.supabase.from('service_requests').delete().eq('id', pd.id);
    state.services = state.services.filter(r=>r.id!==pd.id);
  }else{
    if(state.connected && state.supabase) await state.supabase.from('incident_reports').delete().eq('id', pd.id);
    state.incidents = state.incidents.filter(r=>r.id!==pd.id);
  }
  state.pendingDelete = null;
  renderAllViews();
  toast('Запись удалена');
});

/* ---------------------------------------------------------------------- */
/* 12. Excel upload — Services                                            */
/* ---------------------------------------------------------------------- */
function setupDropzone(dzId, inputId, onFile){
  const dz = document.getElementById(dzId);
  const input = document.getElementById(inputId);
  dz.addEventListener('click', ()=>input.click());
  input.addEventListener('change', ()=>{ if(input.files[0]) onFile(input.files[0]); });
  ['dragover','dragenter'].forEach(ev=>dz.addEventListener(ev, e=>{ e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave','drop'].forEach(ev=>dz.addEventListener(ev, e=>{ e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', e=>{ const f = e.dataTransfer.files[0]; if(f) onFile(f); });
}

setupDropzone('svDropzone','svFileInput', handleServiceFile);
function handleServiceFile(file){
  const reader = new FileReader();
  reader.onload = (e)=>{
    const wb = XLSX.read(e.target.result, { type:'binary', cellDates:true });
    const parsed = [];
    wb.SheetNames.forEach(sheetName=>{
      const ws = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(ws, { defval:'' });
      rows.forEach(row=>{
        const dateKey = findKey(row, ['дата']);
        const nameKey = findKey(row, ['наименование услуги','наименование']);
        const countKey = findKey(row, ['колличество заявлений','количество заявлений','заявлений','количество']);
        const name = nameKey ? String(row[nameKey]).trim() : '';
        if(!name) return;
        parsed.push({
          period: sheetName,
          date: parseFlexibleDate(dateKey ? row[dateKey] : null),
          name,
          count: countKey ? Number(row[countKey])||0 : 0
        });
      });
    });
    if(parsed.length===0){ toast('Не удалось распознать данные в файле'); return; }
    state.pendingServiceUpload = parsed;
    renderServicePreview(parsed);
  };
  reader.readAsBinaryString(file);
}
function renderServicePreview(rows){
  const tbody = document.querySelector('#svPreviewTable tbody');
  tbody.innerHTML = rows.map((r,i)=>`
    <tr><td>${i+1}</td><td>${escapeHtml(r.period)}</td><td>${fmtDate(r.date)}</td><td>${escapeHtml(r.name)}</td><td>${r.count}</td></tr>
  `).join('');
  document.getElementById('svPreviewWrap').classList.remove('hidden');
}
document.getElementById('svCancelUpload').addEventListener('click', ()=>{
  state.pendingServiceUpload = [];
  document.getElementById('svPreviewWrap').classList.add('hidden');
  document.getElementById('svFileInput').value = '';
});
document.getElementById('svSaveUpload').addEventListener('click', async ()=>{
  const rows = state.pendingServiceUpload;
  if(!rows.length) return;
  if(state.connected && state.supabase){
    const payload = rows.map(r=>({ report_date:r.date||null, period_label:r.period||null, service_name:r.name, applications_count:r.count }));
    const { data, error } = await state.supabase.from('service_requests').insert(payload).select();
    if(error){ toast('Ошибка сохранения в Supabase'); return; }
    data.forEach(d=>state.services.unshift({ id:d.id, period:d.period_label, date:d.report_date, name:d.service_name, count:d.applications_count }));
  }else{
    rows.forEach(r=>state.services.unshift({ ...r, id:nextId() }));
  }
  state.pendingServiceUpload = [];
  document.getElementById('svPreviewWrap').classList.add('hidden');
  document.getElementById('svFileInput').value = '';
  renderAllViews();
  toast(`Сохранено записей: ${rows.length}`);
});

/* ---------------------------------------------------------------------- */
/* 13. Excel upload — Incidents                                           */
/* ---------------------------------------------------------------------- */
setupDropzone('inDropzone','inFileInput', handleIncidentFile);
function handleIncidentFile(file){
  const reader = new FileReader();
  reader.onload = (e)=>{
    const wb = XLSX.read(e.target.result, { type:'binary', cellDates:true });
    const mainSheetName = wb.SheetNames[0];
    const ws = wb.Sheets[mainSheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { defval:'' });
    const parsed = [];
    rows.forEach(row=>{
      const dateKey = findKey(row, ['дата']);
      const resTimeKey = findKey(row, ['время решения']);
      const timeKey = Object.keys(row).find(k => k.toLowerCase().trim().includes('время') && k !== resTimeKey) || null;
      const deptKey = findKey(row, ['подразделение']);
      const roomKey = findKey(row, ['кабинет']);
      const problemKey = findKey(row, ['проблема']);
      const solutionKey = findKey(row, ['решение']);
      const execKey = findKey(row, ['исполнитель']);
      const department = deptKey ? String(row[deptKey]).trim() : '';
      const problem = problemKey ? String(row[problemKey]).trim() : '';
      if(!department && !problem) return;
      parsed.push({
        date: parseFlexibleDate(dateKey ? row[dateKey] : null),
        time: timeKey ? excelTimeToString(row[timeKey]) : '',
        department, room: roomKey ? String(row[roomKey]).trim() : '',
        problem, solution: solutionKey ? String(row[solutionKey]).trim() : '',
        executor: execKey ? String(row[execKey]).trim() : '',
        resolution_time: resTimeKey ? String(row[resTimeKey]).trim() : ''
      });
    });
    // Optional second sheet: executor dictionary
    if(wb.SheetNames.length > 1){
      const ws2 = wb.Sheets[wb.SheetNames[1]];
      const rows2 = XLSX.utils.sheet_to_json(ws2, { defval:'' });
      rows2.forEach(row=>{
        const nameKey = findKey(row, ['фио','исполнител']);
        if(nameKey && row[nameKey]){
          const n = String(row[nameKey]).trim();
          if(n && !state.executors.includes(n)) state.executors.push(n);
        }
      });
    }
    if(parsed.length===0){ toast('Не удалось распознать данные в файле'); return; }
    state.pendingIncidentUpload = parsed;
    renderIncidentPreview(parsed);
  };
  reader.readAsBinaryString(file);
}
function renderIncidentPreview(rows){
  const tbody = document.querySelector('#inPreviewTable tbody');
  tbody.innerHTML = rows.map((r,i)=>`
    <tr><td>${i+1}</td><td>${fmtDate(r.date)}</td><td>${escapeHtml(r.time)}</td><td>${escapeHtml(r.department)}</td><td>${escapeHtml(r.room)}</td><td>${escapeHtml(r.problem)}</td><td>${escapeHtml(r.executor)}</td></tr>
  `).join('');
  document.getElementById('inPreviewWrap').classList.remove('hidden');
}
document.getElementById('inCancelUpload').addEventListener('click', ()=>{
  state.pendingIncidentUpload = [];
  document.getElementById('inPreviewWrap').classList.add('hidden');
  document.getElementById('inFileInput').value = '';
});
document.getElementById('inSaveUpload').addEventListener('click', async ()=>{
  const rows = state.pendingIncidentUpload;
  if(!rows.length) return;
  if(state.connected && state.supabase){
    const payload = rows.map(r=>({
      incident_date:r.date||null, incident_time:r.time||null, department:r.department||null,
      room:r.room||null, problem:r.problem||null, solution:r.solution||null,
      executor:r.executor||null, resolution_time:r.resolution_time||null
    }));
    const { data, error } = await state.supabase.from('incident_reports').insert(payload).select();
    if(error){ toast('Ошибка сохранения в Supabase'); return; }
    data.forEach(d=>state.incidents.unshift({ id:d.id, date:d.incident_date, time:d.incident_time, department:d.department, room:d.room, problem:d.problem, solution:d.solution, executor:d.executor, resolution_time:d.resolution_time }));
    // sync new executors
    if(state.executors.length){
      const existing = new Set((await state.supabase.from('incident_executors').select('full_name')).data?.map(r=>r.full_name)||[]);
      const toAdd = state.executors.filter(n=>!existing.has(n)).map(full_name=>({full_name}));
      if(toAdd.length) await state.supabase.from('incident_executors').insert(toAdd);
    }
  }else{
    rows.forEach(r=>state.incidents.unshift({ ...r, id:nextId() }));
  }
  state.pendingIncidentUpload = [];
  document.getElementById('inPreviewWrap').classList.add('hidden');
  document.getElementById('inFileInput').value = '';
  renderAllViews();
  toast(`Сохранено записей: ${rows.length}`);
});

/* ---------------------------------------------------------------------- */
/* 14. Settings — SQL + colors                                            */
/* ---------------------------------------------------------------------- */
document.getElementById('sqlBlock').textContent = SQL_SCHEMA;
document.getElementById('sqlCopy').addEventListener('click', ()=>{
  navigator.clipboard.writeText(SQL_SCHEMA).then(()=>toast('SQL скопирован'));
});

const COLOR_MAP = {
  cBg:'--bg', cCard:'--card', cSidebar:'--sidebar', cAccent:'--accent', cAccent2:'--accent-2', cText:'--text'
};
function applyColors(map){
  Object.entries(map).forEach(([id, cssVar])=>{
    const val = localStorage.getItem('ga_color_'+id) || document.getElementById(id).value;
    document.getElementById(id).value = val;
    document.documentElement.style.setProperty(cssVar, val);
  });
}
document.getElementById('colorApply').addEventListener('click', ()=>{
  Object.entries(COLOR_MAP).forEach(([id, cssVar])=>{
    const val = document.getElementById(id).value;
    document.documentElement.style.setProperty(cssVar, val);
    localStorage.setItem('ga_color_'+id, val);
  });
  toast('Цветовая схема применена');
});
document.getElementById('colorReset').addEventListener('click', ()=>{
  Object.keys(COLOR_MAP).forEach(id=>localStorage.removeItem('ga_color_'+id));
  document.documentElement.removeAttribute('style');
  const defaults = { cBg:'#f3f5f9', cCard:'#ffffff', cSidebar:'#101a2e', cAccent:'#2563eb', cAccent2:'#f59e0b', cText:'#1b2436' };
  Object.entries(defaults).forEach(([id,v])=>document.getElementById(id).value=v);
  toast('Цвета сброшены');
});

/* ---------------------------------------------------------------------- */
/* 15. Init                                                                */
/* ---------------------------------------------------------------------- */
(function init(){
  applyColors(COLOR_MAP);
  initSupabaseFromStorage();
  goto('overview');
  loadAll();
})();
