// زاد — نسخة جيت هب (ثابتة) — الدخول بالإيميل والباسورد فقط، والبيانات في سوبا بيس.
// لا جوجل، لا تأكيد إيميل، لا نسخ/لصق روابط.
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

const SUPABASE_URL = "https://bwperijehejtvnqrpfnf.supabase.co";
// المفتاح العام القابل للنشر من سوبا بيس (anon) — مفتاح عميل عام، مش سر.
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJ3cGVyaWplaGVqdHZucXJwZm5mIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgwODMwMjgsImV4cCI6MjExMzY1OTAyOH0.sVP7E10Ynkn04X2ZizbzgcYathgSdAluWScKyq8wdDs";

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

const TZ = "Africa/Cairo";
const $ = (s, el = document) => el.querySelector(s);
const app = $("#app");
const nav = $("#bottomNav");

const STARTERS = [
  { title: "صلاة الفجر في المسجد", points: 10 },
  { title: "أذكار الصباح", points: 5 },
  { title: "ورد قرآن", points: 10 },
  { title: "أذكار المساء", points: 5 },
  { title: "صيام", points: 10 },
];

let session = null;
let me = null;          // my profile row
let profiles = [];
let tasks = [];
let completions = [];
let excuses = [];
let tab = "today";
let leadersPeriod = "all";
let statusTab = "today"; // تبويب كارت "حالة المهام" في لوحة التحكم: today | week
const collOpen = {};     // حالة الأقسام القابلة للطي في لوحة التحكم (مقفولة افتراضيًا)
let authMode = "in";
let dbBlocked = false;  // true when a table returns 403 (missing GRANTs in Supabase)

function cairoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function addDays(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function diffDays(from, to) {
  return Math.round((new Date(`${to}T12:00:00Z`) - new Date(`${from}T12:00:00Z`)) / 86400000);
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function dayLabel(date) {
  return new Intl.DateTimeFormat("ar-EG", { weekday: "short" }).format(new Date(`${date}T12:00:00Z`));
}
function isDbError(e) {
  return e && (e.code === "42501" || /permission denied/i.test(e.message || "") || /42501/.test(e.message || ""));
}
function arErr(e, fallback) {
  const raw = (e && (e.message || e.error_description || e.msg)) || "";
  if (/invalid login credentials/i.test(raw)) return "الإيميل أو الباسورد غلط، راجعهم وجرّب تاني";
  if (/already registered|already exists|user already/i.test(raw)) return "الإيميل ده مسجل قبل كده، ادخل بيه على طول";
  if (/password/i.test(raw) && /least|short|6|weak/i.test(raw)) return "الباسورد قصير، خليه 6 حروف أو أرقام على الأقل";
  if (/invalid/i.test(raw) && /email/i.test(raw)) return "اكتب إيميل صحيح وجرّب تاني";
  if (/email not confirmed/i.test(raw)) return "الحساب لسه مش جاهز، جرّب تاني بعد شوية";
  if (/rate limit|too many/i.test(raw)) return "محاولات كتير ورا بعض، استنى شوية وجرّب تاني";
  if (/fetch|network|Failed to fetch|load failed/i.test(raw)) return "مش قادر أوصل للنت، راجع اتصالك وجرّب تاني";
  return fallback || "حصلت مشكلة، جرّب تاني";
}

// ---------- Supabase data ----------

async function loadAll() {
  const since = addDays(cairoToday(), -90);
  const [pr, tr, cr, er] = await Promise.all([
    supabase.from("profiles").select("*").order("created_at", { ascending: true }),
    supabase.from("tasks").select("*").order("created_at", { ascending: true }),
    supabase.from("completions").select("*").gte("done_on", since),
    supabase.from("excuses").select("*").order("created_at", { ascending: false }).limit(100),
  ]);
  for (const r of [pr, tr, cr, er]) {
    if (r.error) {
      if (isDbError(r.error)) { dbBlocked = true; throw new Error("db-blocked"); }
      throw r.error;
    }
  }
  profiles = pr.data || [];
  tasks = tr.data || [];
  completions = cr.data || [];
  excuses = er.data || [];
}

async function ensureProfile(user, name) {
  const { data, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (error) { if (isDbError(error)) { dbBlocked = true; throw new Error("db-blocked"); } throw error; }
  if (data) {
    me = data;
    const wanted = (name || "").trim();
    if (wanted && data.display_name !== wanted) {
      const { error: upErr } = await supabase.from("profiles").update({ display_name: wanted }).eq("id", user.id);
      if (!upErr) me.display_name = wanted;
    }
    return me;
  }
  // First profile in the app becomes owner, everyone else joins as a member.
  const { data: anyRow, error: cntErr } = await supabase.from("profiles").select("id").limit(1);
  if (cntErr) { if (isDbError(cntErr)) { dbBlocked = true; throw new Error("db-blocked"); } throw cntErr; }
  const role = (anyRow || []).length === 0 ? "owner" : "member";
  const display = (name || "").trim() || (user.user_metadata && user.user_metadata.display_name) || (user.email || "").split("@")[0] || "عضو";
  const { data: ins, error: insErr } = await supabase.from("profiles")
    .insert({ id: user.id, display_name: display, role, points: 0 }).select().single();
  if (insErr) { if (isDbError(insErr)) { dbBlocked = true; throw new Error("db-blocked"); } throw insErr; }
  me = ins;
  return me;
}

async function seedStarterTasks() {
  if (!me || (me.role !== "owner" && me.role !== "admin")) return;
  if (tasks.length > 0) return;
  const today = cairoToday();
  const rows = STARTERS.map((s) => ({ title: s.title, points: s.points, frequency: "daily", starts_on: today, created_by: me.id }));
  const { error } = await supabase.from("tasks").insert(rows);
  if (error) { if (isDbError(error)) { dbBlocked = true; throw new Error("db-blocked"); } }
}

// ---------- offline queue for check-offs ----------

const QUEUE_KEY = "zad-pending";
function loadQueue() { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]"); } catch { return []; } }
function saveQueue(q) { try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch {} }
async function syncQueue() {
  const q = loadQueue();
  if (!q.length || !session) return;
  const rest = [];
  for (const item of q) {
    try {
      if (item.done) {
        const { error } = await supabase.from("completions").insert({ user_id: session.user.id, task_id: item.taskId, done_on: item.date, points_earned: item.points });
        if (error && !/duplicate|unique/i.test(error.message || "")) throw error;
      } else {
        const { error } = await supabase.from("completions").delete().eq("user_id", session.user.id).eq("task_id", item.taskId).eq("done_on", item.date);
        if (error) throw error;
      }
    } catch { rest.push(item); }
  }
  saveQueue(rest);
  if (rest.length !== q.length) await refresh(false);
}
window.addEventListener("online", () => syncQueue());

// ---------- derived state ----------

function occursOn(t, date) {
  const diff = diffDays(t.starts_on, date);
  if (diff < 0) return false;
  if (t.frequency === "daily") return true;
  if (t.frequency === "every_2_days") return diff % 2 === 0;
  if (t.frequency === "weekly") return diff % 7 === 0;
  return diff === 0; // once
}
function pointsFor(memberId, pred) {
  return completions.filter((c) => c.user_id === memberId && pred(c.done_on)).reduce((s, c) => s + c.points_earned, 0);
}
function streakFor(memberId) {
  const days = new Set(completions.filter((c) => c.user_id === memberId && c.points_earned > 0).map((c) => c.done_on));
  const today = cairoToday();
  let streak = 0, cursor = days.has(today) ? today : addDays(today, -1);
  while (days.has(cursor) && streak < 365) { streak += 1; cursor = addDays(cursor, -1); }
  return streak;
}
function memberName(id) {
  const p = profiles.find((x) => x.id === id);
  return p ? (p.display_name || "عضو") : "عضو";
}
function taskById(id) { return tasks.find((t) => t.id === id); }

// نقاط الخصم على عذر مرفوض: صف إنجاز سالب لنفس العضو/المهمة/اليوم (0 لو مفيش خصم)
function penaltyFor(ex) {
  const p = completions.find((c) => c.user_id === ex.user_id && c.task_id === ex.task_id && c.done_on === ex.excuse_date && c.points_earned < 0);
  return p ? -p.points_earned : 0;
}

// ---------- rendering ----------

function ring(pct, label, sub) {
  const r = 62, c = 2 * Math.PI * r;
  const off = c * (1 - Math.min(1, Math.max(0, pct)));
  const pctTxt = Math.round(pct * 100);
  return `<div class="ring"><svg width="148" height="148" viewBox="0 0 148 148">
    <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0e9a6c"/><stop offset="100%" stop-color="#c9a227"/>
    </linearGradient></defs>
    <circle cx="74" cy="74" r="${r}" fill="none" stroke="#ece2cf" stroke-width="12"/>
    <circle cx="74" cy="74" r="${r}" fill="none" stroke="url(#ringGrad)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}"/>
  </svg><div class="ring-txt"><b>${label}</b><span>${sub}</span><span class="pct-pill">${pctTxt}%</span></div></div>`;
}

function taskIcon(title) {
  if (/فجر/.test(title)) return ["🕌", "mint"];
  if (/أذكار الصباح|صباح/.test(title)) return ["🌅", "cream"];
  if (/قرآن|ورد/.test(title)) return ["📖", "mint"];
  if (/أذكار المساء|مساء/.test(title)) return ["🌙", "lav"];
  if (/صيام|صوم/.test(title)) return ["🌙", "cream"];
  if (/صلاة/.test(title)) return ["🕌", "mint"];
  if (/ذكر/.test(title)) return ["📿", "gold"];
  return ["✨", "cream"];
}

function avatarHtml(name, cls = "") {
  const ch = (name || "ع").trim().charAt(0);
  return `<div class="avatar ${cls}">${esc(ch)}</div>`;
}

function taskCard(t, done, date, opts = {}) {
  const missed = opts.missed;
  const [ic, tone] = taskIcon(t.title);
  return `<div class="task${done ? " done" : ""}">
    <div class="t-ic ${tone}">${ic}</div>
    <div class="t-body"><div class="t-title">${esc(t.title)}</div>
    <div><span class="pts-pill">★ ${t.points} نقاط</span></div>
    <div class="t-meta">${t.frequency === "daily" ? "كل يوم" : t.frequency === "every_2_days" ? "كل يومين" : t.frequency === "weekly" ? "كل أسبوع" : "مرة واحدة"}${missed ? " • فاتتك امبارح" : ""}</div></div>
    <button class="check${done ? " on" : ""}" data-toggle="${t.id}" data-date="${date}" data-points="${t.points}" ${opts.busy ? "disabled" : ""}>${done ? "✓" : ""}</button>
  </div>`;
}

function renderAuth(errorMsg = "", okMsg = "") {
  nav.classList.add("hidden");
  const isUp = authMode === "up";
  app.innerHTML = `
    <div class="auth-logo"><img src="./logo.jpg" alt="زاد"></div>
    <div class="card">
      <div class="tabs2">
        <button class="${!isUp ? "on" : ""}" data-auth-tab="in">تسجيل الدخول</button>
        <button class="${isUp ? "on" : ""}" data-auth-tab="up">حساب جديد</button>
      </div>
      ${errorMsg ? `<div class="err">${esc(errorMsg)}</div>` : ""}
      ${okMsg ? `<div class="ok-msg">${esc(okMsg)}</div>` : ""}
      <form id="authForm">
        ${isUp ? `<label class="f">الاسم<input name="name" type="text" placeholder="اسمك" required maxlength="60"></label>` : ""}
        <label class="f">الإيميل<input name="email" type="email" placeholder="name@email.com" dir="ltr" required></label>
        <label class="f">الباسورد<input name="password" type="password" placeholder="6 حروف أو أرقام على الأقل" dir="ltr" required minlength="6"></label>
        <button class="btn" type="submit" id="authBtn">${isUp ? "اعمل حسابي" : "ادخل"}</button>
      </form>
      <div style="text-align:center;margin-top:12px">
        <button class="linklike" id="forgotBtn">نسيت الباسورد؟</button>
      </div>
      <div id="forgotBox" class="hidden">
        <label class="f">إيميلك<input id="forgotEmail" type="email" placeholder="name@email.com" dir="ltr"></label>
        <button class="btn ghost" id="forgotSend">ابعتلي رابط تغيير الباسورد</button>
        <div class="small" id="forgotMsg" style="margin-top:8px"></div>
      </div>
      <button class="btn ghost" id="installAuthBtn" type="button" style="margin-top:14px">⬇ ثبّت التطبيق على الشاشة الرئيسية</button>
      <div id="installStepsAuth" class="install-steps hidden"></div>
    </div>`;
  app.querySelectorAll("[data-auth-tab]").forEach((b) => b.onclick = () => { authMode = b.dataset.authTab; renderAuth(); });
  $("#forgotBtn").onclick = () => $("#forgotBox").classList.toggle("hidden");
  $("#installAuthBtn").onclick = () => installApp($("#installStepsAuth"));
  $("#forgotSend").onclick = async () => {
    const email = $("#forgotEmail").value.trim();
    if (!email) { $("#forgotMsg").textContent = "اكتب إيميلك الأول"; return; }
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.href });
    $("#forgotMsg").textContent = error ? arErr(error, "حصلت مشكلة، جرّب تاني") : "بعتنا رابط تغيير الباسورد على إيميلك، افتحه من نفس المتصفح";
  };
  $("#authForm").onsubmit = async (e) => {
    e.preventDefault();
    const btn = $("#authBtn"); btn.disabled = true; btn.textContent = "لحظة واحدة…";
    const fd = new FormData(e.target);
    const email = String(fd.get("email")).trim();
    const password = String(fd.get("password"));
    const name = String(fd.get("name") || "").trim();
    try {
      if (isUp) {
        const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { display_name: name } } });
        if (error) throw error;
        if (!data.session) { renderAuth("", "اتعمل الحساب، ادخل بالإيميل والباسورد"); return; }
        session = data.session;
        await afterSignIn(name);
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        session = data.session;
        await afterSignIn("");
      }
    } catch (err) {
      renderAuth(arErr(err, "حصلت مشكلة في الدخول، جرّب تاني"));
    }
  };
}

