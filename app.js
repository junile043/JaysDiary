const BIRTHDATE = new Date(2025, 3, 21);
const $ = (id) => document.getElementById(id);
const config = window.JAEI_DIARY_CONFIG || {};
const configured = Boolean(config.SUPABASE_URL && config.SUPABASE_ANON_KEY && !config.SUPABASE_URL.includes("YOUR_"));
let supabaseClient = null;
let currentUser = null;
let authMode = "login";
let entriesCache = [];
let editingPhotoPath = null;
let signedPhotoUrls = new Map();
let measurementsCache = [];
let milestoneChecks = new Map();
let checkupRecords = new Map();
let growthTablesReady = true;
let checkupTableReady = true;

/* ---------- 날짜/나이 ---------- */
function ageMonths(now = new Date()) {
  let months = (now.getFullYear() - BIRTHDATE.getFullYear()) * 12 + now.getMonth() - BIRTHDATE.getMonth();
  if (now.getDate() < BIRTHDATE.getDate()) months -= 1;
  return Math.max(0, months);
}
function ageDays(now = new Date()) {
  const start = new Date(BIRTHDATE.getFullYear(), BIRTHDATE.getMonth(), BIRTHDATE.getDate());
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((today - start) / 86400000));
}
function addMonths(date, months) {
  const d = new Date(date.getFullYear(), date.getMonth() + months, date.getDate());
  return d;
}
function addDays(date, days) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  return d;
}
function fmtDateObj(d) {
  return new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" }).format(d);
}
function setAge() {
  const months = ageMonths();
  $("ageNumber").textContent = months;
  $("ageText").textContent = `생후 ${months}개월 · D+${ageDays()}일`;
  $("dashAge").textContent = `생후 ${months}개월 (D+${ageDays()}일)`;
}

/* ---------- 공통 ---------- */
function show(view) {
  ["setupView", "authView", "deniedView", "appView"].forEach((id) => { $(id).hidden = id !== view; });
}
function setMessage(id, text, error = false) {
  const el = $(id); if (!el) return;
  el.textContent = text || ""; el.classList.toggle("error", error);
}
function escapeHtml(value = "") {
  return String(value).replace(/[&<>'"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[c]));
}
function formatDate(date) {
  return new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" }).format(new Date(`${date}T00:00:00`));
}
function authorLabel(email = "") {
  const local = email.split("@")[0];
  return local ? `${local} 님` : "가족";
}
function isMissingTable(error) {
  if (!error) return false;
  const msg = `${error.code || ""} ${error.message || ""}`.toLowerCase();
  return msg.includes("pgrst205") || msg.includes("42p01") || msg.includes("does not exist") || msg.includes("could not find the table");
}
const SETUP_NOTICE = "아직 새 공유 테이블이 준비되지 않았어요. Supabase SQL Editor에서 schema-v2.local.sql을 한 번 실행하면 이 기능이 켜집니다.";

/* ---------- 탭 ---------- */
function switchTab(name) {
  document.querySelectorAll(".tab").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === name));
  ["home", "diary", "growth", "checkup", "info"].forEach((tab) => { $(`tab-${tab}`).hidden = tab !== name; });
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
document.querySelectorAll("[data-goto]").forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.goto)));

