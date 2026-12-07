/* Radiology PWA cloud progress: Firebase Auth + Firestore; requires user-owned project. */
'use strict';
const el = id => document.getElementById(id);
const label=el('syncStatus'), error=el('syncError'),help=el('syncHelp');
const config=window.RADIOLOGY_FIREBASE_CONFIG;
const bridge=window.RADIOLOGY_PROGRESS;
const OWNER_KEY='radiology_exam_cloud_owner_v2';
const isConfigured=!!(config&&config.apiKey&&config.projectId&&config.appId&&config.authDomain);
const status=msg=>{label.textContent=' '+msg;};
const fail=msg=>{error.textContent=msg||'';};
if(!bridge){status('問題集の初期化に失敗');throw Error('Progress bridge missing');}
if(!isConfigured){
 status('同期未設定・端末内に保存');
 help.textContent='この版はそのままオフライン演習できます。PC・iPhone間で同期するには、同梱の手順に沿ってご自身のFirebaseプロジェクトを設定して公開する必要があります。';
} else {
 const loginArea=el('syncLoginArea'), signOutButton=el('syncSignOut'),syncNow=el('syncNow');
 loginArea.hidden=false;
 status('接続待機中・端末内に保存');
 const moduleVersion='12.11.0';
 const uri=`https://www.gstatic.com/firebasejs/${moduleVersion}/`;
 let sdk, auth, db, uid=null, unlisten=null, booting=false, cloudReady=false, queued=new Map(), timer=null, authBound=false;
 const validIDs=new Set(bridge.getQuestionIds());
 const validID=x=>/^\d{4}-Q\d{3}$/.test(x)&&validIDs.has(x);
 const qref=id=>sdk.doc(db,'users',uid,'progress_v2',id);
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const normalize=(item,type)=>{
   const at=type==='bookmark'?(Number(item.bookmarkAt)||1):(Number(item.resultAt)||1);
   if(type==='bookmark')return {bookmarked:!!item.bookmarked,bookmarkAt:at};
   return {result:(item.result==='correct'||item.result==='wrong')?item.result:'',lastChoice:Array.isArray(item.lastChoice)?item.lastChoice.filter(x=>/^[a-e]$/.test(x)):[],resultAt:at};
 };
 const mergePatch=(id,patch)=>{const old=queued.get(id)||{};queued.set(id,{...old,...patch});};
 const enqueue=(id,kind)=>{
  if(!uid||!validID(id))return;
  const r=bridge.getAll()[id]||{};
  mergePatch(id,normalize(r,kind));
  status(navigator.onLine?'同期待機中':'オフライン・端末に保存');
  if(timer)clearTimeout(timer);
  timer=setTimeout(()=>{timer=null;flush().catch(e=>fail('同期できません：'+formatError(e)));},850);
 };
 const formatError=e=>{
   const code=e&&e.code||'';
   if(code==='auth/invalid-credential'||code==='auth/wrong-password')return 'メールアドレスかパスワードを確認してください。';
   if(code==='auth/email-already-in-use')return 'このメールアドレスは登録済みです。ログインしてください。';
   if(code==='auth/weak-password')return '6文字以上のパスワードを指定してください。';
   if(code==='permission-denied')return 'アクセスが拒否されました。Firestoreのセキュリティルールを確認してください。';
   if(code==='auth/unauthorized-domain')return 'Firebase Authenticationの承認済みドメインに公開サイトのドメインを登録してください。';
   return String(e?.message||e);
 };
 async function writePatches(patches){
  const items=[...patches.entries()];
  for(let start=0;start<items.length;start+=300){
   const batch=sdk.writeBatch(db);
   for(const [id,patch] of items.slice(start,start+300))batch.set(qref(id),patch,{merge:true});
   await batch.commit();
  }
 }
 async function flush(){
  if(!uid||!cloudReady||!navigator.onLine||!queued.size)return;
  const items=new Map(queued);queued.clear();
  status('学習履歴をクラウドへ送信中');
  try{await writePatches(items);if(cloudReady)status('同期済み（オンライン）');}
  catch(e){for(const [id,p] of items)mergePatch(id,p);status('同期待機中・端末内に保存');throw e;}
 }
 // Merge two independent learning fields (grade, bookmark). The most recent client time wins per field.
 function reconcile(docs,initial){
  const incoming={},progress=bridge.getAll(),push=new Map();
  const cloudIDs=new Set();
  for(const d of docs){
   const id=d.id;if(!validID(id))continue;cloudIDs.add(id);
   const remote=d.data()||{},local=progress[id]||{};
   const cloudResult=Number(remote.resultAt)||0,localResult=local.result?Number(local.resultAt)||1:0;
   const cloudBookmark=Number(remote.bookmarkAt)||0,localBookmark=('bookmarked'in local)?Number(local.bookmarkAt)||1:0;
   if(cloudResult>localResult||cloudBookmark>localBookmark)incoming[id]=remote;
   if(localResult>cloudResult||localBookmark>cloudBookmark){
    const patch={};
    if(localResult>cloudResult)Object.assign(patch,normalize(local,'result'));
    if(localBookmark>cloudBookmark)Object.assign(patch,normalize(local,'bookmark'));
    push.set(id,patch);
   }
  }
  if(initial){
   for(const [id,local] of Object.entries(progress)){
    if(!validID(id)||cloudIDs.has(id))continue;
    const patch={};
    if(local.result)Object.assign(patch,normalize(local,'result'));
    if('bookmarked'in local)Object.assign(patch,normalize(local,'bookmark'));
    if(Object.keys(patch).length)push.set(id,patch);
   }
  }
  if(Object.keys(incoming).length)bridge.applyRemoteBatch(incoming);
  for(const [id,patch] of push)mergePatch(id,patch);
 }
 async function fullPull(){
  if(!uid||!navigator.onLine){status('オフライン・端末に保存');return}
  status('クラウドの学習履歴を照合中');
  // A server snapshot, not a stale local cache, prevents overwriting newer remote progress.
  const snap=await sdk.getDocsFromServer(sdk.collection(db,'users',uid,'progress_v2'));
  reconcile(snap.docs,true);
  cloudReady=true;
  if(unlisten)unlisten();
  unlisten=sdk.onSnapshot(sdk.collection(db,'users',uid,'progress_v2'),s=>{
    if(!uid)return;
    reconcile(s.docChanges().filter(c=>c.type!=='removed').map(c=>c.doc),false);
    if(queued.size){if(timer)clearTimeout(timer);timer=setTimeout(()=>{timer=null;flush().catch(e=>fail('同期エラー：'+formatError(e)))},550)}
    else if(!s.metadata.hasPendingWrites&&!s.metadata.fromCache)status('同期済み（オンライン）');
  },e=>{status('同期エラー・端末内に保存');fail(formatError(e));});
  await flush();
  if(!queued.size)status('同期済み（オンライン）');
 }
 async function ensureSdk(){
  if(sdk)return true;
  if(booting)return false;
  if(!navigator.onLine){status('オフライン・端末に保存');return false}
  booting=true;
  try{
   const [app,authModule,firestore]=await Promise.all([
    import(`${uri}firebase-app.js`),
    import(`${uri}firebase-auth.js`),
    import(`${uri}firebase-firestore.js`)
   ]);
   sdk={...authModule,...firestore};
   const firebaseApp=app.initializeApp(config);
   auth=authModule.getAuth(firebaseApp);db=firestore.getFirestore(firebaseApp);
   if(!authBound){authBound=true;
    authModule.onAuthStateChanged(auth,async user=>{
     if(unlisten){unlisten();unlisten=null};cloudReady=false;uid=null;
     if(!user){loginArea.hidden=false;signOutButton.hidden=true;syncNow.hidden=true;status('ログインすると同期・未ログイン中は端末に保存');return}
     const oldOwner=localStorage.getItem(OWNER_KEY);
     if(oldOwner&&oldOwner!==user.uid){
      // Avoid accidentally uploading another user's local learning record.
      fail('この端末は別の同期アカウントに紐付いています。共有端末では別のブラウザプロフィールを利用してください。');
      await authModule.signOut(auth);return;
     }
     localStorage.setItem(OWNER_KEY,user.uid);
     uid=user.uid;loginArea.hidden=true;signOutButton.hidden=false;syncNow.hidden=false;fail('');
     try{await fullPull()}catch(e){status('同期待機中・端末に保存');fail('クラウド接続エラー：'+formatError(e))}
    });
   }
   return true;
  }catch(e){
   sdk=null;status('接続できません・端末内に保存');fail('Firebaseを読み込めません。オンライン接続・設定を確認してください。'+formatError(e));return false;
  }finally{booting=false}
 }
 async function submit(create){
  fail('');
  if(!navigator.onLine){fail('ログインにはネット接続が必要です。オフラインの演習は続けられます。');return}
  const email=el('syncEmail').value.trim(),password=el('syncPassword').value;
  if(!email||password.length<6){fail('メールアドレスと6文字以上のパスワードを入力してください。');return}
  if(!await ensureSdk())return;
  status(create?'登録中':'ログイン中');
  try{
   if(create)await sdk.createUserWithEmailAndPassword(auth,email,password);
   else await sdk.signInWithEmailAndPassword(auth,email,password);
   el('syncPassword').value='';
  }catch(e){status('ログインできません');fail(formatError(e))}
 }
 el('syncSignIn').onclick=()=>submit(false);
 el('syncSignUp').onclick=()=>{
  if(confirm('このメールアドレスで学習履歴同期用の新規アカウントを作成しますか？'))submit(true);
 };
 signOutButton.onclick=async()=>{
  if(!auth)return;
  await sdk.signOut(auth);status('ログアウト済み・端末に保存');
 };
 syncNow.onclick=async()=>{
  fail('');
  if(!uid){fail('先にログインしてください。');return}
  try{await fullPull()}catch(e){status('同期待機中');fail(formatError(e))}
 };
 window.addEventListener('radiology:progress-changed',e=>enqueue(e.detail.id,e.detail.kind));
 window.addEventListener('radiology:resync-needed',()=>{if(uid)fullPull().catch(e=>fail(formatError(e)))});
 window.addEventListener('online',()=>{
  if(!sdk){ensureSdk()}else if(uid){fullPull().catch(e=>fail('再同期できません：'+formatError(e)))}
 });
 window.addEventListener('offline',()=>status('オフライン・端末に保存'));
 // Lazy SDK startup keeps initial quiz render independent of the sync service.
 if(navigator.onLine)ensureSdk();else status('オフライン・端末に保存');
}
