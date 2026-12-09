const DAY_NAMES = ["周一","周二","周三","周四","周五","周六","周日"];
const GOAL_COLORS = ["#2563eb","#16a34a","#d97706","#9333ea","#0891b2","#dc2626"];
const STORE_KEY = "daily-todo-v3";

const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const today = () => iso(new Date());
const mondayOf = d => { const m = new Date(d); m.setDate(m.getDate() - ((m.getDay()+6)%7)); return m; };
const addDays = (d,n) => { const r = new Date(d); r.setDate(r.getDate()+n); return r; };
const fmt = s => { const [,m,d] = s.split("-"); return `${+m}/${+d}`; };
const monthKey = s => s.slice(0,7);
const weekKey = d => `w:${iso(mondayOf(d))}`;

let state = load();
function load() {
  try { const s = JSON.parse(localStorage.getItem(STORE_KEY)); if (s && s.goals) return s; } catch {}
  return seed();
}
function seed() {
  const off = n => iso(addDays(new Date(), n));
  const data = {
    "-8": [["整理上月票据",1,0],["读《深度工作》第3章",1,3]],
    "-7": [["写11月小结",1,0],["跑步 5km",0,2]],
    "-6": [["改简历并投递 3 家",1,1],["回邮件 ×5",1,0],["读第4章",1,3]],
    "-5": [["字节一面 14:00",1,1],["健身房",1,2],["给妈妈打电话",0,0]],
    "-4": [["整理面试题笔记",1,1],["code review ×3",1,0]],
    "-3": [["美团笔试",0,1],["超市采购",1,0],["洗车",0,0]],
    "-2": [["小红书 HR 面",1,1],["健身房",1,2],["洗碗",0,0]],
    "-1": [["写周报",1,0],["回复遗留邮件",0,0],["整理桌面文件",0,0]],
    "0":  [["字节二面准备：项目复盘",0,1],["买牛奶",0,0],["给同事反馈 PR",0,0],["预约体检",0,0],["写周报",1,0]],
    "1":  [["字节二面 15:00",0,1],["提交报销单",0,0]],
    "2":  [["健身房",0,2],["准备周四分享",0,0]],
    "3":  [["美团结果跟进",0,1]],
    "4":  [["交方案初稿",0,0],["周五聚餐",0,0]],
  };
  let id = 1; const tasks = [];
  for (const [k, list] of Object.entries(data))
    for (const [text, done, gid] of list)
      tasks.push({ id: id++, text, date: off(+k), done: !!done, goalId: gid || null });
  tasks.push(
    { id: id++, text: "学 Rust", date: null, done: false, goalId: 3 },
    { id: id++, text: "整理相册", date: null, done: false, goalId: null },
    { id: id++, text: "更新护照", date: null, done: false, goalId: null },
    { id: id++, text: "刷 LeetCode 100 题", date: null, done: false, goalId: 1 },
  );
  return {
    theme: "light", tasks, notes: {},
    goals: [
      { id: 1, name: "找工作", color: GOAL_COLORS[0] },
      { id: 2, name: "健身", color: GOAL_COLORS[1] },
      { id: 3, name: "学习", color: GOAL_COLORS[3] },
    ],
    records: [
      { id: 1, goalId: 1, date: off(-4), text: "投了字节跳动、美团、小红书，共 8 家" },
      { id: 2, goalId: 1, date: off(-2), text: "字节一面：主要聊项目架构，发挥还行" },
      { id: 3, goalId: 1, date: off(-1), text: "一面通过，约了周二二面" },
      { id: 4, goalId: 2, date: off(-3), text: "体重 68.2kg，体脂略降" },
    ],
  };
}
function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
function uid() { return Math.max(0, ...state.tasks.map(t=>t.id), ...state.records.map(r=>r.id), ...state.goals.map(g=>g.id)) + 1; }
const goalById = id => state.goals.find(g => g.id === id);

function rollover() {
  const t = today(); let changed = false;
  for (const task of state.tasks)
    if (task.date && task.date < t && !task.done) {
      task.date = t; task.rolled = true; changed = true;
    }
  if (changed) save();
}

