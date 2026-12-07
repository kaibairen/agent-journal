const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const labels = {today:"今日",week:"本周",month:"本月",someday:"待安排"};
let page = "today", summary = false, week = mondayOf(new Date()), month = new Date(), selected = today();
let drawerId = null, editing = null, noticeTimer;
const dateLabel = d => d ? fmt(d) : "待安排";
const onDate = d => state.tasks.filter(x => x.date === d);
const recent = list => [...list].sort((a,b) => b.date.localeCompare(a.date) || b.id-a.id);
const count = list => list.filter(x => x.done).length;
const btn = (act,text,attrs="",cls="") => `<button type="button" class="${cls}" data-act="${act}" ${attrs}>${text}</button>`;
const empty = text => `<p class="empty">${text}</p>`;
const add = (kind,text,date=today(),goal=null) => btn("add",text,`data-kind="${kind}" data-date="${date||""}" data-goal="${goal||""}"`,"link");
const goalLink = id => goalById(id) ? btn("goal",esc(goalById(id).name),`data-id="${id}"`,"label") : "";
const note = (key,label) => `<label><span class="caption">${label}</span><textarea data-note="${esc(key)}" placeholder="写下一句想留下的话…" aria-label="${label}">${esc(state.notes[key]||"")}</textarea></label>`;
function message(text){clearTimeout(noticeTimer);$("#notice").textContent=text;noticeTimer=setTimeout(()=>$("#notice").textContent="",2000)}
function taskRow(t,{tag=true,date=false,drag=false}={}) {
  return `<div class="row ${t.done?"done":""}" ${drag?`draggable="true" data-task="${t.id}"`:""}>
    ${btn("check",t.done?"✓":"",`data-id="${t.id}" aria-label="${t.done?"取消完成":"完成"}：${esc(t.text)}" aria-pressed="${t.done}"`,"tick")}
    ${btn("edit",esc(t.text),`data-kind="task" data-id="${t.id}" title="编辑待办、归属或日期"`,"title")}
    ${date?`<small>${dateLabel(t.date)}</small>`:""}${tag?goalLink(t.goalId):""}</div>`;
}
function recordRow(r,tag=true){
  return `<article class="noteentry"><small>${dateLabel(r.date)}${tag?goalLink(r.goalId):""}</small>${btn("edit",esc(r.text),`data-kind="record" data-id="${r.id}" title="编辑记录"`,"title")}</article>`;
}
function groupTasks(list){
  return [...state.goals,{id:null,name:"日常"}].map(g=>{
    const items=list.filter(t=>t.goalId===g.id);
    return items.length?`<div class="headrow"><h3>${g.id?goalLink(g.id):"日常"}</h3><small>${items.length} 项</small></div>${items.map(t=>taskRow(t,{tag:false})).join("")}`:"";
  }).join("");
}
function panel(title,body,aside=""){return `<section class="panel"><div class="heading"><h2>${title}</h2>${aside}</div>${body}</section>`}
function todayView(){
  const all=onDate(today()), pending=all.filter(t=>!t.done), carry=pending.filter(t=>t.rolled), done=all.filter(t=>t.done);
  const records=recent(state.records).filter(r=>r.date<=today()).slice(0,4);
  const tomorrow=onDate(iso(addDays(new Date(),1)));
  return `<div class="grid"><div class="stack">${panel("今天要做",`
    <div class="bar"><i style="width:${all.length?100*done.length/all.length:0}%"></i></div>
    ${groupTasks(pending.filter(t=>!t.rolled))||empty("今天没有新安排。")}
    ${carry.length?`<details id="carry"><summary>从之前顺延 · ${carry.length} 项待办</summary>${groupTasks(carry)}</details>`:""}
    ${done.length?`<details id="done"><summary>已完成 · ${done.length} 项</summary>${done.map(t=>taskRow(t)).join("")}</details>`:""}`,
    `<small>完成 ${done.length} / ${all.length}</small>`)}
    ${panel("今日小结",note("d:"+today(),"留给今天的自己"))}</div><div class="stack">
    ${panel("最近记录",records.map(r=>recordRow(r)).join("")||empty("面试结果、体会和进展，都可以记在这里。"),add("record","＋ 记一笔"))}
    ${panel("明天安排",tomorrow.map(t=>taskRow(t)).join("")||empty("明天暂时没有安排。"),`<small>${fmt(iso(addDays(new Date(),1)))}</small>`)}</div></div>`;
}
function periodTools(unit,caption){
  return `<div class="tools"><strong>${caption}</strong><div class="tabs">${unit==="周"?btn("tab","计划",`data-summary="0"`,summary?"":"active")+btn("tab","总结",`data-summary="1"`,summary?"active":""):""}</div><div>${[-1,0,1].map((n,i)=>btn("period",["‹ 上"+unit,"本"+unit,"下"+unit+" ›"][i],`data-n="${n}"`)).join("")}</div></div>`;
}
function recap(tasks,records,key,title){
  const done=count(tasks);
  const breakdown=[...state.goals,{id:null,name:"日常"}].map(g=>{
    const ts=tasks.filter(x=>x.goalId===g.id),rs=records.filter(x=>x.goalId===g.id);
    return ts.length||rs.length?`<div class="row">${goalLink(g.id)||"日常"}<small>完成 ${count(ts)} / ${ts.length} 项 · ${rs.length} 条记录</small></div>`:"";
  }).join("");
  return `<div class="grid"><div class="stack">${panel("目标进展",`<p>完成 ${done} / ${tasks.length} 项待办</p><div class="bar"><i style="width:${100*done/(tasks.length||1)}%"></i></div>${breakdown||empty("这段时间还没有内容。")}`)}
    ${panel(title+"小结",note(key,"回顾与下一步"))}</div>${panel(title+"记录",recent(records).map(r=>recordRow(r)).join("")||empty("还没有记录。"))}</div>`;
}
function weekView(){
  const days=Array.from({length:7},(_,i)=>iso(addDays(week,i)));
  return periodTools("周",`${fmt(days[0])} — ${fmt(days[6])}`)+(summary?
    recap(state.tasks.filter(t=>days.includes(t.date)),state.records.filter(r=>days.includes(r.date)),weekKey(week),"这周"):
    `<div class="week">${days.map((d,i)=>`<section class="day ${d===today()?"current":""}" data-drop="${d}"><div class="heading"><h3>${DAY_NAMES[i]}</h3><small>${fmt(d)}</small></div>${onDate(d).map(t=>taskRow(t,{drag:true})).join("")}${add("task","＋ 待办",d)}</section>`).join("")}</div>`);
}
function monthView(){
  const y=month.getFullYear(),m=month.getMonth(), first=new Date(y,m,1), mk=monthKey(iso(first));
  if(monthKey(selected)!==mk)selected=monthKey(today())===mk?today():iso(first);
  const records=state.records.filter(r=>monthKey(r.date)===mk), tasks=state.tasks.filter(t=>t.date?.startsWith(mk));
  let cells=DAY_NAMES.map(n=>`<small>${n}</small>`).join("")+"<i></i>".repeat((first.getDay()+6)%7);
  for(let n=1;n<=new Date(y,m+1,0).getDate();n++){
    const d=iso(new Date(y,m,n)),ts=onDate(d),rs=records.filter(r=>r.date===d);
    cells+=btn("select",`${n}<small>${ts.length?count(ts)+"/"+ts.length:""}${rs.length?" ·记":""}</small>`,`data-date="${d}" aria-label="${d}，${ts.length}项待办，${rs.length}条记录"`,"cell"+(d===selected?" selected":""));
  }
  const rows=onDate(selected).map(t=>taskRow(t)).join("")+records.filter(r=>r.date===selected).map(r=>recordRow(r)).join("");
  return periodTools("月",`${y} 年 ${m+1} 月`)+`<div class="stack"><div class="grid">${panel("月历",`<div class="calendar">${cells}</div>`,`<small>已完成 / 待办总数 · 记 = 有记录</small>`)}${panel(fmt(selected)+" 的安排",rows||empty("当天没有内容。"),`<div>${add("task","＋ 待办",selected)}${add("record","＋ 记录",selected)}</div>`)}</div>${recap(tasks,records,"m:"+mk,"这月")}</div>`;
}
function render(animate=false){
  const expanded=[...document.querySelectorAll("#content details[open]")].map(e=>e.id);
  document.documentElement.dataset.theme=state.theme;
  $("nav").innerHTML=Object.entries(labels).map(([k,v])=>btn("nav",v,`data-page="${k}" ${k===page?'aria-current="page"':""}`,k===page?"active":"")).join("");
  const day=new Date(), current=onDate(today()), left=current.length-count(current);
  const info={today:["01 / DAILY PLANNER","今日计划",`${day.getMonth()+1} 月 ${day.getDate()} 日 · ${DAY_NAMES[(day.getDay()+6)%7]}　/　还有 ${left} 项待办`],week:["02 / WEEKLY PLANNER","本周计划与回顾","按天安排下一步，按目标回顾这一周。"],month:["03 / MONTHLY REVIEW","月度手记","选择日期，回看当天做了什么、发生了什么。"],someday:["04 / INBOX","待安排","还没定日期的事，点开即可安排。"]}[page];
  $("#hero").innerHTML=`<div><span class="folio">${info[0]}</span><h1>${info[1]}</h1><p>${info[2]}</p></div><div class="actions">${btn("add","＋ 写待办",`data-kind="task"`,"primary")}${btn("add","记一笔",`data-kind="record"`,"secondary")}</div>`;
  $("#goals").innerHTML=`<strong class="caption">我的目标</strong>${state.goals.map((g,i)=>btn("goal",`<i style="--dot:${["#497c62","#b98239","#6780a7","#ab7177"][i%4]}"></i>${esc(g.name)}`,`data-id="${g.id}"`,"chip")).join("")}${btn("newgoal","＋ 新建目标","","newgoal")}`;
  $("#content").innerHTML=page==="today"?todayView():page==="week"?weekView():page==="month"?monthView():panel("未排期的待办",onDate(null).map(t=>taskRow(t)).join("")||empty("暂时没有待安排的事。"));
  expanded.forEach(id=>{if(document.getElementById(id))document.getElementById(id).open=true});
  if(animate&&!matchMedia("(prefers-reduced-motion: reduce)").matches)$("#content").animate([{opacity:.65,transform:"translateY(4px)"},{opacity:1,transform:"none"}],{duration:180});
  if($("#drawer").open)drawGoal();
}
function drawGoal(){
  const g=goalById(drawerId);if(!g)return;
  const list=state.tasks.filter(t=>t.goalId===g.id).sort((a,b)=>(a.date||"9999").localeCompare(b.date||"9999"));
  const records=recent(state.records.filter(r=>r.goalId===g.id));
  $("#drawer").innerHTML=`<div class="heading"><span class="folio">GOAL JOURNAL</span>${btn("close","关闭")}</div><h2 id="drawer-title">${esc(g.name)}</h2>
    <p class="meta">${list.length-count(list)} 项待办 · ${records.length} 条记录</p>
    <div class="actions headrow">${add("task","＋ 写待办",today(),g.id)}${add("record","＋ 记进展",today(),g.id)}</div>
    <section class="dialog-list"><h3>接下来要做</h3>${list.filter(t=>!t.done).map(t=>taskRow(t,{tag:false,date:true})).join("")||empty("目前没有待办。")}</section>
    <section class="dialog-list"><h3>进展记录</h3><div class="timeline">${records.map(r=>recordRow(r,false)).join("")||empty("还没有记录。")}</div></section>
    ${count(list)?`<details><summary>已完成 · ${count(list)} 项</summary>${list.filter(t=>t.done).map(t=>taskRow(t,{tag:false,date:true})).join("")}</details>`:""}
    <div class="foot">${btn("manage","管理目标","","link")}</div>`;
}
function field(label,html){return `<label>${label}${html}</label>`}
function openEditor(kind,item=null,date=today(),goal=null){
  editing={kind,item};const isGoal=kind==="goal", isTask=kind==="task";
  const name=isGoal?"目标":isTask?"待办":"记录";
  const title=item?"编辑"+name:isGoal?"新建目标":isTask?"写待办":"记一笔";
  const selectedGoal=item?item.goalId:goal;
  $("#editor").innerHTML=`<form><div class="heading"><h2 id="editor-title">${title}</h2>${btn("close","取消")}</div>
    ${field(isGoal?"目标名称":isTask?"要做什么？":"发生了什么？",`<input name="text" required autofocus autocomplete="off" placeholder="${isGoal?"例如：找到合适的工作":isTask?"例如：准备周二的面试":"例如：收到一面通过的通知"}" value="${esc(item?.text??item?.name??"")}">`)}
    ${isGoal?"":field("归属目标",`<select name="goal"><option value="">日常（不设目标）</option>${state.goals.map(g=>`<option value="${g.id}" ${g.id===selectedGoal?"selected":""}>${esc(g.name)}</option>`).join("")}<option value="new">＋ 新建目标…</option></select>`)+
    `<div id="inline-goal" hidden>${field("新目标名称",`<input name="newName" placeholder="保存时创建并归入此目标">`)}</div>`+
    field(isTask?"计划日期（留空即待安排）":"记录发生日期",`<input name="date" type="date" ${isTask?"":"required"} value="${esc((item?item.date:date)||"")}">`)}
    <p class="error" role="alert"></p><div class="foot">${item?btn("delete","删除"+name,"","danger"):""}<button class="primary" type="submit">${isGoal&&!item?"创建目标":"保存"}</button></div></form>`;
  $("#editor").showModal();
}
function getGoal(name){
  const known=state.goals.find(g=>g.name===name);
  if(known)return known.id;
  const g={id:uid(),name,color:GOAL_COLORS[state.goals.length%GOAL_COLORS.length]};state.goals.push(g);return g.id;
}
$("#editor").onchange=e=>{
  if(e.target.name!=="goal")return;
  const show=e.target.value==="new";$("#inline-goal").hidden=!show;
  const input=$('[name="newName"]');input.required=show;if(show)input.focus();
};
$("#editor").onsubmit=e=>{
  e.preventDefault();const f=new FormData(e.target), text=f.get("text").trim(),{kind,item}=editing;
  const error=msg=>$("#editor .error").textContent=msg;
  if(!text)return error("请输入内容。");
  if(kind==="goal"){
    if(state.goals.some(g=>g.name===text&&g!==item))return error("已有同名目标，请换一个名称。");
    if(item)item.name=text;else getGoal(text);
  }else{
    let g=Number(f.get("goal"))||null;
    if(f.get("goal")==="new"){
      const name=f.get("newName").trim();if(!name)return error("请输入新目标名称。");
      g=getGoal(name);
    }
    const date=f.get("date")||null;
    const obj=item||{id:uid(),...(kind==="task"?{done:false}:{})};
    if(kind==="task"&&obj.date!==date)obj.rolled=false;
    Object.assign(obj,{text,date,goalId:g});
    if(!item)state[kind==="task"?"tasks":"records"].push(obj);
  }
  save();$("#editor").close();render();message("已保存到本机");
};
function route(){
  const path=location.hash.replace(/^#\/?/,"").split("/");
  page=Object.hasOwn(labels,path[0])?path[0]:"today";
  summary=path[1]==="summary";render(true);
  if(path[0]==="goals"&&state.goals.length){drawerId=state.goals[0].id;drawGoal();$("#drawer").showModal()}
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-act]");if(!b)return;
  const d=b.dataset,id=Number(d.id),list=d.kind==="record"?state.records:state.tasks;
  switch(d.act){
    case "nav":location.hash="/"+d.page;break;
    case "tab":location.hash=d.summary==="1"?"/week/summary":"/week";break;
    case "goal":drawerId=id;drawGoal();if(!$("#drawer").open)$("#drawer").showModal();break;
    case "close":b.closest("dialog").close();break;
    case "newgoal":openEditor("goal");break;
    case "manage":openEditor("goal",goalById(drawerId));break;
    case "add":{
      const defaultDate=page==="month"?selected:page==="week"&&iso(week)!==iso(mondayOf(new Date()))?iso(week):page==="someday"&&d.kind==="task"?null:today();
      openEditor(d.kind,null,d.date===undefined?defaultDate:d.date,Number(d.goal)||null);break;
    }
    case "edit":openEditor(d.kind,list.find(t=>t.id===id));break;
    case "check":{const t=state.tasks.find(t=>t.id===id);t.done=!t.done;if(t.done)t.rolled=false;save();render();break}
    case "select":selected=d.date;render();break;
    case "period":{
      const n=Number(d.n);
      if(page==="week")week=n?addDays(week,n*7):mondayOf(new Date());
      else month=n?new Date(month.getFullYear(),month.getMonth()+n,1):new Date();
      render(true);break;
    }
    case "delete":{
      const {kind,item}=editing;
      if(!confirm(kind==="goal"?"删除目标？已有待办和记录将保留在「日常」。":"确定删除这条内容？"))return;
      const key={goal:"goals",task:"tasks",record:"records"}[kind];
      state[key]=state[key].filter(x=>x.id!==item.id);
      if(kind==="goal"){[...state.tasks,...state.records].forEach(x=>{if(x.goalId===item.id)x.goalId=null});$("#drawer").close()}
      save();$("#editor").close();render();break;
    }
  }
});
document.addEventListener("input",e=>{if(e.target.dataset.note){state.notes[e.target.dataset.note]=e.target.value;save()}});
document.addEventListener("dragstart",e=>{if(e.target.dataset.task)e.dataTransfer.setData("text/task",e.target.dataset.task)});
document.addEventListener("dragover",e=>{if(e.target.closest("[data-drop]"))e.preventDefault()});
document.addEventListener("drop",e=>{
  const day=e.target.closest("[data-drop]");if(!day)return;e.preventDefault();
  const task=state.tasks.find(t=>t.id===Number(e.dataTransfer.getData("text/task")));
  if(task){task.date=day.dataset.drop;task.rolled=false;save();render()}
});
$("#theme").onclick=()=>{state.theme=state.theme==="dark"?"light":"dark";save();render()};
window.addEventListener("hashchange",route);
rollover();route();
