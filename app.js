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
function fmtShort(d) {
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}
function setAge() {
  const months = ageMonths();
  const years = Math.floor(months / 12);
  const rest = months % 12;
  $("statAge").textContent = `${months}개월`;
  $("statDays").textContent = `D+${ageDays()}`;
}
function updateMilestoneCount() {
  const total = MILESTONES.reduce((sum, g) => sum + g.items.length, 0);
  const done = [...milestoneChecks.values()].filter((r) => r.checked).length;
  $("statMilestones").textContent = `${done}/${total}`;
  $("milestoneCount").textContent = `${done}/${total}`;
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
  ["home", "diary", "growth", "news", "checkup", "info", "hospital", "places"].forEach((tab) => { $(`tab-${tab}`).hidden = tab !== name; });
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
    headline: "두 단어를 잇고, '내가 할래'가 늘어나는 시기",
    develop: ["뛰기 시작하고 공을 차요.", "'엄마 줘'처럼 두 단어를 연결해요.", "인형 돌보기 같은 상징 놀이가 시작돼요."],
    play: ["역할놀이|인형 밥 먹이기, 전화하기 흉내를 함께 해요.", "선택 놀이|'빨간 컵과 파란 컵 중 무엇을 쓸까?' 선택지를 줘요.", "공 놀이|공을 던지고 차며 몸을 크게 움직여요."],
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
const GROUP_HEADLINES = {
  g0: "세상과 처음 눈을 맞추는 시기",
  g1: "뒤집고, 잡고, 소리 내어 웃는 시기",
  g2: "앉고 기며 세상을 넓혀가는 시기",
  g3: "첫 걸음과 첫 단어를 준비하는 시기",
  g4: "걷고 흉내 내며 말이 늘어나는 시기",
  g6: "문장으로 말하고 혼자 해보려는 시기",
  g7: "질문이 많아지고 상상놀이가 풍부해지는 시기",
};
function playParts(play) {
  const [title, ...rest] = String(play).split("|");
  return { title, desc: rest.join("|") };
}
function currentGroup() {
  const m = ageMonths();
  return AGE_GROUPS.find((g) => m >= g.min && m <= g.max) || AGE_GROUPS[AGE_GROUPS.length - 1];
}
function renderTodayPlay() {
  const group = currentGroup();
  const dayIndex = Math.floor(Date.now() / 86400000);
  const { title, desc } = playParts(group.play[dayIndex % group.play.length]);
  $("dashPlayTitle").textContent = `오늘의 놀이 · ${group.label}`;
  $("dashPlayLink").textContent = `${group.label} 놀이·학습 더 보기 →`;
  $("dashPlay").innerHTML = `<p class="play-title">${escapeHtml(title)}</p>${desc ? `<p class="play-desc">${escapeHtml(desc)}</p>` : ""}`;
}
let selectedInfoKey = null;
function renderInfo() {
  const current = currentGroup();
  if (!selectedInfoKey) selectedInfoKey = current.key;
  const group = AGE_GROUPS.find((g) => g.key === selectedInfoKey) || current;
  $("infoIntro").textContent = `지금 ${ageMonths()}개월이라 ${current.label} 구간을 먼저 보여드려요. 다른 구간도 눌러서 볼 수 있어요.`;
  $("infoChips").innerHTML = AGE_GROUPS.map((g) =>
    `<button type="button" role="tab" class="info-chip ${g.key === group.key ? "active" : ""}" data-info-group="${g.key}">${g.label}</button>`).join("");
  $("infoChips").querySelectorAll("[data-info-group]").forEach((btn) =>
    btn.addEventListener("click", () => { selectedInfoKey = btn.dataset.infoGroup; renderInfo(); }));
  const headline = group.headline || GROUP_HEADLINES[group.key] || "";
  $("infoList").innerHTML = `
    <article class="info-highlight">
      <p class="hl-sub">${group.label}${group.key === current.key ? " · 재이의 지금 시기" : ""}</p>
      <h2>${escapeHtml(headline)}</h2>
      <ul>${group.develop.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
    </article>
    <h2 class="info-section-title"><span class="sparkle" aria-hidden="true">✦</span> 놀이법</h2>
    <div class="info-cards">
      ${group.play.map((play) => { const { title, desc } = playParts(play);
        return `<article class="info-card"><h3>${escapeHtml(title)}</h3>${desc ? `<p>${escapeHtml(desc)}</p>` : ""}</article>`; }).join("")}
    </div>
    <h2 class="info-section-title"><span class="sparkle" aria-hidden="true">✦</span> 학습·습관</h2>
    <div class="info-cards">
      <article class="info-card"><ul>${group.learn.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul></article>
    </div>`;
}


/* ---------- 동네정보: 세종 키즈카페·유아수영장·유아용품점 ---------- */
const PLACE_CATEGORIES = [
  { key: "kids", label: "키즈카페" },
  { key: "pool", label: "유아수영장" },
  { key: "shop", label: "육아용품점" },
  { key: "trip", label: "나들이" },
  { key: "social", label: "소셜 핫플" },
];
const PLACES = [
  { cat: "kids", name: "우리끼리 키즈카페 블럭마을 대평점", area: "대평동", address: "세종 대평로 71 4층", phone: "1899-3635", hours: "무인 대관 · 예약제", price: "", note: "집에서 가장 가까운 무인 대관 키즈카페. 예약한 시간에만 우리 가족이 이용해요." },
  { cat: "kids", name: "스타키즈카페", area: "보람동", address: "세종 호려울로 29 세종시드니 5층", phone: "044-862-8859", hours: "매일 10:00~20:00", price: "아이 1시간 7,000원 · 2시간 12,000원 / 어른 3,500원(음료 포함)", note: "한눈에 들어오는 규모라 영유아가 놀기 좋아요." },
  { cat: "kids", name: "꿀잼키즈룸 세종시청점", area: "보람동", address: "세종 남세종로 466 302호", phone: "", hours: "무인 대관 · 예약제", price: "", note: "시청 인근 무인 키즈룸. 네이버 예약으로 시간을 잡아요." },
  { cat: "kids", name: "사과나무 키즈놀이터", area: "소담동", address: "세종 법원2로 18 리치타워2 412호", phone: "0507-1346-8097", hours: "매일 09:00~22:00", price: "대관 30분 평일 10,000원 · 주말/공휴일 12,000원", note: "영유아에게 맞는 아담한 대관 공간. 네이버 예약 가능." },
  { cat: "kids", name: "우리끼리 무지개마을 반곡점", area: "반곡동", address: "세종 국책연구원2로 18 알파타워 6층", phone: "1899-3635", hours: "매일 09:00~23:50 · 연중무휴", price: "대관 30분 평일 13,000원 · 주말/공휴일 18,000원", note: "무인 대관. 자동차 장난감이 많아요." },
  { cat: "kids", name: "펀펀키즈 소담점", area: "소담동", address: "세종 법원2로 12 거북선1 5층", phone: "044-867-3231", hours: "", price: "", note: "소담동 키즈카페. 운영시간은 전화로 확인하세요." },
  { cat: "pool", name: "워터베베 세종 대평점", area: "대평동", address: "세종 대평4길 17 센트럴테라스 304호", phone: "0507-1418-0774", hours: "예약제", price: "", note: "집 가까운 아기수영·물놀이 공간. 인스타그램 @waterbebe_sj 에서 예약 안내를 봐요." },
  { cat: "pool", name: "세종해피키즈풀", area: "대평동", address: "세종 대평3길 17 해피라움페스타 지하1층", phone: "", hours: "평일 14:00~21:00 · 토 09:00~14:00 · 일 휴무", price: "", note: "어린이 수영 강습 중심. 유아반 시간은 문의하세요." },
  { cat: "pool", name: "보람수영장", area: "보람동", address: "세종 호려울로 42 보람동 복합커뮤니티센터", phone: "044-850-1284", hours: "평일 06:00~21:00 · 토 06:00~17:00 · 일 휴관", price: "", note: "수심 0.6m 유아풀과 체온유지풀이 있는 공공 수영장." },
  { cat: "pool", name: "키즈풀 수영하는코끼리", area: "고운동", address: "세종 마음로 272-4 고운메디프라자 1동 7층 701호", phone: "0507-1313-7320", hours: "매일 09:30~20:30 · 100% 예약제", price: "대관 오전/오후/종일권 (요일별 상이)", note: "온수풀이 유아풀과 키즈풀로 나뉜 대관형 키즈풀. 드로잉버블룸도 있어요." },
  { cat: "pool", name: "퐁당퐁당", area: "보람동", address: "세종 시청대로 213 5층 506호", phone: "010-4895-0749", hours: "평일 10:00~20:30 · 주말 11:00~21:00", price: "대관 회차제 (평일 1부 160,000원~)", note: "33도 온수 아기·유아풀과 놀이공간이 있는 대관형 키즈풀." },
  { cat: "shop", name: "링크맘 세종점", area: "나성동", address: "세종 나성남로 7-16 신영드림타워 5층", phone: "0507-1355-6374", hours: "평일 11:00~20:00 · 주말 11:00~19:00", price: "", note: "유모차·카시트부터 출산·육아용품까지 한자리에서 비교. 온누리상품권 가맹, 주차 2시간 무료 등록." },
  { cat: "shop", name: "아가방 나성점", area: "나성동", address: "세종 나성로 96 더센트럴 3층 331호", phone: "", hours: "", price: "", note: "유아 의류 매장. 여민전 가맹점." },
  { cat: "shop", name: "압소바해피랜드 홈플러스세종점", area: "어진동", address: "세종 절재로 154 홈플러스세종점 2층", phone: "", hours: "", price: "", note: "유아 의류. 홈플러스 세종점 임시휴업 중이라 방문 전 영업 여부를 꼭 확인하세요." },
  { cat: "shop", name: "토이박사 세종점", area: "장군면", address: "세종 장군면 월현윗길 178", phone: "", hours: "", price: "", note: "창고형 장난감 할인매장. 규모가 크고 할인 품목이 많아요." },
  { cat: "trip", name: "국립어린이박물관", region: "세종", rank: 1, tags: "실내 박물관 무료", area: "세종동", address: "세종 어울누리로 130 국립박물관단지", phone: "", hours: "화~일 09:30~17:30 · 월요일 휴관 · 회차제", price: "상설전시 무료 · 기획전시 2,000원", note: "아이를 위해 지은 국립 박물관. 사전 예약 필수, 관람일 30일 전부터 예약해요." },
  { cat: "trip", name: "국립세종수목원", region: "세종", rank: 2, tags: "실내 실외 자연", area: "세종동", address: "세종 수목원로 136", phone: "", hours: "3~10월 09:00~18:00 · 11~2월 09:00~17:00 · 월요일 휴관", price: "성인 5,000원 · 청소년 4,000원 · 어린이 3,000원", note: "사계절전시온실이 있어 겨울에도 초록을 볼 수 있어요. 유모차 대여 가능." },
  { cat: "trip", name: "세종호수공원", region: "세종", rank: 16, tags: "실외 공원 무료", area: "세종동", address: "세종 다솜로 216", phone: "", hours: "05:00~23:00 · 연중무휴", price: "무료", note: "테마섬 5개와 물놀이섬, 모래해변이 있는 인공호수 공원. 유모차 산책하기 좋아요." },
  { cat: "trip", name: "베어트리파크", region: "세종", rank: 7, tags: "실외 동물 자연", area: "전동면", address: "세종 전동면 신송로 217", phone: "044-866-7766", hours: "3~11월 09:00~19:00(금~일 20:00) · 12~2월 10:00~19:00(금~일 20:00)", price: "성인 13,000원 · 청소년 11,000원 · 어린이 9,000원 · 36개월 미만 무료", note: "반달곰·불곰과 수목원이 함께 있는 곳. 곰 먹이주기 체험, 유모차 대여 3,000원." },
  { cat: "trip", name: "국립중앙과학관", region: "대전", rank: 8, tags: "실내 박물관 무료", area: "대전 유성구", address: "대전 유성구 대덕대로 481", phone: "042-601-7979", hours: "09:30~17:30 · 월요일 휴관", price: "상설전시 무료 · 일부 체험관 유료", note: "6세 이하를 위한 꿈아띠체험관과 야외 공룡 동산이 있어요." },
  { cat: "trip", name: "대전오월드", region: "대전", rank: 12, tags: "실외 동물 놀이공원", area: "대전 중구", address: "대전 중구 사정공원로 70", phone: "", hours: "", price: "시즌별 상이 · 홈페이지 확인", note: "동물원·놀이공원·플라워랜드가 함께 있는 테마파크. 사파리 체험은 오전이 좋아요." },
  { cat: "trip", name: "대전 엑스포 아쿠아리움", region: "대전", rank: 13, tags: "실내 동물 물놀이", area: "대전 유성구", address: "대전 유성구 엑스포로 1 대전신세계 Art&Science", phone: "", hours: "", price: "", note: "실내 아쿠아리움이라 날씨 걱정 없이 가기 좋아요. 수유실 있음." },
  { cat: "trip", name: "에버랜드", region: "경기", rank: 3, tags: "실외 동물 놀이공원", area: "경기 용인", address: "경기 용인시 처인구 포곡읍 에버랜드로 199", phone: "", hours: "시즌별 상이 · 홈페이지 확인", price: "시즌별 상이", note: "동물원·사파리·놀이기구를 하루 종일. 유모차 대여와 수유실이 잘 갖춰져 있어요." },
  { cat: "trip", name: "롯데월드 아쿠아리움", region: "서울", rank: 4, tags: "실내 동물", area: "서울 송파", address: "서울 송파구 올림픽로 300 롯데월드몰", phone: "", hours: "", price: "", note: "서울에서 가장 큰 아쿠아리움 중 하나. 롯데월드·전망대와 묶기 좋아요." },
  { cat: "trip", name: "코엑스아쿠아리움", region: "서울", rank: 5, tags: "실내 동물", area: "서울 강남", address: "서울 강남구 영동대로 513 코엑스", phone: "", hours: "", price: "", note: "도심 실내 나들이. 별마당도서관과 함께 보기 좋아요." },
  { cat: "trip", name: "국립중앙박물관 어린이박물관", region: "서울", rank: 6, tags: "실내 박물관 무료", area: "서울 용산", address: "서울 용산구 서빙고로 137", phone: "", hours: "회차제 · 사전 예약", price: "무료", note: "놀이로 배우는 어린이 전용 박물관. 예약이 빨리 차니 미리 잡으세요." },
  { cat: "trip", name: "서울대공원 동물원", region: "경기", rank: 11, tags: "실외 동물 자연", area: "경기 과천", address: "경기 과천시 대공원광장로 102", phone: "", hours: "", price: "", note: "넓은 동물원과 식물원. 코끼리열차·리프트로 이동해요." },
  { cat: "trip", name: "아쿠아플라넷 제주", region: "제주", rank: 14, tags: "실내 동물", area: "제주 서귀포", address: "제주 서귀포시 성산읍 섭지코지로 95", phone: "", hours: "", price: "", note: "국내 최대급 아쿠아리움. 성산일출봉과 함께 묶는 코스예요." },
  { cat: "trip", name: "SEA LIFE 부산아쿠아리움", region: "부산", rank: 15, tags: "실내 동물", area: "부산 해운대", address: "부산 해운대구 해운대해변로 266", phone: "", hours: "", price: "", note: "해운대 해변 바로 앞 아쿠아리움. 해변 산책과 함께 좋아요." },
  { cat: "trip", name: "전주동물원", region: "전북", rank: 24, tags: "실외 동물", area: "전북 전주", address: "전북 전주시 덕진구 소리로 68", phone: "", hours: "", price: "", note: "벚꽃 시즌이 특히 예쁜 동물원. 한옥마을과 묶기 좋아요." },
  { cat: "social", name: "한수농원", region: "세종", rank: 2, tags: "실외 물놀이 자연", channel: "인스타그램·스레드", area: "세종 전동면", address: "세종 전동면 상석곡길 79-23", phone: "0507-1368-8287", hours: "10:00~22:00 · 네이버 예약", price: "시간제 · 36개월 미만 무료(소셜 후기 기준)", note: "인스타·스레드에서 화제인 세종 체험농원. 온수풀·모래놀이·텃밭 수확·바베큐까지 하루 코스예요.", source: "https://www.instagram.com/reel/DOYdKhsDzTH/" },
  { cat: "social", name: "대전 키즈풀 풀마망", region: "대전", rank: 6, tags: "실내 물놀이", channel: "인스타그램", area: "대전 서구 도안동", address: "대전 서구 용소로43번길 61", phone: "0507-1370-4179", hours: "오전권/오후권 예약제", price: "평일 오전 160,000원~ · 오후 180,000원~", note: "인스타에서 자주 보이는 프라이빗 키즈풀. 36도 온수, 수건·가운·방수기저귀 구비.", source: "https://www.instagram.com/reel/DeOFzy6TGAp/" },
  { cat: "social", name: "가평 아이와힐 키즈풀빌라", region: "경기", rank: 1, tags: "실내 물놀이 숙소", channel: "인스타그램", area: "경기 가평", address: "경기 가평군 청평면 경춘로 749-69", phone: "010-9263-7508", hours: "체크인 15:00 · 체크아웃 11:00", price: "시즌별 상이", note: "인스타 후기가 많은 키즈풀빌라. 객실 정글짐과 개별 온수풀, 야외수영장이 있어요.", source: "https://www.instagram.com/reel/DaFdk7-Pg7S/" },
  { cat: "social", name: "워커힐 포레스트파크", region: "서울", rank: 3, tags: "실외 자연", channel: "인스타그램", area: "서울 광진", address: "서울 광진구 워커힐로 177 그랜드 워커힐 서울", phone: "", hours: "시즌 운영 · 홈페이지 확인", price: "", note: "소셜에서 아이 동반 글램핑으로 화제인 곳. 숲속에서 낮부터 저녁까지 놀기 좋아요.", source: "https://www.instagram.com/p/DM68ZhmJuzb/" },
  { cat: "social", name: "대한목장 홀리랜드", region: "제주", rank: 7, tags: "실외 자연 카페", channel: "인스타그램", area: "제주 서귀포", address: "제주 서귀포시 남원읍 하례로620번길 19", phone: "", hours: "", price: "", note: "인스타 감성 사진으로 유명한 제주 목장 카페. 아이와 산책하며 사진 찍기 좋아요.", source: "https://www.instagram.com/p/DQ1R8CkCdwy/" },
  { cat: "social", name: "루원시티 퍼플주니어 키즈카페", region: "인천", rank: 9, tags: "실내 놀이", channel: "인스타그램", area: "인천 서구", address: "인천 서구 루원시티", phone: "", hours: "", price: "", note: "보라색 테마 실내놀이터로 소셜 후기가 많은 키즈카페. 정확한 주소는 지도에서 확인하세요.", source: "https://www.instagram.com/reel/DXk8gXhk1XQ/" },
  { cat: "social", name: "세종시교육청 평생교육원 이도마루", region: "세종", rank: 5, tags: "실내 도서관 무료", channel: "인스타그램", area: "세종 산울동", address: "세종 산울3로 124", phone: "044-908-0153", hours: "월~금 09:00~21:00 · 토 09:00~18:00 · 일요일 휴관 (어린이자료실 평일 ~19:00)", price: "무료", note: "월요일에도 여는 어린이도서관으로 인스타에서 화제예요. 그림책 읽고 잔디 중정에서 놀기 좋아요.", source: "https://www.instagram.com/reel/DhKr0mOypwH/" },
  { cat: "social", name: "제주 아이바가든", region: "제주", rank: 8, tags: "실내 전시", channel: "인스타그램", area: "제주 애월", address: "제주 제주시 애월읍 고성남서길 10", phone: "", hours: "", price: "", note: "빛·거울·영상 전시 9개 테마관으로 인스타에서 화제인 실내 전시 공간이에요.", source: "https://www.instagram.com/reel/DO5TTEwEhpl/" },
  { cat: "social", name: "어린왕자감귤밭", region: "제주", rank: 10, tags: "실외 자연 카페 동물", channel: "인스타그램", area: "제주 서귀포", address: "제주 서귀포시 대정읍 추사로36번길 45-1", phone: "", hours: "", price: "", note: "감귤밭 정원 카페로 소셜 사진이 많은 곳. 동물 먹이주기도 해요.", source: "https://www.instagram.com/reel/DKGZeeVzk0W/" },
  { cat: "social", name: "하리보 해피월드 제주", region: "제주", rank: 11, tags: "실내 전시", channel: "인스타그램", area: "제주 제주시", address: "제주 제주시 아연로 444-1", phone: "", hours: "", price: "", note: "하리보 캐릭터 실내 전시로 아이 동반 후기가 많은 곳이에요.", source: "https://www.instagram.com/p/Df08r1rGswn/" },
  { cat: "trip", name: "롯데월드 어드벤처", region: "서울", rank: 17, tags: "실내 놀이공원", area: "서울 송파", address: "서울 송파구 올림픽로 240", phone: "", hours: "", price: "", note: "실내 놀이공원이라 날씨 걱정 없이 가기 좋아요. 베이비 서비스 시설이 잘 갖춰져 있어요." },
  { cat: "trip", name: "서울어린이대공원", region: "서울", rank: 18, tags: "실외 동물 공원 무료", area: "서울 광진", address: "서울 광진구 능동로 216", phone: "", hours: "", price: "무료", note: "동물원·식물원·놀이터가 한곳에 있는 무료 공원. 유모차 산책 코스로 좋아요." },
  { cat: "trip", name: "국립과천과학관", region: "경기", rank: 19, tags: "실내 박물관", area: "경기 과천", address: "경기 과천시 상하벌로 110", phone: "", hours: "화~일 09:30~17:30 · 월요일 휴관", price: "", note: "유아 체험관이 따로 있어 어린아이도 놀며 배울 수 있어요." },
  { cat: "trip", name: "인천어린이과학관", region: "인천", rank: 22, tags: "실내 박물관", area: "인천 계양", address: "인천 계양구 방축로 21", phone: "", hours: "회차제 · 사전 예약", price: "", note: "어린이 전용 과학관. 예약제로 붐비지 않아요." },
  { cat: "trip", name: "부산 국립해양박물관", region: "부산", rank: 23, tags: "실내 박물관 무료 동물", area: "부산 영도", address: "부산 영도구 해양로301번길 45", phone: "", hours: "화~일 09:00~18:00 · 월요일 휴관", price: "무료", note: "무료 해양 박물관. 수족관 터널이 아이들에게 인기예요." },
  { cat: "trip", name: "대구 이월드", region: "대구", rank: 25, tags: "실외 놀이공원 동물", area: "대구 달서", address: "대구 달서구 두류공원로 200", phone: "", hours: "", price: "", note: "놀이공원과 동물원이 함께 있어요. 83타워 전망도 볼 수 있어요." },
  { cat: "trip", name: "광주 국립아시아문화전당 어린이문화원", region: "광주", rank: 26, tags: "실내 박물관", area: "광주 동구", address: "광주 동구 문화전당로 38", phone: "", hours: "", price: "", note: "어린이 전용 문화 공간. 실내에서 놀며 체험하기 좋아요." },
  { cat: "trip", name: "청주동물원", region: "충북", rank: 27, tags: "실외 동물", area: "충북 청주", address: "충북 청주시 상당구 명암로 224", phone: "", hours: "", price: "", note: "세종에서 가까운 동물원. 규모가 아담해 어린아이와 돌기 좋아요." },
  { cat: "trip", name: "공주 국립공주박물관", region: "충남", rank: 28, tags: "실내 박물관 무료", area: "충남 공주", address: "충남 공주시 관광단지길 34", phone: "", hours: "화~일 09:00~18:00 · 월요일 휴관", price: "무료", note: "무령왕릉 유물을 보는 박물관. 세종에서 당일치기로 좋아요." },
  { cat: "trip", name: "제주 아르떼뮤지엄", region: "제주", rank: 29, tags: "실내 전시", area: "제주 애월", address: "제주 제주시 애월읍 어림비로 478", phone: "", hours: "", price: "", note: "빛과 소리의 몰입형 전시. 아이가 신기해하는 실내 명소예요." },
  { cat: "trip", name: "여수 아쿠아플라넷", region: "전남", rank: 30, tags: "실내 동물", area: "전남 여수", address: "전남 여수시 오동도로 61-11", phone: "", hours: "", price: "", note: "벨루가를 볼 수 있는 아쿠아리움. 여수 밤바다와 함께 묶어요." },
  {"cat": "social", "name": "명지아쿠아플레이하우스", "region": "부산", "rank": 12, "tags": "실내 물놀이 놀이", "channel": "인스타그램", "area": "부산 강서구 명지", "address": "부산 강서구 명지국제8로", "phone": "", "hours": "", "price": "", "note": "보호자 8,900원으로 정글짐·볼풀·기차·수족관까지 2시간 이용 후기가 화제예요.", "source": "https://www.instagram.com/reel/DVILhqIDyAa/"},
  {"cat": "social", "name": "우리끼리 키즈카페 전주 효천점", "region": "전북", "rank": 14, "tags": "실내 놀이 대관", "channel": "인스타그램", "area": "전주 완산구", "address": "전북 전주시 완산구 천잠로 62", "phone": "", "hours": "", "price": "", "note": "인원 제한 없는 대관 키즈카페로 소셜 후기가 많아요.", "source": "https://www.instagram.com/reel/DLl1YGlz-2r/"},
  {"cat": "social", "name": "헬로밀가루 부천점", "region": "경기", "rank": 15, "tags": "실내 놀이 체험", "channel": "인스타그램", "area": "경기 부천", "address": "경기 부천시", "phone": "", "hours": "", "price": "", "note": "밀가루·모래 놀이와 쿠킹 클래스가 있는 감성 키즈카페예요.", "source": "https://www.instagram.com/p/DFQScURTrFO/"},
  {"cat": "social", "name": "뽀로로파크 잠실점", "region": "서울", "rank": 16, "tags": "실내 놀이 캐릭터", "channel": "소셜", "area": "서울 송파", "address": "서울 송파구 올림픽로 240 롯데월드", "phone": "", "hours": "", "price": "", "note": "뽀로로 캐릭터 실내 테마파크. 어린아이 첫 테마파크로 인기예요."},
  {"cat": "social", "name": "키자니아 서울", "region": "서울", "rank": 17, "tags": "실내 체험", "channel": "소셜", "area": "서울 송파", "address": "서울 송파구 올림픽로 240", "phone": "", "hours": "", "price": "", "note": "직업체험 테마파크. 재이가 조금 더 크면 본격적으로 즐기기 좋아요."},
  {"cat": "social", "name": "한국잡월드 어린이체험관", "region": "경기", "rank": 18, "tags": "실내 체험", "channel": "소셜", "area": "경기 성남 분당", "address": "경기 성남시 분당구 분당수서로 501", "phone": "", "hours": "", "price": "", "note": "어린이 직업체험관. 예약제로 운영돼요."},
  {"cat": "social", "name": "국립항공박물관", "region": "서울", "rank": 19, "tags": "실내 박물관 무료", "channel": "소셜", "area": "서울 강서", "address": "서울 강서구 하늘길 177", "phone": "", "hours": "", "price": "", "note": "비행기 전시와 어린이 체험이 있는 무료 박물관이에요."},
  {"cat": "social", "name": "서울식물원", "region": "서울", "rank": 20, "tags": "실내 실외 자연", "channel": "소셜", "area": "서울 강서 마곡", "address": "서울 강서구 마곡동로 161", "phone": "", "hours": "", "price": "", "note": "온실과 야외 정원이 함께 있어 겨울에도 초록을 볼 수 있어요."},
  {"cat": "social", "name": "안성팜랜드", "region": "경기", "rank": 21, "tags": "실외 동물 자연", "channel": "소셜", "area": "경기 안성", "address": "경기 안성시 공도읍 대신두길 28", "phone": "", "hours": "", "price": "", "note": "동물 먹이주기와 넓은 초원이 있는 체험 목장이에요."},
  {"cat": "social", "name": "포레스트 아웃팅스 송도", "region": "인천", "rank": 22, "tags": "실내 카페 자연", "channel": "소셜", "area": "인천 연수 송도", "address": "인천 연수구 청량로 145", "phone": "", "hours": "", "price": "", "note": "식물 가득한 대형 카페로 소셜 사진이 많은 곳이에요."},
  {"cat": "social", "name": "부산 롯데월드 어드벤처", "region": "부산", "rank": 23, "tags": "실외 놀이공원", "channel": "소셜", "area": "부산 기장", "address": "부산 기장군 기장읍 동부산관광로 42", "phone": "", "hours": "", "price": "", "note": "동화 테마 놀이공원. 어린아이용 구역이 따로 있어요."},
  {"cat": "social", "name": "대구 네이처파크", "region": "대구", "rank": 24, "tags": "실외 동물 자연", "channel": "소셜", "area": "대구 달성", "address": "대구 달성군 가창면 가창로 891", "phone": "", "hours": "", "price": "", "note": "동물과 자연이 함께 있는 생태공원형 동물원이에요."},
  {"cat": "social", "name": "광주 우치공원 동물원", "region": "광주", "rank": 25, "tags": "실외 동물 공원 무료", "channel": "소셜", "area": "광주 북구", "address": "광주 북구 우치로 677", "phone": "", "hours": "", "price": "", "note": "무료 동물원과 놀이공원이 함께 있는 공원이에요."},
  {"cat": "social", "name": "대전 뿌리공원", "region": "대전", "rank": 26, "tags": "실외 공원 자연 무료", "channel": "소셜", "area": "대전 중구", "address": "대전 중구 뿌리공원로 79", "phone": "", "hours": "", "price": "", "note": "넓은 잔디와 산책로가 있는 무료 공원. 피크닉하기 좋아요."},
  {"cat": "social", "name": "국립현대미술관 청주", "region": "충북", "rank": 27, "tags": "실내 전시 무료", "channel": "소셜", "area": "충북 청주", "address": "충북 청주시 청원구 상당로 314", "phone": "", "hours": "", "price": "", "note": "넓은 실내 전시 공간. 유모차로 돌기 편해요."},
  {"cat": "social", "name": "경주 동궁원", "region": "경북", "rank": 28, "tags": "실내 실외 자연 동물", "channel": "소셜", "area": "경북 경주", "address": "경북 경주시 보문로 74-14", "phone": "", "hours": "", "price": "", "note": "식물원과 버드파크가 함께 있는 곳이에요."},
  {"cat": "social", "name": "울산 장생포 고래박물관", "region": "울산", "rank": 29, "tags": "실내 박물관 동물", "channel": "소셜", "area": "울산 남구", "address": "울산 남구 장생포고래로 244", "phone": "", "hours": "", "price": "", "note": "고래 전시와 모노레일이 있는 박물관이에요."},
  {"cat": "social", "name": "제주 뽀로로앤타요 테마파크", "region": "제주", "rank": 30, "tags": "실내 놀이 캐릭터", "channel": "소셜", "area": "제주 서귀포", "address": "제주 서귀포시 안덕면 병악로 269", "phone": "", "hours": "", "price": "", "note": "뽀로로·타요 캐릭터 테마파크. 비 오는 날 제주 실내 코스로 인기예요."},
  { cat: "trip", name: "대전어린이회관", region: "대전", rank: 9, tags: "실내 놀이 체험", area: "대전 유성구", address: "대전 유성구 월드컵대로 32 대전월드컵경기장 동관 1층", phone: "042-824-5500", hours: "화~일 회차제 10:00~12:00 · 13:00~15:00 · 15:30~17:30 · 월요일 휴관 · 예약제", price: "체험숲 어린이 5,000원 · 보호자 2,500원 (변동 가능)", note: "세종에서 가까운 실내 체험 공간. 36개월 미만 전용 감각놀이터가 있어 재이 또래가 놀기 좋아요. 사전 예약 필수예요." },
  { cat: "trip", name: "경기도어린이박물관", region: "경기", rank: 10, tags: "실내 박물관 놀이", area: "경기 용인", address: "경기 용인시 기흥구 상갈로 6", phone: "031-270-8600", hours: "1회차 10:00~13:30 · 2회차 14:00~17:30 · 월요일 휴관", price: "1인 4,000원 · 12개월 미만 무료", note: "1층 아기둥지는 36개월 이하 영아 전용 놀이 공간이에요. 겨울 실내 나들이로 인기예요." },
  { cat: "trip", name: "인스파이어 르 스페이스", region: "인천", rank: 20, tags: "실내 전시", area: "인천 영종도", address: "인천 영종구 공항문화로 127 인스파이어 리조트 1층", phone: "1533-3660", hours: "매일 10:00~21:00 · 입장 마감 19:30 · 연중무휴", price: "성인 28,000원 · 소인 20,000원 · 36개월 미만 무료", note: "몰입형 미디어아트 전시로 겨울 실내 코스로 화제예요. 안이 어둡고 소리가 클 수 있어 재이 반응을 보며 천천히 돌아보세요." },
  { cat: "trip", name: "서울로봇인공지능과학관", region: "서울", rank: 21, tags: "실내 박물관 무료", area: "서울 도봉", address: "서울 도봉구 마들로13길 56", phone: "", hours: "화~일 09:30~17:30 · 월요일 휴관", price: "무료 (일부 프로그램·주차 별도)", note: "2026년 12월 새로 연 안데르센 동화·로봇 기획전이 무료예요. 주말은 현장 키오스크 접수예요." },
  { cat: "social", name: "원마운트 스노우파크", region: "경기", rank: 4, tags: "실내 놀이 겨울", channel: "인스타그램", area: "경기 고양 일산", address: "경기 고양시 일산서구 한류월드로 300", phone: "1566-2232", hours: "2026-11-26~2027-03-01 시즌 운영 · 실내 주중 10:00~19:00 · 주말 10:00~20:00 (시즌 안내 기준)", price: "36개월 미만 무료(증빙 필요) · 요금은 시즌별 확인", note: "브레드이발소 빵타스틱 윈터로 인스타 후기가 많은 실내 눈놀이 공간이에요. 썰매는 키 기준이 있어 재이는 보호자와 눈놀이·포토존 중심으로, 장갑과 여벌 옷을 꼭 챙기세요.", source: "https://www.instagram.com/reel/Dg-UYv0yJRC/" },
  { cat: "social", name: "울산 위니더풀 키즈풀", region: "울산", rank: 13, tags: "실내 물놀이", channel: "인스타그램", area: "울산 북구 송정동", address: "울산 북구 송정동 1200-4", phone: "", hours: "10:00~14:00 · 16:00~20:00 회차제 (예약 확인 필요)", price: "", note: "약 34도 온수풀로 겨울 물놀이 후기가 인스타에 올라온 키즈풀이에요. 예약·요금은 방문 전 확인하세요.", source: "https://www.instagram.com/p/DhNXTz-lMBN/" },
  {"cat": "hospital", "name": "세종중앙소아청소년의원", "fav": 3, "area": "대평동", "address": "세종 한누리대로 2257 판타지타워 404·405호", "phone": "044-715-7475", "hours": "", "price": "", "note": "집에서 가장 가까운 소아청소년과예요.", "source": "https://www.ddocdoc.com/"},
  {"cat": "hospital", "name": "고운소아청소년과의원", "area": "보람동", "address": "세종 남세종로 454 강남제일타워 405호", "phone": "044-868-9545", "hours": "", "price": "", "note": "평일 09:00~18:00, 토요일 진료해요.", "source": "https://www.ddocdoc.com/"},
  {"cat": "hospital", "name": "세종성모소아청소년병원", "fav": 1, "area": "보람동", "address": "세종 한누리대로 2129 스타힐타워Ⅱ", "phone": "044-865-4003", "hours": "", "price": "", "note": "전문의 3명, 평일 저녁 19시까지 진료해요.", "source": "https://www.ddocdoc.com/"},
  {"cat": "hospital", "name": "웰키즈소아청소년의원", "fav": 4, "area": "보람동", "address": "세종 보듬3로 95 해피라움3", "phone": "", "hours": "", "price": "", "note": "주말에도 진료하는 곳으로 알려져 있어요. 방문 전 확인하세요.", "source": "https://www.ddocdoc.com/"},
  {"cat": "hospital", "name": "나무어린이병원", "area": "보람동", "address": "세종 보듬3로 101", "phone": "", "hours": "", "price": "", "note": "어린이 전문 병원이에요.", "source": "https://www.ddocdoc.com/"},
  {"cat": "hospital", "name": "이삭소아청소년과의원", "area": "소담동", "address": "세종 한누리대로 169 301·307호", "phone": "", "hours": "", "price": "", "note": "", "source": "https://www.ddocdoc.com/"},
  {"cat": "hospital", "name": "맘애든치과의원", "fav": 2, "area": "종촌동", "address": "세종 도움3로 105-8 신목빌딩 501·502호", "phone": "044-862-2874", "hours": "평일 09:00~18:00 · 토 08:30~13:00 · 일요일 휴진", "price": "", "note": "소아치과 진료가 있는 치과의원이에요.", "source": "https://www.ddocdoc.com/"},
];
let selectedPlaceCat = "kids";
let placeMode = "rank";
let placeRegion = "전국";
let placeKeyword = "";
const PLACE_KEYWORDS = ["실내", "실외", "무료", "동물", "물놀이", "박물관", "공원", "자연", "놀이공원"];
function renderPlaces() {
  const query = ($("placeSearch").value || "").trim();
  $("placeChips").innerHTML = PLACE_CATEGORIES.map((c) =>
    `<button type="button" role="tab" class="info-chip ${c.key === selectedPlaceCat ? "active" : ""}" data-place-cat="${c.key}">${c.label}</button>`).join("");
  $("placeChips").querySelectorAll("[data-place-cat]").forEach((btn) =>
    btn.addEventListener("click", () => { selectedPlaceCat = btn.dataset.placeCat; placeMode = "rank"; placeRegion = "전국"; placeKeyword = ""; renderPlaces(); }));
  const catLabel = Object.fromEntries(PLACE_CATEGORIES.map((c) => [c.key, c.label]));
  let list = PLACES.filter((p) => p.cat === selectedPlaceCat &&
    (!query || `${p.name} ${p.area} ${p.address} ${p.region || ""} ${p.tags || ""}`.includes(query)));
  if (selectedPlaceCat === "trip" || selectedPlaceCat === "social") {
    const regions = ["전국", ...new Set(PLACES.filter((p) => p.cat === selectedPlaceCat).map((p) => p.region).filter(Boolean))];
    $("placeSub").innerHTML = `
      <div class="social-sub">
        <button type="button" class="sub-chip ${placeMode === "rank" ? "active" : ""}" data-place-mode="rank">🏆 인기순위 TOP 30</button>
        <button type="button" class="sub-chip ${placeMode === "region" ? "active" : ""}" data-place-mode="region">📍 지역별 조회</button>
        <button type="button" class="sub-chip ${placeMode === "keyword" ? "active" : ""}" data-place-mode="keyword">🔎 키워드 검색</button>
      </div>
      ${placeMode === "region" ? `<div class="social-sub">${regions.map((r) =>
        `<button type="button" class="sub-chip small ${r === placeRegion ? "active" : ""}" data-place-region="${r}">${r}</button>`).join("")}</div>` : ""}
      ${placeMode === "keyword" ? `<div class="social-sub">${PLACE_KEYWORDS.map((k) =>
        `<button type="button" class="sub-chip small ${k === placeKeyword ? "active" : ""}" data-place-keyword="${k}">${k}</button>`).join("")}</div>
        <p class="muted small">키워드를 고르거나 위 검색창에 직접 입력하세요.</p>` : ""}
      <p class="muted small">전국 단위로, 재이(20개월)와 함께 갈 수 있는 곳만 골랐어요.${selectedPlaceCat === "social" ? " 순위는 소셜 반응·후기 빈도 기준이에요." : ""} 현재 ${PLACES.filter((p) => p.cat === selectedPlaceCat).length}곳 등록, 계속 늘려갈게요.</p>`;
    $("placeSub").querySelectorAll("[data-place-mode]").forEach((btn) =>
      btn.addEventListener("click", () => { placeMode = btn.dataset.placeMode; renderPlaces(); }));
    $("placeSub").querySelectorAll("[data-place-region]").forEach((btn) =>
      btn.addEventListener("click", () => { placeRegion = btn.dataset.placeRegion; renderPlaces(); }));
    $("placeSub").querySelectorAll("[data-place-keyword]").forEach((btn) =>
      btn.addEventListener("click", () => { placeKeyword = placeKeyword === btn.dataset.placeKeyword ? "" : btn.dataset.placeKeyword; renderPlaces(); }));
    if (placeMode === "region" && placeRegion !== "전국") list = list.filter((p) => p.region === placeRegion);
    if (placeMode === "keyword" && placeKeyword) list = list.filter((p) => (p.tags || "").includes(placeKeyword));
    list = [...list].sort((a, b) => (a.rank || 99) - (b.rank || 99));
  } else {
    $("placeSub").innerHTML = "";
  }
  $("placeList").innerHTML = list.length ? list.map((p) => `
    <article class="place-card">
      <div class="place-head"><h3>${p.rank && (selectedPlaceCat === "trip" || selectedPlaceCat === "social") ? `<span class="place-rank">${p.rank}위</span> ` : ""}${escapeHtml(p.name)}</h3><span class="place-cat">${catLabel[p.cat]} · ${escapeHtml(p.area)}</span></div>
      ${p.channel ? `<p class="place-channel">🔥 ${escapeHtml(p.channel)}에서 인기${p.region ? ` · ${escapeHtml(p.region)}` : ""}</p>` : ""}
      ${p.tags ? `<p class="place-tags">${p.tags.split(" ").map((t) => `<span class="place-tag">${escapeHtml(t)}</span>`).join("")}<span class="place-tag baby">재이랑 OK</span></p>` : ""}
      <p class="place-addr">${escapeHtml(p.address)}</p>
      ${p.hours ? `<p class="place-meta">🕐 ${escapeHtml(p.hours)}</p>` : ""}
      ${p.price ? `<p class="place-meta">💰 ${escapeHtml(p.price)}</p>` : ""}
      ${p.note ? `<p class="place-note">${escapeHtml(p.note)}</p>` : ""}
      <div class="place-actions">
        <a class="place-btn" href="https://map.naver.com/p/search/${encodeURIComponent(p.name + " " + p.address)}" target="_blank" rel="noopener">지도 보기</a>
        ${p.phone ? `<a class="place-btn secondary-link" href="tel:${p.phone.replace(/-/g, "")}">전화 ${escapeHtml(p.phone)}</a>` : ""}
        ${p.source ? `<a class="place-btn secondary-link" href="${p.source}" target="_blank" rel="noopener">${p.cat === "hospital" ? "똑닥에서 예약" : "소셜에서 보기"}</a>` : ""}
      </div>
    </article>`).join("")
    : `<p class="muted">조건에 맞는 장소가 없어요. 검색어를 바꿔보세요.</p>`;
}
$("placeSearch").addEventListener("input", renderPlaces);
renderPlaces();

function renderHospitals() {
  const list = PLACES.filter((p) => p.cat === "hospital")
    .sort((a, b) => (a.fav || 99) - (b.fav || 99));
  $("hospitalList").innerHTML = list.map((p) => `
    <article class="place-card">
      <div class="place-head"><h3>${p.fav ? "⭐ " : ""}${escapeHtml(p.name)}</h3><span class="place-cat">${p.fav ? "자주 가는 병원" : "인근 병원"} · ${escapeHtml(p.area)}</span></div>
      <p class="place-addr">${escapeHtml(p.address)}</p>
      ${p.hours ? `<p class="place-meta">🕐 ${escapeHtml(p.hours)}</p>` : ""}
      ${p.note ? `<p class="place-note">${escapeHtml(p.note)}</p>` : ""}
      <div class="place-actions">
        <button type="button" class="place-btn" data-ddocdoc>똑닥에서 예약</button>
        ${p.phone ? `<a class="place-btn secondary-link" href="tel:${p.phone.replace(/-/g, "")}">전화 ${escapeHtml(p.phone)}</a>` : ""}
        <a class="place-btn secondary-link" href="https://map.naver.com/p/search/${encodeURIComponent(p.name + " " + p.address)}" target="_blank" rel="noopener">지도 보기</a>
      </div>
    </article>`).join("");
}
renderHospitals();


const MILESTONES = [
  { group: "0~3개월", items: ["사회적 미소 짓기", "엎드려 머리 들기", "옹알이 시작", "눈으로 물건 따라보기"] },
  { group: "4~6개월", items: ["뒤집기", "손 뻗어 잡기", "소리 내어 웃기", "받쳐주면 앉기"] },
  { group: "7~9개월", items: ["혼자 앉기", "기어 다니기", "낯가림 시작", "작은 물건 집기"] },
  { group: "10~12개월", items: ["붙잡고 서기", "첫 단어 말하기", "짝짜꿍·잼잼 하기", "컵으로 마시기 시도"] },
  { group: "13~18개월", items: ["혼자 걷기", "블록 쌓기", "숟가락질 시도", "간단한 지시 따르기"] },
  { group: "19~24개월", items: ["뛰기 시작하기", "공 차기", "두 단어 이어 말하기", "낙서하기"] },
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
  updateMilestoneCount();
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
  { key: "health1", type: "건강검진", round: "1차", label: "생후 14~35일", start: () => addDays(BIRTHDATE, 14), end: () => addDays(BIRTHDATE, 35) , desc: "문진·진찰, 신체계측, 건강교육" },
  { key: "health2", type: "건강검진", round: "2차", label: "4~6개월", startM: 4, endM: 6 , desc: "문진·진찰, 신체계측, 건강교육" },
  { key: "health3", type: "건강검진", round: "3차", label: "9~12개월", startM: 9, endM: 12 , desc: "문진·진찰, 신체계측, 발달선별검사·상담, 건강교육" },
  { key: "health4", type: "건강검진", round: "4차", label: "18~24개월", startM: 18, endM: 24 , desc: "문진·진찰, 신체계측, 발달선별검사·상담, 건강교육" },
  { key: "health5", type: "건강검진", round: "5차", label: "30~36개월", startM: 30, endM: 36 , desc: "문진·진찰, 신체계측, 발달선별검사·상담, 건강교육" },
  { key: "health6", type: "건강검진", round: "6차", label: "42~48개월", startM: 42, endM: 48 , desc: "문진·진찰, 신체계측, 발달선별검사·상담, 건강교육" },
  { key: "health7", type: "건강검진", round: "7차", label: "54~60개월", startM: 54, endM: 60 , desc: "문진·진찰, 신체계측, 발달선별검사·상담, 건강교육" },
  { key: "health8", type: "건강검진", round: "8차", label: "66~71개월", startM: 66, endM: 71 , desc: "문진·진찰, 신체계측, 발달선별검사·상담, 건강교육" },
  { key: "oral1", type: "구강검진", round: "1차", label: "18~29개월", startM: 18, endM: 29 , desc: "구강 문진·진찰, 구강 보건교육" },
  { key: "oral2", type: "구강검진", round: "2차", label: "30~41개월", startM: 30, endM: 41 , desc: "구강 문진·진찰, 구강 보건교육" },
  { key: "oral3", type: "구강검진", round: "3차", label: "42~53개월", startM: 42, endM: 53 , desc: "구강 문진·진찰, 구강 보건교육" },
  { key: "oral4", type: "구강검진", round: "4차", label: "54~65개월", startM: 54, endM: 65 , desc: "구강 문진·진찰, 구강 보건교육" },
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
  if (!next) {
    $("dashCheckup").innerHTML = `<span class="banner-main">예정된 검진이 없어요</span>`;
    return;
  }
  const status = checkupStatus(next.c);
  const sub = status.cls === "now" ? "지금 받을 수 있는 검진이에요" : "다음 검진이에요";
  $("dashCheckup").innerHTML = `
    <span class="banner-sub">${sub}</span>
    <span class="banner-main">${next.c.type} ${next.c.round} · 생후 ${next.c.label}</span>
    <span class="banner-date">${fmtShort(next.start)} ~ ${fmtShort(next.end)}</span>`;
}
function checkupCard(c) {
  const { start, end } = checkupRange(c);
  const rec = checkupRecords.get(c.key) || {};
  const status = checkupStatus(c);
  return `<article class="checkup-card">
    <div class="checkup-head">
      <strong>${c.round}<span class="round-label">생후 ${c.label}</span></strong>
      <span class="chip status-${status.cls}">${status.text}</span>
    </div>
    <p class="checkup-desc">${escapeHtml(c.desc || "")}</p>
    <p class="checkup-range">${fmtShort(start)} ~ ${fmtShort(end)}</p>
    <button class="mint-btn" type="button" data-checkup-toggle="${c.key}">${rec.completed ? "검진 완료 기록 보기" : "검진 완료 기록"}</button>
    <div class="checkup-edit" data-checkup-edit="${c.key}" hidden>
      <label class="check-row"><input type="checkbox" data-checkup-done="${c.key}" ${rec.completed ? "checked" : ""} ${checkupTableReady ? "" : "disabled"}><span>검진 완료</span>
      ${rec.completed && rec.author_email ? `<small>${escapeHtml(authorLabel(rec.author_email))} 기록</small>` : ""}</label>
      <div class="grid two">
        <label>검진일<input type="date" data-checkup-date="${c.key}" value="${escapeHtml(rec.completed_date || "")}" ${checkupTableReady ? "" : "disabled"}></label>
        <label>메모<input type="text" maxlength="300" data-checkup-memo="${c.key}" value="${escapeHtml(rec.memo || "")}" placeholder="예: 발달 양호, 다음 접종 확인" ${checkupTableReady ? "" : "disabled"}></label>
      </div>
      <div class="form-actions"><button class="secondary" type="button" data-checkup-save="${c.key}" ${checkupTableReady ? "" : "disabled"}>저장</button></div>
    </div>
  </article>`;
}
function renderCheckups() {
  const health = CHECKUPS.filter((c) => c.type === "건강검진");
  const oral = CHECKUPS.filter((c) => c.type === "구강검진");
  $("checkupList").innerHTML = `
    <h2 class="checkup-section-title"><span class="sparkle" aria-hidden="true">✦</span> 영유아 건강검진 8회</h2>
    <div class="checkup-list">${health.map(checkupCard).join("")}</div>
    <h2 class="checkup-section-title"><span class="sparkle" aria-hidden="true">✦</span> 구강검진 4회</h2>
    <div class="checkup-list">${oral.map(checkupCard).join("")}</div>`;
  $("checkupList").querySelectorAll("[data-checkup-toggle]").forEach((btn) => btn.addEventListener("click", () => {
    const edit = document.querySelector(`[data-checkup-edit="${btn.dataset.checkupToggle}"]`);
    edit.hidden = !edit.hidden;
  }));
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
    <polyline points="${points}" fill="none" stroke="#2dd4bf" stroke-width="2.5" stroke-linecap="round"/>
    ${values.map((v, i) => { const [x, y] = points.split(" ")[i].split(","); return `<circle cx="${x}" cy="${y}" r="3.5" fill="#fb923c"/>`; }).join("")}
  </svg><p class="muted small">${min}${unit} → ${max}${unit}</p>`;
}
function renderMeasurements() {
  const wrap = $("measureList");
  const chart = $("trendChart");
  if (!growthTablesReady) { chart.innerHTML = ""; wrap.innerHTML = `<div class="empty">${SETUP_NOTICE}</div>`; return; }
  if (!measurementsCache.length) { chart.innerHTML = ""; wrap.innerHTML = '<div class="empty"><strong>아직 측정 기록이 없어요</strong>건강검진이나 어린이집 신체측정 결과를 적어두면 성장 곡선이 그려져요.</div>'; return; }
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
  $("measureForm").hidden = true;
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
  renderNews();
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
  const url = photoUrl(entry.photo_path);
  return `<article class="entry">
      ${url ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(entry.title)} 사진" loading="lazy">`
            : `<div class="entry-placeholder"><span class="ph-icon" aria-hidden="true">🖼</span><p>아직 사진이 없어요</p></div>`}
      <div class="entry-body">
        <div class="entry-meta"><span class="chip chip-cat">${escapeHtml(entry.category)}</span><span class="chip chip-mood">${escapeHtml(entry.mood)}</span><span>${formatDate(entry.date)}</span><span>${escapeHtml(authorLabel(entry.author_email))}</span></div>
        <h3>${escapeHtml(entry.title)}</h3>
        <p>${escapeHtml(entry.body || "")}</p>
        ${withActions ? `<div class="entry-actions">
          <button class="secondary" type="button" data-edit="${entry.id}">수정</button>
          <button class="secondary" type="button" data-delete="${entry.id}">삭제</button>
        </div>` : ""}
      </div>
    </article>`;
}

let weekStart = (() => { const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() - d.getDay()); return d; })(), selectedDate = null;
function isoOf(d){ return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
function renderCalendar() {
  const wrap = $("diaryCalendar"); if (!wrap) return;
  const has = new Set(entriesCache.filter((e)=>e.category!=="아이온소식").map((e) => e.date));
  const end = new Date(weekStart); end.setDate(end.getDate()+6);
  let cells = "";
  for (let i=0;i<7;i++){ const d=new Date(weekStart); d.setDate(d.getDate()+i); const iso=isoOf(d);
    cells += `<button type="button" class="cal-day${has.has(iso)?" has":""}${selectedDate===iso?" sel":""}" data-date="${iso}">${d.getDate()}</button>`; }
  wrap.innerHTML = `<div class="cal-head"><button type="button" data-cal="-7">‹</button><strong>${weekStart.getFullYear()}년 ${weekStart.getMonth()+1}월 ${weekStart.getDate()}일 ~ ${end.getMonth()+1}월 ${end.getDate()}일</strong><button type="button" data-cal="7">›</button></div>
    <div class="cal-week"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div>
    <div class="cal-grid">${cells}</div>
    ${selectedDate ? `<button type="button" class="text-button mint-link" data-cal-clear="1">전체 기록 보기</button>` : ""}`;
}

function renderEntries() {
  const wrap = $("entries");
  const diaryEntries = entriesCache.filter((e)=>e.category!=="아이온소식");
  if (!diaryEntries.length) {
    wrap.innerHTML = '<div class="empty">아직 기록이 없어요. 오늘 재이의 모습을 첫 기록으로 남겨보세요.</div>';
    return;
  }
  renderCalendar();
  const list = selectedDate ? diaryEntries.filter((e) => e.date === selectedDate) : diaryEntries;
  $("listTitle").textContent = selectedDate ? `${selectedDate} 기록` : "함께 쌓인 날들";
  wrap.innerHTML = list.length ? list.map((entry) => entryCard(entry, true)).join("") : '<div class="empty">이 날짜에는 기록이 없어요.</div>';
  wrap.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => startEdit(button.dataset.edit)));
  wrap.querySelectorAll("[data-delete]").forEach((button) => button.addEventListener("click", () => deleteEntry(button.dataset.delete)));
}
function renderDashEntries() {
  const wrap = $("dashEntries");
  const diaryEntries = entriesCache.filter((e)=>e.category!=="아이온소식");
  if (!diaryEntries.length) { wrap.innerHTML = '<div class="empty">아직 기록이 없어요.</div>'; return; }
  wrap.innerHTML = diaryEntries.slice(0, 3).map((entry) => entryCard(entry, false)).join("");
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
  const { blob, contentType } = await preparePhoto(file);
  const path = `${currentUser.id}/${Date.now()}-${crypto.randomUUID()}.jpg`;
  const { error } = await supabaseClient.storage.from("diary-photos").upload(path, blob, { contentType, upsert: false });
  if (error) throw error;
  return path;
}
function resetForm() {
  $("entryForm").reset();
  $("entryId").value = "";
  $("entryDate").value = new Date().toISOString().slice(0, 10);
  $("formTitle").textContent = "새 기록 남기기";
  $("entryForm").hidden = true;
  $("saveButton").textContent = "기록 저장";
  $("cancelEdit").hidden = true;
  $("photoPreviewWrap").hidden = true;
  $("entryPhotoText").textContent = "사진 선택";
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
  $("entryForm").hidden = false;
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

/* ---------- 프로필 사진 (비공개 버킷 profile.jpg) ---------- */
let profileObjectUrl = null;
function showProfilePhoto(src) {
  const img = $("profilePhoto");
  img.src = src;
  img.hidden = false;
  $("profileFallback").hidden = true;
}
async function loadProfilePhoto() {
  try {
    // signed URL 캐시로 옛 사진이 보이지 않도록 파일을 직접 받아 표시합니다.
    const { data, error } = await supabaseClient.storage.from("diary-photos").download("profile.jpg");
    if (error || !data) throw error || new Error("no profile");
    if (profileObjectUrl) URL.revokeObjectURL(profileObjectUrl);
    profileObjectUrl = URL.createObjectURL(data);
    showProfilePhoto(profileObjectUrl);
  } catch {
    $("profilePhoto").hidden = true;
    $("profileFallback").hidden = false;
  }
}
async function preparePhoto(file) {
  try {
    return { blob: await resizePhoto(file), contentType: "image/jpeg" };
  } catch {
    // iOS HEIC 등으로 압축이 실패하면 원본을 그대로 올립니다.
    return { blob: file, contentType: file.type || "image/jpeg" };
  }
}
$("profilePhotoInput").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const label = $("profileEditLabel");
  const labelText = $("profileEditText");
  const originalLabel = labelText.textContent;
  labelText.textContent = "올리는 중…";
  label.classList.add("busy");
  setMessage("profileMessage", "프로필 사진을 올리는 중이에요.");
  // 업로드 전에도 선택한 사진을 즉시 보여줍니다.
  try { showProfilePhoto(URL.createObjectURL(file)); } catch {}
  try {
    const { blob, contentType } = await preparePhoto(file);
    const bucket = supabaseClient.storage.from("diary-photos");
    let { error } = await bucket.upload("profile.jpg", blob, { contentType, upsert: true, cacheControl: "0" });
    if (error) {
      // upsert(update 정책)가 막히면 지우고 새로 올립니다.
      await bucket.remove(["profile.jpg"]);
      ({ error } = await bucket.upload("profile.jpg", blob, { contentType, upsert: false, cacheControl: "0" }));
    }
    if (error) throw error;
    setMessage("profileMessage", "프로필 사진을 바꿨어요.");
    await loadProfilePhoto();
  } catch (error) {
    setMessage("profileMessage", `프로필 사진을 올리지 못했어요: ${error.message || error}`, true);
    await loadProfilePhoto();
  } finally {
    labelText.textContent = originalLabel;
    label.classList.remove("busy");
  }
});
$("measureToggle").addEventListener("click", () => {
  const form = $("measureForm");
  form.hidden = !form.hidden;
  if (!form.hidden) form.scrollIntoView({ behavior: "smooth", block: "start" });
});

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
    await Promise.all([loadEntries(), loadGrowth(), loadCheckups(), loadProfilePhoto()]);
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
  $("entryPhotoText").textContent = file.name || "사진 선택됨";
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

/* ---------- 아이온 소식 ---------- */
let newsFilter = "전체";
function newsCard(entry){
  const url = photoUrl(entry.photo_path);
  const isPdf = (entry.photo_path||"").toLowerCase().endsWith(".pdf");
  const media = url ? (isPdf ? `<a class="news-file-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">PDF 파일 열기</a>` : `<a href="${escapeHtml(url)}" target="_blank" rel="noopener"><img src="${escapeHtml(url)}" alt="${escapeHtml(entry.title)}" loading="lazy"></a>`) : "";
  return `<article class="entry news-entry">${media}<div class="entry-body">
    <div class="entry-meta"><span class="chip chip-cat">${escapeHtml(entry.mood||"소식지")}</span><span>${formatDate(entry.date)}</span><span>${escapeHtml(authorLabel(entry.author_email))}</span></div>
    <h3>${escapeHtml(entry.title)}</h3>${entry.body?`<p>${escapeHtml(entry.body)}</p>`:""}
    <div class="entry-actions"><button class="secondary" type="button" data-news-delete="${entry.id}">삭제</button></div>
  </div></article>`;
}
function renderNews(){
  const wrap=$("newsList"); if(!wrap) return;
  const types=["전체","소식지","안내문","식단표","기타"];
  $("newsChips").innerHTML=types.map(t=>`<button type="button" class="info-chip${newsFilter===t?" active":""}" data-news-filter="${t}">${t}</button>`).join("");
  $("newsChips").querySelectorAll("[data-news-filter]").forEach(b=>b.addEventListener("click",()=>{newsFilter=b.dataset.newsFilter;renderNews();}));
  let list=entriesCache.filter(e=>e.category==="아이온소식");
  if(newsFilter!=="전체") list=list.filter(e=>e.mood===newsFilter);
  wrap.innerHTML=list.length?list.map(newsCard).join(""):'<div class="empty">아직 올라온 소식이 없어요. 올리기 버튼으로 소식지·안내문·식단표를 올려보세요.</div>';
  wrap.querySelectorAll("[data-news-delete]").forEach(b=>b.addEventListener("click",()=>deleteEntry(b.dataset.newsDelete)));
}
async function uploadNewsFile(file){
  if(file.type==="application/pdf" || file.name.toLowerCase().endsWith(".pdf")){
    const path=`${currentUser.id}/${Date.now()}-${crypto.randomUUID()}.pdf`;
    const {error}=await supabaseClient.storage.from("diary-photos").upload(path,file,{contentType:"application/pdf",upsert:false});
    if(error) throw error; return path;
  }
  return uploadPhoto(file);
}
$("newsWriteButton").addEventListener("click",()=>{
  const f=$("newsForm"); f.hidden=!f.hidden;
  if(!f.hidden){ if(!$("newsDate").value) $("newsDate").value=new Date().toISOString().slice(0,10); f.scrollIntoView({behavior:"smooth",block:"start"}); }
});
$("newsFiles").addEventListener("change",(e)=>{
  const n=e.target.files.length;
  $("newsFileText").textContent=n?`${n}개 선택됨`:"사진 선택 (여러 장 가능)";
});
$("newsForm").addEventListener("submit",async(e)=>{
  e.preventDefault(); $("newsSaveButton").disabled=true;
  try{
    const files=[...$("newsFiles").files];
    if(!files.length && !$("newsBody").value.trim()) throw new Error("사진·파일이나 메모를 넣어주세요.");
    setMessage("newsMessage","올리는 중이에요.");
    const rows=[];
    if(files.length){
      for(const file of files){
        const photoPath=await uploadNewsFile(file);
        rows.push({date:$("newsDate").value,title:$("newsTitle").value.trim(),body:$("newsBody").value.trim(),category:"아이온소식",mood:$("newsType").value,photo_path:photoPath,author_email:currentUser.email.toLowerCase(),updated_at:new Date().toISOString()});
      }
    } else {
      rows.push({date:$("newsDate").value,title:$("newsTitle").value.trim(),body:$("newsBody").value.trim(),category:"아이온소식",mood:$("newsType").value,photo_path:null,author_email:currentUser.email.toLowerCase(),updated_at:new Date().toISOString()});
    }
    const {error}=await supabaseClient.from("diary_entries").insert(rows);
    if(error) throw error;
    $("newsForm").reset(); $("newsForm").hidden=true; $("newsFileText").textContent="사진 선택 (여러 장 가능)";
    setMessage("newsMessage","");
    await loadEntries();
  }catch(error){ setMessage("newsMessage",`저장하지 못했어요: ${error.message}`,true); }
  finally{ $("newsSaveButton").disabled=false; }
});

init();

document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-ddocdoc]")) return;
  const schemes = ["sayup://", "ddocdoc://", "bbros://"];
  let i = 0;
  const tryNext = () => {
    if (document.hidden) return;
    if (i >= schemes.length) { window.location.href = "https://www.ddocdoc.com/"; return; }
    window.location.href = schemes[i++];
    setTimeout(tryNext, 900);
  };
  tryNext();
});

$("writeButton").addEventListener("click", () => {
  const form = $("entryForm");
  form.hidden = !form.hidden;
  if (!form.hidden) { form.scrollIntoView({ behavior: "smooth" }); $("entryTitle").focus(); }
});

document.addEventListener("click", (e) => {
  const day = e.target.closest("[data-date]");
  if (day) { selectedDate = selectedDate === day.dataset.date ? null : day.dataset.date; renderEntries(); return; }
  const nav = e.target.closest("[data-cal]");
  if (nav) { weekStart.setDate(weekStart.getDate() + Number(nav.dataset.cal)); renderCalendar(); return; }
  if (e.target.closest("[data-cal-clear]")) { selectedDate = null; renderEntries(); }
});
// 좌우 스와이프로 탭 이동
(() => {
  const order = ["home","info","diary","growth","places","news","checkup","hospital"];
  let sx=0, sy=0;
  document.addEventListener("touchstart",(e)=>{sx=e.touches[0].clientX;sy=e.touches[0].clientY;},{passive:true});
  document.addEventListener("touchend",(e)=>{
    const dx=e.changedTouches[0].clientX-sx, dy=e.changedTouches[0].clientY-sy;
    if(Math.abs(dx)<70||Math.abs(dx)<Math.abs(dy)*1.5) return;
    if(e.target.closest("input,textarea,select,.info-chips,.place-chips,.tabbar")) return;
    const cur=document.querySelector(".tab.active")?.dataset.tab||"home";
    let i=order.indexOf(cur); i+= dx<0?1:-1;
    if(i>=0&&i<order.length) switchTab(order[i]);
  },{passive:true});
})();