function headerHtml() {
  const roleAr = me.role === "owner" ? "صاحب التطبيق" : me.role === "admin" ? "مشرف" : "عضو";
  return `<header class="app-head">
    <img class="logo" src="./logo.jpg" alt="زاد">
    <div class="head-icons">
      <button class="install-pill" id="installHeaderBtn" type="button" title="ثبّت التطبيق على الشاشة الرئيسية" aria-label="ثبّت التطبيق على الشاشة الرئيسية">⬇ ثبّت التطبيق</button>
      <button class="icon-btn" data-nav="account" aria-label="حسابي">🔔</button>
      ${avatarHtml(me.display_name || "عضو")}
    </div>
  </header>`;
}

function greetingHtml() {
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat("en", { timeZone: TZ, hour: "numeric", hour12: false }).format(now));
  const greet = hour < 12 ? "صباح الخير" : hour < 17 ? "نهارك سعيد" : "مساء الخير";
  const dateStr = new Intl.DateTimeFormat("ar-EG", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(now);
  const first = (me.display_name || "صديقي").trim().split(/\s+/)[0];
  return `<div class="greet"><div class="date">☀ ${esc(dateStr)}</div>
    <h1>${greet}، ${esc(first)}</h1>
    <p>يوم جديد، فرصة جديدة لزيادة أجرك</p></div>`;
}

function installBannerHtml() {
  // Show only when the browser offers install (beforeinstallprompt) or on iOS share hint.
  return `<div class="install-banner hidden" id="installBanner">
    <img src="./icons/icon-192.png" alt="زاد">
    <div class="ib-txt">ثبّت زاد على الشاشة الرئيسية عشان يفتح بأيقونته على طول</div>
    <button class="btn sm" id="installBtn">ثبّت</button>
  </div>`;
}

let deferredPrompt = null;

// ---------- تثبيت التطبيق (PWA): زر واحد مشترك لكل الأماكن ----------
// deferredPrompt يتخزن هنا مرة واحدة، وكل أزرار التثبيت (الدخول، الجرس، حسابي، البانر)
// بتستخدم نفس الدالة دي، فالزر يشتغل حتى لو ظهر قبل ما المتصفح يجهز العرض.
function isIOSDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent || "") && !window.MSStream;
}
function installStepsText() {
  if (isIOSDevice()) return "آيفون (سفاري): دوس زر المشاركة ⤴ تحت، وبعدين اختار «إضافة إلى الشاشة الرئيسية».";
  return "أندرويد (كروم): دوس ⋮ فوق، وبعدين اختار «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».";
}
function installStepsHtml() {
  return `<b>عشان تثبّت زاد بأيقونته:</b>${installStepsText()}`;
}
async function installApp(stepsEl) {
  if (deferredPrompt) {
    const p = deferredPrompt;
    deferredPrompt = null;
    try { await p.prompt(); await p.userChoice; } catch {}
    const b = $("#installBanner");
    if (b) b.classList.add("hidden");
    return true;
  }
  // المتصفح معرضش نافذة التثبيت (مثال: آيفون، أو التطبيق متثبت أصلًا): ورّي الخطوات اليدوية.
  if (stepsEl) {
    stepsEl.innerHTML = installStepsHtml();
    stepsEl.classList.remove("hidden");
  } else {
    alert(installStepsText());
  }
  return false;
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const b = $("#installBanner");
  if (b) b.classList.remove("hidden");
});

function render() {
  if (dbBlocked && session) {
    nav.classList.add("hidden");
    app.innerHTML = `<div class="auth-logo"><img src="./logo.jpg" alt="زاد"></div>
      <div class="card"><h2>التطبيق مش جاهز لسه</h2>
      <p>دخلت بالإيميل تمام، بس قاعدة البيانات محتاجة صلاحيات من سوبا بيس عشان المهام والنقط تظهر. الصلاحيات دي بتتظبط مرة واحدة من لوحة تحكم سوبا بيس، وبعدها كل حاجة تشتغل على طول.</p>
      <button class="btn ghost" id="blockedRetry">جرّب تاني</button>
      <button class="btn danger" id="signOutBtn" style="margin-top:10px">تسجيل الخروج</button></div>`;
    $("#blockedRetry").onclick = async () => { dbBlocked = false; try { await ensureProfile(session.user, ""); await refresh(false); render(); } catch { dbBlocked = true; render(); } };
    return;
  }
  if (!session || !me) { renderAuth(); return; }
  nav.classList.remove("hidden");
  const isStaff = me.role === "owner" || me.role === "admin";
  $("#navAdminBtn").style.display = isStaff ? "" : "none";
  $("#navReportsBtn").style.display = isStaff ? "none" : "";
  if (tab === "admin" && !isStaff) tab = "today";
  if (tab === "reports" && isStaff) tab = "today";
  nav.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));

  let html = headerHtml() + installBannerHtml();
  if (dbBlocked) {
    html += `<div class="err">في مشكلة في صلاحيات قاعدة البيانات، فالمهام والنقط مش ظاهرة دلوقتي. الصلاحيات دي بتتظبط من سوبا بيس، وبعدها التطبيق يشتغل على طول.</div>`;
  }
  if (tab === "today") html += renderToday();
  else if (tab === "leaders") html += renderLeaders();
  else if (tab === "admin") html += renderAdmin();
  else if (tab === "reports") html += renderReports();
  else if (tab === "account") html += renderAccount();
  app.innerHTML = html;
  bindCommon();
  const ib = $("#installBtn");
  if (ib) ib.onclick = () => installApp();
}

function bindCommon() {
  app.querySelectorAll("[data-toggle]").forEach((b) => b.onclick = () => toggleTask(b.dataset.toggle, b.dataset.date, Number(b.dataset.points)));
  app.querySelectorAll("[data-nav]").forEach((b) => b.onclick = () => { tab = b.dataset.nav; render(); });
  const hb = $("#installHeaderBtn");
  if (hb) hb.onclick = () => installApp();
  const ab = $("#installAccountBtn");
  if (ab) ab.onclick = () => installApp($("#installStepsAccount"));
}

