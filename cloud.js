import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, onAuthStateChanged, setPersistence, browserLocalPersistence, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, GoogleAuthProvider, signInWithPopup, signOut, updateProfile } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot, writeBatch, waitForPendingWrites, setDoc } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
const config={apiKey:'AIzaSyD-r9uq_7_sjPRUTZCHreLDt82qcGJAysc',authDomain:'my-plans-a7332.firebaseapp.com',projectId:'my-plans-a7332',storageBucket:'my-plans-a7332.firebasestorage.app',messagingSenderId:'401833256351',appId:'1:401833256351:web:b1a5d9ac231f39610a49aa'};
const app=initializeApp(config), auth=getAuth(app), store=initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
const account=document.querySelector('#account'), main=document.querySelector('#app'), nav=document.querySelector('#nav'), bridge=window.plannerBridge;
let profileUnsub=null, guest=false, profile={}, syncText='Загрузка…', user=null, unsub=null, ready=false, baseline=new Map(), mode='login', generation=0, pending=0;
let queuedSnapshot=null, desiredWrites=null, saveLoop=null, expectedAck=null;
const empty=()=>({tasks:[],states:{},measures:[]});
// Firestore may return object fields in a different key order.
function canonical(x){
  if(Array.isArray(x))return x.map(canonical);
  if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
  return x;
}
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
function flatten(data){const m=new Map();for(const t of data.tasks)m.set('task_'+t.id,{kind:'task',key:t.id,value:t});for(const [k,v] of Object.entries(data.states))m.set('state_'+k,{kind:'state',key:k,value:v});if(data.bodyStart)m.set('body_start',{kind:'bodyStart',value:data.bodyStart});for(const r of data.measures)m.set('measure_'+r.id,{kind:'measure',key:r.id,value:r});return m}
function expand(m){
  const d=empty();
  for(const r of m.values()){
    if(r.kind==='task')d.tasks.push(r.value);
    else if(r.kind==='state')d.states[r.key]=r.value;
    else if(r.kind==='measure')d.measures.push(r.value);
    else if(r.kind==='bodyStart')d.bodyStart=r.value;
  }
  // Existing accounts may have tasks without sortOrder (v0.8.2 and older).
  // They keep their relative order; ranked tasks are restored from Firebase.
  d.tasks.sort((a,b)=>{
    const ai=Number.isFinite(a.sortOrder)?a.sortOrder:Number.MAX_SAFE_INTEGER;
    const bi=Number.isFinite(b.sortOrder)?b.sortOrder:Number.MAX_SAFE_INTEGER;
    return ai-bi;
  });
  return d;
}
function status(s){syncText=s;const el=document.querySelector('#sync-status');if(el)el.textContent=s}
function err(e){const codes={'auth/invalid-credential':'Неверная почта или пароль.','auth/email-already-in-use':'Этот адрес уже зарегистрирован.','auth/weak-password':'Пароль должен содержать не менее 6 символов.','auth/popup-blocked':'Разрешите всплывающие окна или войдите по почте.','auth/network-request-failed':'Нет подключения к интернету.','auth/popup-closed-by-user':'Окно входа закрыто.','auth/invalid-email':'Проверьте адрес почты.'};return codes[e.code]||('Ошибка: '+(e.code||e.message))}
function showLogin(message=''){account.hidden=false;guest=false;ready=false;bridge.ready(false);bridge.close();main.hidden=true;nav.hidden=true;account.className='account login';account.innerHTML=`<div class="login-card"><div class="login-logo">✓</div><h1>Мои планы</h1><p class="muted">Все твои задачи в одном месте</p><form id="authform">${mode==='register'?'<label class="field">Имя<input name="displayName" maxlength="60" required autocomplete="name"></label>':''}<label class="field">Электронная почта<input type="email" name="email" required autocomplete="email"></label>${mode==='reset'?'':`<label class="field">Пароль<input type="password" name="password" required minlength="6" autocomplete="${mode==='register'?'new-password':'current-password'}"></label>`}<button class="primary wide">${mode==='register'?'Создать аккаунт':mode==='reset'?'Отправить письмо':'Войти'}</button></form><p id="auth-message" role="status" class="muted"></p>${mode==='login'?'<button id="google" class="wide">Войти через Google</button><button id="register" class="wide">Создать аккаунт</button><button id="reset" class="wide">Забыли пароль?</button><button id="guest" class="wide guest-button">Продолжить без аккаунта</button>':'<button id="backlogin" class="wide">Вернуться ко входу</button>'}</div>`;document.querySelector('#auth-message').textContent=message;
const msg=s=>document.querySelector('#auth-message')&&(document.querySelector('#auth-message').textContent=s);
const form=document.querySelector('#authform');form.onsubmit=async e=>{e.preventDefault();const f=new FormData(form),b=form.querySelector('button');b.disabled=true;try{if(mode==='reset'){await sendPasswordResetEmail(auth,f.get('email'));msg('Если аккаунт существует, письмо будет отправлено.')}else if(mode==='register'){const result=await createUserWithEmailAndPassword(auth,f.get('email'),f.get('password'));const name=String(f.get('displayName')||'').trim();if(name){await updateProfile(result.user,{displayName:name});await setDoc(doc(store,'users',result.user.uid,'settings','profile'),{name},{merge:true})}} else await signInWithEmailAndPassword(auth,f.get('email'),f.get('password'))}catch(e){msg(err(e))}finally{b.disabled=false}};
for(const [id,m] of [['register','register'],['reset','reset'],['backlogin','login']]){const b=document.getElementById(id);if(b)b.onclick=()=>{mode=m;showLogin()}}const gb=document.querySelector('#guest');if(gb)gb.onclick=enterGuest;const g=document.querySelector('#google');if(g)g.onclick=async()=>{g.disabled=true;try{await signInWithPopup(auth,new GoogleAuthProvider())}catch(e){msg(err(e))}finally{g.disabled=false}}}
function legacy(){try{const d=JSON.parse(localStorage.getItem('my-plans-v1')||'null');return d&&Array.isArray(d.tasks)&&Array.isArray(d.measures)&&d.states&&(d.tasks.length||d.measures.length)?d:null}catch{return null}}
const guestKey='my-plans-guest-v1';
function guestData(){try{const d=JSON.parse(localStorage.getItem(guestKey)||'null');return d&&Array.isArray(d.tasks)&&Array.isArray(d.measures)&&d.states?d:empty()}catch{return empty()}}
function enterGuest(){guest=true;profile={};ready=true;localStorage.setItem('my-plans-guest-mode','1');account.hidden=true;main.hidden=false;nav.hidden=false;bridge.ready(true);bridge.set(guestData());bridge.home()}
function showAccount(){account.hidden=false;account.className='account';window.plannerSplash('Синхронизация с облаком…');} 
function safe(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function avatar(){let src=profile.avatar;if(src===null)src='';else if(!src)src=user?.photoURL;const ok=typeof src==='string'&&(/^(https:\/\/|data:image\/jpeg;base64,)/.test(src));return `<span class="avatar">${ok?`<img alt="" src="${safe(src)}" referrerpolicy="no-referrer">`:safe((profile.name||user?.displayName||(guest?'Гость':'Аккаунт')).slice(0,1).toUpperCase())}</span>`}
function exportData(){let a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(bridge.get(),null,2)],{type:'application/json'}));a.href=url;a.download='my-plans-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function saveProfile(p){if(!user||guest)return;const u=user.uid;profile={...profile,...p};bridge.refresh();try{await setDoc(doc(store,'users',u,'settings','profile'),p,{merge:true})}catch(e){alert(err(e))}}
async function leave(){if(guest){localStorage.removeItem('my-plans-guest-mode');account.hidden=false;bridge.set(empty());showLogin();return}if(pending||!navigator.onLine){alert('Дождитесь синхронизации перед выходом.');return}try{await waitForPendingWrites(store);await signOut(auth)}catch(e){alert(err(e))}}
function importData(){const sources=[guestData(),legacy()].filter(Boolean);if(!confirm('Перенести локальные записи в этот аккаунт? Существующие облачные записи не будут заменены.'))return;const m=new Map(baseline);for(const d of sources)for(const [k,v] of flatten(d))if(!m.has(k))m.set(k,v);const d=expand(m);bridge.set(d);window.plannerCloud.save(d);localStorage.setItem('my-plans-imported-'+user.uid,'1');bridge.refresh()}
window.plannerProfile={avatar,name:()=>guest?'Гость':profile.name||user?.displayName||'Профиль',view(){return `<h1>Профиль</h1><div class="card profile-head">${avatar()}${guest?'':`<button id="avatar-change">Изменить фото</button><button id="avatar-remove">Удалить фото</button><input id="avatar-file" type="file" accept="image/*" hidden>`}<h2>${safe(this.name())}</h2><p class="muted">${guest?'Гостевой режим':'Личный аккаунт'}</p></div><div class="card profile-settings">${guest?'':`<label class="field">Имя<input id="profile-name" maxlength="60" value="${safe(profile.name||user?.displayName||'')}"></label><button id="name-save" class="primary wide">Сохранить имя</button><p>Электронная почта</p><p class="muted">${safe(user?.email)}</p><p>Способ входа</p><p class="muted">${user?.providerData?.some(p=>p.providerId==='google.com')?'Google':'Почта и пароль'}</p>`}<h3>Синхронизация</h3><p class="muted" id="sync-status">${safe(guest?'Только на этом устройстве':syncText)}</p><button id="export-data" class="wide">Экспорт данных</button>${!guest&&!localStorage.getItem('my-plans-imported-'+user?.uid)&&(guestData().tasks.length||guestData().measures.length||legacy())?'<button id="import-data" class="wide">Перенести локальные записи</button>':''}<p class="muted">О приложении · v0.6</p></div><button id="leave-profile" class="wide danger">${guest?'Войти или создать аккаунт':'Выйти из аккаунта'}</button>`},bind(){const on=(id,fn)=>{const e=document.getElementById(id);if(e)e.onclick=fn};on('export-data',exportData);on('leave-profile',leave);on('import-data',importData);on('name-save',()=>{let n=document.getElementById('profile-name').value.trim();if(n)saveProfile({name:n})});on('avatar-remove',()=>saveProfile({avatar:null}));on('avatar-change',()=>document.getElementById('avatar-file').click());const f=document.getElementById('avatar-file');if(f)f.onchange=async()=>{const file=f.files[0];if(!file)return;const id=user?.uid;let url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();if(user?.uid!==id)return;const c=document.createElement('canvas');c.width=c.height=256;const n=Math.min(img.width,img.height);c.getContext('2d').drawImage(img,(img.width-n)/2,(img.height-n)/2,n,n,0,0,256,256);await saveProfile({avatar:c.toDataURL('image/jpeg',.78)})}catch{alert('Не удалось открыть изображение.')}finally{URL.revokeObjectURL(url)}}}};
// A single serial queue prevents out-of-order task write acknowledgements.
// While a local edit is unconfirmed, remote snapshots are buffered instead of
// rebuilding the task DOM or overwriting locally chosen positions.
async function flushWrites(gen,uid){
  try{
    while(gen===generation&&user?.uid===uid&&desiredWrites){
      const target=desiredWrites;desiredWrites=null;
      const changes=[];
      for(const [k,v] of target)if(!equal(v,baseline.get(k)))changes.push([k,v]);
      for(const k of baseline.keys())if(!target.has(k))changes.push([k,null]);
      if(!changes.length)continue;
      pending++;status('Сохранение…');
      try{
        for(let i=0;i<changes.length;i+=400){
          const batch=writeBatch(store);
          for(const [k,v] of changes.slice(i,i+400)){
            const ref=doc(store,'users',uid,'records',k);
            if(v)batch.set(ref,v);else batch.delete(ref);
          }
          await batch.commit();
        }
        // Keep the last acknowledged edits as a fence against an older
        // queued snapshot whose metadata arrived before this commit.
        expectedAck=new Map(changes);
        baseline=target;
      }catch(e){
        if(gen===generation){status(err(e));alert('Не удалось синхронизировать изменения: '+err(e));}
        desiredWrites=null;break;
      }finally{pending--}
    }
  }finally{
    if(gen!==generation)return;
    saveLoop=null;
    if(desiredWrites){saveLoop=flushWrites(gen,uid);return}
    applyLatestSnapshot();
  }
}
function applyLatestSnapshot(){
  if(!queuedSnapshot||pending||desiredWrites||saveLoop||bridge.dragging())return;
  const snap=queuedSnapshot;
  // Do not let an older pending-write snapshot replace the latest local state.
  if(snap.metadata.hasPendingWrites&&ready)return;
  const m=new Map();snap.forEach(d=>m.set(d.id,d.data()));
  if(expectedAck){
    // A snapshot that predates our most recent write is not authoritative.
    for(const [k,v] of expectedAck){
      if(!equal(m.get(k),v===null?undefined:v))return;
    }
    expectedAck=null;
  }
  queuedSnapshot=null;
  const changed=!ready||m.size!==baseline.size||[...m].some(([k,v])=>!equal(v,baseline.get(k)));
  baseline=m;ready=true;bridge.ready(true);
  account.hidden=true;main.hidden=false;nav.hidden=false;
  if(changed)bridge.set(expand(m));
  status(snap.metadata.fromCache?'Локальные данные · офлайн':'Синхронизировано');
}
window.plannerCloud={
  save(data){
    if(guest){try{localStorage.setItem(guestKey,JSON.stringify(data))}catch{alert('Не удалось сохранить данные на устройстве.')}return}
    if(!ready||!user)return;
    // Always replace the desired state, not the current in-flight write.
    desiredWrites=flatten(data);
    if(!saveLoop)saveLoop=flushWrites(generation,user.uid);
  },
  onDragEnd(){applyLatestSnapshot()}
};
window.plannerSplash('Загрузка приложения…');
try{await setPersistence(auth,browserLocalPersistence)}catch(e){console.warn(e)}
onAuthStateChanged(auth,u=>{generation++;const gen=generation;queuedSnapshot=null;desiredWrites=null;saveLoop=null;expectedAck=null;profileUnsub?.();profileUnsub=null;profile={};guest=false;account.hidden=false;unsub?.();unsub=null;ready=false;pending=0;bridge.ready(false);bridge.close();main.hidden=true;nav.hidden=true;baseline=new Map();bridge.set(empty());user=u;if(!u){if(localStorage.getItem('my-plans-guest-mode')==='1')enterGuest();else showLogin();return}localStorage.removeItem('my-plans-guest-mode');showAccount();profileUnsub=onSnapshot(doc(store,'users',u.uid,'settings','profile'),snap=>{if(gen!==generation)return;profile=snap.data()||{};bridge.refresh()},e=>console.warn(e));unsub=onSnapshot(collection(store,'users',u.uid,'records'),{includeMetadataChanges:true},snap=>{
  if(gen!==generation)return;
  if(!ready&&snap.metadata.fromCache&&snap.empty&&navigator.onLine){status('Загрузка из облака…');return}
  queuedSnapshot=snap;
  if(pending||desiredWrites||saveLoop||bridge.dragging()){
    status('Ожидает синхронизации');return;
  }
  applyLatestSnapshot();
},e=>{status(err(e));if(!ready)status('Не удалось загрузить данные: '+err(e))})
});