/* ---------- 정적 콘텐츠: 놀이/육아정보/이정표 ---------- */
const AGE_GROUPS = [
  { key: "g0", label: "0~3개월", min: 0, max: 3,
    develop: ["얼굴을 가까이에서 바라보고 소리에 반응해요.", "엎드린 자세에서 잠깐 고개를 들어요.", "울음과 옹알이로 의사를 표현해요."],
    play: ["흑백·고대비 그림 카드 보여주기", "부드럽게 말 걸며 눈 맞추기", "터미타임 짧게 자주 하기"],
    learn: ["수유·수면 리듬을 일정하게 유지하기", "다양한 목소리와 노래 들려주기"] },
  { key: "g1", label: "4~6개월", min: 4, max: 6,
    develop: ["뒤집기를 시작하고 손을 뻗어 잡아요.", "소리 내어 웃고 옹알이가 늘어요.", "물건을 입으로 탐색해요."],
    play: ["딸랑이 흔들며 시선 따라가기", "까꿍 놀이", "부드러운 천 촉감 놀이"],
    learn: ["이름 불러주며 반응 기다리기", "그림책 짧게 읽어주기"] },
  { key: "g2", label: "7~9개월", min: 7, max: 9,
    develop: ["혼자 앉고 기기 시작해요.", "낯가림이 생길 수 있어요.", "엄지·검지로 작은 것을 집으려 해요."],
    play: ["공 굴려 주고받기", "상자에 넣고 빼기 놀이", "거울 보고 표정 놀이"],
    learn: ["'주세요·고마워요' 같은 짧은 말 반복하기", "사물 이름 짚어 말해주기"] },
  { key: "g3", label: "10~12개월", min: 10, max: 12,
    develop: ["붙잡고 서고 첫 걸음을 준비해요.", "엄마·아빠 같은 첫 단어가 나와요.", "간단한 지시를 이해하기 시작해요."],
    play: ["컵 쌓고 무너뜨리기", "음악에 맞춰 몸 흔들기", "공 넣기·빼기 상자 놀이"],
    learn: ["손가락으로 가리키는 것 이름 말해주기", "짧은 동요·율동 반복하기"] },
  { key: "g4", label: "13~18개월", min: 13, max: 18,
    develop: ["혼자 걷고 계단을 오르려 해요.", "단어 수가 늘고 흉내 내기를 좋아해요.", "혼자 숟가락질을 시도해요."],
    play: ["끌고 다니는 장난감 산책", "블록 쌓기", "물·모래 촉감 놀이"],
    learn: ["그림책에서 동물·사물 찾기", "두 단어 조합으로 말 걸기(예: '물 주세요')"] },
  { key: "g5", label: "19~24개월", min: 19, max: 24,
    develop: ["뛰기 시작하고 공을 차요.", "두 단어 문장이 늘어요.", "'내 거' 하며 자기 주장이 강해져요."],
    play: ["공 던지고 받기", "낙서·크레용 놀이", "역할놀이(인형 밥 먹이기)"],
    learn: ["색·모양 이름 놀이처럼 알려주기", "선택지 두 개 주고 고르게 하기"] },
  { key: "g6", label: "25~36개월", min: 25, max: 36,
    develop: ["짧은 문장으로 대화가 가능해져요.", "혼자 옷 입기·손 씻기를 시도해요.", "친구와 나란히 노는 병행놀이를 해요."],
    play: ["퍼즐·짝 맞추기 카드", "점토·스티커 놀이", "노래 부르며 율동하기"],
    learn: ["숫자 세기 놀이(계단 오르며 세기)", "이야기책 읽고 질문 주고받기"] },
  { key: "g7", label: "37~48개월", min: 37, max: 48,
    develop: ["질문이 많아지고 상상놀이가 풍부해져요.", "가위질·선 따라 그리기를 시도해요.", "차례 지키기 같은 규칙을 배워요."],
    play: ["보드게임·메모리 카드", "역할놀이 확장(가게놀이)", "자전거·킥보드 타기"],
    learn: ["글자·숫자에 흥미 보일 때 놀이로 연결하기", "하루 일과를 말로 정리해보기"] },
];
function currentGroup() {
  const m = ageMonths();
  return AGE_GROUPS.find((g) => m >= g.min && m <= g.max) || AGE_GROUPS[AGE_GROUPS.length - 1];
}
function renderTodayPlay() {
  const group = currentGroup();
  const dayIndex = Math.floor(Date.now() / 86400000);
  const play = group.play[dayIndex % group.play.length];
  $("dashPlay").innerHTML = `<p class="dash-big">${escapeHtml(play)}</p><p class="muted">${group.label} 구간 추천 놀이예요. 재이의 반응을 보며 짧게 자주 해보세요.</p>`;
}
function renderInfo() {
  const current = currentGroup();
  $("infoList").innerHTML = AGE_GROUPS.map((g) => `
    <details class="info-group" ${g.key === current.key ? "open" : ""}>
      <summary>${g.label}${g.key === current.key ? ' <span class="chip">재이 현재 구간</span>' : ""}</summary>
      <div class="info-cols">
        <div><h3>발달 모습</h3><ul>${g.develop.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul></div>
        <div><h3>놀이 추천</h3><ul>${g.play.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul></div>
        <div><h3>학습·습관</h3><ul>${g.learn.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul></div>
      </div>
    </details>`).join("");
}

