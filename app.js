import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, updateProfile, sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, addDoc, collection, query, orderBy,
  onSnapshot, writeBatch, deleteField, getDocs, runTransaction,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, ADMIN_EMAILS, DEFAULT_EVENT } from "./config.js";
import { standings, sitOutCounts, playedCounts, suggestRounds, planRounds } from "./logic.js";

const $app = document.getElementById("app");
const $me = document.getElementById("me");
const $modal = document.getElementById("modal");

if (firebaseConfig.apiKey === "INDSÆT") {
  $app.innerHTML = `<div class="card"><h2>Næsten klar 👋</h2><p>Indsæt din Firebase-config i <b>config.js</b> og deploy igen. Se README.md.</p></div>`;
  throw new Error("Firebase config mangler");
}

const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
const db = getFirestore(fb);

// ---------- State ----------
const S = {
  user: null, nickname: "", name: "", admin: false, authReady: false,
  events: [], ev: null, evId: null, matches: [], tab: null, lastRound: null,
  unsubs: [], afterAuth: null,
};

// ---------- Helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (d) => d ? new Date(d + "T12:00").toLocaleDateString("da-DK", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "";
const today = () => new Date().toISOString().slice(0, 10);
const names = (ids, arr) => ids.map((id, i) => esc(arr?.[i] || S.ev?.participants?.[id]?.nickname || "?")).join(" &amp; ");
const statusLabel = { open: "Åben for tilmelding", running: "I gang", finished: "Afsluttet" };

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}
function closeModal() { $modal.innerHTML = ""; }
function modal(html) {
  $modal.innerHTML = `<div class="modal-bg" data-action="bg"><div class="modal">${html}</div></div>`;
}
function errText(e) {
  const c = e?.code || "";
  return ({
    "auth/email-already-in-use": "Den e-mail har allerede en bruger – log ind i stedet.",
    "auth/invalid-email": "Ugyldig e-mail.",
    "auth/weak-password": "Koden skal være mindst 6 tegn.",
    "auth/invalid-credential": "Forkert e-mail eller kode.",
    "auth/wrong-password": "Forkert kode.",
    "auth/user-not-found": "Ingen bruger med den e-mail.",
    "auth/too-many-requests": "For mange forsøg – vent lidt.",
    "permission-denied": "Det har du ikke adgang til.",
  })[c] || e?.message || "Noget gik galt.";
}
// ---------- Unikke kaldenavne ----------
const me = () => ({ nickname: S.nickname || S.user.email.split("@")[0], ...(S.name ? { name: S.name } : {}), joinedAt: Date.now() });
const cleanName = (v) => String(v || "").trim().replace(/\s+/g, " ").slice(0, 60);
const activeIds = (ev = S.ev) => Object.entries(ev.participants || {}).filter(([, p]) => !p.injured).map(([id]) => id);
const nickKey = (n) => n.trim().toLowerCase().replace(/\s+/g, " ").replace(/\//g, "_");
class NickTaken extends Error { constructor() { super("Kaldenavnet er allerede taget – vælg et andet."); } }
async function nickFree(nick, uid) {
  const snap = await getDoc(doc(db, "nicknames", nickKey(nick)));
  return !snap.exists() || snap.data().uid === uid;
}
async function claimNick(uid, nick, oldNick, name) {
  const ref = doc(db, "nicknames", nickKey(nick));
  const oldRef = oldNick && nickKey(oldNick) !== nickKey(nick) ? doc(db, "nicknames", nickKey(oldNick)) : null;
  await runTransaction(db, async (tx) => {
    const cur = await tx.get(ref);
    const old = oldRef ? await tx.get(oldRef) : null;
    if (cur.exists() && cur.data().uid !== uid) throw new NickTaken();
    if (!cur.exists()) tx.set(ref, { uid, nickname: nick });
    if (old?.exists() && old.data().uid === uid) tx.delete(oldRef);
    tx.set(doc(db, "users", uid), { nickname: nick, ...(name != null ? { name } : {}), updatedAt: Date.now() }, { merge: true });
  });
}

function stopListeners() { S.unsubs.forEach((u) => u()); S.unsubs = []; }

// ---------- Auth ----------
onAuthStateChanged(auth, async (u) => {
  S.user = u;
  S.admin = !!u && ADMIN_EMAILS.map((e) => e.toLowerCase()).includes((u.email || "").toLowerCase());
  if (!u) { S.nickname = ""; S.name = ""; }
  else {
    let nick = u.displayName || "";
    try {
      const snap = await getDoc(doc(db, "users", u.uid));
      if (snap.exists() && snap.data().nickname) nick = snap.data().nickname;
      if (snap.exists() && snap.data().name) S.name = snap.data().name;
    } catch {}
    if (nick) {
      S.nickname = nick;
      getDoc(doc(db, "nicknames", nickKey(nick))).then((n) => { if (!n.exists()) claimNick(u.uid, nick).catch(() => {}); }).catch(() => {});
    }
  }
  renderMe();
  if (!S.started) { S.started = true; route(); } else rerender();
  if (u && !S.name && !S.askedName) { // ældre bruger uden navn → spørg én gang
    S.askedName = true;
    setTimeout(() => {
      if ($modal.innerHTML) return;
      openProfile();
      document.getElementById("profErr").textContent = "Tilføj dit navn, så de andre kan se hvem du er.";
    }, 600);
  }
});

function renderMe() {
  $me.innerHTML = S.user
    ? `<button class="sm ghost" data-action="profile">${S.admin ? "⚙️" : "👤"} ${esc(S.nickname || "Mig")}</button>`
    : `<button class="sm primary" data-action="login">Log ind</button>`;
}

function openAuth(mode = "signup", then = null) {
  if (then) S.afterAuth = then;
  const signup = mode === "signup", reset = mode === "reset";
  modal(`
    <h2>${reset ? "Glemt kode" : signup ? "Opret bruger" : "Log ind"}</h2>
    <p class="muted small">${reset ? "Vi sender et link til din e-mail." : signup ? "Tager 10 sekunder – så er du klar til at tilmelde dig." : "Velkommen tilbage 🎾"}</p>
    ${reset ? "" : `<div class="seg"><button class="${signup ? "on" : ""}" data-action="authmode" data-mode="signup">Ny bruger</button><button class="${!signup ? "on" : ""}" data-action="authmode" data-mode="login">Har bruger</button></div>`}
    <form id="authForm" data-mode="${mode}">
      ${signup ? `<label>Navn</label><input name="name" minlength="2" maxlength="60" required autocomplete="name" placeholder="Fx Bente Hansen">
      <label>Kaldenavn</label><input name="nick" minlength="2" maxlength="24" required autocomplete="nickname" placeholder="Fx Bandeja-Bente">
      <div class="hint" style="margin-top:4px">Kaldenavnet vises på banerne og i stillingen – det skal være unikt.</div>` : ""}
      <label>E-mail</label><input name="email" type="email" required autocomplete="email">
      ${reset ? "" : `<label>Kode</label><input name="pw" type="password" minlength="6" required autocomplete="${signup ? "new-password" : "current-password"}" placeholder="Mindst 6 tegn">`}
      <div class="err" id="authErr"></div>
      <button class="primary big" type="submit">${reset ? "Send link" : signup ? "Opret og fortsæt" : "Log ind"}</button>
    </form>
    ${!signup && !reset ? `<p class="center small"><a href="#" data-action="authmode" data-mode="reset">Glemt kode?</a></p>` : ""}
    <button class="ghost big" style="margin-top:8px" data-action="close">Annullér</button>
  `);
  setTimeout(() => $modal.querySelector("input")?.focus(), 50);
}

async function submitAuth(form) {
  const f = new FormData(form), mode = form.dataset.mode;
  const email = f.get("email").trim(), pw = f.get("pw");
  const $err = document.getElementById("authErr");
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true; $err.textContent = "";
  try {
    if (mode === "reset") {
      await sendPasswordResetEmail(auth, email);
      closeModal(); toast("Tjek din mail 📬"); return;
    }
    if (mode === "signup") {
      const nick = f.get("nick").trim().replace(/\s+/g, " ");
      const name = cleanName(f.get("name"));
      if (name.length < 2) throw new Error("Skriv dit navn.");
      if (nick.length < 2) throw new Error("Kaldenavnet skal være mindst 2 tegn.");
      if (!(await nickFree(nick))) throw new NickTaken();
      const cred = await createUserWithEmailAndPassword(auth, email, pw);
      S.name = name;
      try { await claimNick(cred.user.uid, nick, null, name); }
      catch (e) { closeModal(); openProfile(); document.getElementById("profErr").textContent = "Kaldenavnet blev lige taget – vælg et andet."; return; }
      await updateProfile(cred.user, { displayName: nick });
      S.nickname = nick; renderMe();
    } else {
      const cred = await signInWithEmailAndPassword(auth, email, pw);
      const snap = await getDoc(doc(db, "users", cred.user.uid)).catch(() => null);
      S.nickname = snap?.data()?.nickname || cred.user.displayName || email.split("@")[0];
      S.name = snap?.data()?.name || "";
      renderMe();
    }
    closeModal();
    if (S.afterAuth) { const fn = S.afterAuth; S.afterAuth = null; fn(); }
  } catch (e) { $err.textContent = errText(e); btn.disabled = false; }
}

function openProfile() {
  modal(`
    <h2>Din profil</h2>
    <p class="muted small">${esc(S.user.email)}</p>
    <form id="profileForm">
      <label>Navn</label><input name="name" minlength="2" maxlength="60" required autocomplete="name" value="${esc(S.name)}">
      <label>Kaldenavn</label><input name="nick" minlength="2" maxlength="24" required value="${esc(S.nickname)}">
      <div class="err" id="profErr"></div>
      <button class="primary big" type="submit">Gem</button>
    </form>
    <button class="ghost big" style="margin-top:8px" data-action="logout">Log ud</button>
    <button class="ghost big" style="margin-top:8px" data-action="close">Luk</button>
  `);
}
async function saveProfile(form) {
  const fd = new FormData(form);
  const nick = fd.get("nick").trim().replace(/\s+/g, " ");
  const name = cleanName(fd.get("name"));
  if (name.length < 2) { document.getElementById("profErr").textContent = "Skriv dit navn."; return; }
  if (nick.length < 2) { document.getElementById("profErr").textContent = "Kaldenavnet skal være mindst 2 tegn."; return; }
  try {
    await claimNick(S.user.uid, nick, S.nickname, name);
    await updateProfile(S.user, { displayName: nick });
    S.nickname = nick; S.name = name;
    // Opdatér navn/kaldenavn i alle igangværende turneringer man er tilmeldt
    const evs = S.ev ? [S.ev] : S.events;
    await Promise.all(evs.filter((e) => e.participants?.[S.user.uid] && e.status !== "finished").map((e) =>
      updateDoc(doc(db, "events", e.id), { [`participants.${S.user.uid}.nickname`]: nick, [`participants.${S.user.uid}.name`]: name })));
    renderMe(); closeModal(); toast("Gemt ✓");
    if (S.afterProfile) { const fn = S.afterProfile; S.afterProfile = null; fn(); }
  } catch (e) { document.getElementById("profErr").textContent = errText(e); }
}

// ---------- Routing ----------
window.addEventListener("hashchange", route);
function route() {
  stopListeners(); closeModal();
  const h = location.hash.replace(/^#\/?/, "");
  const [a, b, c, d] = h.split("/");
  S.ev = null; S.evId = null; S.matches = []; S.tab = null; S.lastRound = null;
  if (a === "e" && b) return showEvent(b);
  if (a === "new") return showForm(null, c === "from" ? d : null);
  if (a === "edit" && b) return showForm(b);
  showHome();
}
function rerender() {
  const h = location.hash.replace(/^#\/?/, "");
  if (h.startsWith("e/")) renderEvent();
  else if (h.startsWith("new") || h.startsWith("edit")) { /* formular gentegnes ikke */ }
  else renderHome();
}

// ---------- Forside ----------
function showHome() {
  $app.innerHTML = `<div class="spinner"></div>`;
  S.unsubs.push(onSnapshot(query(collection(db, "events"), orderBy("date", "desc")), (snap) => {
    S.events = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    S.eventsLoaded = true;
    renderHome();
  }, (e) => { $app.innerHTML = `<div class="card">${esc(errText(e))}</div>`; }));
}
function evCard(e) {
  const n = Object.keys(e.participants || {}).length;
  const cap = (e.courts?.length || 0) * 4;
  const mine = S.user && e.participants?.[S.user.uid];
  const d = e.date ? new Date(e.date + "T12:00") : null;
  return `<a class="ev" href="#/e/${e.id}"><div class="card">
    <div class="datebox"><b>${d ? d.getDate() : "?"}</b><span>${d ? d.toLocaleDateString("da-DK", { month: "short" }).replace(".", "") : ""}</span></div>
    <div>
      <span class="badge ${e.status}">${statusLabel[e.status]}</span> ${mine ? `<span class="badge open">✓ Du er med</span>` : ""}
      <h3>${esc(e.title)}</h3>
      <div class="muted small">🕐 ${esc(e.startTime)}–${esc(e.endTime)} · 📍 ${esc(e.location)}</div>
      <div class="muted small">👥 ${n}${cap ? ` / ${cap}` : ""} spillere · ${e.courts?.length || 0} baner</div>
    </div></div></a>`;
}
const TEST_PLAYERS = [
  ["Bandeja-Bente", "Bente Hansen"], ["Lobben", "Lars Bo Nielsen"], ["Viboras", "Karsten Jensen"],
  ["Smash-Mette", "Mette Kjær"], ["Glas-Gustav", "Gustav Holm"], ["Chiquita", "Camilla Riis"],
  ["Por-tres", "Peter Thomsen"], ["Netkongen", "Niels Krogh"], ["Volley-Vibe", "Vibeke Lund"],
  ["Kontra-Kim", "Kim Andersen"], ["Bajada-Bo", "Bo Sørensen"], ["Topspin-Tina", "Tina Møller"],
  ["Rebound-Rasmus", "Rasmus Dahl"],
];
async function fillTest() {
  const parts = S.ev.participants || {};
  const need = 13 - Object.keys(parts).length;
  if (need <= 0) return;
  const used = new Set(Object.values(parts).map((p) => nickKey(p.nickname)));
  const upd = {};
  let k = 0;
  for (const [i, [nick, name]] of TEST_PLAYERS.entries()) {
    if (k >= need) break;
    const nn = `${nick} (test)`.slice(0, 24);
    if (used.has(nickKey(nn)) || parts["test_" + i]) continue;
    upd[`participants.test_${i}`] = { nickname: nn, name, guest: true, test: true, joinedAt: Date.now() + i + 1 };
    k++;
  }
  try { await updateDoc(doc(db, "events", S.evId), upd); toast(`${k} testspillere tilføjet 🧪`); }
  catch (e) { alert(errText(e)); }
}
async function clearTest() {
  const ids = Object.entries(S.ev.participants || {}).filter(([, p]) => p.test).map(([id]) => id);
  if (!confirm(`Fjern ${ids.length} testspillere? (Kampe der allerede er spillet bevares)`)) return;
  try { await updateDoc(doc(db, "events", S.evId), Object.fromEntries(ids.map((id) => [`participants.${id}`, deleteField()]))); }
  catch (e) { alert(errText(e)); }
}
async function openUserPicker() {
  modal(`<h2>Tilmeld brugere</h2><p class="muted small">Henter registrerede brugere…</p>`);
  try {
    const nickSnap = await getDocs(collection(db, "nicknames"));
    const uids = [...new Set(nickSnap.docs.map((d) => d.data().uid))];
    const users = (await Promise.all(uids.map(async (uid) => {
      const u = await getDoc(doc(db, "users", uid)).catch(() => null);
      const fallback = nickSnap.docs.filter((d) => d.data().uid === uid).map((d) => d.data().nickname).at(-1);
      return { uid, nickname: u?.data()?.nickname || fallback, name: u?.data()?.name || "" };
    }))).filter((u) => u.nickname).sort((a, b) => a.nickname.localeCompare(b.nickname, "da"));
    const parts = S.ev.participants || {};
    const avail = users.filter((u) => !parts[u.uid]);
    S.pickUsers = avail;
    modal(`
      <h2>Tilmeld brugere</h2>
      <p class="muted small">${avail.length} registrerede brugere er ikke tilmeldt. Fjern flueben ved dem, der ikke skal med.</p>
      ${avail.length ? `<div class="card plist" style="margin:10px 0">${avail.map((u) => `
        <label class="prow pick"><input type="checkbox" value="${esc(u.uid)}" ${u.uid === S.user.uid ? "" : "checked"}>
          <div class="pn"><b>${esc(u.nickname)}</b>${u.uid === S.user.uid ? ` <span class="you">dig</span>` : ""}<small>${esc(u.name)}</small></div></label>`).join("")}</div>` : `<div class="empty">Alle er allerede tilmeldt.</div>`}
      <div class="mfoot">
        ${avail.length ? `<button class="primary big" data-action="addPicked">Tilmeld valgte</button>` : ""}
        <button class="ghost big" data-action="close">Luk</button>
      </div>`);
  } catch (e) { modal(`<h2>Fejl</h2><p>${esc(errText(e))}</p><button class="ghost big" data-action="close">Luk</button>`); }
}
async function addPicked() {
  const ids = [...$modal.querySelectorAll(".pick input:checked")].map((i) => i.value);
  if (!ids.length) return closeModal();
  const upd = {};
  ids.forEach((uid, i) => {
    const u = S.pickUsers.find((x) => x.uid === uid);
    upd[`participants.${uid}`] = { nickname: u.nickname, ...(u.name ? { name: u.name } : {}), joinedAt: Date.now() + i };
  });
  try { await updateDoc(doc(db, "events", S.evId), upd); closeModal(); S.tab = "players"; toast(`${ids.length} tilmeldt ✓`); renderEvent(); }
  catch (e) { alert(errText(e)); }
}
async function resetEvent() {
  const testIds = Object.entries(S.ev.participants || {}).filter(([, p]) => p.test).map(([id]) => id);
  const nM = S.matches.length;
  if (!confirm(`Nulstil turneringen?\n\n• ${nM} kampe/runder slettes\n• ${testIds.length} testspillere fjernes\n• Rigtige tilmeldte bliver stående\n\nTurneringen bliver åben for tilmelding igen. Det kan ikke fortrydes.`)) return;
  try {
    const batch = writeBatch(db);
    S.matches.forEach((m) => batch.delete(doc(db, "events", S.evId, "matches", m.id)));
    batch.update(doc(db, "events", S.evId), {
      status: "open", currentRound: 0, sitOuts: {}, planSig: deleteField(),
      ...Object.fromEntries(testIds.map((id) => [`participants.${id}`, deleteField()])),
    });
    await batch.commit();
    S.tab = "players"; toast("Turneringen er nulstillet ✓");
  } catch (e) { alert(errText(e)); }
}
async function createTest() {
  if (!confirm("Opret en testturnering med 13 testspillere? (Du er admin uden at være tilmeldt)")) return;
  const now = new Date();
  const participants = {};
  TEST_PLAYERS.forEach(([nick, name], i) => {
    participants["test_" + i] = { nickname: `${nick} (test)`.slice(0, 24), name, guest: true, test: true, joinedAt: Date.now() + i + 1 };
  });
  try {
    const ref = await addDoc(collection(db, "events"), {
      title: "🧪 Testturnering", location: DEFAULT_EVENT.location,
      date: now.toISOString().slice(0, 10), startTime: now.toTimeString().slice(0, 5),
      endTime: new Date(now.getTime() + 2 * 3600e3).toTimeString().slice(0, 5),
      courts: DEFAULT_EVENT.courts, points: DEFAULT_EVENT.points,
      info: "Testdata – testspillernes score indtaster du selv som admin. Slet turneringen når du er færdig.",
      status: "open", currentRound: 0, sitOuts: {}, participants, test: true,
      createdAt: Date.now(), createdBy: S.user.uid,
    });
    location.hash = `#/e/${ref.id}`;
    toast("Testturnering klar – tryk Start turnering 🎾");
  } catch (e) { alert(errText(e)); }
}

function renderHome() {
  const upcoming = S.events.filter((e) => e.status !== "finished" && (e.status === "running" || e.date >= today())).reverse();
  const past = S.events.filter((e) => !upcoming.includes(e));
  $app.innerHTML = `
    ${S.admin ? `<button class="primary big" data-action="go" data-href="#/new">＋ Ny turnering</button>
      <button class="ghost big" style="margin-top:8px" data-action="createTest">🧪 Lav testturnering (13 spillere)</button>` : ""}
    <h2 class="sectionh">Kommende</h2>
    ${upcoming.length ? `<div class="list">${upcoming.map(evCard).join("")}</div>` : `<div class="empty">Ingen kommende turneringer endnu.</div>`}
    ${past.length ? `<h2 class="sectionh">Tidligere</h2><div class="list">${past.map(evCard).join("")}</div>` : ""}
  `;
}

// ---------- Opret / redigér ----------
async function showForm(id, fromId) {
  if (!S.admin) { $app.innerHTML = `<div class="card">Kun admin kan oprette turneringer.</div>`; return; }
  let ev = { ...DEFAULT_EVENT }, from = null;
  const last = S.events.find((e) => e.title);
  if (last && !id) ev = { ...ev, title: last.title, location: last.location, startTime: last.startTime, endTime: last.endTime, courts: last.courts, points: last.points, info: last.info ?? ev.info };
  if (id || fromId) {
    const snap = await getDoc(doc(db, "events", id || fromId));
    if (!snap.exists()) { $app.innerHTML = `<div class="card">Findes ikke.</div>`; return; }
    ev = { ...ev, ...snap.data() };
    if (fromId) { from = snap.data(); ev.date = today() > ev.date ? today() : ev.date; }
  }
  const pts = [16, 21, 24, 32];
  $app.innerHTML = `
    <div class="card">
      <h2 style="margin-top:0">${id ? "Redigér turnering" : fromId ? "Ny turnering – samme spillere" : "Ny turnering"}</h2>
      <form id="evForm" data-id="${id || ""}" data-from="${fromId || ""}">
        <label>Titel</label><input name="title" required value="${esc(ev.title)}">
        <label>Mødested</label><input name="location" required value="${esc(ev.location)}">
        <div class="row">
          <div><label>Dato</label><input name="date" type="date" required value="${esc(ev.date)}"></div>
        </div>
        <div class="row">
          <div><label>Start</label><input name="startTime" type="time" required value="${esc(ev.startTime)}"></div>
          <div><label>Slut</label><input name="endTime" type="time" required value="${esc(ev.endTime)}"></div>
        </div>
        <label>Baner (én pr. linje)</label>
        <textarea name="courts" required>${esc((ev.courts || []).join("\n"))}</textarea>
        <label>Point pr. kamp</label>
        <select name="points">${pts.map((p) => `<option value="${p}" ${+ev.points === p ? "selected" : ""}>${p} point${p === 24 ? " (anbefalet)" : ""}</option>`).join("")}</select>
        <div class="hint">💡 <b>24 point</b> er standard: hver spiller server 6 gange, en kamp tager ca. 12–15 min, og I når 7–8 runder på 2 timer.
          Vælg <b>16–21</b> hvis tiden er knap eller I vil have flere runder, og <b>32</b> hvis I vil have længere kampe og har god tid.</div>
        <label>Antal runder</label>
        <input name="rounds" type="number" min="1" max="40" inputmode="numeric" value="${ev.rounds || ""}" placeholder="Automatisk ud fra tid og point">
        <div class="hint">Tomt = automatisk (fx 8 runder på 2 timer med 24 point). Kan også ændres med − / ＋ undervejs.</div>
        <label>Info til deltagerne (valgfri)</label>
        <textarea name="info" placeholder="Fx: Bord på Giraffen efterfølgende">${esc(ev.info || "")}</textarea>
        ${id ? "" : `<label style="display:flex;gap:10px;align-items:center;color:var(--text)"><input type="checkbox" name="meToo" ${from?.participants?.[S.user.uid] ? "checked" : ""} style="width:22px;height:22px;accent-color:var(--ball)"> Jeg spiller selv med</label>`}
        ${from ? `<p class="hint">${Object.values(from.participants || {}).filter((p) => !p.injured).length} spillere fra "${esc(from.title)}" bliver tilmeldt automatisk${Object.values(from.participants || {}).some((p) => p.injured) ? " (skadede er udeladt)" : ""}.</p>` : ""}
        <div class="err" id="evErr"></div>
        <button class="primary big" type="submit">${id ? "Gem ændringer" : "Opret turnering"}</button>
      </form>
      <button class="ghost big" style="margin-top:8px" data-action="back">Annullér</button>
    </div>`;
  if (from) S.formFrom = from; else S.formFrom = null;
}
async function saveEvent(form) {
  const f = new FormData(form);
  const data = {
    title: f.get("title").trim(), location: f.get("location").trim(), date: f.get("date"),
    startTime: f.get("startTime"), endTime: f.get("endTime"),
    courts: f.get("courts").split("\n").map((s) => s.trim()).filter(Boolean),
    points: +f.get("points"), info: f.get("info").trim(), rounds: +f.get("rounds") || null,
  };
  const $err = document.getElementById("evErr");
  if (!data.courts.length) { $err.textContent = "Angiv mindst én bane."; return; }
  try {
    if (form.dataset.id) {
      await updateDoc(doc(db, "events", form.dataset.id), data);
      location.hash = `#/e/${form.dataset.id}`;
    } else {
      const participants = form.dataset.from && S.formFrom
        ? Object.fromEntries(Object.entries(S.formFrom.participants || {}).filter(([, p]) => !p.injured && !(f.get("noTest") && p.test)))
        : {};
      if (f.get("meToo")) participants[S.user.uid] = me();
      else delete participants[S.user.uid];
      const ref = await addDoc(collection(db, "events"), {
        ...data, status: "open", currentRound: 0, sitOuts: {}, participants,
        createdAt: Date.now(), createdBy: S.user.uid,
      });
      location.hash = `#/e/${ref.id}`;
      toast("Turnering oprettet – del linket 🎾");
    }
  } catch (e) { $err.textContent = errText(e); }
}

// ---------- Event ----------
function showEvent(id) {
  S.evId = id;
  $app.innerHTML = `<div class="spinner"></div>`;
  S.unsubs.push(onSnapshot(doc(db, "events", id), (snap) => {
    if (!snap.exists()) { $app.innerHTML = `<div class="card">Turneringen findes ikke (længere).</div>`; return; }
    const prev = S.ev;
    S.ev = { id, ...snap.data() };
    if (!S.tab) S.tab = S.ev.status === "open" ? "players" : S.ev.status === "running" ? "courts" : "standings";
    if (prev && prev.status !== S.ev.status) S.tab = S.ev.status === "running" ? "courts" : S.ev.status === "finished" ? "standings" : S.tab;
    notifyNewRound();
    renderEvent();
  }));
  S.unsubs.push(onSnapshot(collection(db, "events", id, "matches"), (snap) => {
    S.matches = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.round - b.round || a.court - b.court);
    notifyNewRound();
    renderEvent();
  }));
}

function notifyNewRound() {
  if (!S.ev) return;
  const r = S.ev.currentRound || 0;
  if (S.lastRound === null) { S.lastRound = r; return; }
  if (r <= S.lastRound) { S.lastRound = r; return; }
  const cur = S.matches.filter((m) => m.round === r);
  if (!cur.length) return; // vent til kampene er hentet
  S.lastRound = r;
  S.tab = "courts";
  if (!S.user) return;
  const m = cur.find((m) => [...m.teamA, ...m.teamB].includes(S.user.uid));
  if (m) {
    const team = m.teamA.includes(S.user.uid) ? m.teamA : m.teamB;
    const names = m.teamA.includes(S.user.uid) ? m.teamANames : m.teamBNames;
    const mate = names?.[team.indexOf(team.find((x) => x !== S.user.uid))] || "?";
    toast(`Runde ${r}: ${m.courtName} med ${mate}`);
    navigator.vibrate?.(200);
  } else if ((S.ev.sitOuts?.[r] || []).includes(S.user.uid)) toast(`Runde ${r}: du sidder over 🍺`);
}

function renderEvent() {
  const ev = S.ev; if (!ev) return;
  const uid = S.user?.uid;
  const parts = Object.entries(ev.participants || {}).sort((a, b) => (a[1].joinedAt || 0) - (b[1].joinedAt || 0));
  const joined = uid && ev.participants?.[uid];
  const cap = (ev.courts?.length || 0) * 4;
  const canJoin = ev.status !== "finished";

  let joinBox = "";
  if (canJoin) {
    if (!S.user) joinBox = `<button class="primary big" data-action="join">Opret bruger & tilmeld mig</button>`;
    else if (!joined) joinBox = `<button class="${S.admin ? "ghost" : "primary"} big" data-action="join">Tilmeld mig${ev.status === "running" ? " (spiller fra næste runde)" : ""}</button>`;
    else joinBox = `<div class="row"><div class="chip me" style="justify-content:center;padding:12px">✓ Du er tilmeldt</div><button class="ghost" style="flex:0 0 auto" data-action="leave">Afmeld</button></div>`;
  }

  const tabs = [
    ["courts", "Baner"], ["standings", "Stilling"], ["rounds", "Runder"], ["players", `Spillere (${activeIds(ev).length})`],
  ];

  $app.innerHTML = `
    <div class="card hero">
      <span class="badge ${ev.status}">${statusLabel[ev.status]}</span>
      <h1>${esc(ev.title)}</h1>
      <div class="meta">
        <div>📍 <b>${esc(ev.location)}</b></div>
        <div>📅 <b>${fmtDate(ev.date)}</b></div>
        <div>🕐 <b>${esc(ev.startTime)}–${esc(ev.endTime)}</b></div>
        ${ev.info ? `<div>ℹ️ <span>${esc(ev.info).replace(/\n/g, "<br>")}</span></div>` : ""}
      </div>
      <div class="facts">
        <span class="fact"><b>${parts.length}</b>/ ${cap} spillere</span>
        <span class="fact"><b>${ev.courts.length}</b>baner</span>
        <span class="fact"><b>${ev.points}</b>point</span>
        <span class="fact">${ev.currentRound ? `Runde <b>${ev.currentRound}</b>/ ${totalRounds(ev)}` : `<b>${totalRounds(ev)}</b>runder`}</span>
      </div>
      ${S.admin ? adminStart() : ""}
      <div style="margin-top:${S.admin ? 10 : 18}px">${joinBox}</div>
      <button class="ghost big" style="margin-top:8px" data-action="share">🔗 Del link</button>
    </div>
    ${S.admin ? adminPanel() : ""}
    ${tabs.length > 1 ? `<div class="tabs">${tabs.map(([k, l]) => `<button class="${S.tab === k ? "on" : ""}" data-action="tab" data-tab="${k}">${l}</button>`).join("")}</div>` : ""}
    <div id="tab">${renderTab(S.tab, parts)}</div>
  `;
}

function adminStart() {
  const ev = S.ev, r = ev.currentRound || 0;
  if (ev.status === "finished") return "";
  const cur = S.matches.filter((m) => m.round === r);
  const missing = cur.filter((m) => m.scoreA == null).length;
  const n = activeIds(ev).length;
  const total = totalRounds(ev);
  const startLabel = r === 0 ? "▶️ Start turnering" : r >= total ? "➕ Ekstra runde" : `▶️ Næste runde (${r + 1} af ${total})`;
  return `<div class="adminstart">
    <button class="primary big" data-action="nextRound" ${n < 4 ? "disabled" : ""}>${startLabel}</button>
      <p class="hint">${n < 4 ? `Der er ${n} tilmeldt – der skal mindst 4 til. Tryk "🧪 Fyld op til 13" for at teste.` : r && missing ? `${missing} kamp(e) i runde ${r} mangler score.` : `Makkere og baner trækkes helt tilfældigt. ${n > ev.courts.length * 4 || n % 4 ? `${n - Math.min(ev.courts.length, Math.floor(n / 4)) * 4} sidder over på skift.` : ""}`}</p>
  </div>`;
}

function adminPanel() {
  const ev = S.ev, r = ev.currentRound || 0;
  const cur = S.matches.filter((m) => m.round === r);
  const missing = cur.filter((m) => m.scoreA == null).length;
  const n = activeIds(ev).length;
  const startLabel = r === 0 ? "▶️ Start turnering" : `▶️ Næste runde (${r + 1})`;
  return `<details class="card admin" ${S.adminClosed ? "" : "open"}>
    <summary><h3>⚙️ Admin</h3><span class="muted small">${S.adminClosed ? "vis" : "skjul"}</span></summary>
    ${ev.status !== "finished" ? `
      <label style="margin-top:0">Antal runder</label>
      <div class="stepper"><button class="sm" data-action="roundsMinus" ${totalRounds(ev) <= Math.max(1, ev.currentRound || 0) ? "disabled" : ""}>−</button>
        <b>${totalRounds(ev)}</b><span class="muted small">${ev.rounds ? "" : "forslag ud fra tid og point · "}${ev.currentRound ? `${Math.max(0, totalRounds(ev) - ev.currentRound)} tilbage` : `ca. ${suggestRounds(ev.startTime, ev.endTime, ev.points)} passer til ${ev.startTime}–${ev.endTime}`}</span>
        <button class="sm" data-action="roundsPlus">＋</button></div>
      <label>Baner · ${ev.courts.length} stk = plads til ${ev.courts.length * 4}</label>
      <div class="chips" style="margin-bottom:14px">${ev.courts.map((c, i) => `<span class="chip">🎾 ${esc(c)} <button data-action="removeCourt" data-i="${i}" title="Fjern bane">✕</button></span>`).join("")}
        <button class="sm ghost" data-action="addCourt">＋ Bane</button></div>
      <div class="btns" style="margin-top:10px">
        <button class="sm" data-action="openUserPicker">👥 Tilmeld brugere</button>
        <button class="sm" data-action="addGuest">＋ Tilføj gæst</button>
        ${n < 13 ? `<button class="sm" data-action="fillTest">🧪 Fyld op til 13</button>` : ""}
        ${Object.values(ev.participants || {}).some((p) => p.test) ? `<button class="sm" data-action="clearTest">🧹 Fjern testspillere</button>` : ""}
        ${r || Object.values(ev.participants || {}).some((p) => p.test) ? `<button class="sm danger" data-action="resetEvent">♻️ Nulstil test</button>` : ""}
        ${r ? `<button class="sm" data-action="redoRound">🔀 Træk runde ${r} om</button>` : `<button class="sm" data-action="go" data-href="#/edit/${ev.id}">✏️ Redigér</button>`}
        ${r && r < totalRounds(ev) ? `<button class="sm" data-action="replanUpcoming">🔀 Træk kommende om</button>` : ""}
        ${r ? `<button class="sm" data-action="finish">🏁 Afslut turnering</button>` : ""}
        ${r ? `<button class="sm" data-action="go" data-href="#/edit/${ev.id}">✏️ Redigér</button>` : ""}
        <button class="sm" data-action="go" data-href="#/new/from/${ev.id}">♻️ Ny m. samme spillere</button>
        <button class="sm danger" data-action="deleteEvent">🗑 Slet</button>
      </div>` : `
      <div class="btns">
        <button class="sm primary" data-action="go" data-href="#/new/from/${ev.id}">♻️ Ny turnering m. samme spillere</button>
        <button class="sm" data-action="go" data-href="#/new">＋ Ny turnering</button>
        <button class="sm" data-action="reopen">↩️ Genåbn</button>
        <button class="sm danger" data-action="deleteEvent">🗑 Slet</button>
      </div>`}
  </details>`;
}

function canScore() { return S.user && (S.admin || S.ev.participants?.[S.user.uid]); }

function matchCard(m, compact = false) {
  const uid = S.user?.uid;
  const mine = uid && [...m.teamA, ...m.teamB].includes(uid);
  const has = m.scoreA != null;
  const future = m.round > (S.ev.currentRound || 0);
  const btn = future || (S.ev.status === "finished" && !S.admin) ? "" :
    canScore() ? `<div class="row"><button class="${has ? "ghost" : "primary"} big" data-action="score" data-id="${m.id}">${has ? "Ret score" : "Indtast score"}</button>${has && S.admin ? `<button class="danger big" style="flex:0 0 auto;width:auto" data-action="clearScoreId" data-id="${m.id}">↺ Nulstil</button>` : ""}</div>`
    : !S.user ? `<button class="ghost big" data-action="login">Log ind for at indtaste score</button>` : "";
  const pl = (ids, arr) => ids.map((id, i) => `<span class="pl">${id === uid ? "⭐ " : ""}${esc(arr?.[i] || S.ev?.participants?.[id]?.nickname || "?")}</span>`).join("");
  const winA = has && m.scoreA > m.scoreB, winB = has && m.scoreB > m.scoreA;
  return `<div class="card court ${mine ? "mine" : ""} ${future ? "mini" : ""}">
    <div class="cn"><span>${esc(m.courtName)}</span>${mine ? `<span class="tag">Du spiller her</span>` : ""}</div>
    <div class="pitch">
      <div class="half a ${winA ? "win" : ""}">${pl(m.teamA, m.teamANames)}</div>
      <div class="net">${has ? `<span class="sb"><span class="sa">${m.scoreA}</span> – <span class="sbb">${m.scoreB}</span></span>` : `<span class="sb pending">Spil til ${m.points}</span>`}</div>
      <div class="half b ${winB ? "win" : ""}">${pl(m.teamB, m.teamBNames)}</div>
    </div>
    ${compact || !btn ? "" : `<div class="act">${btn}</div>`}
  </div>`;
}

function sitOutLine(r) {
  const ids = S.ev.sitOuts?.[r] || [];
  if (!ids.length) return "";
  return `<div class="sit">🪑 Sidder over: ${ids.map((id) => `<b>${esc(S.ev.participants?.[id]?.nickname || "?")}</b>`).join(", ")}</div>`;
}

function renderTab(tab, parts) {
  const ev = S.ev, uid = S.user?.uid, r = ev.currentRound || 0;
  if (tab === "players") {
    if (!parts.length) return `<div class="empty">Ingen tilmeldte endnu – vær den første!</div>`;
    const cap = ev.courts.length * 4;
    const sorted = [...parts.filter(([, p]) => !p.injured), ...parts.filter(([, p]) => p.injured)];
    return `<div class="card plist">${sorted.map(([id, p], i) => `<div class="prow ${id === uid ? "me" : ""} ${cap && i >= cap && !p.injured ? "extra" : ""} ${p.injured ? "injured" : ""}">
        <div class="av">${p.injured ? "🤕" : esc((p.nickname || "?").trim().charAt(0).toUpperCase())}</div>
        <div class="pn"><b>${esc(p.nickname)}</b>${id === uid ? ` <span class="you">dig</span>` : ""}${p.injured ? ` <span class="inj">udgået</span>` : ""}<small>${esc(p.name || "")}${p.guest && !p.test ? (p.name ? " · gæst" : "Gæst") : ""}</small></div>
        ${S.admin && ev.status !== "finished" ? `<div class="pact">
          ${p.injured ? `<button class="sm ghost" data-action="healPlayer" data-id="${id}">↩︎ Tilbage</button>` : `<button class="sm ghost" data-action="injurePlayer" data-id="${id}" title="Skadet – tag ud">🤕 Skadet</button>`}
          <button class="rm" data-action="removePlayer" data-id="${id}" title="Fjern helt">✕</button></div>` : `<div class="pi">${p.injured ? "" : `#${i + 1}`}</div>`}
      </div>`).join("")}
      ${parts.length > ev.courts.length * 4 ? `<p class="hint">Der er flere spillere end pladser på banerne – nogle sidder over på skift.</p>` : ""}</div>`;
  }
  if (tab === "courts") {
    if (!r) return `<div class="round-h"><h2>Baner</h2><span class="muted small">Holdene trækkes ved start</span></div>
      ${ev.courts.length ? ev.courts.map((c) => `<div class="card court"><div class="cn"><span>${esc(c)}</span></div>
        <div class="pitch"><div class="half a"><span class="pl">?</span><span class="pl">?</span></div>
        <div class="net"><span class="sb pending">Venter på start</span></div>
        <div class="half b"><span class="pl">?</span><span class="pl">?</span></div></div></div>`).join("") : `<div class="empty">Ingen baner endnu.</div>`}`;
    const cur = S.matches.filter((m) => m.round === r);
    const done = cur.filter((m) => m.scoreA != null).length;
    return `<div class="round-h"><h2>Runde <em>${r}</em></h2><span class="muted small">${done}/${cur.length} kampe færdige</span></div>
      <div class="progress"><i style="width:${cur.length ? (done / cur.length) * 100 : 0}%"></i></div>
      ${cur.map((m) => matchCard(m)).join("")}${sitOutLine(r)}
      ${ev.status === "running" && cur.length && done === cur.length ? (S.admin
        ? `<p class="center muted">✅ Alle kampe i runde ${r} er færdige</p><button class="primary big" data-action="nextRound">${r >= totalRounds() ? "➕ Ekstra runde" : `▶️ Næste runde (${r + 1} af ${totalRounds()})`}</button>`
        : `<p class="center muted">✅ Alle kampe er færdige – venter på næste runde…</p>`) : ""}
      ${S.matches.some((m) => m.round > r) ? `<button class="ghost big" style="margin-top:12px" data-action="showUpcoming">👀 Se kommende runder (${new Set(S.matches.filter((m) => m.round > r).map((m) => m.round)).size})</button>` : ""}`;
  }
  if (tab === "standings") {
    const st = standings(ev.participants, S.matches, ev.sitOuts);
    if (!S.matches.some((m) => m.scoreA != null)) return `<div class="empty">Ingen resultater endnu.</div>`;
    const medal = ["🥇", "🥈", "🥉"];
    const podium = ev.status === "finished" && st.length >= 3 ? `<div class="podium">
      <div class="p2"><span class="m">🥈</span><b>${esc(st[1].name)}</b><span>${st[1].points}</span></div>
      <div class="p1"><span class="m">🏆</span><b>${esc(st[0].name)}</b><span>${st[0].points}</span></div>
      <div class="p3"><span class="m">🥉</span><b>${esc(st[2].name)}</b><span>${st[2].points}</span></div></div>` : "";
    return `${podium}<div class="card board">${st.map((s, i) => `<div class="srow ${s.id === uid ? "me" : ""}">
        <div class="rk">${i < 3 ? medal[i] : i + 1}</div>
        <div class="nm">${esc(s.name)}${ev.participants?.[s.id]?.injured ? " 🤕" : ""}<small>${s.played} ${s.played === 1 ? "kamp" : "kampe"} · ${s.wins} ${s.wins === 1 ? "sejr" : "sejre"} · ${s.diff > 0 ? "+" : ""}${s.diff}${s.bonus ? ` · +${s.bonus} for ${s.sat}× over` : ""}</small></div>
        <div class="pt">${s.points}<small>p</small></div></div>`).join("")}
    </div><p class="hint center">Point = egne point i alle kampe. Sidder man over, får man sit eget gennemsnit pr. kamp for den runde.</p>`;
  }
  if (tab === "rounds") {
    const total = totalRounds(ev);
    if (!r) return `<div class="empty">${total} runder er planlagt. Holdene for alle runder trækkes, når turneringen startes.</div>`;
    const maxR = Math.max(r, ...S.matches.map((m) => m.round));
    const block = (i, label) => `<div class="round-h"><h2>Runde <em>${i}</em></h2><span class="muted small">${label}</span></div>
      ${S.matches.filter((m) => m.round === i).map((m) => matchCard(m, i !== r || ev.status === "finished" ? !S.admin : false)).join("")}${sitOutLine(i)}`;
    let html = `<p class="hint center" style="margin-top:14px">Runde ${r} af ${total}</p>`;
    html += block(r, "nu");
    if (maxR > r) {
      html += `<h2 class="sectionh" id="upcoming">Kommende runder</h2><p class="hint" style="margin:-4px 4px 0">Planlagt på forhånd – trækkes automatisk om, hvis spillere eller baner ændres.</p>`;
      for (let i = r + 1; i <= maxR; i++) html += block(i, "kommende");
    }
    if (r > 1) {
      html += `<h2 class="sectionh">Spillede runder</h2>`;
      for (let i = r - 1; i >= 1; i--) html += block(i, "spillet");
    }
    return html;
  }
  return "";
}

// ---------- Tilmelding ----------
async function join() {
  if (!S.user) return openAuth("signup", join);
  if (!S.ev || S.ev.participants?.[S.user.uid]) return;
  if (!S.name) { // ældre bruger uden navn → udfyld profil først
    S.afterProfile = join; openProfile();
    document.getElementById("profErr").textContent = "Udfyld dit navn, så de andre kan se hvem du er.";
    return;
  }
  try {
    await updateDoc(doc(db, "events", S.evId), { [`participants.${S.user.uid}`]: me() });
    toast("Du er tilmeldt 🎾");
  } catch (e) { alert(errText(e)); }
}
async function leave() {
  if (!confirm("Vil du afmelde dig?")) return;
  try { await updateDoc(doc(db, "events", S.evId), { [`participants.${S.user.uid}`]: deleteField() }); }
  catch (e) { alert(errText(e)); }
}

// ---------- Score ----------
function openScore(id) {
  const m = S.matches.find((x) => x.id === id); if (!m) return;
  S.scoreState = { m, side: "A", val: m.scoreA };
  drawScore();
}
function drawScore() {
  const { m, side, val } = S.scoreState;
  const P = m.points;
  const a = val == null ? null : side === "A" ? val : P - val;
  const b = a == null ? null : P - a;
  const sel = side === "A" ? a : b;
  modal(`
    <h2>${esc(m.courtName)}</h2>
    <p class="muted small">Tast det ene holds point – det andet hold får automatisk resten af ${P}.</p>
    <div class="seg">
      <button class="${side === "A" ? "on" : ""}" data-action="scoreSide" data-side="A" style="color:var(--a)">${names(m.teamA, m.teamANames)}</button>
      <button class="${side === "B" ? "on" : ""}" data-action="scoreSide" data-side="B" style="color:var(--b)">${names(m.teamB, m.teamBNames)}</button>
    </div>
    <div class="grid">${Array.from({ length: P + 1 }, (_, i) => `<button class="${sel === i ? "on" : ""}" data-action="scoreVal" data-v="${i}">${i}</button>`).join("")}</div>
    <div class="preview vs">
      <div class="team a">${names(m.teamA, m.teamANames)}</div>
      <div class="score">${a == null ? "–" : `${a}–${b}`}</div>
      <div class="team b">${names(m.teamB, m.teamBNames)}</div>
    </div>
    <div class="mfoot">
      <button class="primary big" data-action="saveScore" ${a == null ? "disabled" : ""}>Gem resultat</button>
      ${S.admin && m.scoreA != null ? `<button class="danger big" data-action="clearScore">Nulstil score</button>` : ""}
      <button class="ghost big" data-action="close">Annullér</button>
    </div>
  `);
}
async function saveScore(clear = false) {
  const { m, side, val } = S.scoreState;
  const a = clear ? null : side === "A" ? val : m.points - val;
  try {
    await updateDoc(doc(db, "events", S.evId, "matches", m.id), {
      scoreA: a, scoreB: clear ? null : m.points - a, updatedBy: S.user.uid, updatedAt: Date.now(),
    });
    closeModal(); toast(clear ? "Score nulstillet" : "Resultat gemt ✓");
  } catch (e) { alert(errText(e)); }
}

// ---------- Admin ----------
const totalRounds = (ev = S.ev) => ev.rounds || Math.max(ev.currentRound || 0, suggestRounds(ev.startTime, ev.endTime, ev.points));
const planSig = (ev = S.ev) => [activeIds(ev).sort().join(","), (ev.courts || []).join("|"), ev.points].join("#");
const matchId = (r, c) => `r${String(r).padStart(2, "0")}c${c}`;

/** Planlæg runde from..to forfra (sletter evt. eksisterende kampe i de runder). */
async function replan(from, to, current) {
  const ev = S.ev;
  const players = activeIds(ev);
  if (!ev.courts?.length) throw new Error("Tilføj mindst én bane først.");
  if (players.length < 4) throw new Error("Der skal mindst 4 spillere til.");
  const before = S.matches.filter((m) => m.round < from);
  const plan = planRounds(players, ev.courts, from, to, before, ev.sitOuts);
  const batch = writeBatch(db);
  S.matches.filter((m) => m.round >= from).forEach((m) => batch.delete(doc(db, "events", S.evId, "matches", m.id)));
  const sitOuts = Object.fromEntries(Object.entries(ev.sitOuts || {}).filter(([k]) => +k < from));
  plan.forEach(({ round, matches, sitOut }) => {
    sitOuts[round] = sitOut;
    matches.forEach((m) => batch.set(doc(db, "events", S.evId, "matches", matchId(round, m.court)), {
      round, court: m.court, courtName: m.courtName, points: ev.points,
      teamA: m.teamA, teamB: m.teamB,
      teamANames: m.teamA.map((id) => ev.participants[id].nickname),
      teamBNames: m.teamB.map((id) => ev.participants[id].nickname),
      scoreA: null, scoreB: null, createdAt: Date.now(),
    }));
  });
  batch.update(doc(db, "events", S.evId), {
    currentRound: current ?? ev.currentRound, status: "running", sitOuts, rounds: to, planSig: planSig(ev),
  });
  await batch.commit();
}

async function nextRound() {
  const r = S.ev.currentRound || 0;
  const missing = S.matches.filter((m) => m.round === r && m.scoreA == null).length;
  if (r && missing && !confirm(`${missing} kamp(e) i runde ${r} mangler score. Start runde ${r + 1} alligevel?`)) return;
  let total = totalRounds();
  if (r >= total) {
    if (!confirm(`Alle ${total} runder er spillet. Vil du lave en ekstra runde?`)) return;
    total = r + 1;
  }
  try {
    const next = r + 1;
    const planned = S.matches.some((m) => m.round === next);
    if (!planned || S.ev.planSig !== planSig()) await replan(next, total, next); // nye spillere/baner → planlæg resten om
    else await updateDoc(doc(db, "events", S.evId), { currentRound: next, status: "running" });
    S.tab = "courts"; renderEvent();
    setTimeout(() => document.querySelector(".tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  } catch (e) { alert(errText(e)); }
}
async function redoRound() {
  const r = S.ev.currentRound;
  const scored = S.matches.some((m) => m.round === r && m.scoreA != null);
  if (!confirm(scored ? `Runde ${r} har allerede resultater, som slettes. Træk om?` : `Træk runde ${r} om med nye tilfældige hold?`)) return;
  try { await replan(r, totalRounds(), r); toast(`Runde ${r} og de kommende er trukket om 🔀`); } catch (e) { alert(errText(e)); }
}
async function replanUpcoming() {
  const r = S.ev.currentRound || 0, total = totalRounds();
  if (r >= total) return alert("Der er ingen kommende runder.");
  if (!confirm(`Træk runde ${r + 1}–${total} om med de nuværende spillere og baner?`)) return;
  try { await replan(r + 1, total, r); toast("Kommende runder er trukket om 🔀"); } catch (e) { alert(errText(e)); }
}
async function setRounds(delta) {
  const ev = S.ev, r = ev.currentRound || 0, total = totalRounds();
  const n = total + delta;
  if (n < Math.max(1, r)) return;
  try {
    if (!r) return await updateDoc(doc(db, "events", S.evId), { rounds: n });
    if (delta > 0) await replan(total + 1, n, r);
    else {
      const batch = writeBatch(db);
      S.matches.filter((m) => m.round > n).forEach((m) => batch.delete(doc(db, "events", S.evId, "matches", m.id)));
      batch.update(doc(db, "events", S.evId), { rounds: n, [`sitOuts.${total}`]: deleteField() });
      await batch.commit();
    }
  } catch (e) { alert(errText(e)); }
}
async function clearScoreId(id) {
  if (!confirm("Nulstil scoren på denne kamp?")) return;
  try { await updateDoc(doc(db, "events", S.evId, "matches", id), { scoreA: null, scoreB: null, updatedBy: S.user.uid, updatedAt: Date.now() }); toast("Score nulstillet"); }
  catch (e) { alert(errText(e)); }
}
async function addGuest() {
  const name = prompt("Navn på gæst (uden bruger):")?.trim().replace(/\s+/g, " ").slice(0, 24);
  if (!name) return;
  const taken = Object.values(S.ev.participants || {}).some((p) => nickKey(p.nickname) === nickKey(name));
  if (taken || !(await nickFree(name, "__guest__"))) return alert("Det navn er allerede i brug – vælg et andet.");
  const id = "g_" + Math.random().toString(36).slice(2, 10);
  try { await updateDoc(doc(db, "events", S.evId), { [`participants.${id}`]: { nickname: name.slice(0, 24), guest: true, joinedAt: Date.now() } }); }
  catch (e) { alert(errText(e)); }
}
async function injurePlayer(id) {
  const ev = S.ev, p = ev.participants[id], r = ev.currentRound || 0;
  const curMatch = S.matches.find((m) => m.round === r && [...m.teamA, ...m.teamB].includes(id));
  const scoredInRound = S.matches.some((m) => m.round === r && m.scoreA != null);
  let msg = `Tag ${p.nickname} ud som skadet?\n\nResultater indtil nu bevares i stillingen.`;
  if (r && curMatch && curMatch.scoreA == null) msg += scoredInRound
    ? `\n\n⚠️ ${p.nickname} står i en kamp i runde ${r}, som ikke er spillet færdig. Andre kampe i runden har allerede score, så runde ${r} bliver stående – indtast det der blev spillet, eller nulstil. Resten af turneringen trækkes om uden ${p.nickname}.`
    : `\n\nRunde ${r} og resten af turneringen trækkes om uden ${p.nickname}.`;
  else if (r) msg += `\n\nDe kommende runder trækkes om uden ${p.nickname}.`;
  if (!confirm(msg)) return;
  try {
    await updateDoc(doc(db, "events", S.evId), { [`participants.${id}.injured`]: true });
    S.ev.participants[id].injured = true; // brug den nye spillerliste med det samme
    if (r) {
      const from = curMatch && curMatch.scoreA == null && !scoredInRound ? r : r + 1;
      const total = Math.max(totalRounds(), from);
      if (activeIds().length < 4) toast("Under 4 spillere tilbage – kan ikke trække nye runder");
      else if (from <= total) await replan(from, total, r);
    }
    toast(`${p.nickname} er taget ud 🤕 – turneringen er trukket om`);
  } catch (e) { alert(errText(e)); }
}
async function healPlayer(id) {
  const p = S.ev.participants[id], r = S.ev.currentRound || 0;
  if (!confirm(`Sæt ${p.nickname} tilbage i spil? ${r ? "De kommende runder trækkes om." : ""}`)) return;
  try {
    await updateDoc(doc(db, "events", S.evId), { [`participants.${id}.injured`]: deleteField() });
    delete S.ev.participants[id].injured;
    if (r && r < totalRounds()) await replan(r + 1, totalRounds(), r);
    toast(`${p.nickname} er tilbage 💪`);
  } catch (e) { alert(errText(e)); }
}
async function removePlayer(id) {
  const n = S.ev.participants?.[id]?.nickname;
  if (!confirm(`Fjern ${n}? (Allerede spillede kampe bevares)`)) return;
  try { await updateDoc(doc(db, "events", S.evId), { [`participants.${id}`]: deleteField() }); }
  catch (e) { alert(errText(e)); }
}
async function addCourt() {
  const name = prompt("Navn på banen (fx \"Bane 7\"):", `Bane ${S.ev.courts.length + 1}`)?.trim();
  if (!name) return;
  try { await updateDoc(doc(db, "events", S.evId), { courts: [...S.ev.courts, name] }); toast("Bane tilføjet – bruges fra næste runde"); }
  catch (e) { alert(errText(e)); }
}
async function removeCourt(i) {
  const c = S.ev.courts[i];
  if (!confirm(`Fjern ${c}? Kampe der allerede er trukket, bliver stående – ændringen gælder fra næste runde.`)) return;
  try { await updateDoc(doc(db, "events", S.evId), { courts: S.ev.courts.filter((_, j) => j !== i) }); }
  catch (e) { alert(errText(e)); }
}
async function setStatus(status) {
  try { await updateDoc(doc(db, "events", S.evId), { status }); } catch (e) { alert(errText(e)); }
}
async function deleteEvent() {
  const n = Object.values(S.ev.participants || {}).filter((p) => !p.test).length;
  if (n) {
    const ans = prompt(`⚠️ ${n} rigtige spillere er tilmeldt "${S.ev.title}". Hvis du sletter, forsvinder tilmeldingerne og alle resultater.\n\nSkriv SLET for at bekræfte:`);
    if ((ans || "").trim().toUpperCase() !== "SLET") return;
  } else if (!confirm("Slet turneringen permanent med alle resultater? Det kan ikke fortrydes.")) return;
  try {
    const id = S.evId;
    stopListeners();
    const snap = await getDocs(collection(db, "events", id, "matches"));
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, "events", id));
    await batch.commit();
    location.hash = "#/";
  } catch (e) { alert(errText(e)); }
}
async function share() {
  const url = location.href;
  const text = `${S.ev.title} – ${fmtDate(S.ev.date)} kl. ${S.ev.startTime}. Tilmeld dig her:`;
  try {
    if (navigator.share) await navigator.share({ title: S.ev.title, text, url });
    else { await navigator.clipboard.writeText(`${text} ${url}`); toast("Link kopieret 📋"); }
  } catch {}
}

// ---------- Events ----------
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const a = el.dataset.action;
  if (a === "bg") { if (e.target === el) { S.afterAuth = null; closeModal(); } return; }
  e.preventDefault();
  ({
    login: () => openAuth("login"),
    profile: openProfile,
    logout: async () => { await signOut(auth); closeModal(); },
    authmode: () => openAuth(el.dataset.mode),
    close: () => { S.afterAuth = null; closeModal(); },
    go: () => (location.hash = el.dataset.href),
    back: () => history.back(),
    tab: () => { S.tab = el.dataset.tab; renderEvent(); },
    join, leave, share,
    score: () => openScore(el.dataset.id),
    scoreSide: () => { const s = S.scoreState; if (s.val != null && s.side !== el.dataset.side) s.val = s.m.points - s.val; s.side = el.dataset.side; drawScore(); },
    scoreVal: () => { S.scoreState.val = +el.dataset.v; drawScore(); },
    saveScore: () => saveScore(false),
    clearScore: () => confirm("Nulstil score?") && saveScore(true),
    nextRound, redoRound, addGuest, addCourt, createTest, fillTest, clearTest, replanUpcoming, resetEvent, openUserPicker, addPicked,
    injurePlayer: () => injurePlayer(el.dataset.id), healPlayer: () => healPlayer(el.dataset.id),
    roundsMinus: () => setRounds(-1), roundsPlus: () => setRounds(1),
    clearScoreId: () => clearScoreId(el.dataset.id),
    showUpcoming: () => { S.tab = "rounds"; renderEvent(); setTimeout(() => document.getElementById("upcoming")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); },
    removeCourt: () => removeCourt(+el.dataset.i),
    removePlayer: () => removePlayer(el.dataset.id),
    finish: () => confirm("Afslut turneringen og vis vinderne?") && setStatus("finished"),
    reopen: () => setStatus("running"),
    deleteEvent,
  })[a]?.();
});
document.addEventListener("toggle", (e) => {
  if (e.target.matches?.("details.admin")) {
    const closed = !e.target.open;
    if (closed !== !!S.adminClosed) { S.adminClosed = closed; const sp = e.target.querySelector("summary span"); if (sp) sp.textContent = closed ? "vis" : "skjul"; }
  }
}, true);
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const id = e.target.id;
  if (id === "authForm") submitAuth(e.target);
  if (id === "profileForm") saveProfile(e.target);
  if (id === "evForm") saveEvent(e.target);
});
