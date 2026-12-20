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

function setAge() {
  const now = new Date();
  let months = (now.getFullYear() - BIRTHDATE.getFullYear()) * 12 + now.getMonth() - BIRTHDATE.getMonth();
  if (now.getDate() < BIRTHDATE.getDate()) months -= 1;
  months = Math.max(0, months);
  $("ageNumber").textContent = months;
  $("ageText").textContent = `생후 ${months}개월`;
}

function show(view) {
  ["setupView", "authView", "deniedView", "appView"].forEach((id) => { $(id).hidden = id !== view; });
}
function setMessage(id, text, error = false) {
  const el = $(id); el.textContent = text || ""; el.classList.toggle("error", error);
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
}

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

function renderEntries() {
  const wrap = $("entries");
  if (!entriesCache.length) {
    wrap.innerHTML = '<div class="empty">아직 기록이 없어요. 오늘 재이의 모습을 첫 기록으로 남겨보세요.</div>';
    return;
  }
  wrap.innerHTML = entriesCache.map((entry) => `
    <article class="entry">
      ${photoUrl(entry.photo_path) ? `<img src="${escapeHtml(photoUrl(entry.photo_path))}" alt="${escapeHtml(entry.title)} 사진" loading="lazy">` : ""}
      <div class="entry-body">
        <div class="entry-meta"><span>${formatDate(entry.date)}</span><span class="chip">${escapeHtml(entry.category)}</span><span class="chip">${escapeHtml(entry.mood)}</span><span>${escapeHtml(authorLabel(entry.author_email))}</span></div>
        <h3>${escapeHtml(entry.title)}</h3>
        <p>${escapeHtml(entry.body || "")}</p>
        <div class="entry-actions">
          <button class="secondary" type="button" data-edit="${entry.id}">수정</button>
          <button class="secondary" type="button" data-delete="${entry.id}">삭제</button>
        </div>
      </div>
    </article>`).join("");
  wrap.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => startEdit(button.dataset.edit)));
  wrap.querySelectorAll("[data-delete]").forEach((button) => button.addEventListener("click", () => deleteEntry(button.dataset.delete)));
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
    resetForm();
    await loadEntries();
  } catch (error) {
    show("authView");
    setMessage("authMessage", `접근 권한을 확인하지 못했어요: ${error.message}`, true);
  }
}

async function init() {
  setAge();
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