function renderToday() {
  const today = cairoToday(), yesterday = addDays(today, -1);
  const todayTasks = tasks.filter((t) => occursOn(t, today));
  const yTasks = tasks.filter((t) => occursOn(t, yesterday));
  const doneToday = new Set(completions.filter((c) => c.user_id === me.id && c.done_on === today && c.points_earned > 0).map((c) => c.task_id));
  const doneY = new Set(completions.filter((c) => c.user_id === me.id && c.done_on === yesterday && c.points_earned > 0).map((c) => c.task_id));
  const missedY = yTasks.filter((t) => !doneY.has(t.id));
  const myExcusesY = new Set(excuses.filter((e) => e.user_id === me.id && e.excuse_date === yesterday).map((e) => e.task_id));
  const pct = todayTasks.length ? Math.round((doneToday.size / todayTasks.length) * 100) : 0;
  const todayPts = pointsFor(me.id, (d) => d === today);
  const weekStart = addDays(today, -6);
  const weekPts = pointsFor(me.id, (d) => d >= weekStart && d <= today);

  let h = greetingHtml() + `<div class="card progress-card"><div class="ring-row">
      ${ring(pct / 100, `${doneToday.size}`, `من ${todayTasks.length} مهام مكتملة`)}
      <div class="progress-txt"><h2>تقدم اليوم</h2>
      <p>أنجزت ${doneToday.size} مهام حتى الآن،<br>استمر، باقي ${todayTasks.length - doneToday.size} ${todayTasks.length - doneToday.size === 1 ? "مهمة" : todayTasks.length - doneToday.size === 2 ? "مهمتان" : "مهام"} فقط</p>
      <span class="encourage">✦ ما شاء الله، وردك اليوم في تقدم</span></div>
    </div>
    <div class="stat-row">
      <div class="stat"><b>${doneToday.size}</b><span>عملتها النهارده</span></div>
      <div class="stat"><b>${todayTasks.length - doneToday.size}</b><span>لسه فاضلة</span></div>
      <div class="stat"><b>${streakFor(me.id)}</b><span>يوم ورا بعض</span></div>
    </div></div>`;

  if (todayTasks.length === 0) {
    h += `<div class="card"><h3>لسه مفيش مهام لليوم</h3><p class="muted">${me.role === "member" ? "المشرف لسه مضافش مهمات، هتظهر هنا أول ما يضيفها." : "ادخل على قسم المشرف وضيف أول مهمة، وهتظهر عند الكل على طول."}</p></div>`;
  } else {
    h += `<div class="section-head"><h2>مهام اليوم</h2><button data-nav="leaders">عرض الكل &lt;</button></div><div>${todayTasks.map((t) => taskCard(t, doneToday.has(t.id), today)).join("")}</div>`;
  }

  if (missedY.length) {
    h += `<div class="card"><h3>فاتتك امبارح</h3><p class="muted">لو كان عندك عذر، اكتبه والمشرفين هيشوفوه</p>`;
    for (const t of missedY) {
      if (myExcusesY.has(t.id)) {
        const ex = excuses.find((e) => e.user_id === me.id && e.task_id === t.id && e.excuse_date === yesterday);
        h += `<div class="excuse"><div class="e-head">${esc(t.title)}</div><div class="e-text">${esc(ex ? ex.reason : "")}</div><div class="small">${ex && ex.status === "accepted" ? "اتقبل — خدت نقط المهمة" : ex && ex.status === "rejected" ? (penaltyFor(ex) ? `اترفض واتخصم ${penaltyFor(ex)} نقطة` : "اترفض") : "مستني قرار المشرفين"}</div></div>`;
      } else {
        h += `<div class="task"><div><div class="t-title">${esc(t.title)}</div><div class="t-meta">فاتتك امبارح</div></div></div>
        <textarea class="excuse-box" id="exc-${t.id}" placeholder="اكتب عذرك هنا…"></textarea>
        <button class="btn ghost" data-excuse="${t.id}" data-date="${yesterday}">ابعت العذر</button>`;
      }
    }
    h += `</div>`;
    app.querySelectorAll?.("[data-excuse]");
    setTimeout(() => {
      document.querySelectorAll("[data-excuse]").forEach((b) => b.onclick = () => submitExcuse(b.dataset.excuse, b.dataset.date));
    }, 0);
  }
  return h;
}

function renderLeaders() {
  const today = cairoToday(), weekStart = addDays(today, -6), monthStart = `${today.slice(0, 8)}01`;
  const rows = profiles.map((p) => ({
    id: p.id, name: p.display_name || "عضو", role: p.role,
    today: pointsFor(p.id, (d) => d === today),
    week: pointsFor(p.id, (d) => d >= weekStart && d <= today),
    month: pointsFor(p.id, (d) => d >= monthStart && d <= today),
    all: pointsFor(p.id, () => true),
    doneToday: completions.filter((c) => c.user_id === p.id && c.done_on === today && c.points_earned > 0).length,
    streak: streakFor(p.id),
  })).sort((a, b) => b.all - a.all);
  const val = (r) => leadersPeriod === "today" ? r.today : leadersPeriod === "week" ? r.week : leadersPeriod === "month" ? r.month : r.all;
  const sorted = [...rows].sort((a, b) => val(b) - val(a));
  const top = sorted.slice(0, 3);
  const order = [top[2], top[0], top[1]].filter(Boolean);
  let h = `<div class="page-title"><h1>لوحة الصدارة</h1>
    <p>أصدقاؤك الأكثر التزامًا بعاداتهم اليوم</p>
    <span class="title-pill">🏆 ${leadersPeriod === "today" ? "اليوم" : leadersPeriod === "week" ? "الأسبوع" : leadersPeriod === "month" ? "الشهر" : "الكل"}</span></div>
  <div class="card">
    <div class="seg">
      <button data-period="today" class="${leadersPeriod === "today" ? "on" : ""}">اليوم</button>
      <button data-period="week" class="${leadersPeriod === "week" ? "on" : ""}">الأسبوع</button>
      <button data-period="month" class="${leadersPeriod === "month" ? "on" : ""}">الشهر</button>
      <button data-period="all" class="${leadersPeriod === "all" ? "on" : ""}">الكل</button>
    </div>`;
  if (top.length) {
    h += `<div class="podium">${order.map((r, i) => {
      const place = r === top[0] ? 1 : r === top[1] ? 2 : 3;
      const cls = place === 1 ? "gold" : place === 2 ? "silver" : "bronze";
      return `<div class="pod ${place === 1 ? "first" : ""}">
        ${place === 1 ? '<div class="crown">👑</div>' : '<div style="height:26px"></div>'}
        <div class="p-av">${avatarHtml(r.name, cls)}<span class="p-rank">${place}</span></div>
        <b>${esc(r.name)}</b><br>
        <span class="p-pts ${place === 1 ? "" : "light"}">🔥 ${val(r)} نقطة</span>
        <div class="step ${place === 2 ? "silver" : place === 3 ? "bronze" : ""}" style="height:${place === 1 ? 96 : place === 2 ? 70 : 54}px">${place}</div></div>`;
    }).join("")}</div>`;
  }
  h += `</div>`;
  h += sorted.map((r, i) => `<div class="leader-row ${r.id === me.id ? "me" : ""}">
      <div class="rank">${i + 1}</div>
      ${avatarHtml(r.name)}
      <div><div class="lname">${r.id === me.id ? "أنت" : esc(r.name)} ${r.role === "owner" ? '<span class="badge">صاحب التطبيق</span>' : r.role === "admin" ? '<span class="badge admin">مشرف</span>' : ""}</div>
      <div class="small">سلسلة ${r.streak} يوم • عمل ${r.doneToday} النهارده</div></div>
      <div class="lpts">${val(r)}<span>نقطة ↗</span></div>
    </div>`).join("");
  setTimeout(() => {
    document.querySelectorAll("[data-period]").forEach((b) => b.onclick = () => { leadersPeriod = b.dataset.period; render(); });
  }, 0);
  return h;
}