const MILESTONES = [
  { group: "0~6개월", items: ["눈을 맞추고 웃는다", "고개를 가누고 뒤집는다", "소리 내어 웃는다", "손을 뻗어 물건을 잡는다"] },
  { group: "7~12개월", items: ["혼자 앉는다", "기어 다닌다", "붙잡고 선다", "엄마·아빠를 말한다"] },
  { group: "13~18개월", items: ["혼자 걷는다", "블록을 쌓는다", "숟가락질을 시도한다", "간단한 지시를 따른다"] },
  { group: "19~24개월", items: ["뛰기 시작한다", "공을 찬다", "두 단어를 이어 말한다", "낙서를 한다"] },
  { group: "25~36개월", items: ["짧은 문장으로 말한다", "혼자 옷을 입으려 한다", "퍼즐을 맞춘다", "친구와 나란히 논다"] },
  { group: "37~48개월", items: ["질문을 많이 한다", "가위질을 시도한다", "차례를 지킨다", "상상놀이를 한다"] },
];
function milestoneKey(groupIdx, itemIdx) { return `m${groupIdx}_${itemIdx}`; }
function renderMilestones() {
  $("milestones").innerHTML = MILESTONES.map((g, gi) => `
    <div class="milestone-group">
      <h3>${g.group}</h3>
      ${g.items.map((item, ii) => {
        const key = milestoneKey(gi, ii);
        const rec = milestoneChecks.get(key);
        return `<label class="check-row"><input type="checkbox" data-milestone="${key}" ${rec?.checked ? "checked" : ""} ${growthTablesReady ? "" : "disabled"}>
          <span>${escapeHtml(item)}</span>${rec?.checked && rec.author_email ? `<small class="muted">${escapeHtml(authorLabel(rec.author_email))} 체크</small>` : ""}</label>`;
      }).join("")}
    </div>`).join("");
  $("milestones").querySelectorAll("[data-milestone]").forEach((box) => box.addEventListener("change", () => toggleMilestone(box.dataset.milestone, box.checked)));
}
async function toggleMilestone(key, checked) {
  const payload = { milestone_key: key, checked, checked_at: checked ? new Date().toISOString() : null, author_email: currentUser.email.toLowerCase() };
  const { error } = await supabaseClient.from("milestone_checks").upsert(payload, { onConflict: "milestone_key" });
  if (error) { setMessage("milestoneMessage", `저장하지 못했어요: ${error.message}`, true); renderMilestones(); return; }
  milestoneChecks.set(key, payload);
  setMessage("milestoneMessage", "");
  renderMilestones();
}

