const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const clientId = localStorage.getItem("lk-client") || (() => {
  const id = crypto.randomUUID();
  localStorage.setItem("lk-client", id);
  return id;
})();

let state = null;
let sortMode = "danger";
let pending = null;
let turnstileToken = null;
let turnstileWidget = null;
let seenFeed = new Set();
let clockSkew = 0;

const byId = () => new Map((state?.languages || []).map((l) => [l.id, l]));
const myVote = () => (state ? JSON.parse(localStorage.getItem(`lk-vote-${state.round}`) || "null") : null);
const myLang = () => localStorage.getItem("lk-mylang") || "";

async function load() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok) throw new Error("state " + r.status);
    state = await r.json();
    clockSkew = state.now - Date.now();
    render();
  } catch (e) {
    console.error(e);
  }
}

function fmt(ms) {
  if (ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const h = String(Math.floor(s / 3600)).padStart(2, "0");
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return `${h}:${m}:${sec}`;
}

function ago(t) {
  const s = Math.max(0, Math.floor((Date.now() + clockSkew - t) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

function tick() {
  if (!state) return;
  if (state.over) {
    $("#clockLabel").textContent = "Game over";
    $("#clock").textContent = "WINNER";
    return;
  }
  const left = state.roundEndsAt - (Date.now() + clockSkew);
  $("#clock").textContent = fmt(left);
  if (left <= 0) {
    $("#clockLabel").textContent = "Counting the bodies...";
    if (!tick.reloading) {
      tick.reloading = true;
      setTimeout(() => { tick.reloading = false; load(); }, 3000);
    }
  } else {
    $("#clockLabel").textContent = "Next language dies in";
  }
}

function render() {
  const s = state;
  const L = byId();
  $("#sRound").textContent = s.round;
  $("#sAlive").textContent = s.aliveCount;
  $("#sVotes").textContent = s.totals.roundVotes.toLocaleString();

  // my language select
  const sel = $("#myLang");
  if (sel.options.length <= 1) {
    [...s.languages].sort((a, b) => a.name.localeCompare(b.name)).forEach((l) => {
      const o = document.createElement("option");
      o.value = l.id;
      o.textContent = `${l.name} (${l.native})`;
      sel.appendChild(o);
    });
    sel.value = myLang();
  }

  // reveal banner
  const rev = $("#reveal");
  if (s.over && s.winner) {
    const w = L.get(s.winner);
    rev.className = "reveal win";
    rev.innerHTML = `<div class="box"><div class="skull">👑</div><div><b>${esc(w.name.toUpperCase())} WINS.</b><div class="muted">The internet has chosen the world's language: ${esc(w.hello)}.</div></div></div>`;
    rev.hidden = false;
  } else if (s.lastReveal) {
    const r = s.lastReveal;
    rev.className = "reveal";
    if (r.eliminated_id) {
      const d = L.get(r.eliminated_id);
      rev.innerHTML = `<div class="box"><div class="skull">💀</div><div><b>ROUND ${r.round}: ${esc(d.name.toUpperCase())} IS DEAD.</b><div class="muted">${r.kills} kills, ${r.saves} saves. Goodbye, ${esc(d.hello)}.</div></div></div>`;
    } else {
      rev.innerHTML = `<div class="box"><div class="skull">🕊️</div><div><b>ROUND ${r.round}: NOBODY DIED.</b><div class="muted">No votes were cast. Everyone lives, for now.</div></div></div>`;
    }
    rev.hidden = false;
  } else {
    rev.hidden = true;
  }

  // grid
  const alive = s.languages.filter((l) => l.alive);
  const q = ($("#q").value || "").trim().toLowerCase();
  const shown = q ? alive.filter((l) => (l.name + " " + l.native).toLowerCase().includes(q)) : alive;
  const net = (l) => l.kills - l.saves;
  const ordered = [...shown].sort((a, b) =>
    sortMode === "az" ? a.name.localeCompare(b.name) : net(b) - net(a) || b.kills - a.kills || a.name.localeCompare(b.name)
  );
  const dangerRank = [...alive].sort((a, b) => net(b) - net(a) || b.kills - a.kills);
  const topDanger = s.totals.roundVotes > 0 ? dangerRank[0]?.id : null;
  const v = myVote();
  const mine = myLang();
  $("#grid").innerHTML = ordered
    .map((l) => {
      const total = l.kills + l.saves;
      const kp = total ? (l.kills / total) * 100 : 0;
      const sp = total ? (l.saves / total) * 100 : 0;
      const rank = dangerRank.findIndex((x) => x.id === l.id) + 1;
      const cls = ["card", l.id === topDanger ? "danger" : "", l.id === mine ? "mine" : "", v && v.langId === l.id ? "voted" : ""].join(" ");
      const dis = v || s.over ? "disabled" : "";
      return `<article class="${cls}" data-voted="${v && v.langId === l.id ? (v.kind === "kill" ? "YOU KILLED" : "YOU SAVED") : ""}">
        <div class="rank">${l.id === topDanger ? "DYING" : "#" + rank}</div>
        <div class="hello" ${l.rtl ? 'dir="rtl"' : ""}>${esc(l.hello)}</div>
        <div class="name">${esc(l.name)}<small ${l.rtl ? 'dir="rtl"' : ""}>${esc(l.native)}</small></div>
        <div class="meter"><i class="k" style="width:${kp}%"></i><i class="s" style="width:${sp}%"></i></div>
        <div class="counts"><span class="kc">${l.kills} kills</span><span class="sc">${l.saves} saves</span></div>
        <div class="actions">
          <button class="kill" data-act="kill" data-id="${l.id}" ${dis}>KILL</button>
          <button class="save" data-act="save" data-id="${l.id}" ${dis}>SAVE</button>
        </div>
      </article>`;
    })
    .join("") || `<p class="empty">No living language matches "${esc(q)}". Check the graveyard.</p>`;

  // feed
  const feed = $("#feed");
  if (s.feed.length) {
    feed.innerHTML = s.feed
      .map((f) => {
        const key = `${f.created_at}-${f.lang_id}-${f.kind}`;
        const isNew = seenFeed.size && !seenFeed.has(key);
        const who = f.voter_lang && L.get(f.voter_lang) ? `A ${esc(L.get(f.voter_lang).name)} speaker` : "Someone";
        const target = L.get(f.lang_id);
        return `<li class="${isNew ? "new" : ""}"><time>${ago(f.created_at)}</time>${who} voted to <span class="${f.kind === "kill" ? "k" : "s"}">${f.kind.toUpperCase()}</span> ${esc(target?.name)}</li>`;
      })
      .join("");
    seenFeed = new Set(s.feed.map((f) => `${f.created_at}-${f.lang_id}-${f.kind}`));
  }

  // graveyard
  if (s.graveyard.length) {
    $("#grave").innerHTML = s.graveyard
      .map((g) => `<li><span class="dead">${esc(L.get(g.id)?.name)}</span><span class="muted">Round ${g.round}</span></li>`)
      .join("");
  }
  tick();
}

// voting
function openConfirm(id, kind) {
  const l = byId().get(id);
  pending = { id, kind };
  $("#cHello").textContent = l.hello;
  $("#cTitle").textContent = kind === "kill" ? `Kill ${l.name}?` : `Save ${l.name}?`;
  $("#cText").textContent =
    kind === "kill"
      ? `You get one vote this round. ${l.name} gets a kill.`
      : `You get one vote this round. Your save cancels one kill on ${l.name}.`;
  const go = $("#cGo");
  go.className = kind === "kill" ? "go" : "go save";
  go.textContent = kind === "kill" ? "KILL IT" : "SAVE IT";
  go.disabled = false;
  $("#cErr").textContent = "";
  $("#confirm").hidden = false;
  if (state.turnstileSiteKey && window.turnstile) {
    turnstileToken = null;
    if (turnstileWidget !== null) window.turnstile.reset(turnstileWidget);
    else
      turnstileWidget = window.turnstile.render("#turnstile", {
        sitekey: state.turnstileSiteKey,
        theme: "dark",
        callback: (t) => (turnstileToken = t),
      });
  }
}

async function submitVote() {
  if (!pending) return;
  const go = $("#cGo");
  go.disabled = true;
  $("#cErr").textContent = "";
  try {
    const r = await fetch("/api/vote", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ langId: pending.id, kind: pending.kind, voterLang: myLang() || null, clientId, token: turnstileToken }),
    });
    const data = await r.json().catch(() => ({ error: "Too many people are voting right now. Try again in a minute." }));
    if (!r.ok) {
      $("#cErr").textContent = data.error || "Something went wrong.";
      if (r.status === 409 && /already voted/.test(data.error || "")) {
        localStorage.setItem(`lk-vote-${state.round}`, JSON.stringify({ langId: pending.id, kind: pending.kind }));
      }
      go.disabled = false;
      if (window.turnstile && turnstileWidget !== null) window.turnstile.reset(turnstileWidget);
      return;
    }
    localStorage.setItem(`lk-vote-${data.round}`, JSON.stringify({ langId: pending.id, kind: pending.kind }));
    $("#confirm").hidden = true;
    const voted = pending;
    pending = null;
    await load();
    openShare(voted);
  } catch (e) {
    $("#cErr").textContent = "Network error. Try again.";
    go.disabled = false;
  }
}

// share card
function drawCard({ id, kind }) {
  const l = byId().get(id);
  const c = $("#card");
  const x = c.getContext("2d");
  const kill = kind === "kill";
  x.fillStyle = "#0d0c0b";
  x.fillRect(0, 0, 1200, 630);
  x.fillStyle = kill ? "#ff3b2f" : "#2fd67a";
  x.fillRect(0, 0, 18, 630);
  x.textBaseline = "top";
  x.fillStyle = "#9a9086";
  x.font = "600 30px Inter, sans-serif";
  x.fillText(`LANGUAGE KNOCKOUT · ROUND ${state.round} · ${state.aliveCount} LEFT`, 70, 60);
  x.fillStyle = "#f4efe6";
  x.font = "400 120px Anton, Impact, sans-serif";
  x.fillText(kill ? "I VOTED TO KILL" : "I VOTED TO SAVE", 70, 120);
  x.fillStyle = kill ? "#ff3b2f" : "#2fd67a";
  x.font = "400 170px Anton, Impact, sans-serif";
  x.fillText(l.name.toUpperCase(), 70, 260);
  x.fillStyle = "#9a9086";
  x.font = "600 34px Inter, sans-serif";
  x.fillText(kill ? "Who's coming to finish the job?" : "Help me keep it alive. Vote before the clock hits zero.", 70, 480);
  x.fillStyle = "#f4efe6";
  x.font = "800 34px Inter, sans-serif";
  x.fillText(location.host, 70, 540);
  return l;
}

function openShare(v) {
  const l = drawCard(v);
  const url = location.origin;
  const text =
    v.kind === "kill"
      ? `I just voted to kill ${l.name} in Language Knockout. One language dies every 12 hours.`
      : `I just voted to save ${l.name} in Language Knockout. ${l.name} speakers, we need you before the clock hits zero.`;
  $("#shX").href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  $("#shWa").href = `https://wa.me/?text=${encodeURIComponent(text + " " + url)}`;
  $("#share").hidden = false;
}

$("#shCopy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(location.origin);
  $("#shCopy").textContent = "Copied!";
  setTimeout(() => ($("#shCopy").textContent = "Copy link"), 1500);
});
$("#shImg").addEventListener("click", () => {
  $("#card").toBlob(async (blob) => {
    const file = new File([blob], "language-knockout.png", { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], url: location.origin }); return; } catch {}
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "language-knockout.png";
    a.click();
  });
});

document.addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]");
  if (act && !act.disabled) openConfirm(act.dataset.id, act.dataset.act);
  if (e.target.closest("[data-close]") || e.target.classList.contains("modal")) {
    $("#confirm").hidden = true;
    $("#share").hidden = true;
  }
  const sortBtn = e.target.closest("[data-sort]");
  if (sortBtn) {
    sortMode = sortBtn.dataset.sort;
    document.querySelectorAll("[data-sort]").forEach((b) => b.classList.toggle("on", b === sortBtn));
    render();
  }
});
$("#cGo").addEventListener("click", submitVote);
$("#q").addEventListener("input", () => render());
$("#myLang").addEventListener("change", (e) => {
  localStorage.setItem("lk-mylang", e.target.value);
  render();
});

await load();
if (state?.turnstileSiteKey) {
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js";
  s.async = true;
  document.head.appendChild(s);
}
setInterval(tick, 1000);
// Poll slowly and only while the tab is visible: every request to /api counts
// against the free Cloudflare limit (100k requests a day).
setInterval(() => { if (!document.hidden) load(); }, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