// ---------- أقسام لوحة التحكم القابلة للطي (مقفولة افتراضيًا) ----------
function collSection(id, title, summary, body) {
  const open = !!collOpen[id];
  return `<div class="card collapsible"><button type="button" class="coll-head" data-coll="${id}" aria-expanded="${open}">
      <h3>${title}</h3><span class="small">${summary}</span><span class="coll-chev">▾</span>
    </button><div class="coll-body" ${open ? "" : "hidden"}>${body}</div></div>`;
}

function renderAdmin() {
  const today = cairoToday();
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, -(6 - i)));
  const todayTasks = tasks.filter((t) => occursOn(t, today));
  const possibleWeek = last7.reduce((s, d) => s + tasks.filter((t) => occursOn(t, d)).length, 0);
  const doneCount = (id, dates) => completions.filter((c) => c.user_id === id && dates.includes(c.done_on) && c.points_earned > 0).length;
  const doneTodayAll = completions.filter((c) => c.done_on === today && c.points_earned > 0).length;
  const possibleToday = profiles.length * todayTasks.length;
  const commitPct = possibleToday ? Math.round((doneTodayAll / possibleToday) * 100) : 0;
  const fullToday = profiles.filter((p) => todayTasks.length && doneCount(p.id, [today]) === todayTasks.length);
  const partialToday = profiles.filter((p) => { const d = doneCount(p.id, [today]); return d > 0 && d < todayTasks.length; });
  const noneToday = profiles.filter((p) => doneCount(p.id, [today]) === 0);

  // donut segments: done (green), partial (gold), not done (beige)
  const R = 62, C = 2 * Math.PI * R;
  const fDone = possibleToday ? doneTodayAll / possibleToday : 0;
  const fPart = possibleToday ? (partialToday.length * todayTasks.length) / possibleToday * 0 : 0;
  const donut = `<div class="donut"><svg width="148" height="148" viewBox="0 0 148 148">
    <circle cx="74" cy="74" r="${R}" fill="none" stroke="#ece2cf" stroke-width="13"/>
    <circle cx="74" cy="74" r="${R}" fill="none" stroke="#0e9a6c" stroke-width="13" stroke-linecap="round" stroke-dasharray="${C * fDone} ${C}" stroke-dashoffset="0"/>
  </svg><div class="donut-txt"><b>${commitPct}%</b><span>مكتمل اليوم</span></div></div>`;

  // حالة المهام: كارت واحد مفتوح على طول، بتبويب اليوم / الأسبوع.
  // الأسبوع = آخر 7 أيام (نفس نافذة "إنجاز الأعضاء خلال الأسبوع")،
  // و"أنجز الأسبوع" = أكمل كل المهام المطلوبة في الأيام السبعة.
  const fullWeek = profiles.filter((p) => possibleWeek > 0 && doneCount(p.id, last7) === possibleWeek);
  const dayStatus = `
    <p class="muted" style="margin:0 0 6px">من أنجز ومن لم ينجز بعد</p>
    <div style="display:flex;align-items:center;gap:8px;margin:8px 0 4px"><span style="color:#0e9a6c;font-weight:800">✓</span><b>أنجزوا اليوم</b><span class="small" style="margin-inline-start:auto">${fullToday.length} أعضاء</span></div>
    ${fullToday.length ? fullToday.map((p) => `<div class="status-row">${avatarHtml(p.display_name || "عضو")}<div><div class="s-name">${esc(p.display_name || "عضو")}</div><div class="s-sub">${todayTasks.length} من ${todayTasks.length} مهام</div></div><span class="s-mark ok">✓</span></div>`).join("") : '<p class="muted">لسه محدش خلّص كل مهام النهارده.</p>'}
    <div style="display:flex;align-items:center;gap:8px;margin:12px 0 4px"><span style="color:#b23a2a;font-weight:800">✕</span><b>لم ينجزوا بعد</b><span class="small" style="margin-inline-start:auto">${profiles.length - fullToday.length} أعضاء</span></div>
    ${profiles.filter((p) => !fullToday.includes(p)).map((p) => {
      const d = doneCount(p.id, [today]);
      return `<div class="status-row">${avatarHtml(p.display_name || "عضو")}<div><div class="s-name">${esc(p.display_name || "عضو")}</div><div class="s-sub">${d} من ${todayTasks.length} مهام</div></div><div class="mini-track"><div class="mini-fill" style="width:${todayTasks.length ? Math.round((d / todayTasks.length) * 100) : 0}%"></div></div><span class="s-mark no">✕</span></div>`;
    }).join("")}`;
  const weekStatus = `
    <p class="muted" style="margin:0 0 6px">من أنجز كل مهام الأسبوع ومن لم ينجز بعد</p>
    <div style="display:flex;align-items:center;gap:8px;margin:8px 0 4px"><span style="color:#0e9a6c;font-weight:800">✓</span><b>أنجزوا الأسبوع</b><span class="small" style="margin-inline-start:auto">${fullWeek.length} أعضاء</span></div>
    ${fullWeek.length ? fullWeek.map((p) => `<div class="status-row">${avatarHtml(p.display_name || "عضو")}<div><div class="s-name">${esc(p.display_name || "عضو")}</div><div class="s-sub">أتم ${possibleWeek} من ${possibleWeek} مهمة خلال الأسبوع • 100%</div></div><span class="s-mark ok">✓</span></div>`).join("") : '<p class="muted">لسه محدش خلّص كل مهام الأسبوع.</p>'}
    <div style="display:flex;align-items:center;gap:8px;margin:12px 0 4px"><span style="color:#b23a2a;font-weight:800">✕</span><b>لم ينجزوا بعد</b><span class="small" style="margin-inline-start:auto">${profiles.length - fullWeek.length} أعضاء</span></div>
    ${profiles.filter((p) => !fullWeek.includes(p)).map((p) => {
      const d = doneCount(p.id, last7);
      const pct = possibleWeek ? Math.min(100, Math.round((d / possibleWeek) * 100)) : 0;
      return `<div class="status-row">${avatarHtml(p.display_name || "عضو")}<div><div class="s-name">${esc(p.display_name || "عضو")}</div><div class="s-sub">أتم ${d} من ${possibleWeek} مهمة خلال الأسبوع • ${pct}%</div></div><div class="mini-track"><div class="mini-fill" style="width:${pct}%"></div></div><span class="s-mark no">✕</span></div>`;
    }).join("")}`;
  const statusBody = statusTab === "week" ? weekStatus : dayStatus;

  let h = `<div class="page-title"><h1>لوحة التحكم</h1>
    <p>نظرة شاملة على أداء الفريق اليوم</p>
    <span class="title-pill">📅 ${esc(today)}</span></div>
  <div class="stat-cards">
    <div class="stat-card"><div class="s-ic">👥</div><b>${profiles.length}</b><span>الأعضاء</span></div>
    <div class="stat-card"><div class="s-ic">✅</div><b>${doneTodayAll}</b><span>مهام اليوم</span></div>
    <div class="stat-card"><div class="s-ic">📈</div><b>${commitPct}%</b><span>نسبة الالتزام</span></div>
  </div>
  <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><h3>إنجاز اليوم</h3><span class="small">اليوم ▾</span></div>
    <p class="muted" style="margin:0 0 10px">نسبة اكتمال مهام جميع الأعضاء</p>
    <div class="donut-row">${donut}
      <div class="legend">
        <div class="lg"><span class="dot" style="background:#0e9a6c"></span>تم إنجازها<b>${doneTodayAll} مهمة</b></div>
        <div class="lg"><span class="dot" style="background:#c9a227"></span>قيد التنفيذ<b>${partialToday.length} أعضاء</b></div>
        <div class="lg"><span class="dot" style="background:#ece2cf"></span>لم تُنجز بعد<b>${noneToday.length} أعضاء</b></div>
      </div>
    </div>
    <div style="margin-top:12px"><span class="encourage">↗ أفضل من الأمس</span></div>
  </div>
  <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><h3>إنجاز الأعضاء خلال الأسبوع</h3><span class="small">عرض التقرير &lt;</span></div>
    <p class="muted" style="margin:0 0 6px">متوسط النسبة اليومية لكل عضو</p>
    <div class="week-bars">${profiles.map((p) => {
      const done = doneCount(p.id, last7);
      const pct = possibleWeek ? Math.round((done / possibleWeek) * 100) : 0;
      const top = profiles.length && pct === Math.max(...profiles.map((q) => possibleWeek ? Math.round((doneCount(q.id, last7) / possibleWeek) * 100) : 0));
      return `<div class="wb">${top && pct > 0 ? '<div class="crown-slot">👑</div>' : '<div class="crown-slot"></div>'}<div class="wpct">${pct}%</div>
        <div class="wfill ${top && pct > 0 ? "gold" : ""}" style="height:${Math.max(6, Math.round((pct / 100) * 84))}px"></div>
        ${avatarHtml(p.display_name || "عضو", "w-av")}<span class="wname">${esc((p.display_name || "عضو").split(/\s+/)[0])}</span></div>`;
    }).join("")}</div>
  </div>
  <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><h3>حالة المهام</h3><span class="small">${statusTab === "week" ? "الأسبوع" : "اليوم"}</span></div>
    <div class="seg">
      <button data-status-tab="today" class="${statusTab === "today" ? "on" : ""}">اليوم</button>
      <button data-status-tab="week" class="${statusTab === "week" ? "on" : ""}">الأسبوع</button>
    </div>
    ${statusBody}
  </div>`;

  // Add task (قسم قابل للطي، مقفول افتراضيًا)
  h += collSection("add-task", "ضيف مهمة جديدة", "مهمة جديدة", `
    <label class="f">اسم المهمة<input id="nt-title" type="text" placeholder="مثال: صلاة الفجر في المسجد" maxlength="80"></label>
    <div style="display:flex;gap:10px">
      <label class="f" style="flex:1">النقط<input id="nt-points" type="number" value="10" min="1" max="100"></label>
      <label class="f" style="flex:1">تتكرر كل<input id="nt-freq" type="hidden" value="daily"><select id="nt-freq-sel">
        <option value="daily">كل يوم</option><option value="every_2_days">كل يومين</option>
        <option value="weekly">كل أسبوع</option><option value="once">مرة واحدة</option></select></label>
    </div>
    <label class="f">تبدأ<input id="nt-start" type="date" value="${today}"></label>
    <button class="btn" id="nt-add">ضيف المهمة</button>
    <div class="small" id="nt-msg" style="margin-top:8px"></div>`);

  // All tasks with edit/delete (قسم قابل للطي، مقفول افتراضيًا)
  h += collSection("all-tasks", "كل المهام", `${tasks.length} مهمة`, `
    ${tasks.length ? tasks.map((t) => `<div class="member-row"><div><div class="mname">${esc(t.title)}</div>
      <div class="small">${t.points} نقطة • ${t.frequency === "daily" ? "كل يوم" : t.frequency === "every_2_days" ? "كل يومين" : t.frequency === "weekly" ? "كل أسبوع" : "مرة واحدة"} • من ${t.starts_on}</div></div>
      <div class="mact"><button class="btn ghost sm" data-del-task="${t.id}">امسح</button></div></div>`).join("") : '<p class="muted">لسه مفيش مهام.</p>'}`);

  // Excuses
  const pend = excuses.filter((e) => e.status === "pending");
  const doneEx = excuses.filter((e) => e.status !== "pending");
  h += `<div class="card"><h3>الأعذار (${pend.length} مستنية قرار)</h3>
    ${pend.length ? pend.map((e) => {
      const t = taskById(e.task_id);
      return `<div class="excuse"><div class="e-head">${esc(memberName(e.user_id))} — ${esc(t ? t.title : "مهمة")} <span class="small">(${e.excuse_date} • ${t ? t.points : 0} نقطة)</span></div>
        <div class="e-text">${esc(e.reason)}</div>
        <div class="e-actions"><button class="btn sm" data-decide="${e.id}" data-approve="1">اقبل واديله النقط</button>
        <button class="btn danger sm" data-decide="${e.id}" data-approve="0">ارفض</button>
        <button class="btn danger sm" data-decide="${e.id}" data-approve="0" data-penalize="1">ارفض واخصم النقط</button></div></div>`;
    }).join("") : '<p class="muted">مفيش أعذار مستنية.</p>'}
    ${doneEx.length ? `<div class="collapsible" style="margin-top:14px"><button type="button" class="coll-head" data-coll="decided-excuses" aria-expanded="${!!collOpen["decided-excuses"]}"><h3 style="font-size:16px">أعذار اتقرر فيها</h3><span class="small">${doneEx.length}</span><span class="coll-chev">▾</span></button><div class="coll-body" ${collOpen["decided-excuses"] ? "" : "hidden"}>` + doneEx.slice(0, 10).map((e) => `<div class="small">• ${esc(memberName(e.user_id))} — ${esc(taskById(e.task_id)?.title || "مهمة")}: ${e.status === "accepted" ? "اتقبل" : (penaltyFor(e) ? `اترفض −${penaltyFor(e)} نقطة` : "اترفض")}</div>`).join("") + `</div></div>` : ""}
  </div>`;

  // Members & roles (owner only, قسم قابل للطي، مقفول افتراضيًا)
  if (me.role === "owner") {
    h += collSection("members", "الأعضاء والمشرفين", `${profiles.length} أعضاء`, `
      ${profiles.map((p) => `<div class="member-row"><div><div class="mname">${esc(p.display_name || "عضو")}</div>
        <div class="small">${p.role === "owner" ? "صاحب التطبيق" : p.role === "admin" ? "مشرف" : "عضو"}</div></div>
        <div class="mact">${p.id !== me.id && p.role !== "owner" ? `${p.role === "admin"
          ? `<button class="btn ghost sm" data-role="${p.id}" data-to="member">نزّله عضو</button>`
          : `<button class="btn sm" data-role="${p.id}" data-to="admin">ارفع مشرف</button>`}
          <button class="btn danger sm" data-del-account="${p.id}" data-del-name="${esc(p.display_name || "عضو")}">🗑 احذف الحساب</button>` : ""}</div></div>`).join("")}`);
  }
  setTimeout(() => {
    document.querySelectorAll("[data-status-tab]").forEach((b) => b.onclick = () => { statusTab = b.dataset.statusTab; render(); });
    document.querySelectorAll("[data-coll]").forEach((b) => b.onclick = () => {
      const id = b.dataset.coll;
      collOpen[id] = !collOpen[id];
      const body = b.closest(".collapsible")?.querySelector(".coll-body");
      if (body) body.hidden = !collOpen[id];
      b.setAttribute("aria-expanded", String(!!collOpen[id]));
    });
    $("#nt-add").onclick = addTask;
    document.querySelectorAll("[data-del-task]").forEach((b) => b.onclick = () => deleteTask(b.dataset.delTask));
    document.querySelectorAll("[data-decide]").forEach((b) => b.onclick = () => decideExcuse(b.dataset.decide, b.dataset.approve === "1", b.dataset.penalize === "1"));
    document.querySelectorAll("[data-role]").forEach((b) => b.onclick = () => setRole(b.dataset.role, b.dataset.to));
    document.querySelectorAll("[data-del-account]").forEach((b) => b.onclick = () => deleteAccount(b.dataset.delAccount, b.dataset.delName));
    const sel = $("#nt-freq-sel");
    if (sel) sel.onchange = () => { $("#nt-freq").value = sel.value; };
  }, 0);
  return h;
}