/* ---------- 건강검진 ---------- */
const CHECKUPS = [
  { key: "health1", type: "건강검진", round: "1차", label: "생후 14~35일", start: () => addDays(BIRTHDATE, 14), end: () => addDays(BIRTHDATE, 35) },
  { key: "health2", type: "건강검진", round: "2차", label: "4~6개월", startM: 4, endM: 6 },
  { key: "health3", type: "건강검진", round: "3차", label: "9~12개월", startM: 9, endM: 12 },
  { key: "health4", type: "건강검진", round: "4차", label: "18~24개월", startM: 18, endM: 24 },
  { key: "health5", type: "건강검진", round: "5차", label: "30~36개월", startM: 30, endM: 36 },
  { key: "health6", type: "건강검진", round: "6차", label: "42~48개월", startM: 42, endM: 48 },
  { key: "health7", type: "건강검진", round: "7차", label: "54~60개월", startM: 54, endM: 60 },
  { key: "health8", type: "건강검진", round: "8차", label: "66~71개월", startM: 66, endM: 71 },
  { key: "oral1", type: "구강검진", round: "1차", label: "18~29개월", startM: 18, endM: 29 },
  { key: "oral2", type: "구강검진", round: "2차", label: "30~41개월", startM: 30, endM: 41 },
  { key: "oral3", type: "구강검진", round: "3차", label: "42~53개월", startM: 42, endM: 53 },
  { key: "oral4", type: "구강검진", round: "4차", label: "54~65개월", startM: 54, endM: 65 },
];
function checkupRange(c) {
  if (c.start) return { start: c.start(), end: c.end() };
  return { start: addMonths(BIRTHDATE, c.startM), end: addDays(addMonths(BIRTHDATE, c.endM + 1), -1) };
}
function checkupStatus(c) {
  const rec = checkupRecords.get(c.key);
  if (rec?.completed) return { text: "완료", cls: "done" };
  const { start, end } = checkupRange(c);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (today < start) return { text: "예정", cls: "upcoming" };
  if (today > end) return { text: "기간 지남", cls: "overdue" };
  return { text: "지금 기간", cls: "now" };
}
function nextCheckup() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const candidates = CHECKUPS
    .map((c) => ({ c, ...checkupRange(c) }))
    .filter(({ c, end }) => !checkupRecords.get(c.key)?.completed && end >= today)
    .sort((a, b) => a.start - b.start);
  return candidates[0] || null;
}
function renderDashCheckup() {
  const next = nextCheckup();
  if (!next) { $("dashCheckup").innerHTML = "<p>예정된 검진이 없어요.</p>"; return; }
  const status = checkupStatus(next.c);
  $("dashCheckup").innerHTML = `
    <p class="dash-big">${next.c.type} ${next.c.round} <span class="chip status-${status.cls}">${status.text}</span></p>
    <p class="muted">${next.c.label} · ${fmtDateObj(next.start)} ~ ${fmtDateObj(next.end)}</p>`;
}
function renderCheckups() {
  $("checkupList").innerHTML = CHECKUPS.map((c) => {
    const { start, end } = checkupRange(c);
    const rec = checkupRecords.get(c.key) || {};
    const status = checkupStatus(c);
    return `<article class="checkup-card">
      <div class="checkup-head">
        <strong>${c.type} ${c.round}</strong>
        <span class="chip status-${status.cls}">${status.text}</span>
      </div>
      <p class="muted">${c.label} · ${fmtDateObj(start)} ~ ${fmtDateObj(end)}</p>
      <label class="check-row"><input type="checkbox" data-checkup-done="${c.key}" ${rec.completed ? "checked" : ""} ${checkupTableReady ? "" : "disabled"}><span>검진 완료</span>
      ${rec.completed && rec.author_email ? `<small class="muted">${escapeHtml(authorLabel(rec.author_email))} 기록</small>` : ""}</label>
      <div class="grid two">
        <label>검진일<input type="date" data-checkup-date="${c.key}" value="${escapeHtml(rec.completed_date || "")}" ${checkupTableReady ? "" : "disabled"}></label>
        <label>메모<input type="text" maxlength="300" data-checkup-memo="${c.key}" value="${escapeHtml(rec.memo || "")}" placeholder="예: 발달 양호, 다음 접종 확인" ${checkupTableReady ? "" : "disabled"}></label>
      </div>
      <div class="form-actions"><button class="secondary" type="button" data-checkup-save="${c.key}" ${checkupTableReady ? "" : "disabled"}>저장</button></div>
    </article>`;
  }).join("");
  $("checkupList").querySelectorAll("[data-checkup-save]").forEach((btn) => btn.addEventListener("click", () => saveCheckup(btn.dataset.checkupSave)));
  $("checkupList").querySelectorAll("[data-checkup-done]").forEach((box) => box.addEventListener("change", () => saveCheckup(box.dataset.checkupDone)));
}
async function saveCheckup(key) {
  const done = document.querySelector(`[data-checkup-done="${key}"]`).checked;
  const date = document.querySelector(`[data-checkup-date="${key}"]`).value || null;
  const memo = document.querySelector(`[data-checkup-memo="${key}"]`).value.trim();
  const payload = { checkup_key: key, completed: done, completed_date: done ? date : null, memo, author_email: currentUser.email.toLowerCase(), updated_at: new Date().toISOString() };
  const { error } = await supabaseClient.from("checkup_records").upsert(payload, { onConflict: "checkup_key" });
  if (error) { setMessage("checkupMessage", `저장하지 못했어요: ${error.message}`, true); return; }
  checkupRecords.set(key, payload);
  setMessage("checkupMessage", "저장했어요.");
  renderCheckups();
  renderDashCheckup();
}

