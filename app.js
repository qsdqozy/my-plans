'use strict';
const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])), uid=()=>globalThis.crypto?.randomUUID?.()||Math.random().toString(36).slice(2)+Date.now();
const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'), parse=s=>new Date(s+'T12:00:00'), add=(s,n)=>{let d=parse(s);d.setDate(d.getDate()+n);return iso(d)}, today=()=>iso(new Date()), fmt=(s,opts={day:'numeric',month:'long'})=>parse(s).toLocaleDateString('ru-RU',opts), week=s=>add(s,-((parse(s).getDay()+6)%7)), month=s=>s.slice(0,7)+'-01', year=s=>s.slice(0,4)+'-01-01', shiftMonth=(s,n)=>{let d=parse(s),day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+n);let end=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();d.setDate(Math.min(day,end));return iso(d)}, start=(p,s)=>p==='week'?week(s):p==='month'?month(s):p==='year'?year(s):s, end=(p,s)=>p==='week'?add(week(s),6):p==='month'?add(shiftMonth(month(s),1),-1):p==='year'?s.slice(0,4)+'-12-31':s;
const periods={day:'На день',week:'На неделю',month:'На месяц',year:'На год',none:'Без срока'}, repeats={none:'Не повторять',day:'Каждый день',week:'Каждую неделю',month:'Каждый месяц',year:'Каждый год'}, durations={'3d':'3 дня','7d':'1 неделя','1m':'1 месяц','3m':'3 месяца','6m':'6 месяцев','12m':'1 год',forever:'Бессрочно'}, metrics=[['weight','Вес','кг'],['shoulders','Плечи','см'],['chest','Грудь','см'],['arm','Бицепс','см'],['forearm','Предплечье','см'],['wrist','Запястье','см'],['waist','Талия','см'],['thigh','Бедро','см'],['calf','Икра','см']];
let db={tasks:[],states:{},measures:[]};
let cloudReady=false;
window.plannerBridge={get:()=>structuredClone(db),set:(value)=>{db=value;render()},dragging:()=>Boolean(taskDrag),ready:(v)=>{cloudReady=v;if(!v){document.querySelector('.undo-toast')?.remove();document.querySelectorAll('.date-dialog').forEach(d=>d.remove())}},close:()=>{if($('#modal').open)$('#modal').close()},refresh:()=>render(),home:()=>{tab='today';render()}};
let tab='today',planDate=today(),selected=today(),cal=month(selected),filter='day',anchor=today(),stat='week',statAnchor=today(),bodyPeriod='all',metric='weight';
let restoring=false;
const viewState=()=>({tab,planDate,selected,cal,filter,anchor,stat,statAnchor,bodyPeriod,metric});
function rememberView(){if(restoring)return;let view=viewState(),old=history.state;if(old?.planner===3&&JSON.stringify(old.view)===JSON.stringify(view))return;try{history.pushState({planner:3,view,modal:null,depth:0},'')}catch(e){console.warn(e)}}
function rememberModal(route){if(restoring)return;let old=history.state;try{history.pushState({planner:3,view:viewState(),modal:route,depth:(old?.depth||0)+1},'')}catch(e){console.warn(e)}}
function closeModal(all=false){let m=$('#modal');if(m.open)m.close();let h=history.state;if(h?.planner===3&&h.depth>0)history.go(all?-h.depth:-1)}
function restoreNavigation(h){if(!h||h.planner!==3)return;restoring=true;try{({tab,planDate,selected,cal,filter,anchor,stat,statAnchor,bodyPeriod,metric}=h.view);let m=$('#modal');if(m.open)m.close();render();let r=h.modal,t=r?.id&&db.tasks.find(x=>x.id===r.id);if(r?.kind==='bulkmove')bulkMove();else if(r?.kind==='baseline')chooseBaseline();else if(r?.kind==='task'&&(!r.id||t))taskEditor(t||null,r.date);else if(r?.kind==='move'&&t)move(t,r.date);else if(r?.kind==='delete'&&t)remove(t,r.date);else if(r?.kind==='measure'&&(r.id==='new'||db.measures.some(x=>x.id===r.id)))measure(r.id)}finally{restoring=false}}
window.addEventListener('popstate',e=>restoreNavigation(e.state));
function save(){
  if(!cloudReady)return;
  // Do not renumber every task on each save: that creates many competing
  // Firestore writes and makes a single drag vulnerable to stale snapshots.
  let highest=Math.max(-1024,...db.tasks.filter(t=>Number.isFinite(t.sortOrder)).map(t=>t.sortOrder));
  for(const task of db.tasks)if(!Number.isFinite(task.sortOrder))task.sortOrder=(highest+=1024);
  window.plannerCloud?.save(structuredClone(db));
}
function limit(t){if(t.duration==='forever'||!t.duration)return '9999-12-31';return t.duration.endsWith('d')?add(t.date,parseInt(t.duration)-1):add(shiftMonth(t.date,parseInt(t.duration)),-1)}
function occurs(t,d){if(t.period!=='day'||d<t.date||t.until&&d>=t.until||t.skip?.includes(d))return false;if(t.repeat==='none')return d===t.date;if(d>limit(t))return false;let a=parse(t.date),b=parse(d),diff=Math.round((Date.UTC(b.getFullYear(),b.getMonth(),b.getDate())-Date.UTC(a.getFullYear(),a.getMonth(),a.getDate()))/864e5);if(t.repeat==='day')return true;if(t.repeat==='week')return diff%7===0;let m=(b.getFullYear()-a.getFullYear())*12+b.getMonth()-a.getMonth();return (t.repeat==='month'||m%12===0)&&shiftMonth(t.date,m)===d}
function occurrence(t,d){let key=t.id+'@'+d;return {t,d,key,state:db.states[key]||{done:false,subs:[]}}}
function daily(d){return db.tasks.filter(t=>occurs(t,d)).map(t=>occurrence(t,d))}
function goals(p,a){let s=start(p,a);return db.tasks.filter(t=>t.period===p&&(p==='none'||t.date===s)).map(t=>occurrence(t,t.date||'none'))}
function range(a,b){let out=[];for(let d=a;d<=b;d=add(d,1))out.push(d);return out}
function score(items){let n=items.length,k=items.filter(x=>x.state.done).length;return {n,k,p:n?Math.round(k/n*100):0}}
function progress(items,title){let {n,k,p}=score(items);return `<div class="card row"><div class="grow"><h3>${title}</h3><p class="muted">${n?`Выполнено ${k} из ${n}`:'Нет задач'}</p><div class="progress"><span style="width:${p}%"></span></div></div><div class="ring" style="--p:${p}"><b>${p}%</b></div></div>`}
// v0.8.3: persist sortOrder on each task because Firestore does not preserve array order across records.
let copiedTasks=[];
let selecting=false;
const selectedTasks=new Map();
function selectionKey(id,d){return id+'@'+(d||'none')}
function leaveSelection(){selecting=false;selectedTasks.clear();render()}
function selectedEntries(){return [...selectedTasks.values()].filter(e=>db.tasks.some(t=>t.id===e.id))}
function beginSelection(id,d){selecting=true;selectedTasks.set(selectionKey(id,d),{id,d});render()}
function toggleSelection(id,d){const k=selectionKey(id,d);if(selectedTasks.has(k))selectedTasks.delete(k);else selectedTasks.set(k,{id,d});render()}
function selectionToolbar(){return `<div class="selection-toolbar" role="toolbar" aria-label="Действия с выбранными задачами"><b>Выбрано: ${selectedTasks.size}</b><button type="button" data-multi-copy ${selectedTasks.size?'':'disabled'} title="Копировать выбранные">Копировать</button><button type="button" data-multi-move ${selectedTasks.size?'':'disabled'} title="Перенести выбранные">Перенести</button><button type="button" data-selection-close aria-label="Закрыть выбор">×</button></div>`}

