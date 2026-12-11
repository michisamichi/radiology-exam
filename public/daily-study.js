/* Free, local-first daily learning for Radiology Exam PWA. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.RadiologyDaily = api; api.init(root); }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const KEY = 'radiology_daily_study_v1';
  const DAY = 86400000;
  const MIN_AT = Date.UTC(2000, 0, 1);
  // The user's exams and daily study are in Japan; no UTC-midnight rollover.
  function dayOf(at = Date.now()) { return new Date(at + 9 * 3600000).toISOString().slice(0, 10); }
  function addDays(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10); }
  const validDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s+'T00:00:00Z')) && new Date(Date.parse(s+'T00:00:00Z')).toISOString().slice(0,10)===s;
  const choices = a => Array.isArray(a) ? [...new Set(a.filter(x => /^[a-e]$/.test(x)))] : [];
  const isHold = q => !!q.hold || !Array.isArray(q.answer) || !q.answer.length;
  const fmt = a => Array.isArray(a) && a.length ? a.join('・') : 'なし';
  const questionTitle = q => q.display_title || q.id || '';
  const asText = x => typeof x === 'string' ? x : (Array.isArray(x) ? x.join('／') : '');
  const validAt = n => Number.isFinite(n) && n >= MIN_AT && n <= Date.now() + DAY;
  const target = (x, fallback, max) => Number.isInteger(+x) ? Math.max(0,Math.min(max,+x)) : fallback;
  function clean(input, ids) {
    const out = {version:1, goals:{new:10,review:5}, days:{}};
    if (!input || typeof input !== 'object') return out;
    if(input.goals) out.goals = {new:target(input.goals.new,10,200),review:target(input.goals.review,5,200)};
    for (const [day, group] of Object.entries(input.days || {})) {
      if(!validDay(day) || !group || typeof group !== 'object') continue;
      const records = {};
      for (const [id, r] of Object.entries(group)) {
        if(!ids.has(id) || !r || !['correct','wrong','hold'].includes(r.result) || !validAt(r.at) || dayOf(r.at)!==day) continue;
        const oldAt=validAt(r.firstAt)&&dayOf(r.firstAt)===day&&r.firstAt<=r.at?r.firstAt:r.at;
        records[id]={id,at:r.at,firstAt:oldAt,result:r.result,kind:['new','review','unknown'].includes(r.kind)?r.kind:'unknown',hadWrong:!!r.hadWrong||r.result==='wrong',choice:choices(r.choice),attempts:Math.max(1,Math.min(10000,Math.floor(+r.attempts)||1)),origin:r.origin==='local'?'local':'snapshot'};
      }
      if(Object.keys(records).length)out.days[day]=records;
    }
    return out;
  }
  function record(state, item) {
    if(!validAt(item.at) || !['correct','wrong','hold'].includes(item.result))return false;
    const day=dayOf(item.at), group=state.days[day]||(state.days[day]={});
    const r=group[item.id],origin=item.origin==='local'?'local':'snapshot';
    if(r&&item.at<=r.at)return false;
    group[item.id]={id:item.id,at:item.at,firstAt:r?.firstAt||item.at,result:item.result,
      kind:r?.kind && r.kind!=='unknown'?r.kind:(['new','review'].includes(item.kind)?item.kind:'unknown'),
      hadWrong:!!r?.hadWrong||item.result==='wrong',choice:choices(item.choice),
      attempts:Math.min(10000,(r?.attempts||0)+1),origin:r?.origin==='local'?'local':origin};
    return true;
  }
  function syncSnapshots(state, progress, qMap) {
    let changes=false;
    for(const [id,p] of Object.entries(progress||{})) {
      const q=qMap.get(id);
      if(!q||!p||!['correct','wrong'].includes(p.result)||!validAt(+p.resultAt))continue;
      // Old results cannot retrospectively establish first-attempt vs review.
      changes=record(state,{id,at:+p.resultAt,result:isHold(q)?'hold':p.result,kind:'unknown',choice:p.lastChoice,origin:'snapshot'})||changes;
    }
    return changes;
  }
  function histories(state) {
    const by=new Map();
    for (const day of Object.keys(state.days).sort()) for(const r of Object.values(state.days[day])) {
      if(!by.has(r.id))by.set(r.id,[]);
      by.get(r.id).push({day,...r});
    }
    return by;
  }
  function stats(state, day) {
    const rs=Object.values(state.days[day]||{});
    return {total:rs.length,new:rs.filter(x=>x.kind==='new').length,review:rs.filter(x=>x.kind==='review').length,unknown:rs.filter(x=>x.kind==='unknown').length,
      correct:rs.filter(x=>x.result==='correct').length,wrong:rs.filter(x=>x.result==='wrong').length,hold:rs.filter(x=>x.result==='hold').length,
      hadWrong:rs.filter(x=>x.hadWrong).length};
  }
  function streak(state, today) {
    let n=0,day=today;
    // Keep yesterday's streak until today's study is completed.
    if(!stats(state,day).total)day=addDays(day,-1);
    while(stats(state,day).total){n++;day=addDays(day,-1);}
    return n;
  }
  function dueDate(records) {
    if(!records?.length)return null;
    const last=records[records.length-1];
    if(last.result==='hold')return null;
    if(last.result==='wrong'||last.hadWrong)return addDays(last.day,1);
    let run=0;
    for(let i=records.length-1;i>=0;i--){
      if(records[i].result==='correct'&&!records[i].hadWrong)run++;else break;
    }
    const intervals=[1,3,7,14,30,60];
    return addDays(last.day,intervals[Math.min(Math.max(run-1,0),intervals.length-1)]);
  }
  function pools(state, questions, progress, today) {
    const by=histories(state),done=state.days[today]||{};
    const unseen=[],review=[];
    for(const q of questions){
      const id=q.id,p=progress[id]||{},h=by.get(id)||[],due=dueDate(h);
      if(done[id])continue;
      const previous = h.length>0 || ['correct','wrong'].includes(p.result);
      if(!previous && !p.bookmarked)unseen.push(q);
      else if(p.bookmarked || (due&&due<=today) || (!h.length&&p.result==='wrong') || (!h.length&&p.result==='correct'&&!validAt(+p.resultAt))) {
        review.push({q,due:due||today,bookmark:!!p.bookmarked,wrong:h.at(-1)?.hadWrong||p.result==='wrong'});
      }
    }
    unseen.sort((a,b)=>b.year-a.year||a.number-b.number);
    review.sort((a,b)=>Number(b.wrong)-Number(a.wrong)||Number(b.bookmark)-Number(a.bookmark)||a.due.localeCompare(b.due)||b.q.year-a.q.year||a.q.number-b.q.number);
    return {unseen,review:review.map(x=>x.q)};
  }
  const safeUrl = url => {
    try { const u=new URL(url); return u.protocol==='https:'||u.protocol==='http:'?u.href:null; } catch{return null;}
  };
  function relevant(q, qMap) {
    // Use explicit existing associations, not guessed question IDs or medical facts.
    return (Array.isArray(q.relations)?q.relations:[]).filter(r=>r&&r.id&&r.id!==q.id&&qMap.has(r.id)).slice(0,5)
      .map(r=>({r,q:qMap.get(r.id)}));
  }
  function report(state, day, qMap, base) {
    const rs=Object.values(state.days[day]||{}).filter(r=>qMap.has(r.id)).sort((a,b)=>Number(b.hadWrong)-Number(a.hadWrong)||a.firstAt-b.firstAt);
    const p=stats(state,day),urls=new Map(),t=[];
    const addLinks=(list,type)=>{for(const v of list||[]){const u=safeUrl(v?.url);if(u)urls.set(u,{title:asText(v.title)||u,type});}};
    const href=id=>base+'#'+id;
    t.push('# 放射線科専門医試験 復習資料 '+day,'学習 '+p.total+'問／最終正答 '+p.correct+'／最終誤答 '+p.wrong+'／採点保留 '+p.hold,'誤答経験 '+p.hadWrong+'問。誤答経験のある問題を先頭に掲載。','この資料はアプリの保存済み問題・医学的解説を使用。出題当時の基準、採点保留、暫定記載を区別すること。新規に医学的検証や外部記事本文の取得はしていない。','画像問題の図はこのテキストに含まれない。必要なら問題集から確認すること。');
    for(const r of rs){
      const q=qMap.get(r.id), hold=isHold(q)||r.result==='hold';
      t.push('\n## '+q.id+'｜'+questionTitle(q),q.field||'',href(q.id),'今回：'+(hold?'採点保留・解説確認':r.result==='wrong'?'誤答':'正答')+(r.hadWrong?'（同日誤答経験あり）':'')+' ／ 選択：'+fmt(r.choice));
      t.push(q.question||'問題文未登録');
      for(const [k,v] of Object.entries(q.choices||{}))t.push(k+'. '+asText(v));
      t.push(hold?'採点保留（正答として断定しない）'+(q.hold_reason?'：'+q.hold_reason:''):'登録正答：'+fmt(q.answer));
      if(hold&&q.provisional?.length)t.push('暫定候補（未確定）：'+fmt(q.provisional));
      t.push('選択肢ごとの医学的解説（保存済み）：');
      for(const k of Object.keys(q.choices||{}))t.push(k+'：'+(asText(q.option_explanations?.[k])||'未収録'));
      if(q.key_points)t.push('重要ポイント：'+asText(q.key_points));
      if(q.notes)t.push('留意事項：'+asText(q.notes));
      const rels=relevant(q,qMap);
      if(rels.length){
        t.push('関連過去問（マスター登録済み）：');
        for(const {r:rel,q:past} of rels){
          t.push('- '+past.id+'｜'+questionTitle(past)+'／'+href(past.id),
            (isHold(past)||rel.target_hold?'採点保留':'登録正答：'+fmt(past.answer)),
            '要点：'+(asText(rel.answerpoint)||asText(past.key_points)||'未登録'));
          for(const [k,label] of [['common','共通点'],['difference','相違点'],['learning','追加学習'],['caveat','注意点']])if(rel[k])t.push(label+'：'+asText(rel[k]));
          addLinks(past.matome_links,'画像診断まとめ');addLinks(past.references,'参考文献');
        }
      }else t.push('登録済み関連過去問なし（未検索の場合がある。出題なしとは限らない）。');
      const qlinks=[...(q.matome_links||[]),...(q.references||[])].filter(x=>safeUrl(x?.url));
      if(qlinks.length)t.push('参考リンク（記事本文未取得、内容・有効性は利用時確認）：',...qlinks.map(v=>'- '+(v.title||'参考')+' '+safeUrl(v.url)));
      addLinks(q.matome_links,'画像診断まとめ');addLinks(q.references,'参考文献');
    }
    t.push('\n# 外部ソース候補（NotebookLMのウェブサイトソースとして別途追加）');
    for(const [url,v] of urls)t.push('- '+v.type+'｜'+v.title+' '+url);
    const links=[...urls].sort((a,b)=>Number(b[1].type==='画像診断まとめ')-Number(a[1].type==='画像診断まとめ')).map(([url])=>url);
    return {text:t.join('\n'),links,records:rs};
  }
  const PROMPT='放射線科専門医試験を受験予定の放射線科医向けに、日本語の2人による対話形式で復習してください。誤答経験のある問題を優先し、正答の根拠、誤りの理由、典型画像所見と鑑別、関連過去問との共通点・相違点、出題当時と現在の条件の違いを、資料の根拠に沿って具体的に解説してください。採点保留・暫定候補は未確定と明示し、図がない問題では画像を見たと断定しないでください。外部記事は実際に取り込まれた本文のみ参照し、未取得の内容や引用を推測しないでください。最後に重要ポイントを3〜5個振り返ってください。';
  function spoken(state,day,qMap){
    const rs=Object.values(state.days[day]||{}).filter(r=>qMap.has(r.id)).sort((a,b)=>Number(b.hadWrong)-Number(a.hadWrong)||a.firstAt-b.firstAt);
    const parts=['放射線科専門医試験、'+day.replaceAll('-','、')+' の復習です。'+rs.length+'問の登録済み重要ポイントを振り返ります。'];
    for(const r of rs){
      const q=qMap.get(r.id),hold=isHold(q)||r.result==='hold';
      parts.push(q.year+'年、問'+q.number+'。'+questionTitle(q)+'。'+(hold?'この問題は採点保留です。結論は確定していません。': '登録正答は、'+fmt(q.answer)+'です。')+(r.hadWrong?' 同じ日に誤答した問題です。':''));
      if(q.key_points)parts.push((hold?'暫定的な学習ポイント。':'重要ポイント。')+asText(q.key_points));
      if(q.notes)parts.push('注意点。'+asText(q.notes));
      for(const {r:rel,q:past} of relevant(q,qMap).slice(0,2)){
        const point=asText(rel.answerpoint)||asText(past.key_points);if(point)parts.push('関連過去問、'+past.year+'年、問'+past.number+'。'+(isHold(past)||rel.target_hold?'採点保留です。':'')+point);
      }
    }
    parts.push('本日の復習は以上です。詳しい選択肢の解説や参考文献は、問題集で確認してください。');
    return parts.filter(Boolean);
  }
  function mergeStates(a,b) {
    for(const [day,group] of Object.entries(b.days))for(const [id,incoming] of Object.entries(group)){
      const target=a.days[day]||(a.days[day]={}),old=target[id];
      if(!old){target[id]={...incoming};continue;}
      const newer=incoming.at>old.at?incoming:old;
      // Attempts overlap across devices/backups, so do not add the counters.
      target[id]={...newer,firstAt:Math.min(old.firstAt,incoming.firstAt),attempts:Math.max(old.attempts,incoming.attempts),hadWrong:old.hadWrong||incoming.hadWrong,
        kind:old.kind==='unknown'?incoming.kind:old.kind,origin:old.origin==='local'||incoming.origin==='local'?'local':'snapshot'};
    }
    return a;
  }
  function renderDailyChart(doc, list, state, today, selected, onSelect) {
    const previous=list.querySelector('.daily-chart-scroll');
    const scroll=previous&&previous.clientWidth>0?previous.scrollLeft:null;
    const days=Array.from({length:14},(_,i)=>{
      const day=addDays(today,i-13);return {day,total:stats(state,day).total};
    });
    const max=Math.max(1,...days.map(x=>x.total));
    const make=(tag,cls,content)=>{const e=doc.createElement(tag);e.className=cls;if(content!==undefined)e.textContent=content;return e;};
    list.replaceChildren();
    const heading=make('div','daily-chart-heading','日別の学習数（直近14日）');
    const viewport=make('div','daily-chart-scroll');
    const columns=make('div','daily-chart-columns');
    for(const {day,total} of days){
      const b=make('button','daily-chart-day'+(day===selected?' selected':'')+(day===today?' today':''));
      b.type='button';b.setAttribute('aria-label',day+' '+total+'問');b.setAttribute('aria-pressed',String(day===selected));
      const plot=make('span','daily-chart-plot');
      const count=make('span','daily-chart-count',String(total));
      const bar=make('span','daily-chart-bar');
      bar.style.height=(total/max*92)+'px';
      bar.setAttribute('aria-hidden','true');
      plot.append(count,bar);
      b.append(plot,make('span','daily-chart-date',day.slice(5).replace('-','/')));
      b.onclick=()=>onSelect(day);columns.append(b);
    }
    viewport.append(columns);
    list.append(heading,viewport,make('p','daily-note','同じ日は同じ問題を1問として集計。棒をタップするとその日の問題を表示します。'));
    viewport.scrollLeft=scroll===null?viewport.scrollWidth:scroll;
  }
  function init(w){
    const bridge=w.RADIOLOGY_DAILY_BRIDGE, doc=w.document;
    if(!bridge||!doc.getElementById('dailyStudy'))return;
    const qList=bridge.questions, qMap=new Map(qList.map(q=>[q.id,q])),ids=new Set(qMap.keys());
    let state, selected=dayOf(),storeError=false, speaking=false,speechToken=0;
    try{state=clean(JSON.parse(w.localStorage.getItem(KEY)||'null'),ids);}catch{state=clean(null,ids);storeError=true;}
    const $=id=>doc.getElementById(id);
    const text=(id,value)=>{$(id).textContent=value;};
    function save(){
      try{w.localStorage.setItem(KEY,JSON.stringify(state));storeError=false;}catch{storeError=true;}
    }
    function message(s){text('dailyMessage',s);}
    function statusLabel(r){return r.result==='correct'?'正答':r.result==='wrong'?'誤答':'保留';}
    function render(){
      const today=dayOf(), s=stats(state,today), pool=pools(state,qList,bridge.progress(),today), n=state.goals.new, r=state.goals.review;
      const complete=s.new>=n&&s.review>=r&&(n+r>0);
      text('dailySummary','今日 '+s.total+'問・'+streak(state,today)+'日連続'+(complete?' ✓ 目標達成':''));
      text('dailyCounts',s.new+' / '+n+' 新規　　'+s.review+' / '+r+' 復習');
      text('dailyBreakdown','本日 '+s.total+'問｜正答 '+s.correct+'／誤答 '+s.wrong+'／保留 '+s.hold+(s.unknown?'／過去・同期記録 '+s.unknown:''));
      const bar=$('dailyProgress');bar.max=Math.max(1,n+r);bar.value=Math.min(n,s.new)+Math.min(r,s.review);
      text('dailyDue','新規残り '+pool.unseen.length+'問／復習候補 '+pool.review.length+'問');
      const all=histories(state); const completed=qList.filter(q=>all.has(q.id)||['correct','wrong'].includes(bridge.progress()[q.id]?.result)).length;
      text('dailyCoverage','一度以上の学習：'+completed+' / '+qList.length+'問');
      $('dailyStartNew').disabled=!pool.unseen.length;$('dailyStartReview').disabled=!pool.review.length;
      $('dailyNewGoal').value=n;$('dailyReviewGoal').value=r;
      renderDailyChart(doc,$('dailyCalendar'),state,today,selected,d=>{selected=d;render();});
      $('dailyDate').max=today;$('dailyDate').value=selected;
      const rs=Object.values(state.days[selected]||{}).sort((a,b)=>Number(b.hadWrong)-Number(a.hadWrong)||a.firstAt-b.firstAt);
      text('dailySelectedStats',selected+'：'+rs.length+'問（誤答経験 '+rs.filter(x=>x.hadWrong).length+'問）');
      const detail=$('dailyRecordList');detail.replaceChildren();
      for(const x of rs){
        const q=qMap.get(x.id);if(!q)continue;
        const b=doc.createElement('button');b.type='button';b.className='daily-record';b.textContent=(x.hadWrong?'要復習':' '+statusLabel(x))+'｜'+x.id+' '+questionTitle(q);
        b.onclick=()=>go(x.id);detail.append(b);
      }
      for(const id of ['dailyCopy','dailyExport','dailyLinks','dailySpeak']) $(id).disabled=!rs.length || (id==='dailySpeak'&&speaking);
      $('dailyStop').disabled=!speaking;
      text('dailyStorageWarning',storeError?'端末保存ができていません。学習記録をバックアップしてください。':'日別記録はこの端末に保存。従来の同期済み最新結果は反映しますが、他端末の全回答履歴は同期しません。');
    }
    function updateSnapshot(){ if(syncSnapshots(state,bridge.progress(),qMap))save();render(); }
    function go(id){bridge.navigate(id);doc.getElementById('dailyStudy').open=false;doc.getElementById('problem')?.scrollIntoView({behavior:'auto',block:'start'});}
    function onAttempt(e){
      const d=e.detail||{},q=qMap.get(d.id);if(!q||!validAt(d.at))return;
      const wasKnown=Object.values(state.days).some(group=>!!group[d.id])||!!d.previously;
      const ok=record(state,{id:d.id,at:d.at,result:isHold(q)?'hold':d.result,kind:wasKnown?'review':'new',choice:d.choice,origin:'local'});
      if(ok)save();selected=dayOf();render();
    }
    function payload(){return report(state,selected,qMap,w.location.origin+w.location.pathname);}
    function download(name,body,type='text/plain;charset=utf-8'){
      const url=w.URL.createObjectURL(new Blob([body],{type}));const a=doc.createElement('a');a.href=url;a.download=name;doc.body.append(a);a.click();a.remove();w.setTimeout(()=>w.URL.revokeObjectURL(url),5000);
    }
    // Clipboard may be unavailable in older iOS or offline browsers: always offer a selectable textarea.
    async function copy(s){
      const a=$('dailyCopyFallback');a.value=s;a.hidden=false;a.focus();a.select();
      try{if(!w.navigator.clipboard?.writeText)throw Error();await w.navigator.clipboard.writeText(s);message('コピーしました。');a.hidden=true;}
      catch{message('自動コピーできません。表示されたテキストを長押ししてコピーしてください。');}
    }
    function stop(){
      speechToken++;speaking=false;if(w.speechSynthesis)w.speechSynthesis.cancel();render();message('読み上げを停止しました。');
    }
    function startSpeech(){
      if(!w.speechSynthesis||!w.SpeechSynthesisUtterance){message('このブラウザは読み上げに対応していません。NotebookLM用資料をご利用ください。');return;}
      const synth=w.speechSynthesis;
      // Prefer installed on-device Japanese voices. No paid API calls.
      const voice=synth.getVoices().find(v=>/^ja\b|^ja-/i.test(v.lang)&&v.localService);
      if(!voice){message('端末内の日本語読み上げ音声が見つかりません。iPhoneの日本語音声設定またはNotebookLMをご利用ください。');return;}
      const parts=spoken(state,selected,qMap),token=++speechToken;
      synth.cancel();speaking=true;render();message('端末内で読み上げ中。画面を開いたままご利用ください。');
      let i=0;
      function next(){
        if(token!==speechToken)return;
        if(i>=parts.length){speaking=false;render();message('読み上げが完了しました。');return;}
        const u=new w.SpeechSynthesisUtterance(parts[i++]);u.voice=voice;u.lang='ja-JP';u.rate=0.96;
        u.onend=next;u.onerror=()=>{if(token===speechToken){speaking=false;render();message('読み上げが中断されました。再生ボタンから再開してください。');}};
        synth.speak(u);
      }
      next();
    }
    $('dailyStartNew').onclick=()=>{const q=pools(state,qList,bridge.progress(),dayOf()).unseen[0];if(q)go(q.id);};
    $('dailyStartReview').onclick=()=>{const q=pools(state,qList,bridge.progress(),dayOf()).review[0];if(q)go(q.id);};
    $('dailyDate').onchange=()=>{const d=$('dailyDate').value;if(validDay(d)&&d<=dayOf()){selected=d;render();}};
    for(const [control,k] of [['dailyNewGoal','new'],['dailyReviewGoal','review']]){
      $(control).onchange=()=>{state.goals[k]=target($(control).value,state.goals[k],200);save();render();};
    }
    $('dailyCopy').onclick=()=>copy(payload().text);
    $('dailyExport').onclick=()=>download('radiology_review_'+selected+'.txt',payload().text);
    $('dailyLinks').onclick=()=>{const l=payload().links; if(l.length)copy(l.join('\n'));else message('登録済みの外部リンクがありません。');};
    $('dailyPrompt').onclick=()=>copy(PROMPT);
    $('dailySpeak').onclick=startSpeech;$('dailyStop').onclick=stop;
    $('dailyBackup').onclick=()=>download('radiology_daily_'+dayOf()+'.json',JSON.stringify(state,null,2),'application/json');
    $('dailyImport').onclick=()=>$('dailyImportFile').click();
    $('dailyImportFile').onchange=async()=>{
      const input=$('dailyImportFile');try{
        const file=input.files?.[0];if(!file)return;
        if(file.size>50000000)throw Error('ファイルが大きすぎます。');
        const data=JSON.parse(await file.text());if(data?.version!==1||!data.days)throw Error('日別学習記録のファイルではありません。');
        mergeStates(state,clean(data,ids));save();render();message('日別学習記録を統合しました。既存履歴は残ります。');
      }catch(e){message('復元できませんでした：'+e.message);}finally{input.value='';}
    };
    w.addEventListener('radiology:daily-attempt',onAttempt);
    w.addEventListener('radiology:daily-sync',updateSnapshot);
    w.addEventListener('radiology:resync-needed',updateSnapshot);
    w.addEventListener('storage',e=>{if(e.key===KEY){try{mergeStates(state,clean(JSON.parse(e.newValue||'null'),ids));render();}catch{}}});
    doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)updateSnapshot();});
    $('dailyStudy').addEventListener('toggle',()=>{if($('dailyStudy').open)updateSnapshot();});
    const timer=w.setInterval(()=>{if(dayOf()!==$('dailyDate').max){selected=dayOf();updateSnapshot();}},60000);
    w.addEventListener('pagehide',()=>{w.clearInterval(timer);if(speaking)stop();});
    updateSnapshot();
  }
  return {KEY,dayOf,addDays,clean,record,syncSnapshots,histories,stats,streak,dueDate,pools,report,spoken,mergeStates,renderDailyChart,init};
});