/* ---------- 성장기록(키·몸무게) ---------- */
function renderDashMeasure() {
  const latest = measurementsCache[0];
  if (!growthTablesReady) { $("dashMeasure").innerHTML = `<p class="muted">${SETUP_NOTICE}</p>`; return; }
  if (!latest) { $("dashMeasure").innerHTML = "<p class=\"muted\">아직 기록이 없어요. 성장기록 탭에서 첫 키·몸무게를 남겨보세요.</p>"; return; }
  const parts = [];
  if (latest.height_cm) parts.push(`키 ${latest.height_cm}cm`);
  if (latest.weight_kg) parts.push(`몸무게 ${latest.weight_kg}kg`);
  $("dashMeasure").innerHTML = `<p class="dash-big">${parts.join(" · ")}</p><p class="muted">${formatDate(latest.date)}${latest.note ? ` · ${escapeHtml(latest.note)}` : ""}</p>`;
}
function trendSvg(values, unit) {
  if (values.length < 2) return "";
  const w = 320, h = 90, pad = 14;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const points = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return `<svg viewBox="0 0 ${w} ${h}" class="trend-svg" role="img" aria-label="추이 그래프">
    <polyline points="${points}" fill="none" stroke="#c47b58" stroke-width="2.5" stroke-linecap="round"/>
    ${values.map((v, i) => { const [x, y] = points.split(" ")[i].split(","); return `<circle cx="${x}" cy="${y}" r="3.5" fill="#54382a"/>`; }).join("")}
  </svg><p class="muted small">${min}${unit} → ${max}${unit}</p>`;
}
function renderMeasurements() {
  const wrap = $("measureList");
  const chart = $("trendChart");
  if (!growthTablesReady) { chart.innerHTML = ""; wrap.innerHTML = `<div class="empty">${SETUP_NOTICE}</div>`; return; }
  if (!measurementsCache.length) { chart.innerHTML = ""; wrap.innerHTML = '<div class="empty">아직 성장기록이 없어요.</div>'; return; }
  const chronological = [...measurementsCache].reverse();
  const heights = chronological.filter((m) => m.height_cm).map((m) => Number(m.height_cm));
  const weights = chronological.filter((m) => m.weight_kg).map((m) => Number(m.weight_kg));
  chart.innerHTML = `
    ${heights.length ? `<div class="trend-block"><h3>키 추이</h3>${trendSvg(heights, "cm") || `<p class="muted">기록이 2개 이상이면 그래프가 그려져요. 현재 ${heights[0]}cm</p>`}</div>` : ""}
    ${weights.length ? `<div class="trend-block"><h3>몸무게 추이</h3>${trendSvg(weights, "kg") || `<p class="muted">기록이 2개 이상이면 그래프가 그려져요. 현재 ${weights[0]}kg</p>`}</div>` : ""}`;
  wrap.innerHTML = measurementsCache.map((m) => `
    <div class="measure-row">
      <div><strong>${formatDate(m.date)}</strong>
      <span>${m.height_cm ? `키 ${m.height_cm}cm` : ""}${m.height_cm && m.weight_kg ? " · " : ""}${m.weight_kg ? `몸무게 ${m.weight_kg}kg` : ""}</span>
      ${m.note ? `<small class="muted">${escapeHtml(m.note)}</small>` : ""}
      <small class="muted">${escapeHtml(authorLabel(m.author_email))}</small></div>
      <button class="secondary" type="button" data-measure-delete="${m.id}">삭제</button>
    </div>`).join("");
  wrap.querySelectorAll("[data-measure-delete]").forEach((btn) => btn.addEventListener("click", () => deleteMeasurement(btn.dataset.measureDelete)));
}
async function deleteMeasurement(id) {
  if (!confirm("이 성장기록을 삭제할까요?")) return;
  const { error } = await supabaseClient.from("measurements").delete().eq("id", id);
  if (error) { setMessage("measureMessage", `삭제하지 못했어요: ${error.message}`, true); return; }
  await loadGrowth();
}
$("measureForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const height = $("measureHeight").value ? Number($("measureHeight").value) : null;
  const weight = $("measureWeight").value ? Number($("measureWeight").value) : null;
  if (!height && !weight) { setMessage("measureMessage", "키나 몸무게 중 하나는 입력해주세요.", true); return; }
  const payload = { date: $("measureDate").value, height_cm: height, weight_kg: weight, note: $("measureNote").value.trim(), author_email: currentUser.email.toLowerCase() };
  const { error } = await supabaseClient.from("measurements").insert(payload);
  if (error) { setMessage("measureMessage", `저장하지 못했어요: ${error.message}`, true); return; }
  $("measureForm").reset();
  $("measureDate").value = new Date().toISOString().slice(0, 10);
  setMessage("measureMessage", "저장했어요.");
  await loadGrowth();
});