function renderReports() {
  const today = cairoToday();
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, -(6 - i)));
  const maxPts = Math.max(1, ...last7.map((d) => pointsFor(me.id, (x) => x === d)));
  let h = `<div class="card"><h2>تقاريري</h2>
    <div class="stat-row">
      <div class="stat"><b>${pointsFor(me.id, () => true)}</b><span>نقطي كلها</span></div>
      <div class="stat"><b>${pointsFor(me.id, (d) => d >= addDays(today, -6))}</b><span>آخر 7 أيام</span></div>
      <div class="stat"><b>${streakFor(me.id)}</b><span>يوم ورا بعض</span></div>
    </div>
    <h3 style="margin-top:16px">نقطي آخر 7 أيام</h3>
    <div class="week-bars">${last7.map((d) => {
      const p = pointsFor(me.id, (x) => x === d);
      return `<div class="wb"><div class="wfill" style="height:${Math.max(4, Math.round((p / maxPts) * 84))}px"></div><span>${dayLabel(d)}</span></div>`;
    }).join("")}</div>
    <div style="display:flex;justify-content:space-between" class="small">${last7.map((d) => `<span>${pointsFor(me.id, (x) => x === d)}</span>`).join("")}</div>
  </div>`;
  const mine = excuses.filter((e) => e.user_id === me.id);
  h += `<div class="card"><h3>أعذاري</h3>
    ${mine.length ? mine.map((e) => `<div class="excuse"><div class="e-head">${esc(taskById(e.task_id)?.title || "مهمة")} <span class="small">(${e.excuse_date})</span></div>
      <div class="e-text">${esc(e.reason)}</div>
      <div class="small">${e.status === "accepted" ? "اتقبل — خدت نقط المهمة" : e.status === "rejected" ? (penaltyFor(e) ? `اترفض واتخصم ${penaltyFor(e)} نقطة` : "اترفض") : "مستني قرار المشرفين"}</div></div>`).join("")
    : '<p class="muted">لو فاتتك مهمة وعندك عذر، اكتبه من تحت المهمة والمشرفين هيقرروا يدوك النقط ولا لأ.</p>'}
  </div>`;
  return h;
}