function dragHandle(){return `<button type="button" class="drag-handle" aria-label="Перетащить задачу" title="Перетащить задачу"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="5" r="1.7"/><circle cx="15" cy="5" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="19" r="1.7"/><circle cx="15" cy="19" r="1.7"/></svg></button>`}
function list(items,reorder=true){
  const paste=copiedTasks.length&&reorder&&!selecting?`<div class="paste-strip"><span>Скопировано задач: ${copiedTasks.length}</span><button type="button" data-paste-task>Вставить</button><button type="button" class="paste-clear" data-clear-copy aria-label="Очистить копии">×</button></div>`:'';
  const cards=items.map(({t,d,key,state})=>{
    const moved=t.moved?'<span class="tag">Перенесено</span>':'';
    const count=t.subs?.length?`<small>${(state.subs||[]).filter(Boolean).length}/${t.subs.length}</small>`:'';
    const sub=t.subs?.length?`<details class="sub"><summary class="muted">Подзадачи</summary>${t.subs.map((text,i)=>`<div class="row task"><input type="checkbox" aria-label="Подзадача" ${state.subs?.[i]?'checked':''} data-sub="${key}" data-index="${i}"><span class="${state.subs?.[i]?'done':''}">${esc(text)}</span></div>`).join('')}</details>`:'';
    return `<div class="task swipe-item ${selecting&&selectedTasks.has(selectionKey(t.id,d))?'task-selected':''}" data-swipe-task="${t.id}" data-swipe-date="${d}">
      ${swipeAction(`data-quickdelete="${t.id}" data-date="${d}"`)}
      <div class="row">${selecting?`<button type="button" class="select-check ${selectedTasks.has(selectionKey(t.id,d))?'selected':''}" data-select-task="${t.id}" data-date="${d}" aria-pressed="${selectedTasks.has(selectionKey(t.id,d))}">${selectedTasks.has(selectionKey(t.id,d))?'✓':''}</button>`:`<input aria-label="Выполнено" type="checkbox" ${state.done?'checked':''} data-check="${key}">`}
      <button type="button" class="taskname ${state.done?'done':''}" data-edit="${t.id}" data-date="${d}" title="Удерживай, чтобы открыть действия">${esc(t.name)}</button>
      ${moved}${count}${reorder&&!selecting?dragHandle():''}${!selecting?trash(`data-quickdelete="${t.id}" data-date="${d}"`):''}
      </div>${sub}</div>`;
  }).join('');
  return `<div class="card task-list" data-sortable="${reorder&&!selecting?'yes':'no'}">${selecting&&reorder?selectionToolbar():''}${paste}${items.length?cards:'<div class="empty">Нет задач</div>'}</div>`;
}