/* ---------- 데이터 로딩 ---------- */
async function checkAllowed(user) {
  const { data, error } = await supabaseClient.from("allowed_emails").select("email").eq("email", user.email.toLowerCase()).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
async function loadEntries() {
  setMessage("listMessage", "기록을 불러오는 중이에요.");
  const { data, error } = await supabaseClient.from("diary_entries").select("*").order("date", { ascending: false }).order("created_at", { ascending: false });
  if (error) { setMessage("listMessage", `기록을 불러오지 못했어요: ${error.message}`, true); return; }
  entriesCache = data || [];
  await refreshSignedPhotoUrls();
  setMessage("listMessage", "");
  renderEntries();
  renderDashEntries();
}
async function loadGrowth() {
  const [measureRes, milestoneRes] = await Promise.all([
    supabaseClient.from("measurements").select("*").order("date", { ascending: false }).order("created_at", { ascending: false }),
    supabaseClient.from("milestone_checks").select("*"),
  ]);
  if (isMissingTable(measureRes.error) || isMissingTable(milestoneRes.error)) {
    growthTablesReady = false;
    $("growthNotice").hidden = false;
    $("growthNotice").textContent = SETUP_NOTICE;
  } else {
    growthTablesReady = true;
    $("growthNotice").hidden = true;
    measurementsCache = measureRes.data || [];
    milestoneChecks = new Map((milestoneRes.data || []).map((r) => [r.milestone_key, r]));
  }
  renderMeasurements();
  renderMilestones();
  renderDashMeasure();
}
async function loadCheckups() {
  const { data, error } = await supabaseClient.from("checkup_records").select("*");
  if (isMissingTable(error)) {
    checkupTableReady = false;
    $("checkupNotice").hidden = false;
    $("checkupNotice").textContent = SETUP_NOTICE;
  } else if (error) {
    setMessage("checkupMessage", `검진 기록을 불러오지 못했어요: ${error.message}`, true);
  } else {
    checkupTableReady = true;
    $("checkupNotice").hidden = true;
    checkupRecords = new Map((data || []).map((r) => [r.checkup_key, r]));
  }
  renderCheckups();
  renderDashCheckup();
}

/* ---------- 성장일기 ---------- */
async function refreshSignedPhotoUrls() {
  signedPhotoUrls = new Map();
  const paths = [...new Set(entriesCache.map((entry) => entry.photo_path).filter(Boolean))];
  if (!paths.length) return;
  const { data, error } = await supabaseClient.storage.from("diary-photos").createSignedUrls(paths, 60 * 60);
  if (error) return;
  (data || []).forEach((item) => {
    if (item.path && item.signedUrl) signedPhotoUrls.set(item.path, item.signedUrl);
  });
}
function photoUrl(path) {
  if (!path) return "";
  return signedPhotoUrls.get(path) || "";
}
function entryCard(entry, withActions) {
  return `<article class="entry">
      ${photoUrl(entry.photo_path) ? `<img src="${escapeHtml(photoUrl(entry.photo_path))}" alt="${escapeHtml(entry.title)} 사진" loading="lazy">` : ""}
      <div class="entry-body">
        <div class="entry-meta"><span>${formatDate(entry.date)}</span><span class="chip">${escapeHtml(entry.category)}</span><span class="chip">${escapeHtml(entry.mood)}</span><span>${escapeHtml(authorLabel(entry.author_email))}</span></div>
        <h3>${escapeHtml(entry.title)}</h3>
        <p>${escapeHtml(entry.body || "")}</p>
        ${withActions ? `<div class="entry-actions">
          <button class="secondary" type="button" data-edit="${entry.id}">수정</button>
          <button class="secondary" type="button" data-delete="${entry.id}">삭제</button>
        </div>` : ""}
      </div>
    </article>`;
}
function renderEntries() {
  const wrap = $("entries");
  if (!entriesCache.length) {
    wrap.innerHTML = '<div class="empty">아직 기록이 없어요. 오늘 재이의 모습을 첫 기록으로 남겨보세요.</div>';
    return;
  }
  wrap.innerHTML = entriesCache.map((entry) => entryCard(entry, true)).join("");
  wrap.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => startEdit(button.dataset.edit)));
  wrap.querySelectorAll("[data-delete]").forEach((button) => button.addEventListener("click", () => deleteEntry(button.dataset.delete)));
}
function renderDashEntries() {
  const wrap = $("dashEntries");
  if (!entriesCache.length) { wrap.innerHTML = '<div class="empty">아직 기록이 없어요.</div>'; return; }
  wrap.innerHTML = entriesCache.slice(0, 3).map((entry) => entryCard(entry, false)).join("");
}
async function resizePhoto(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("사진을 압축하지 못했어요.")), "image/jpeg", 0.86));
}
async function uploadPhoto(file) {
  const blob = await resizePhoto(file);
  const path = `${currentUser.id}/${Date.now()}-${crypto.randomUUID()}.jpg`;
  const { error } = await supabaseClient.storage.from("diary-photos").upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}