function renderAccount() {
  return `<div class="card"><h2>حسابي</h2>
    <p><b>${esc(me.display_name || "")}</b><br><span class="muted" dir="ltr">${esc(session.user.email || "")}</span></p>
    <label class="f">غيّر اسمك<input id="renameInput" type="text" value="${esc(me.display_name || "")}" maxlength="60"></label>
    <button class="btn ghost" id="renameBtn" style="margin-bottom:10px">احفظ الاسم</button>
    <button class="btn danger" id="signOutBtn">تسجيل الخروج</button>
    <button class="btn" id="installAccountBtn" type="button" style="margin-top:14px">⬇ ثبّت التطبيق على الشاشة الرئيسية</button>
    <div id="installStepsAccount" class="install-steps hidden"></div>
    <p class="small" style="margin-top:10px">بعد التثبيت هيتفتح زاد بأيقونته من الشاشة الرئيسية، من غير شريط متصفح.</p>
  </div>`;
}

// ---------- actions ----------

async function refresh(rerender = true) {
  await loadAll();
  await seedStarterTasks();
  if (tasks.length === 0) { /* seeded above already reloaded? reload once */ await loadAll(); }
  if (rerender) render();
}

async function toggleTask(taskId, date, points) {
  const done = completions.some((c) => c.user_id === me.id && c.task_id === taskId && c.done_on === date && c.points_earned > 0);
  // Optimistic UI
  if (done) completions = completions.filter((c) => !(c.user_id === me.id && c.task_id === taskId && c.done_on === date && c.points_earned > 0));
  else completions.push({ id: "tmp", user_id: me.id, task_id: taskId, done_on: date, points_earned: points });
  render();
  try {
    if (done) {
      const { error } = await supabase.from("completions").delete().eq("user_id", me.id).eq("task_id", taskId).eq("done_on", date);
      if (error) throw error;
    } else {
      const { error } = await supabase.from("completions").insert({ user_id: me.id, task_id: taskId, done_on: date, points_earned: points });
      if (error && !/duplicate|unique/i.test(error.message || "")) throw error;
    }
  } catch (e) {
    if (/fetch|network|Failed to fetch/i.test(e.message || "")) {
      const q = loadQueue(); q.push({ taskId, date, points, done: !done }); saveQueue(q);
    } else {
      await refresh(false); render();
      alert(arErr(e, "معرفناش نحفظها، جرّب تاني"));
      return;
    }
  }
  await refresh(false); render();
}