const button=(txt,attr,cls='')=>`<button class="${cls}" ${attr}>${txt}</button>`, tabs=(obj,value,attr)=>`<div class="tabs">${Object.entries(obj).map(([v,l])=>button(l,`data-${attr}="${v}"`,value===v?'active':'')).join('')}</div>`;
function label(p,a){return p==='day'?fmt(a):p==='week'?fmt(week(a))+' — '+fmt(end(p,a)):p==='month'?fmt(a,{month:'long',year:'numeric'}):p==='year'?a.slice(0,4)+' год':'Без срока'}
function arrows(p,a,attr){return `<div class="row between">${button('‹',`data-${attr}="-1"`,'icon')}<b>${label(p,a)}</b>${button('›',`data-${attr}="1"`,'icon')}</div>`}
function header(title,sub='',plus=false){return `<div class="row between page-header"><div class="page-title"><h1>${title}</h1>${sub?`<p class="muted">${sub}</p>`:''}</div>${plus?button('+','data-new','primary icon'):''}</div>`}
function calendar(){let first=week(cal),last=end('month',cal),days=range(first,add(last,6-((parse(last).getDay()+6)%7)));return header('Календарь')+`<div class="card">${arrows('month',cal,'calshift')}<div class="calendar">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(x=>`<small>${x}</small>`).join('')}${days.map(d=>`<button class="${d===selected?'active':''} ${month(d)!==cal?'dim':''}" data-selectday="${d}">${parse(d).getDate()}${daily(d).length?'<i class="dot"></i>':''}</button>`).join('')}</div></div>`+header(fmt(selected,{weekday:'long',day:'numeric',month:'long'}),'',true)+progress(daily(selected),'Прогресс дня')+list(daily(selected))}
function all(){let items=filter==='day'?daily(anchor):goals(filter,anchor);return header('Все задачи','',true)+tabs(periods,filter,'filter')+(filter==='none'?'':arrows(filter,anchor,'allshift')+progress(items,filter==='day'?'Прогресс дня':'Цели периода'))+list(items)}
function productive(d){let q=score(daily(d));return q.n>0&&q.k*100>=q.n*70}
function plans(){return header('Планы','',true)+`<div class="card daynav">${arrows('day',planDate,'planshift')}<p class="muted dayweekday">${fmt(planDate,{weekday:'long'})}</p>${planDate!==today()?button('К сегодняшнему дню','data-plantoday','wide'):''}</div>`+progress(daily(planDate),'Прогресс дня')+'<h2>Мои задачи</h2>'+list(daily(planDate))+button('+ Добавить задачу','data-new','primary wide')}
function statistics(){let a=start(stat,statAnchor),b=end(stat,statAnchor),days=range(a,b),passed=days.filter(d=>d<=today()),items=passed.flatMap(daily),s=score(items),groups=stat==='week'?days.map(d=>({d,items:d<=today()?daily(d):[],l:fmt(d,{weekday:'short'})})):Array.from({length:stat==='year'?12:Math.ceil(days.length/7)},(_,i)=>{let ds=stat==='year'?days.filter(d=>parse(d).getMonth()===i):days.slice(i*7,i*7+7);return {d:ds[0],items:ds.filter(d=>d<=today()).flatMap(daily),l:stat==='year'?String(i+1):String(i+1)}});let streak=0,d=today();if(!productive(d))d=add(d,-1);for(let i=0;i<3660;i++,d=add(d,-1)){if(!productive(d))break;streak++}return header('Статистика')+tabs({week:'Неделя',month:'Месяц',year:'Год'},stat,'stat')+arrows(stat,statAnchor,'statshift')+`<div class="card"><h3>Ежедневные задачи</h3><p class="big">${s.p}%</p><small>Выполнено ${s.k} из ${s.n}</small><div class="bargraph">${groups.map(g=>`<div class="barcol"><small>${g.items.length?score(g.items).p+'%':'—'}</small><button aria-label="Открыть дату" data-jump="${g.d}" style="height:${Math.max(2,score(g.items).p)}px"></button><small>${g.l}</small></div>`).join('')}</div></div>`+progress(goals(stat,statAnchor),'Цели периода')+`<div class="card"><h3>🔥 ${streak} ${dayWord(streak)}</h3><p class="muted">Серия дней с выполнением от 70%</p></div><h2>История выполнения</h2>`+list(items.filter(x=>x.state.done).reverse(),false)}
function body(){let records=[...db.measures].sort((a,b)=>a.date.localeCompare(b.date));let last=records.at(-1),first=records.find(r=>r.id===db.bodyStart)||records[0];let cutoff=bodyPeriod==='all'?'0000-01-01':bodyPeriod==='7d'?add(today(),-6):shiftMonth(today(),-parseInt(bodyPeriod));let rs=records.filter(r=>r.date>=cutoff&&(!first||r.date>=first.date)&&r.date<=today());let m=metrics.find(x=>x[0]===metric);let points=rs.filter(r=>r.values[metric]!=null);let vals=points.map(r=>r.values[metric]);let low=Math.min(...vals),high=Math.max(...vals);let coords=points.map((r,i)=>[25+i*275/Math.max(1,points.length-1),120-(r.values[metric]-low)/Math.max(high-low,0.5)*90]);return header('Моя форма','Еженедельные замеры')+`<div class="card"><small>Начало отслеживания</small><p>${first?fmt(first.date,{day:'numeric',month:'long',year:'numeric'}):'Добавь первый замер'}</p>${first?button('Изменить начальную точку','data-baseline','wide'):''}</div>`+tabs({'7d':'1 неделя','1m':'1 месяц','3m':'3 месяца','6m':'6 месяцев','12m':'1 год',all:'Всё время'},bodyPeriod,'bodyperiod')+`<div class="card"><h3>Сравнение замеров</h3><table><thead><tr><th>Параметр</th><th>Было</th><th>Сейчас</th><th>Разница</th></tr></thead><tbody>${metrics.map(([k,l,u])=>{let v=rs.filter(r=>r.values[k]!=null).map(r=>r.values[k]),a=v[0],b=v.at(-1),diff=v.length?Math.round((b-a)*100)/100:null;return `<tr><td><button class="taskname" data-metric="${k}">${l}</button></td><td>${a??'—'}</td><td>${b??'—'}</td><td class="pill">${diff==null?'—':(diff>0?'+':'')+diff+' '+u}</td></tr>`}).join('')}</tbody></table></div><div class="card"><h3>Динамика: ${m[1]}</h3>${points.length?`<p class="big">${vals.at(-1)} ${m[2]}</p><svg class="chart" viewBox="0 0 325 150" role="img" aria-label="График замеров">${[30,60,90,120].map(y=>`<path d="M25 ${y}H300" stroke="#383743"/>`).join('')}<polyline points="${coords.map(p=>p.join(',')).join(' ')}" fill="none" stroke="#ab96f5" stroke-width="2.5"/>${coords.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="4" fill="#ab96f5"/>`).join('')}<text x="25" y="145" fill="#a3a2af" font-size="10">${fmt(points[0].date)}</text><text x="300" y="145" text-anchor="end" fill="#a3a2af" font-size="10">${fmt(points.at(-1).date)}</text></svg>`:'<p class="empty">Пока нет замеров за период</p>'}</div>`+button('+ Добавить замеры','data-measure="new"','primary wide')+`<h2>История замеров</h2><div class="card">${records.length?records.reverse().map(r=>`<div class="task swipe-item ${first?.id===r.id?'baseline-row':''}" data-swipe-measure="${r.id}">${swipeAction(`data-delmeasure="${r.id}"`)}<div class="row"><button class="taskname" data-measure="${r.id}">${fmt(r.date,{day:'numeric',month:'long',year:'numeric'})}</button>${trash(`data-delmeasure="${r.id}"`)}</div>${first?.id===r.id?'<small class="pill">Начальная точка</small>':''}</div>`).join(''):'<div class="empty">Нет записей</div>'}</div>`}
const icons={today:'<path d="M3 10l9-7 9 7v11H3z M9 21v-7h6v7"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 11h18"/>',all:'<path d="m3 6 2 2 3-4m3 3h10M3 13l2 2 3-4m3 3h10M3 20h5m3 0h10"/>',stats:'<path d="M4 21V13m5 8V8m5 13V4m5 17V10"/>',body:'<path d="M2 10v4m4-8v12m12-12v12m4-8v4M6 12h12"/>'};
function render(){ if(!cloudReady)return; rememberView(); $('#app').innerHTML=tab==='today'?plans():tab==='calendar'?calendar():tab==='all'?all():tab==='stats'?statistics():tab==='profile'?window.plannerProfile?.view()||'':body();$('#nav').innerHTML=Object.entries({today:'Планы',calendar:'Календарь',all:'Задачи',stats:'Статистика',body:'Форма'}).map(([k,l])=>`<button class="${tab===k?'active':''}" data-tab="${k}"><svg viewBox="0 0 24 24">${icons[k]}</svg>${l}</button>`).join('')+`<button class="profile-nav ${tab==='profile'?'active':''}" data-tab="profile">${window.plannerProfile?.avatar()||'◉'}<span>${esc(window.plannerProfile?.name()||'Профиль')}</span></button>`; if(tab==='profile')window.plannerProfile?.bind(); else {let head=$('#app').querySelector('.page-header');head?.classList.add('mobile-head');head?.insertAdjacentHTML('beforeend',`<button class="mobile-profile" data-tab="profile" aria-label="Профиль">${window.plannerProfile?.avatar()||'◉'}</button>`)}}
function modal(html,route){if(!cloudReady)return;rememberModal(route);let m=$('#modal');m.innerHTML=html;keyboardBackdropGuard=false;enhanceFields(m);if(!m.open){m.tabIndex=-1;m.showModal();m.focus({preventScroll:true})}m.dataset.initial=formSignature(m)}
function taskEditor(t=null,d=null){let p=t?.period||(tab==='all'?filter:'day'),date=t?.date||(tab==='calendar'?selected:tab==='all'?anchor:planDate);modal(`<form id="taskform"><div class="row between"><h2>${t?'Редактировать задачу':'Новая задача'}</h2>${button('×','type="button" data-close','icon')}</div><label class="field">Название<input name="taskTitle" autocomplete="off" required maxlength="200" value="${esc(t?.name)}" placeholder="Название задачи"></label><label class="field">Период<select name="period">${Object.entries(periods).map(([k,l])=>`<option value="${k}" ${p===k?'selected':''}>${l}</option>`).join('')}</select></label><label class="field" id="datefield">Дата / начало периода<input type="date" name="date" value="${date||today()}"></label><div id="repeatfield"><label class="field">Повторять<select name="repeat">${Object.entries(repeats).map(([k,l])=>`<option value="${k}" ${t?.repeat===k?'selected':''}>${l}</option>`).join('')}</select></label><label class="field" id="durationfield" hidden>Продолжительность<select name="duration">${Object.entries(durations).map(([k,l])=>`<option value="${k}" ${(t?.duration||'7d')===k?'selected':''}>${l}</option>`).join('')}</select></label></div><h3>Подзадачи</h3><div id="subfields">${(t?.subs||[]).map(s=>`<label class="field"><input name="sub" autocomplete="off" maxlength="200" value="${esc(s)}" placeholder="Подзадача"></label>`).join('')}</div>${button('+ Добавить подзадачу','type="button" data-addsub','wide')}${button('Сохранить','type="submit"','primary wide')}${t?button('Перенести','type="button" data-move="'+t.id+'" data-date="'+d+'"','wide')+button('Удалить','type="button" data-delete="'+t.id+'" data-date="'+d+'"','danger wide'):''}</form>`,{kind:'task',id:t?.id||null,date:d});let f=$('#taskform');function visibility(){let p=f.period.value;$('#datefield').hidden=p==='none';$('#repeatfield').hidden=p!=='day';$('#durationfield').hidden=f.repeat.value==='none'}f.period.onchange=f.repeat.onchange=visibility;visibility();f.onsubmit=e=>{e.preventDefault();let fd=new FormData(f),p=fd.get('period'),date=p==='none'?'':start(p,fd.get('date'));if(p!=='none'&&!date)return;let obj={...t,id:t?.id||uid(),name:fd.get('taskTitle').trim(),period:p,date,repeat:p==='day'?fd.get('repeat'):'none',duration:fd.get('duration'),subs:fd.getAll('sub').map(s=>s.trim()).filter(Boolean)};if(!obj.name)return;if(t){db.tasks=db.tasks.map(x=>x.id===t.id?obj:x)}else db.tasks.push(obj);save();closeModal(true);render()}}
// A move is forward only when its new period starts strictly after the source period.
function compareMoveForward(oldPeriod,oldDate,newPeriod,newDate){
  if(newPeriod==='none'||oldPeriod==='none'||!oldDate||!newDate)return false;
  return start(newPeriod,newDate)>start(oldPeriod,oldDate);
}
function moveOne(t,d,newPeriod,newDate){
  const oldPeriod=t.period,oldDate=d||t.date;
  const moved=compareMoveForward(oldPeriod,oldDate,newPeriod,newDate);
  const oldState=db.states[t.id+'@'+oldDate];
  if(t.repeat&&t.repeat!=='none'&&oldPeriod==='day'){
    t.skip=[...new Set([...(t.skip||[]),oldDate])];
    const duplicate={...structuredClone(t),id:uid(),repeat:'none',period:newPeriod,date:newDate,moved,skip:[],until:null};
    db.tasks.push(duplicate);
    if(oldState)db.states[duplicate.id+'@'+(newDate||'none')]=structuredClone(oldState);
  }else{
    t.period=newPeriod;t.date=newDate;t.moved=moved;
    if(oldState&&oldDate!==(newDate||'none')){
      db.states[t.id+'@'+(newDate||'none')]=oldState;
      delete db.states[t.id+'@'+oldDate];
    }
  }
}
function move(t,d){modal(`<form id="moveform"><h2>Перенести задачу</h2><p>${esc(t.name)}</p><label class="field">Куда<select name="dest"><option value="${today()}">На сегодня</option><option value="${add(today(),1)}">На завтра</option><option value="custom">Выбрать дату</option><option value="none">Без срока</option></select></label><label class="field">Выбранная дата<input type="date" name="date" value="${add(today(),1)}"></label>${button('Перенести','type="submit"','primary wide')}${button('Отмена','type="button" data-close','wide')}</form>`,{kind:'move',id:t.id,date:d});$('#moveform').onsubmit=e=>{e.preventDefault();const f=new FormData(e.target);let dest=f.get('dest');if(dest==='custom')dest=f.get('date');if(!dest)return;moveOne(t,d,dest==='none'?'none':'day',dest==='none'?'':dest);save();closeModal(true);render()}}
function bulkMove(){
  const entries=selectedEntries();if(!entries.length)return;
  modal(`<form id="bulk-move-form"><h2>Перенести ${entries.length} ${entries.length===1?'задачу':'задач'}</h2><p class="muted">Выбери период, в который перенести выбранные задачи.</p><label class="field">Период<select name="period">${Object.entries(periods).map(([v,n])=>`<option value="${v}">${n}</option>`).join('')}</select></label><label class="field" id="bulk-move-date">Дата / начало периода<input type="date" name="date" value="${today()}"></label>${button('Перенести','type="submit"','primary wide')}${button('Отмена','type="button" data-close','wide')}</form>`,{kind:'bulkmove'});
  const f=$('#bulk-move-form');const update=()=>{$('#bulk-move-date').hidden=f.elements.period.value==='none'};f.elements.period.onchange=update;update();
  f.onsubmit=e=>{e.preventDefault();const fd=new FormData(f),period=fd.get('period'),date=period==='none'?'':start(period,fd.get('date'));if(period!=='none'&&!date)return;
    // Capture source occurrences before mutations, including recurring tasks.
    for(const entry of entries){const t=db.tasks.find(x=>x.id===entry.id);if(t)moveOne(t,entry.d,period,date)}
    selecting=false;selectedTasks.clear();save();closeModal(true);render();showNotice(`Перенесено задач: ${entries.length}`);
  };
}
function remove(t,d){modal(`<form id="deleteform"><h2>Удалить задачу?</h2><p>${esc(t.name)}</p>${t.repeat!=='none'?`<label class="field">Повторения<select name="mode"><option value="one">Только эту задачу</option><option value="future">Эту и все последующие</option><option value="all">Все повторения</option></select></label>`:''}${button('Удалить','type="submit"','danger wide')}${button('Отмена','type="button" data-close','wide')}</form>`,{kind:'delete',id:t.id,date:d});$('#deleteform').onsubmit=e=>{e.preventDefault();let mode=new FormData(e.target).get('mode')||'all';if(mode==='one')t.skip=[...(t.skip||[]),d];else if(mode==='future')t.until=d;else{db.tasks=db.tasks.filter(x=>x.id!==t.id);Object.keys(db.states).filter(k=>k.startsWith(t.id+'@')).forEach(k=>delete db.states[k])}save();closeModal(true);render()}}
function measure(id){let r=db.measures.find(x=>x.id===id);modal(`<form id="measureform"><h2>${r?'Редактировать замеры':'Новые замеры'}</h2><label class="field">Дата<input name="date" type="date" required max="${today()}" value="${r?.date||today()}"></label>${metrics.map(([k,l,u])=>`<label class="metric"><span>${l}</span><input name="${k}" type="text" inputmode="decimal" autocomplete="off" data-decimal maxlength="7" value="${r?.values[k]??''}" placeholder="—"><small>${u}</small></label>`).join('')}${button('Сохранить замеры','type="submit"','primary wide')}${r?button('Удалить запись','type="button" data-delmeasure="'+id+'"','danger wide'):''}${button('Отмена','type="button" data-close','wide')}</form>`,{kind:'measure',id});$('#measureform').onsubmit=e=>{e.preventDefault();let f=new FormData(e.target),values={};metrics.forEach(([k])=>{if(f.get(k)!=='')values[k]=Number(String(f.get(k)).replace(',','.'))});if(Object.values(values).some(v=>!Number.isFinite(v)||v<=0||v>1000)){alert('Введите корректные положительные значения до 1000');return}if(!Object.keys(values).length){alert('Введи хотя бы один замер');return}let date=f.get('date'),existing=db.measures.find(x=>x.date===date&&x.id!==id);if(existing&&!confirm('Обновить существующую запись за эту дату?'))return;db.measures=db.measures.filter(x=>x.id!==id&&x.date!==date);db.measures.push({id:r?.id||existing?.id||uid(),date,values:{...existing?.values,...values}});save();closeModal(true);render()}}
function shift(p,a,n){return p==='day'?add(a,n):p==='week'?add(a,n*7):shiftMonth(a,n*(p==='year'?12:1))}
document.addEventListener('click',e=>{let b=e.target.closest('button');if(!b||!cloudReady)return;let x=b.dataset;if(x.tab){hideTaskMenu();selecting=false;selectedTasks.clear();tab=x.tab;render();window.scrollTo(0,0)}else if('pasteTask'in x){pasteTask()}else if('clearCopy'in x){copiedTasks=[];render()}else if('selectTask'in x){toggleSelection(x.selectTask,x.date)}else if('selectionClose'in x){leaveSelection()}else if('multiCopy'in x){bulkCopy()}else if('multiMove'in x){bulkMove()}else if('new'in x)taskEditor();else if(x.edit){if(selecting)toggleSelection(x.edit,x.date);else taskEditor(db.tasks.find(t=>t.id===x.edit),x.date)}else if('close'in x)requestClose();else if('addsub'in x)$('#subfields').insertAdjacentHTML('beforeend','<label class="field"><input name="sub" autocomplete="off" maxlength="200" placeholder="Подзадача"></label>');else if(x.move)move(db.tasks.find(t=>t.id===x.move),x.date);else if(x.delete)remove(db.tasks.find(t=>t.id===x.delete),x.date);else if(x.selectday){selected=x.selectday;cal=month(selected);render()}else if(x.planshift){planDate=add(planDate,Number(x.planshift));render()}else if('plantoday'in x){planDate=today();render()}else if(x.calshift){cal=shiftMonth(cal,Number(x.calshift));render()}else if(x.filter){filter=x.filter;anchor=today();render()}else if(x.allshift){anchor=shift(filter,anchor,Number(x.allshift));render()}else if(x.stat){stat=x.stat;statAnchor=today();render()}else if(x.statshift){statAnchor=shift(stat,statAnchor,Number(x.statshift));render()}else if(x.jump){tab='calendar';selected=x.jump;cal=month(selected);render()}else if(x.bodyperiod){bodyPeriod=x.bodyperiod;render()}else if(x.metric){metric=x.metric;render()}else if(x.measure)measure(x.measure);else if(x.delmeasure)deleteMeasure(x.delmeasure);else if(x.quickdelete)quickDelete(x.quickdelete,x.date);else if('baseline'in x)chooseBaseline()});
document.addEventListener('change',e=>{let x=e.target.dataset,k=x.check||x.sub;if(!k||!cloudReady)return;let state=db.states[k]||{done:false,subs:[]},t=db.tasks.find(t=>t.id===k.split('@')[0]);if(x.check){state.done=e.target.checked;if(t?.subs?.length)state.subs=t.subs.map(()=>state.done)}else{state.subs[Number(x.index)]=e.target.checked;state.done=t.subs.every((_,i)=>state.subs[i])}db.states[k]=state;save();let open=[...document.querySelectorAll('details')].map((d,i)=>d.open?i:-1);render();document.querySelectorAll('details').forEach((d,i)=>{if(open.includes(i))d.open=true})});
let swipeStart=null;
$('#app').addEventListener('touchstart',e=>{swipeStart=null;if(tab!=='today'||$('#modal').open||e.touches.length!==1||e.target.closest('input,button,select,textarea,summary,.swipe-item'))return;let t=e.touches[0];swipeStart={x:t.clientX,y:t.clientY}}, {passive:true});
$('#app').addEventListener('touchcancel',()=>{swipeStart=null},{passive:true});
$('#app').addEventListener('touchend',e=>{if(!swipeStart)return;let t=e.changedTouches[0],dx=t.clientX-swipeStart.x,dy=t.clientY-swipeStart.y;swipeStart=null;if(tab==='today'&&Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.5){planDate=add(planDate,dx<0?1:-1);render()}},{passive:true});
$('#modal').addEventListener('cancel',e=>{e.preventDefault();requestClose()});
function dayWord(n){return n%100>=11&&n%100<=14?'дней':n%10===1?'день':n%10>=2&&n%10<=4?'дня':'дней'}
function trash(attr){return `<button type="button" class="trash" aria-label="Удалить" ${attr}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/></svg></button>`}
function swipeAction(attr){return `<button type="button" class="swipe-reveal" aria-label="Удалить запись" ${attr}>${trashSvg()}</button>`}
function trashSvg(){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/></svg>`}
function formSignature(m){let f=m.querySelector('form');return f?JSON.stringify([...new FormData(f)]):''}
function requestClose(){let m=$('#modal');if(m.dataset.initial!==formSignature(m)&&!confirm('Закрыть без сохранения изменений?'))return;closeModal()}
// On touch devices, the first blank-space tap dismisses the keyboard,
// including a tap on the backdrop. Only a second backdrop tap closes the form.
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.matches('#modal input:not([type=hidden]):not([type=checkbox])')&&!e.target.matches('button')){
    e.preventDefault();e.target.blur();
  }
},true);
function focusedTextField(){const a=document.activeElement;return a&&a.matches('input:not([type=hidden]):not([type=checkbox]),textarea')?a:null}
$('#modal').addEventListener('pointerdown',e=>{
  const focused=focusedTextField();if(!focused)return;
  if(e.target===focused||e.target.closest('button,select,input,textarea,a,[role=button]'))return;
  focused.blur();
  if(e.target===$('#modal')){e.preventDefault();e.stopImmediatePropagation();keyboardBackdropGuard=true}
},true);
let keyboardBackdropGuard=false;
$('#modal').addEventListener('click',e=>{if(keyboardBackdropGuard){keyboardBackdropGuard=false;return}if(e.target!==$('#modal'))return;let r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)requestClose()});
function chooseBaseline(){let rs=[...db.measures].sort((a,b)=>a.date.localeCompare(b.date));modal(`<h2>Начальная точка</h2><p class="muted">Выбери замер для сравнения</p>${rs.map(r=>button(fmt(r.date,{day:'numeric',month:'long',year:'numeric'}),`data-setbaseline="${r.id}"`,'wide '+((db.bodyStart||rs[0]?.id)===r.id?'primary':''))).join('')}${button('Отмена','data-close','wide')}`,{kind:'baseline'})}
document.addEventListener('click',e=>{let b=e.target.closest('[data-setbaseline]');if(!b)return;db.bodyStart=b.dataset.setbaseline;save();closeModal(true);render()});
let undoTimer;
function toastUndo(fn){clearTimeout(undoTimer);document.querySelector('.undo-toast')?.remove();let el=document.createElement('div');el.className='undo-toast';el.innerHTML='<span>Запись удалена</span><button>Отменить</button>';document.body.append(el);el.querySelector('button').onclick=()=>{clearTimeout(undoTimer);el.remove();fn()};undoTimer=setTimeout(()=>el.remove(),6500)}
function quickDelete(id,d){let t=db.tasks.find(x=>x.id===id);if(!t)return;if(t.repeat!=='none'){remove(t,d);return}let saved=structuredClone(t),states=Object.fromEntries(Object.entries(db.states).filter(([k])=>k.startsWith(id+'@')));db.tasks=db.tasks.filter(x=>x.id!==id);Object.keys(states).forEach(k=>delete db.states[k]);save();render();toastUndo(()=>{if(!cloudReady||db.tasks.some(x=>x.id===id))return;db.tasks.push(saved);Object.assign(db.states,states);save();render()})}
function deleteMeasure(id){let r=db.measures.find(x=>x.id===id);if(!r)return;let rs=[...db.measures].sort((a,b)=>a.date.localeCompare(b.date)),initial=(db.bodyStart||rs[0]?.id)===id,prev=db.bodyStart;if(initial&&!confirm('Удалить начальный замер? Начальной точкой станет самый ранний оставшийся замер, если не выбрать другую дату.'))return;db.measures=db.measures.filter(x=>x.id!==id);if(initial)db.bodyStart=null;save();if($('#modal').open)closeModal(true);render();toastUndo(()=>{if(!cloudReady||db.measures.some(x=>x.id===id||x.date===r.date))return;db.measures.push(r);if(initial)db.bodyStart=prev||id;save();render()});if(initial&&db.measures.length&&!$('#modal').open&&!(history.state?.depth>0))chooseBaseline()}
// The swipe has two stable states: closed (0) or action exposed (-64px).
// Never retain partial drag offsets after releasing the finger.
let itemSwipe=null, suppressClick=0, swipeCloseTimer=null;
function closeSwipes(except=null){clearTimeout(swipeCloseTimer);document.querySelectorAll('.swipe-open').forEach(el=>{if(el!==except){el.classList.remove('swipe-open');el.style.removeProperty('--swipe')}})}
function openSwipe(item){closeSwipes(item);item.style.removeProperty('--swipe');item.classList.add('swipe-open');clearTimeout(swipeCloseTimer);swipeCloseTimer=setTimeout(()=>closeSwipes(),2000)}
$('#app').addEventListener('touchstart',e=>{
  const item=e.target.closest('.swipe-item');
  if(e.target.closest('.drag-handle')){itemSwipe=null;return}
  itemSwipe=(item&&e.touches.length===1)?{item,x:e.touches[0].clientX,y:e.touches[0].clientY,open:item.classList.contains('swipe-open'),direction:null}:null;
},{passive:true});
$('#app').addEventListener('touchmove',e=>{
  if(!itemSwipe||e.touches.length!==1)return;
  const t=e.touches[0], dx=t.clientX-itemSwipe.x,dy=t.clientY-itemSwipe.y;
  if(!itemSwipe.direction&&Math.max(Math.abs(dx),Math.abs(dy))>10)itemSwipe.direction=Math.abs(dx)>Math.abs(dy)*1.3?'horizontal':'vertical';
  if(itemSwipe.direction==='vertical'){itemSwipe.item.style.removeProperty('--swipe');itemSwipe=null;return}
  if(itemSwipe.direction==='horizontal'){
    const offset=Math.min(0,Math.max(-64,(itemSwipe.open?-64:0)+dx));
    itemSwipe.item.style.setProperty('--swipe',offset+'px');
  }
},{passive:true});
$('#app').addEventListener('touchend',e=>{
  if(!itemSwipe)return;
  const {item,x,y,open,direction}=itemSwipe;itemSwipe=null;
  const t=e.changedTouches[0],dx=t.clientX-x,dy=t.clientY-y;
  item.style.removeProperty('--swipe');
  if(direction!=='horizontal'||Math.abs(dx)<12||Math.abs(dx)<Math.abs(dy)*1.2)return;
  suppressClick=Date.now()+360;
  if(open&&dx>20)closeSwipes();
  else if(!open&&dx<-60)openSwipe(item);
  else if(open&&dx<0)openSwipe(item);
  else if(!open)closeSwipes();
},{passive:true});
$('#app').addEventListener('touchcancel',()=>{itemSwipe?.item.style.removeProperty('--swipe');itemSwipe=null},{passive:true});
// A tap outside the open row closes the swipe action.
document.addEventListener('pointerdown',e=>{
  if(!e.target.closest('.swipe-open')&&document.querySelector('.swipe-open'))closeSwipes();
},{capture:true});
document.addEventListener('click',e=>{if(Date.now()<suppressClick&&!e.target.closest('.task-copy-menu,.paste-strip')){e.preventDefault();e.stopImmediatePropagation()}},true);