function resetForm() {
  $("entryForm").reset();
  $("entryId").value = "";
  $("entryDate").value = new Date().toISOString().slice(0, 10);
  $("formTitle").textContent = "새 기록 남기기";
  $("saveButton").textContent = "기록 저장";
  $("cancelEdit").hidden = true;
  $("photoPreviewWrap").hidden = true;
  editingPhotoPath = null;
  setMessage("formMessage", "");
}
function startEdit(id) {
  const entry = entriesCache.find((item) => item.id === id);
  if (!entry) return;
  switchTab("diary");
  $("entryId").value = entry.id;
  $("entryDate").value = entry.date;
  $("entryCategory").value = entry.category;
  $("entryTitle").value = entry.title;
  $("entryMood").value = entry.mood;
  $("entryBody").value = entry.body || "";
  editingPhotoPath = entry.photo_path;
  $("formTitle").textContent = "기록 수정하기";
  $("saveButton").textContent = "수정 저장";
  $("cancelEdit").hidden = false;
  if (photoUrl(entry.photo_path)) { $("photoPreview").src = photoUrl(entry.photo_path); $("photoPreviewWrap").hidden = false; }
  window.scrollTo({ top: $("entryForm").offsetTop - 16, behavior: "smooth" });
}
async function deleteEntry(id) {
  const entry = entriesCache.find((item) => item.id === id);
  if (!entry || !confirm(`“${entry.title}” 기록을 삭제할까요?`)) return;
  const { error } = await supabaseClient.from("diary_entries").delete().eq("id", id);
  if (error) { setMessage("listMessage", `삭제하지 못했어요: ${error.message}`, true); return; }
  if (entry.photo_path) await supabaseClient.storage.from("diary-photos").remove([entry.photo_path]);
  await loadEntries();
}