async function submitExcuse(taskId, date) {
  const ta = $(`#exc-${taskId}`);
  const text = ta ? ta.value.trim() : "";
  if (!text) { alert("اكتب العذر الأول"); return; }
  const { error } = await supabase.from("excuses").insert({ user_id: me.id, task_id: taskId, excuse_date: date, reason: text, status: "pending" });
  if (error) { alert(arErr(error, "معرفناش نبعت العذر، جرّب تاني")); return; }
  await refresh();
}

async function decideExcuse(excuseId, approve, penalize) {
  const ex = excuses.find((e) => e.id === excuseId);
  if (!ex) return;
  try {
    const t = taskById(ex.task_id);
    if (approve) {
      if (t) {
        const { error } = await supabase.from("completions").insert({ user_id: ex.user_id, task_id: ex.task_id, done_on: ex.excuse_date, points_earned: t.points });
        if (error && !/duplicate|unique/i.test(error.message || "")) throw error;
      }
    } else if (penalize) {
      // عذر بيستعبط: ارفضه واخصم نقط المهمة من العضو (صف سالب؛ لا يُحسب إنجازًا)
      if (t) {
        const { error } = await supabase.from("completions").insert({ user_id: ex.user_id, task_id: ex.task_id, done_on: ex.excuse_date, points_earned: -t.points });
        if (error && !/duplicate|unique/i.test(error.message || "")) throw error;
      }
    }
    const { error } = await supabase.from("excuses").update({ status: approve ? "accepted" : "rejected", decided_by: me.id }).eq("id", excuseId);
    if (error) throw error;
  } catch (e) { alert(arErr(e, "حصلت مشكلة، جرّب تاني")); return; }
  await refresh();
}

async function addTask() {
  const title = $("#nt-title").value.trim();
  const points = Math.max(1, Math.min(100, Number($("#nt-points").value) || 10));
  const freq = $("#nt-freq").value;
  const start = $("#nt-start").value || cairoToday();
  if (!title) { $("#nt-msg").textContent = "اكتب اسم المهمة الأول"; return; }
  const { error } = await supabase.from("tasks").insert({ title, points, frequency: freq, starts_on: start, created_by: me.id });
  if (error) { $("#nt-msg").textContent = arErr(error, "معرفناش نضيف المهمة"); return; }
  $("#nt-msg").textContent = "اتضافت وظهرت عند الكل";
  await refresh();
}

async function deleteTask(id) {
  if (!confirm("امسح المهمة دي؟")) return;
  const { error } = await supabase.from("tasks").delete().eq("id", id);
  if (error) { alert(arErr(error, "معرفناش نمسحها")); return; }
  await refresh();
}

async function setRole(memberId, role) {
  const { error } = await supabase.from("profiles").update({ role }).eq("id", memberId);
  if (error) { alert(arErr(error, "معرفناش نغيّر الدور")); return; }
  await refresh();
}

async function deleteAccount(memberId, name) {
  // Owner only: this button only renders inside the owner-only members list,
  // and never for the owner's own row or any owner row. Defense in depth:
  if (!me || me.role !== "owner" || memberId === me.id) return;
  const target = profiles.find((p) => p.id === memberId);
  if (target && target.role === "owner") return;
  const display = (name || "").trim() || (target && target.display_name) || "العضو";
  if (!confirm(`احذف حساب ${display} نهائياً؟ مش هينفع يرجع`)) return;
  // Delete child rows first, then the profile (best effort: keep going if
  // one delete fails, and report the first error at the end).
  const errs = [];
  const d1 = await supabase.from("completions").delete().eq("user_id", memberId);
  if (d1.error) errs.push(d1.error);
  const d2 = await supabase.from("excuses").delete().eq("user_id", memberId);
  if (d2.error) errs.push(d2.error);
  const d3 = await supabase.from("profiles").delete().eq("id", memberId);
  if (d3.error) errs.push(d3.error);
  if (errs.length) {
    alert(arErr(errs[0], "معرفناش نحذف الحساب، جرّب تاني"));
    await refresh();
    return;
  }
  await refresh();
}

// ---------- boot ----------

async function afterSignIn(name) {
  try {
    await ensureProfile(session.user, name);
    await refresh(false);
    await syncQueue();
    render();
  } catch (e) {
    if (e.message === "db-blocked") { render(); return; }
    renderAuth(arErr(e, "حصلت مشكلة، جرّب تاني"));
  }
}

nav.querySelectorAll("button").forEach((b) => b.onclick = () => { tab = b.dataset.tab; render(); });

(async function boot() {
  try {
    const { data } = await supabase.auth.getSession();
    session = data.session || null;
    if (session) {
      try {
        await ensureProfile(session.user, "");
        await loadAll();
        await seedStarterTasks();
        if (tasks.length === 0) await loadAll();
        await syncQueue();
        render();
      } catch (e) {
        if (e.message === "db-blocked") { render(); return; }
        renderAuth(arErr(e, "حصلت مشكلة، جرّب تاني"));
      }
    } else {
      renderAuth();
    }
  } catch (e) {
    renderAuth(arErr(e, "مش قادر أوصل للنت، راجع اتصالك وجرّب تاني"));
  }
  // Sign-out / rename are bound after renderAccount renders; delegate clicks:
  document.addEventListener("click", async (e) => {
    if (e.target && e.target.id === "signOutBtn") {
      await supabase.auth.signOut();
      session = null; me = null; tab = "today";
      renderAuth();
    }
    if (e.target && e.target.id === "renameBtn") {
      const v = $("#renameInput").value.trim();
      if (!v) return;
      const { error } = await supabase.from("profiles").update({ display_name: v }).eq("id", me.id);
      if (error) { alert(arErr(error, "معرفناش نغيّر الاسم")); return; }
      me.display_name = v; render();
    }
  });
})();