// v0.8: copy/paste the task, not just its text. Completion state is never copied.
function taskPasteDestination(){
  if(tab==='today')return {period:'day',date:planDate};
  if(tab==='calendar')return {period:'day',date:selected};
  if(tab==='all')return {period:filter,date:filter==='none'?'':start(filter,anchor)};
  return null;
}
function pasteTask(){
  if(!copiedTasks.length||!cloudReady)return;
  const dest=taskPasteDestination();
  if(!dest){alert('Открой «Планы», «Календарь» или «Задачи» для вставки');return}
  for(const copied of copiedTasks){
    const obj=structuredClone(copied);
    delete obj.skip;delete obj.until;delete obj.moved;
    obj.id=uid();obj.period=dest.period;obj.date=dest.date;
    obj.repeat=dest.period==='day'?obj.repeat||'none':'none';
    obj.sortOrder=undefined;
    db.tasks.push(obj); // existing item states are intentionally not copied
  }
  const n=copiedTasks.length;
  hideTaskMenu();save();render();showNotice(`Добавлено копий: ${n}`);
}
function bulkCopy(){
  const entries=selectedEntries();if(!entries.length)return;
  copiedTasks=entries.map(e=>structuredClone(db.tasks.find(t=>t.id===e.id))).filter(Boolean);
  selecting=false;selectedTasks.clear();render();showNotice(`Скопировано задач: ${copiedTasks.length}. Выбери дату и нажми «Вставить»`);
}
let taskMenu=null, nameHold=null;
function hideTaskMenu(){taskMenu?.remove();taskMenu=null}
function showNotice(message){
  document.querySelector('.copy-notice')?.remove();
  const toast=document.createElement('div');toast.className='copy-notice';toast.textContent=message;
  document.body.append(toast);setTimeout(()=>toast.remove(),2200);
}
function showTaskMenu(taskId,x,y,d){
  const t=db.tasks.find(q=>q.id===taskId);if(!t)return;
  hideTaskMenu();closeSwipes();
  const el=document.createElement('div');el.className='task-copy-menu';el.setAttribute('role','menu');
  el.innerHTML='<button type="button" role="menuitem" data-menu-copy><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>Копировать задачу</button><button type="button" role="menuitem" data-menu-select>Выбрать несколько</button>';
  document.body.append(el);
  const w=el.offsetWidth,h=el.offsetHeight;
  el.style.left=Math.max(10,Math.min(innerWidth-w-10,x-w/2))+'px';
  el.style.top=Math.max(10,Math.min(innerHeight-h-10,y-h-10))+'px';
  el.querySelector('[data-menu-copy]').addEventListener('click',()=>{
    copiedTasks=[structuredClone(t)];hideTaskMenu();suppressClick=Date.now()+650;
    render();showNotice('Задача скопирована — выбери дату и нажми «Вставить»');
  });
  el.querySelector('[data-menu-select]').addEventListener('click',()=>{hideTaskMenu();suppressClick=0;beginSelection(t.id,d||t.date)});
  taskMenu=el;
}
// Names keep short-tap edit behavior, but a long press invokes the copy menu.
$('#app').addEventListener('pointerdown',e=>{
  const btn=e.target.closest('.taskname');if(!btn||e.button!==0||selecting)return;
  clearTimeout(nameHold?.timer);
  const startX=e.clientX,startY=e.clientY;
  const state={id:btn.dataset.edit,x:startX,y:startY,pointerId:e.pointerId,started:false};
  state.timer=setTimeout(()=>{if(nameHold!==state)return;state.started=true;suppressClick=Date.now()+1000;showTaskMenu(state.id,state.x,state.y,btn.dataset.date)},530);
  nameHold=state;
},{passive:true});
document.addEventListener('pointermove',e=>{
  if(nameHold&&e.pointerId===nameHold.pointerId&&Math.hypot(e.clientX-nameHold.x,e.clientY-nameHold.y)>11){clearTimeout(nameHold.timer);nameHold=null}
},{passive:true});
function stopNameHold(){clearTimeout(nameHold?.timer);nameHold=null}
document.addEventListener('pointerup',stopNameHold,{passive:true});
document.addEventListener('pointercancel',stopNameHold,{passive:true});
$('#app').addEventListener('contextmenu',e=>{
  const name=e.target.closest('.taskname[data-edit]');if(!name||selecting)return;
  e.preventDefault();suppressClick=Date.now()+850;showTaskMenu(name.dataset.edit,e.clientX,e.clientY,name.dataset.date);
});
document.addEventListener('pointerdown',e=>{if(taskMenu&&!e.target.closest('.task-copy-menu,.paste-strip'))hideTaskMenu()},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')hideTaskMenu()});

// Optional iOS-style paste menu on an empty part of the task list.
function showPasteMenu(x,y){
  if(!copiedTasks.length||!taskPasteDestination())return;
  hideTaskMenu();
  const el=document.createElement('div');el.className='task-copy-menu';el.setAttribute('role','menu');
  el.innerHTML='<button type="button" role="menuitem" data-menu-paste>Вставить задачу</button>';
  document.body.append(el);
  el.style.left=Math.max(10,Math.min(innerWidth-el.offsetWidth-10,x-el.offsetWidth/2))+'px';
  el.style.top=Math.max(10,Math.min(innerHeight-el.offsetHeight-10,y-el.offsetHeight-10))+'px';
  el.querySelector('button').onclick=()=>pasteTask();
  taskMenu=el;
}
let pasteHold=null;
$('#app').addEventListener('pointerdown',e=>{
  if(!copiedTasks.length||e.button!==0||!e.target.closest('.task-list')||e.target.closest('button,input,select,summary,.swipe-item,.paste-strip'))return;
  const h={pointerId:e.pointerId,x:e.clientX,y:e.clientY};
  h.timer=setTimeout(()=>{if(pasteHold!==h)return;suppressClick=Date.now()+850;showPasteMenu(h.x,h.y)},520);
  pasteHold=h;
});
document.addEventListener('pointermove',e=>{
  if(pasteHold&&e.pointerId===pasteHold.pointerId&&Math.hypot(e.clientX-pasteHold.x,e.clientY-pasteHold.y)>12){clearTimeout(pasteHold.timer);pasteHold=null}
},{passive:true});
function stopPasteHold(){clearTimeout(pasteHold?.timer);pasteHold=null}
document.addEventListener('pointerup',stopPasteHold,{passive:true});
document.addEventListener('pointercancel',stopPasteHold,{passive:true});

// v0.8.2 — reorder without moving/removing the pressed handle or any task in the DOM.
// This avoids iOS Safari canceling the gesture when the original pointer target vanishes.
// Rows only receive a temporary visual transform; the task array and DOM are updated on release.
let taskDrag=null;
function dragCandidate(drag,clientY){
  // Use pointer-to-row relative offset so picking up a task anywhere on the
  // handle doesn't instantly shift its insertion slot.
  const desiredCenter=clientY-drag.grabOffsetY+drag.initialRect.height/2;
  const deltaScroll=scrollY-drag.scrollAtStart;
  let slot=0;
  for(const entry of drag.otherRows){
    if(desiredCenter>=entry.center-deltaScroll)slot++;
  }
  return slot;
}
function showDragSlot(drag,index){
  if(drag.slot===index)return;
  drag.slot=index;
  const {sourceIndex,sourceHeight,rows,source}=drag;
  rows.forEach((row,i)=>{
    if(row===source)return;
    const shift=index<sourceIndex && i>=index && i<sourceIndex ? sourceHeight :
      index>sourceIndex && i>sourceIndex && i<=index ? -sourceHeight : 0;
    row.style.transform=shift?`translate3d(0,${shift}px,0)`:'';
  });
  const marker=drag.marker;
  let y;
  // Original rects are stable; transformed neighbors are not used for hit testing.
  if(index<sourceIndex){y=drag.rects[index].top}
  else if(index>sourceIndex){y=drag.rects[index].bottom}
  else {y=drag.initialRect.top}
  marker.style.top=Math.round(y-2-(scrollY-drag.scrollAtStart))+'px';
  marker.style.left=drag.initialRect.left+'px';
  marker.style.width=drag.initialRect.width+'px';
  marker.style.opacity=index===sourceIndex?'0':'1';
}
function moveTaskByVisibleOrder(ids,sourceId){
  // First establish the *exact* final global sequence, preserving tasks not
  // visible in this particular day/filter in their existing slots.
  const visible=new Set(ids), byId=new Map(db.tasks.map(t=>[t.id,t]));
  let next=0;
  const ordered=db.tasks.map(t=>visible.has(t.id)?byId.get(ids[next++]):t);
  const index=ordered.findIndex(t=>t.id===sourceId);
  if(index<0)return false;
  const moving=ordered[index];
  const lower=index?ordered[index-1].sortOrder:null;
  const upper=index<ordered.length-1?ordered[index+1].sortOrder:null;
  // Only one task's rank normally changes: a single atomic Firestore write.
  let rank;
  if(lower===null&&upper===null)rank=0;
  else if(lower===null)rank=upper-1024;
  else if(upper===null)rank=lower+1024;
  else rank=(lower+upper)/2;
  if(!Number.isFinite(rank)||lower!==null&&rank<=lower||upper!==null&&rank>=upper){
    // Extremely unlikely precision exhaustion or legacy duplicate ranks.
    ordered.forEach((t,i)=>{t.sortOrder=i*1024});
  }else moving.sortOrder=rank;
  db.tasks=ordered;
  return true;
}
function releaseTaskDrag(commit){
  const drag=taskDrag;if(!drag)return;
  taskDrag=null;
  try{if(drag.handle.hasPointerCapture?.(drag.pointerId))drag.handle.releasePointerCapture(drag.pointerId)}catch(_){}
  drag.source.classList.remove('drag-source');
  for(const row of drag.rows){row.style.transform='';row.classList.remove('drag-reordering')}
  drag.ghost.remove();drag.marker.remove();
  suppressClick=Date.now()+500;
  if(commit&&drag.moved&&drag.slot!==drag.sourceIndex){
    const ids=drag.rows.map(row=>row.dataset.swipeTask);
    ids.splice(drag.sourceIndex,1);
    ids.splice(drag.slot,0,drag.id);
    if(moveTaskByVisibleOrder(ids,drag.id))save();
  }
  // A queued snapshot must never displace a still-held task. Reconcile only
  // after release; local outstanding writes remain authoritative until ack.
  window.plannerCloud?.onDragEnd?.();
  render();
}
let dragHold=null;
function cancelDragHold(){if(dragHold){clearTimeout(dragHold.timer);dragHold=null}}
function startTaskDrag(handle,e){
   if(taskDrag||!handle.isConnected||!cloudReady||selecting)return;
   const source=handle.closest('.swipe-item'),list=source?.closest('.task-list');
   if(!source||list?.dataset.sortable!=='yes')return;
   hideTaskMenu();closeSwipes();
   const rows=[...list.querySelectorAll(':scope > .swipe-item')];
   const sourceIndex=rows.indexOf(source);if(sourceIndex<0)return;
   const initialRect=source.getBoundingClientRect();
   const line=source.querySelector(':scope > .row');
   const lineRect=line.getBoundingClientRect();
   const ghost=document.createElement('div');ghost.className='drag-ghost';
   ghost.append(line.cloneNode(true));
   ghost.style.width=initialRect.width+'px';ghost.style.height=lineRect.height+'px';
   ghost.style.left=initialRect.left+'px';ghost.style.top=lineRect.top+'px';
   ghost.querySelectorAll('input,button').forEach(el=>{el.tabIndex=-1});
   const marker=document.createElement('div');marker.className='drag-insertion-line';
   document.body.append(ghost,marker);
   const otherRows=rows.filter(el=>el!==source).map(el=>({
     element:el,center:(el.getBoundingClientRect().top+el.getBoundingClientRect().bottom)/2
   }));
   taskDrag={handle,source,list,rows,otherRows,marker,ghost,initialRect,
     rects:rows.map(row=>row.getBoundingClientRect()),
     sourceHeight:initialRect.height,sourceIndex,slot:sourceIndex,
     grabOffsetY:e.clientY-initialRect.top,
     id:source.dataset.swipeTask,pointerId:e.pointerId,startY:e.clientY,
     startX:e.clientX,scrollAtStart:scrollY,moved:false};
   source.classList.add('drag-source');
   rows.forEach(row=>{if(row!==source)row.classList.add('drag-reordering')});
   try{handle.setPointerCapture(e.pointerId)}catch(_){}
   if(navigator.vibrate)navigator.vibrate(12);
}
$('#app').addEventListener('pointerdown',e=>{
  const handle=e.target.closest('.drag-handle');
  if(!handle||e.button!==0||!cloudReady||taskDrag||selecting)return;
  cancelDragHold();
  const h={pointerId:e.pointerId,x:e.clientX,y:e.clientY,handle};
  h.timer=setTimeout(()=>{if(dragHold!==h)return;dragHold=null;startTaskDrag(handle,e)},450);
  dragHold=h;
});
window.addEventListener('pointermove',e=>{
  const h=dragHold;
  if(h&&e.pointerId===h.pointerId&&Math.hypot(e.clientX-h.x,e.clientY-h.y)>10)cancelDragHold();
},{passive:true});
window.addEventListener('pointerup',cancelDragHold);
window.addEventListener('pointercancel',cancelDragHold);
window.addEventListener('blur',cancelDragHold);
window.addEventListener('pointermove',e=>{
  const drag=taskDrag;if(!drag||e.pointerId!==drag.pointerId)return;
  if(e.cancelable)e.preventDefault();
  const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
  if(Math.hypot(dx,dy)>9)drag.moved=true;
  drag.ghost.style.transform=`translate3d(${dx}px,${dy}px,0)`;
  if(drag.moved)showDragSlot(drag,dragCandidate(drag,e.clientY));
  const viewport=window.visualViewport?.height||innerHeight;
  if(e.clientY>viewport-65)window.scrollBy(0,9);
  else if(e.clientY<65)window.scrollBy(0,-9);
},{passive:false});
window.addEventListener('pointerup',e=>{
  if(taskDrag&&e.pointerId===taskDrag.pointerId)releaseTaskDrag(true);
});
window.addEventListener('pointercancel',e=>{
  if(taskDrag&&e.pointerId===taskDrag.pointerId)releaseTaskDrag(false);
});
window.addEventListener('blur',()=>releaseTaskDrag(false));

function enhanceFields(root){root.querySelectorAll('input[type=date]').forEach(input=>{input.type='hidden';let b=document.createElement('button');b.type='button';b.className='date-trigger';let update=()=>{b.textContent=input.value?fmt(input.value,{day:'numeric',month:'long',year:'numeric'}):'Выбрать дату'};update();input.after(b);b.onclick=()=>openDate(input,update)});root.querySelectorAll('input[data-decimal]').forEach(i=>i.addEventListener('input',()=>{let s=i.value.replace(/[^0-9.,]/g,'').replace(/([.,].*)[.,]/g,'$1');i.value=s}));}
function openDate(input,update){let chosen=input.value||today(),current=month(chosen);let d=document.createElement('dialog');d.className='date-dialog';document.body.append(d);function shut(){d.close();d.remove()}function draw(){let first=week(current),last=end('month',current);d.innerHTML=`<div class="row between"><button data-delta="-1" aria-label="Предыдущий месяц">‹</button><b>${fmt(current,{month:'long',year:'numeric'})}</b><button data-delta="1" aria-label="Следующий месяц">›</button></div><div class="calendar">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(x=>`<small>${x}</small>`).join('')}${range(first,add(last,6-((parse(last).getDay()+6)%7))).map(s=>`<button type="button" data-pick="${s}" class="${s===chosen?'active':''} ${month(s)!==current?'dim':''}" ${input.max&&s>input.max?'disabled':''}>${parse(s).getDate()}</button>`).join('')}</div><div class="row between"><button data-cancel>Отмена</button><button class="primary" data-ok>Готово</button></div>`}d.onclick=e=>{let b=e.target.closest('button');if(b){if(b.dataset.delta){current=shiftMonth(current,+b.dataset.delta);draw()}else if(b.dataset.pick){chosen=b.dataset.pick;draw()}else if('cancel'in b.dataset)shut();else if('ok'in b.dataset){input.value=chosen;update();shut()}}else if(e.target===d){let r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)shut()}};d.oncancel=e=>{e.preventDefault();shut()};draw();d.showModal();d.tabIndex=-1;d.focus({preventScroll:true})}
if(history.state?.planner===3)restoreNavigation(history.state);else{try{history.replaceState({planner:3,view:viewState(),modal:null,depth:0},'')}catch(e){console.warn(e)}render()}
if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).catch(console.warn);

window.plannerSplash=function(text){let el=$('#account');el.className='account';el.innerHTML=`<div class="splash"><div class="splash-ring"><div class="login-logo">✓</div></div><h1>Мои планы</h1><p id="sync-status" role="status">${esc(text)}</p></div>`};
// Keep the active form within the visual viewport on mobile keyboards.
if(window.visualViewport){const fit=()=>document.documentElement.style.setProperty('--keyboard-height',Math.max(160,visualViewport.height-24)+'px');visualViewport.addEventListener('resize',fit);fit()}
document.addEventListener('gesturestart',e=>e.preventDefault(),{passive:false});document.addEventListener('gesturechange',e=>e.preventDefault(),{passive:false});