/* ---------- 세션/인증 ---------- */
async function handleSession(session) {
  currentUser = session?.user || null;
  if (!currentUser) { show("authView"); return; }
  try {
    if (!(await checkAllowed(currentUser))) {
      $("deniedEmail").textContent = currentUser.email;
      show("deniedView");
      return;
    }
    $("userEmail").textContent = currentUser.email;
    show("appView");
    switchTab("home");
    resetForm();
    $("measureDate").value = new Date().toISOString().slice(0, 10);
    renderTodayPlay();
    renderInfo();
    renderCheckups();
    renderDashCheckup();
    await Promise.all([loadEntries(), loadGrowth(), loadCheckups()]);
  } catch (error) {
    show("authView");
    setMessage("authMessage", `접근 권한을 확인하지 못했어요: ${error.message}`, true);
  }
}
async function init() {
  setAge();
  renderTodayPlay();
  renderInfo();
  if (!configured || !window.supabase) { show("setupView"); return; }
  supabaseClient = window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
  const { data } = await supabaseClient.auth.getSession();
  await handleSession(data.session);
  supabaseClient.auth.onAuthStateChange((_event, session) => handleSession(session));
}

$("authToggle").addEventListener("click", () => {
  authMode = authMode === "login" ? "signup" : "login";
  $("authTitle").textContent = authMode === "login" ? "로그인" : "회원가입";
  $("authSubmit").textContent = authMode === "login" ? "로그인" : "계정 만들기";
  $("authToggle").textContent = authMode === "login" ? "처음이신가요? 회원가입" : "이미 계정이 있나요? 로그인";
  $("authPassword").autocomplete = authMode === "login" ? "current-password" : "new-password";
  setMessage("authMessage", "");
});
$("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const email = $("authEmail").value.trim().toLowerCase();
  const password = $("authPassword").value;
  setMessage("authMessage", authMode === "login" ? "로그인 중이에요." : "계정을 만드는 중이에요.");
  const result = authMode === "login"
    ? await supabaseClient.auth.signInWithPassword({ email, password })
    : await supabaseClient.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin + window.location.pathname },
      });
  if (result.error) { setMessage("authMessage", result.error.message, true); return; }
  if (authMode === "signup" && !result.data.session) setMessage("authMessage", "확인 메일을 보냈어요. 메일의 링크를 누른 뒤 로그인해주세요.");
});
async function logout() { await supabaseClient.auth.signOut(); }
$("logoutButton").addEventListener("click", logout);
$("deniedLogout").addEventListener("click", logout);
$("refreshButton").addEventListener("click", loadEntries);
$("cancelEdit").addEventListener("click", resetForm);
$("entryPhoto").addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) return;
  $("photoPreview").src = URL.createObjectURL(file);
  $("photoPreviewWrap").hidden = false;
});
$("entryForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("saveButton").disabled = true;
  try {
    let photoPath = editingPhotoPath;
    const file = $("entryPhoto").files[0];
    if (file) {
      setMessage("formMessage", "사진을 줄여서 올리는 중이에요.");
      photoPath = await uploadPhoto(file);
    }
    const payload = {
      date: $("entryDate").value,
      title: $("entryTitle").value.trim(),
      body: $("entryBody").value.trim(),
      category: $("entryCategory").value,
      mood: $("entryMood").value,
      photo_path: photoPath,
      author_email: currentUser.email.toLowerCase(),
      updated_at: new Date().toISOString()
    };
    const id = $("entryId").value;
    const result = id
      ? await supabaseClient.from("diary_entries").update(payload).eq("id", id)
      : await supabaseClient.from("diary_entries").insert(payload);
    if (result.error) throw result.error;
    if (id && file && editingPhotoPath && editingPhotoPath !== photoPath) await supabaseClient.storage.from("diary-photos").remove([editingPhotoPath]);
    resetForm();
    await loadEntries();
  } catch (error) {
    setMessage("formMessage", `저장하지 못했어요: ${error.message}`, true);
  } finally {
    $("saveButton").disabled = false;
  }
});

init();
