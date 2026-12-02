/* Psy0 Cup — logique du site (Supabase : comptes, base, temps réel, stockage ; scores validés par l'organisateur). */
(() => {
  "use strict";

  const CFG = window.PSY0_CONFIG || {};
  const CONFIGURED = /^https:\/\/.+\.supabase\.co\/?$/.test(CFG.SUPABASE_URL || "") && CFG.SUPABASE_ANON_KEY && !/COLLE-ICI/.test(CFG.SUPABASE_ANON_KEY);

  const S = {
    sb: null, session: null,
    comp: { open: Date.parse("2026-12-02T18:00:00+01:00"), close: Date.parse("2026-12-13T12:00:00+01:00") },
    exos: [], profiles: new Map(), results: [], loaded: false, recovering: false,
    isAdmin: false, adminExists: true, mySubs: [], allSubs: [],
  };

  /* ---------------- helpers ---------------- */
  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const pad = (n) => String(n).padStart(2, "0");
  const fmt = (n) => (Math.round(Number(n) * 100) / 100).toLocaleString("fr-FR");
  const fmtDate = (ms) => new Date(ms).toLocaleString("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const fmtShort = (ms) => new Date(ms).toLocaleString("fr-FR", { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const phase = () => { const t = Date.now(); return t < S.comp.open ? "soon" : t > S.comp.close ? "over" : "live"; };
  const better = (a, b, exo) => b == null || (exo.higher_is_better ? a > b : a < b);
  const uid = () => S.session?.user?.id || null;
  function toast(msg, ko) {
    const t = h("div", { class: "toast glass" + (ko ? " ko" : ""), role: "status", text: msg });
    document.body.append(t);
    setTimeout(() => t.remove(), 4200);
  }
  const AVATAR_PREFIX = () => String(CFG.SUPABASE_URL || "").replace(/\/$/, "") + "/storage/v1/object/public/avatars/";
  function avatarEl(p, size) {
    const url = p?.avatar_url;
    const style = "width:" + size + "px;height:" + size + "px;font-size:" + Math.round(size * 0.42) + "px";
    if (typeof url === "string" && url.startsWith(AVATAR_PREFIX())) {
      return h("img", { class: "av", src: url, alt: "", width: String(size), height: String(size), style, loading: "lazy" });
    }
    return h("span", { class: "av av-fallback", style, "aria-hidden": "true", text: ((p?.pseudo || "?")[0] || "?").toUpperCase() });
  }
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
  function frError(err) {
    const m = String(err?.message || err || "");
    if (/Invalid login credentials/i.test(m)) return "E-mail ou mot de passe incorrect.";
    if (/already registered|already been registered/i.test(m)) return "Un compte existe déjà avec cet e-mail.";
    if (/Email not confirmed/i.test(m)) return "Confirme d'abord ton e-mail (regarde aussi tes spams).";
    if (/Database error saving new user/i.test(m)) return "Cet indicatif est déjà pris, choisis-en un autre.";
    if (/Password should be|weak/i.test(m)) return "Mot de passe trop faible : 8 caractères minimum.";
    if (/valid email|invalid format/i.test(m)) return "Adresse e-mail invalide.";
    if (/rate limit|too many/i.test(m)) return "Trop de tentatives, réessaie dans quelques minutes.";
    if (/same as the old|different from the old/i.test(m)) return "Choisis un mot de passe différent de l'ancien.";
    return m || "Une erreur est survenue.";
  }

  /* ---------------- scoring ---------------- */
  function compute() {
    const best = {};
    for (const exo of S.exos) {
      for (const r of S.results) {
        if (r.exercise_id !== exo.id) continue;
        const s = Number(r.score);
        if (better(s, best[exo.id]?.score, exo)) best[exo.id] = { score: s, uid: r.user_id };
      }
    }
    const byUser = new Map();
    for (const r of S.results) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, {});
      byUser.get(r.user_id)[r.exercise_id] = r;
    }
    const rows = [];
    for (const [id, p] of S.profiles) {
      const res = byUser.get(id) || {};
      let total = 0, n = 0; const cells = {};
      for (const exo of S.exos) {
        const r = res[exo.id]; const b = best[exo.id]; let pts = 0;
        if (r && b) {
          const s = Number(r.score);
          pts = exo.higher_is_better ? (b.score > 0 ? 100 * s / b.score : 0) : (s > 0 ? 100 * b.score / s : 0);
          pts = Math.max(0, Math.min(100, pts)); n++;
        }
        total += pts;
        cells[exo.id] = { r, pts, top: b && b.uid === id };
      }
      rows.push({ id, pseudo: p.pseudo, profile: p, total, n, cells });
    }
    rows.sort((a, b) => b.total - a.total || b.n - a.n || a.pseudo.localeCompare(b.pseudo));
    return { rows, best };
  }

  /* ---------------- data ---------------- */
  async function loadData() {
    if (!S.sb) return;
    const [c, e, p, r] = await Promise.all([
      S.sb.from("competition").select("open_at, close_at").eq("id", 1).maybeSingle(),
      S.sb.from("exercises").select("*").order("position"),
      S.sb.from("profiles").select("id, pseudo, avatar_url"),
      S.sb.from("results").select("user_id, exercise_id, score, proof_path, verdict, updated_at"),
    ]);
    const err = c.error || e.error || p.error || r.error;
    if (err) { console.error(err); toast("Impossible de charger le classement. Vérifie la config Supabase.", true); return; }
    if (c.data) S.comp = { open: Date.parse(c.data.open_at), close: Date.parse(c.data.close_at) };
    S.exos = e.data || [];
    S.profiles = new Map((p.data || []).map((x) => [x.id, x]));
    S.results = r.data || [];

    const ae = await S.sb.rpc("admin_exists");
    S.adminExists = ae.error ? true : !!ae.data;
    if (S.session) {
      const [ia, ms] = await Promise.all([
        S.sb.rpc("is_admin"),
        S.sb.from("submissions").select("*").eq("user_id", uid()).order("created_at", { ascending: false }).limit(100),
      ]);
      S.isAdmin = !ia.error && !!ia.data;
      S.mySubs = ms.data || [];
      if (S.isAdmin) {
        const all = await S.sb.from("submissions").select("*").order("created_at", { ascending: false }).limit(1000);
        S.allSubs = all.data || [];
      } else S.allSubs = [];
    } else { S.isAdmin = false; S.mySubs = []; S.allSubs = []; }

    S.loaded = true;
    renderAll();
  }
  const reload = debounce(loadData, 400);

  /* ---------------- clock ---------------- */
  let lastPhase = null;
  function tick() {
    const ph = phase();
    $("statusPill").className = "pill " + ph;
    $("statusTxt").textContent = ph === "live" ? "en direct" : ph === "soon" ? "bientôt" : "clôturé";
    const target = ph === "soon" ? S.comp.open : S.comp.close;
    $("clockLabel").textContent = ph === "soon" ? "Ouverture dans" : ph === "live" ? "Clôture dans" : "Compétition terminée";
    $("clockDate").textContent = new Date(target).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit" });
    const s = ph === "over" ? 0 : Math.floor(Math.max(0, target - Date.now()) / 1000);
    $("dD").textContent = pad(Math.floor(s / 86400));
    $("dH").textContent = pad(Math.floor((s % 86400) / 3600));
    $("dM").textContent = pad(Math.floor((s % 3600) / 60));
    $("dS").textContent = pad(s % 60);
    if (lastPhase && lastPhase !== ph) renderAll();
    lastPhase = ph;
  }

  /* ---------------- render: compète ---------------- */
  function renderAll() {
    renderNav(); renderWindow(); renderCta(); renderBoard(); renderExos();
    if (currentView === "account") renderAccount();
    if (currentView === "orga") renderOrga();
  }

  const pendingCount = () => S.allSubs.filter((s) => s.status === "pending").length;

  function renderNav() {
    $("navAccount").textContent = S.session ? "Mon compte" : "Connexion";
    const orga = $("navOrga");
    orga.hidden = !S.isAdmin;
    const n = pendingCount();
    orga.replaceChildren("Orga", n ? h("span", { class: "badge", text: String(n) }) : "");
    for (const a of document.querySelectorAll("[data-nav]")) {
      a.classList.toggle("on", (a.dataset.nav === "compete" && currentView === "compete") || (a.dataset.nav === "compte" && (currentView === "account" || currentView === "auth")) || (a.dataset.nav === "orga" && currentView === "orga"));
    }
  }

  function renderWindow() {
    $("windowInfo").replaceChildren(
      h("span", null, "Ouverture ", h("b", { text: fmtDate(S.comp.open) })),
      h("span", null, "Clôture ", h("b", { text: fmtDate(S.comp.close) })),
      h("span", null, h("b", { text: String(S.exos.length || "—") }), " exos"),
    );
  }

  function renderCta() {
    const slot = $("ctaSlot");
    if (!CONFIGURED) { slot.replaceChildren(); return; }
    if (S.session) {
      const me = S.profiles.get(uid());
      slot.replaceChildren(h("div", { class: "cta glass" },
        h("p", null, h("strong", { text: "Connecté : " + (me?.pseudo || "…") + ". " }), phase() === "live" ? "Choisis un exo plus bas et envoie ta capture." : phase() === "soon" ? "Les envois ouvrent " + fmtDate(S.comp.open) + "." : "La compétition est terminée."),
        h("a", { class: "btn ghost", href: "#compte" }, "Mon compte")));
    } else {
      slot.replaceChildren(h("div", { class: "cta glass" },
        h("p", null, h("strong", { text: "Pour participer, crée ton compte. " }), "Un e-mail, un mot de passe et ton indicatif, c'est tout."),
        h("a", { class: "btn ghost", href: "#connexion" }, "Se connecter"),
        h("a", { class: "btn hot", href: "#inscription" }, "Créer mon compte")));
    }
  }

  function renderBoard() {
    const { rows } = compute();
    const wrap = $("boardWrap");
    const lead = rows[0];
    $("crownLbl").textContent = phase() === "over" ? "Vainqueur" : "En tête";
    $("leaderName").textContent = lead && lead.total > 0 ? lead.pseudo : "Personne encore";
    $("leaderPts").textContent = lead && lead.total > 0 ? fmt(lead.total) + " pts" : "";
    if (!CONFIGURED) { wrap.replaceChildren(h("div", { class: "empty" }, h("b", { text: "Site pas encore relié à Supabase" }), "Remplis config.js (voir le README).")); return; }
    if (!rows.length) {
      wrap.replaceChildren(h("div", { class: "empty" }, h("b", { text: S.loaded ? "Aucun pilote inscrit" : "Chargement du classement…" }), S.loaded ? "Crée ton compte, puis envoie ton premier score." : ""));
      return;
    }
    const head = h("tr", null, h("th", { text: "#" }), h("th", { text: "Pilote" }),
      S.exos.map((x) => h("th", { class: "exo-col", title: x.name, text: x.name })), h("th", { class: "total-h", text: "Total" }));
    const body = rows.map((row, i) => h("tr", { class: [i < 3 && row.total > 0 ? "r" + (i + 1) : "", row.id === uid() ? "mine" : ""].join(" ").trim() || null },
      h("td", { class: "rank", text: String(i + 1) }),
      h("td", { class: "pname" }, h("div", { class: "pname-in" }, avatarEl(row.profile, 34),
        h("div", { class: "pname-txt" }, h("b", { text: row.pseudo }), h("small", { text: row.n + "/" + S.exos.length + " exos validés" })))),
      S.exos.map((x) => {
        const c = row.cells[x.id];
        if (!c.r) return h("td", null, h("span", { class: "dash", text: "—" }));
        return h("td", null, h("button", { class: "chip" + (c.top ? " top" : ""), type: "button", title: "Voir la preuve", onclick: () => openProof(row.pseudo, x, c.r) },
          fmt(c.r.score) + (x.unit === "%" ? "%" : ""), h("small", { text: fmt(c.pts) + " pts" })));
      }),
      h("td", { class: "total", text: fmt(row.total) })));
    wrap.replaceChildren(h("table", null, h("thead", null, head), h("tbody", null, body)));
  }

  function renderExos() {
    const { best } = compute(); const ph = phase(); const me = uid();
    const mine = Object.fromEntries(S.results.filter((r) => r.user_id === me).map((r) => [r.exercise_id, r]));
    const pend = {};
    for (const s of S.mySubs) if (s.status === "pending" && !pend[s.exercise_id]) pend[s.exercise_id] = s;
    $("exoGrid").replaceChildren(...S.exos.map((x) => {
      const b = best[x.id]; const leader = b ? S.profiles.get(b.uid) : null; const my = mine[x.id]; const pd = pend[x.id];
      let label = "Envoyer mon score", can = true, href = null;
      if (!S.session) { label = "Connecte-toi pour participer"; can = false; href = "#connexion"; }
      else if (ph === "soon") { label = "Ouvre " + fmtShort(S.comp.open); can = false; }
      else if (ph === "over") { label = "Compétition close"; can = false; }
      else if (my) label = "Battre mon record";
      const btn = href ? h("a", { class: "btn ghost", href }, label)
        : h("button", { class: "btn" + (can ? "" : " ghost"), type: "button", disabled: !can, onclick: () => openSubmit(x) }, label);
      const pilotestUrl = "https://www.pilotest.com/fr/tests/" + encodeURIComponent(x.id);
      return h("article", { class: "exo glass" },
        h("div", { class: "exo-top" },
          h("span", { class: "cat", text: x.category || "Psy0" }),
          h("span", { class: "unit", text: (x.higher_is_better ? "↑ " : "↓ ") + x.unit })),
        h("h3", { text: x.name }),
        h("dl", { class: "kv" },
          h("dt", { text: "Record" }), h("dd", null, b ? [h("span", { class: "num", text: fmt(b.score) + "%" }), " · ", leader?.pseudo || "?"] : h("span", { class: "dash", text: "aucun" })),
          h("dt", { text: "Toi" }), h("dd", null, my ? h("span", { class: "num", text: fmt(my.score) + "%" }) : h("span", { class: "dash", text: "—" })),
          pd ? [h("dt", { text: "En attente" }), h("dd", null, h("span", { class: "num amber", text: fmt(pd.score) + "%" }), " à valider")] : null,
          x.class7 != null ? [h("dt", { text: "Objectif" }), h("dd", null, h("span", { class: "num amber", text: "≈ " + fmt(x.class7) + "%" }), " classe 7")] : null),
        x.tip ? h("details", { class: "tip" }, h("summary", null, "Conseil"), h("p", { text: x.tip })) : null,
        h("div", { class: "exo-actions" },
          h("a", { class: "btn ghost small", href: pilotestUrl, target: "_blank", rel: "noopener" }, "S'entraîner ↗"),
          btn));
    }));
  }

  /* ---------------- modales ---------------- */
  function modal(build) {
    const scrim = h("div", { class: "scrim" });
    const box = h("div", { class: "modal glass", role: "dialog", "aria-modal": "true" });
    const cleanups = [];
    const close = () => { scrim.remove(); document.removeEventListener("keydown", esc); cleanups.forEach((f) => f()); };
    const esc = (e) => { if (e.key === "Escape") close(); };
    scrim.addEventListener("click", (e) => { if (e.target === scrim) close(); });
    box.append(h("button", { class: "btn ghost small close", type: "button", "aria-label": "Fermer", onclick: close }, "✕"), ...build(close, (f) => cleanups.push(f)));
    scrim.append(box); document.body.append(scrim); document.addEventListener("keydown", esc);
    return close;
  }

  function proofUrl(path) { return S.sb.storage.from("proofs").getPublicUrl(path).data.publicUrl; }

  function openProof(pseudo, exo, r) {
    modal((close) => [
      h("div", null, h("div", { class: "eyebrow", text: "Preuve validée" }), h("h3", { text: pseudo + " · " + exo.name })),
      h("dl", { class: "kv" },
        h("dt", { text: "Score" }), h("dd", null, h("span", { class: "num", text: fmt(r.score) + " " + exo.unit })),
        h("dt", { text: "Validé le" }), h("dd", { text: new Date(r.updated_at).toLocaleString("fr-FR") }),
        r.verdict ? [h("dt", { text: "Note" }), h("dd", { style: "white-space:normal;text-align:right", text: r.verdict })] : null),
      h("div", { class: "preview" }, h("img", { src: proofUrl(r.proof_path), alt: "Capture du résultat de " + pseudo, loading: "lazy" })),
      S.isAdmin ? h("div", { class: "row" }, h("button", { class: "btn ghost small", type: "button", onclick: async () => {
        const { error } = await S.sb.rpc("remove_result", { p_user: r.user_id, p_exercise: r.exercise_id });
        if (error) return toast("Suppression impossible.", true);
        toast("Score retiré du classement."); close(); loadData();
      } }, "Retirer ce score du classement")) : null,
    ]);
  }

  async function loadImage(file) {
    const url = URL.createObjectURL(file);
    const img = new Image(); img.src = url;
    try { await img.decode(); } finally { setTimeout(() => URL.revokeObjectURL(url), 4000); }
    return img;
  }
  function jpegBlob(img, max, q) {
    const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob(res, "image/jpeg", q));
  }
  async function sha256Hex(file) {
    const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function openSubmit(exo) {
    let file = null;
    const scoreIn = h("input", { type: "number", id: "scoreInput", step: "any", inputmode: "decimal", placeholder: "ex. 87" });
    const fileIn = h("input", { type: "file", accept: "image/*", hidden: true, id: "proofInput" });
    const prev = h("div", { class: "preview", hidden: true });
    const drop = h("div", { class: "drop", tabindex: "0", role: "button" }, h("strong", { text: "Dépose ta capture ici" }), h("br"), "ou clique pour choisir, ou colle-la (Ctrl/Cmd + V)");
    const status = h("div", { class: "scan", hidden: true });
    const verdict = h("div", { hidden: true });
    const send = h("button", { class: "btn hot", type: "button" }, "Envoyer pour validation");

    const setFile = (f) => {
      if (!f || !/^image\//.test(f.type)) { toast("Il faut une image (capture d'écran).", true); return; }
      file = f;
      prev.replaceChildren(h("img", { src: URL.createObjectURL(f), alt: "Aperçu de ta capture" })); prev.hidden = false;
      drop.replaceChildren(h("strong", { text: f.name || "Capture collée" }), h("br"), "clique pour changer");
      verdict.hidden = true;
    };
    drop.addEventListener("click", () => fileIn.click());
    drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileIn.click(); } });
    fileIn.addEventListener("change", () => setFile(fileIn.files[0]));
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); setFile(e.dataTransfer.files[0]); });
    const onPaste = (e) => { const it = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/")); if (it) setFile(it.getAsFile()); };

    const showVerdict = (kind, title, msg) => {
      verdict.className = "verdict " + kind; verdict.hidden = false;
      verdict.replaceChildren(h("b", { text: title }), h("span", { text: msg }));
    };

    send.addEventListener("click", async () => {
      const score = parseFloat(String(scoreIn.value).replace(",", "."));
      if (!Number.isFinite(score)) { toast("Entre ton score en chiffres.", true); scoreIn.focus(); return; }
      if (!file) { toast("Ajoute la capture de ton résultat.", true); return; }
      send.disabled = true; verdict.hidden = true;
      status.hidden = false; status.classList.add("run"); status.textContent = "Préparation de la capture…";
      try {
        if (score < 0 || score > 100) { showVerdict("ko", "Score impossible", "Le pourcentage Pilotest est compris entre 0 et 100."); return; }
        const hash = await sha256Hex(file);
        const img = await loadImage(file);
        let blob = await jpegBlob(img, 1600, 0.85);
        if (blob.size > 4_500_000) blob = await jpegBlob(img, 1200, 0.7);
        status.textContent = "Envoi de la capture…";
        const path = uid() + "/" + exo.id + "-" + Date.now() + ".jpg";
        const up = await S.sb.storage.from("proofs").upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (up.error) throw up.error;
        // Un seul envoi en attente par exo : le nouveau remplace l'ancien.
        await S.sb.from("submissions").delete().eq("user_id", uid()).eq("exercise_id", exo.id).eq("status", "pending");
        const ins = await S.sb.from("submissions").insert({ exercise_id: exo.id, score, proof_path: path, image_hash: hash });
        if (ins.error) {
          const closed = /row-level security/i.test(ins.error.message || "");
          showVerdict("ko", "Envoi impossible", closed ? "La compétition n'est pas ouverte en ce moment." : "Réessaie dans un instant.");
          return;
        }
        showVerdict("ok", "Envoyé ✓ en attente de validation", "L'organisateur va vérifier ta capture. Ton score apparaîtra au classement dès qu'il l'aura validé.");
        toast(exo.name + " : " + fmt(score) + "% envoyé pour validation.");
        reload();
      } catch (err) {
        console.error(err);
        showVerdict("ko", "Envoi impossible", "Erreur inattendue, réessaie.");
      } finally {
        send.disabled = false; status.hidden = true; status.classList.remove("run");
      }
    });

    modal((close, onClose) => {
      document.addEventListener("paste", onPaste);
      onClose(() => document.removeEventListener("paste", onPaste));
      return [
        h("div", null, h("div", { class: "eyebrow", text: "Envoi de score" }), h("h3", { text: exo.name })),
        h("div", { class: "field" }, h("label", { for: "scoreInput", text: "Ton score (" + exo.unit + ", " + (exo.higher_is_better ? "plus haut = mieux" : "plus bas = mieux") + ")" }), scoreIn),
        drop, fileIn, prev, status, verdict,
        h("div", { class: "row" }, h("button", { class: "btn ghost", type: "button", onclick: close }, "Fermer"), send),
      ];
    });
    setTimeout(() => scoreIn.focus(), 50);
  }

  /* ---------------- compte ---------------- */
  async function renderAccount() {
    if (!S.session) return;
    const me = S.profiles.get(uid());
    const pseudo = me?.pseudo || "…";
    $("accAvatar").replaceChildren(avatarEl(me, 72));
    $("avatarRemove").hidden = !me?.avatar_url;
    $("accPseudo").textContent = pseudo;
    $("accEmail").textContent = S.session.user.email || "";
    const pi = $("pseudoInput"); if (document.activeElement !== pi) pi.value = me?.pseudo || "";

    const { rows } = compute();
    const idx = rows.findIndex((r) => r.id === uid());
    const row = rows[idx];
    $("accRank").textContent = row && row.total > 0 ? idx + 1 + "/" + rows.length : "—";
    $("accPoints").textContent = row ? fmt(row.total) : "0";
    $("accDone").textContent = (row ? row.n : 0) + "/" + S.exos.length;

    const recs = $("accRecords");
    const mine = S.exos.map((x) => ({ x, r: S.results.find((r) => r.user_id === uid() && r.exercise_id === x.id), c: row?.cells[x.id] }));
    recs.replaceChildren(...mine.map(({ x, r, c }) => h("div", { class: "item" },
      r ? h("img", { class: "thumb", src: proofUrl(r.proof_path), alt: "Preuve " + x.name, loading: "lazy", onclick: () => openProof(pseudo, x, r) })
        : h("div", { class: "thumb", style: "display:grid;place-items:center;color:var(--ink-faint);cursor:default" }, "—"),
      h("div", { class: "txt" }, h("b", { text: x.name }), h("span", { text: r ? "Validé le " + new Date(r.updated_at).toLocaleString("fr-FR") : "Pas encore de score validé" })),
      r ? h("div", { style: "text-align:right" }, h("div", { class: "num", text: fmt(r.score) + " " + x.unit }), h("small", { style: "color:var(--ink-faint);font-family:var(--f-mono)", text: fmt(c?.pts || 0) + " pts" }))
        : (phase() === "live" ? h("button", { class: "btn small", type: "button", onclick: () => openSubmit(x) }, "Envoyer") : null))));

    const hist = $("accHistory");
    const data = S.mySubs;
    if (!data.length) hist.replaceChildren(h("p", { class: "hint", text: "Aucun envoi pour l'instant. Tes envois, en attente, validés ou refusés, s'afficheront ici." }));
    else {
      const names = Object.fromEntries(S.exos.map((x) => [x.id, x.name]));
      const lbl = { pending: "en attente", approved: "validé", rejected: "refusé" };
      const cls = { pending: "wait", approved: "ok", rejected: "ko" };
      hist.replaceChildren(...data.map((a) => h("div", { class: "item" },
        h("span", { class: "tag " + cls[a.status], text: lbl[a.status] }),
        h("div", { class: "txt" }, h("b", { text: (names[a.exercise_id] || a.exercise_id) + " · " + fmt(a.score) + "%" }),
          h("span", { text: new Date(a.created_at).toLocaleString("fr-FR") + (a.reason ? " — " + a.reason : "") })))));
    }

    // Devenir organisateur : proposé seulement tant que personne ne l'est.
    const claim = $("claimSlot");
    if (!S.adminExists) {
      claim.replaceChildren(h("section", { class: "panel glass" },
        h("h3", { text: "Organiser la compète" }),
        h("p", { class: "hint", style: "margin:0", text: "Personne n'est encore organisateur. Le premier compte qui clique ici valide les scores de tout le monde. Fais-le avant de partager le lien." }),
        h("button", { class: "btn hot", type: "button", onclick: async (e) => {
          e.target.disabled = true;
          const { data: ok, error } = await S.sb.rpc("claim_admin");
          if (error || !ok) { toast("Quelqu'un est déjà organisateur.", true); e.target.disabled = false; return; }
          toast("Tu es organisateur : l'onglet Orga est apparu en haut."); loadData();
        } }, "Devenir organisateur")));
    } else claim.replaceChildren(S.isAdmin ? h("section", { class: "panel glass" },
      h("h3", { text: "Tu es l'organisateur" }),
      h("p", { class: "hint", style: "margin:0" }, "Les scores à valider t'attendent dans l'onglet ", h("a", { href: "#orga" }, "Orga"), ".")) : "");
  }

  /* ---------------- orga ---------------- */
  const REJECT_REASONS = ["Capture illisible", "Score différent de la capture", "Mauvais exercice", "Capture déjà utilisée", "Ce n'est pas un écran de résultat Pilotest"];

  function renderOrga() {
    const wrap = $("orgaList");
    if (!S.isAdmin) { wrap.replaceChildren(h("p", { class: "hint", text: "Réservé à l'organisateur." })); return; }
    const exo = Object.fromEntries(S.exos.map((x) => [x.id, x]));
    const pending = S.allSubs.filter((s) => s.status === "pending").sort((a, b) => a.created_at.localeCompare(b.created_at));
    const done = S.allSubs.filter((s) => s.status !== "pending").slice(0, 30);
    $("orgaCount").textContent = pending.length ? pending.length + " à valider" : "Rien à valider";

    const card = (s) => {
      const p = S.profiles.get(s.user_id); const x = exo[s.exercise_id] || { name: s.exercise_id, unit: "%" };
      const rec = S.results.find((r) => r.user_id === s.user_id && r.exercise_id === s.exercise_id);
      const dupes = S.allSubs.filter((o) => o.image_hash === s.image_hash && o.user_id !== s.user_id);
      const reason = h("select", { id: "reason-" + s.id, "aria-label": "Raison du refus" },
        h("option", { value: "", text: "Raison du refus…" }), REJECT_REASONS.map((r) => h("option", { value: r, text: r })));
      const act = async (approve, btn) => {
        btn.disabled = true;
        const { data, error } = await S.sb.rpc("review_submission", { p_id: s.id, p_approve: approve, p_reason: approve ? null : (reason.value || null) });
        if (error) { toast(error.message || "Action impossible.", true); btn.disabled = false; return; }
        toast(data === "record" ? "Validé : nouveau record pour " + (p?.pseudo || "ce joueur") + "." : data === "approved" ? "Validé, mais il ne bat pas son record." : "Envoi refusé.");
        loadData();
      };
      return h("article", { class: "review glass" },
        h("a", { class: "review-img", href: proofUrl(s.proof_path), target: "_blank", rel: "noopener", title: "Ouvrir en grand" },
          h("img", { src: proofUrl(s.proof_path), alt: "Capture envoyée par " + (p?.pseudo || "un joueur"), loading: "lazy" })),
        h("div", { class: "review-body" },
          h("div", { class: "pname-in" }, avatarEl(p, 36), h("div", { class: "pname-txt" }, h("b", { text: p?.pseudo || "?" }), h("small", { text: new Date(s.created_at).toLocaleString("fr-FR") }))),
          h("dl", { class: "kv" },
            h("dt", { text: "Exo" }), h("dd", { style: "white-space:normal", text: x.name }),
            h("dt", { text: "Score déclaré" }), h("dd", null, h("span", { class: "num", text: fmt(s.score) + "%" })),
            h("dt", { text: "Son record" }), h("dd", null, rec ? h("span", { class: "num", text: fmt(rec.score) + "%" }) : h("span", { class: "dash", text: "aucun" }))),
          dupes.length ? h("p", { class: "msg ko", text: "⚠ Cette même image a déjà été envoyée par " + [...new Set(dupes.map((d) => S.profiles.get(d.user_id)?.pseudo || "un autre joueur"))].join(", ") + "." }) : null,
          h("p", { class: "hint", style: "margin:0", text: "Vérifie que le pourcentage affiché sur la capture est bien " + fmt(s.score) + "% et que c'est le bon exo." }),
          reason,
          h("div", { class: "row", style: "justify-content:flex-start" },
            h("button", { class: "btn ok", type: "button", onclick: (e) => act(true, e.currentTarget) }, "✓ Valider"),
            h("button", { class: "btn no", type: "button", onclick: (e) => act(false, e.currentTarget) }, "✕ Refuser"))));
    };

    wrap.replaceChildren(
      pending.length ? h("div", { class: "reviews" }, pending.map(card))
        : h("div", { class: "empty glass", style: "border-radius:var(--r-lg)" }, h("b", { text: "Tout est à jour" }), "Les nouveaux envois apparaîtront ici en direct."),
      done.length ? h("section", { class: "panel glass", style: "margin-top:24px" }, h("h3", { text: "Dernières décisions" }),
        h("div", { class: "list" }, done.map((s) => h("div", { class: "item" },
          h("span", { class: "tag " + (s.status === "approved" ? "ok" : "ko"), text: s.status === "approved" ? "validé" : "refusé" }),
          h("div", { class: "txt" }, h("b", { text: (S.profiles.get(s.user_id)?.pseudo || "?") + " · " + (exo[s.exercise_id]?.name || s.exercise_id) + " · " + fmt(s.score) + "%" }),
            h("span", { text: new Date(s.reviewed_at || s.created_at).toLocaleString("fr-FR") + (s.reason ? " — " + s.reason : "") })))))) : null);
  }

  /* ---------------- auth ---------------- */
  function authMsg(kind, text) {
    const m = $("authMsg");
    if (!text) { m.hidden = true; return; }
    m.className = "msg " + kind; m.textContent = text; m.hidden = false;
  }
  const baseUrl = () => location.origin + location.pathname;

  function wireAuth() {
    $("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault(); authMsg();
      const btn = e.submitter; btn.disabled = true;
      const { error } = await S.sb.auth.signInWithPassword({ email: $("loginEmail").value.trim(), password: $("loginPass").value });
      btn.disabled = false;
      if (error) return authMsg("ko", frError(error));
      toast("Bon retour à bord !"); location.hash = "#compete";
    });

    $("signupForm").addEventListener("submit", async (e) => {
      e.preventDefault(); authMsg();
      const pseudo = $("signupPseudo").value.trim();
      const email = $("signupEmail").value.trim();
      const password = $("signupPass").value;
      if (pseudo.length < 2 || pseudo.length > 24) return authMsg("ko", "Ton indicatif doit faire entre 2 et 24 caractères.");
      if (password.length < 8) return authMsg("ko", "Mot de passe trop court : 8 caractères minimum.");
      const btn = e.submitter; btn.disabled = true;
      const taken = await S.sb.from("profiles").select("id").ilike("pseudo", pseudo).limit(1);
      if (taken.data?.length) { btn.disabled = false; return authMsg("ko", "Cet indicatif est déjà pris, choisis-en un autre."); }
      const { data, error } = await S.sb.auth.signUp({ email, password, options: { data: { pseudo }, emailRedirectTo: baseUrl() } });
      btn.disabled = false;
      if (error) return authMsg("ko", frError(error));
      if (data.session) { toast("Compte créé. Bienvenue " + pseudo + " !"); location.hash = "#compete"; }
      else authMsg("ok", "Compte créé ! Clique sur le lien reçu par e-mail pour l'activer (regarde aussi tes spams), puis connecte-toi.");
    });

    $("forgotForm").addEventListener("submit", async (e) => {
      e.preventDefault(); authMsg();
      const btn = e.submitter; btn.disabled = true;
      const { error } = await S.sb.auth.resetPasswordForEmail($("forgotEmail").value.trim(), { redirectTo: baseUrl() });
      btn.disabled = false;
      if (error) return authMsg("ko", frError(error));
      authMsg("ok", "Si un compte existe avec cet e-mail, tu vas recevoir un lien pour choisir un nouveau mot de passe.");
    });

    $("resetForm").addEventListener("submit", async (e) => {
      e.preventDefault(); authMsg();
      const pw = $("resetPass").value;
      if (pw.length < 8) return authMsg("ko", "8 caractères minimum.");
      const { error } = await S.sb.auth.updateUser({ password: pw });
      if (error) return authMsg("ko", frError(error));
      S.recovering = false; toast("Mot de passe changé."); location.hash = "#compete";
    });

    $("pseudoForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = $("pseudoInput").value.trim();
      if (v.length < 2 || v.length > 24) return toast("Entre 2 et 24 caractères.", true);
      const { error } = await S.sb.from("profiles").update({ pseudo: v }).eq("id", uid());
      if (error) return toast(error.code === "23505" ? "Cet indicatif est déjà pris." : "Modification impossible.", true);
      toast("Indicatif mis à jour."); loadData();
    });

    $("passForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pw = $("newPass").value;
      if (pw.length < 8) return toast("8 caractères minimum.", true);
      const { error } = await S.sb.auth.updateUser({ password: pw });
      if (error) return toast(frError(error), true);
      $("newPass").value = ""; toast("Mot de passe changé.");
    });

    // ----- photo de profil -----
    const avatarPath = (url) => (typeof url === "string" && url.startsWith(AVATAR_PREFIX())) ? decodeURIComponent(url.slice(AVATAR_PREFIX().length).split("?")[0]) : null;
    $("accAvatar").addEventListener("click", () => $("avatarFile").click());
    $("avatarChange").addEventListener("click", () => $("avatarFile").click());
    $("avatarFile").addEventListener("change", async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f || !/^image\//.test(f.type)) return toast("Choisis une image.", true);
      const btn = $("avatarChange"); btn.disabled = true; btn.textContent = "Envoi…";
      try {
        const img = await loadImage(f);
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const c = document.createElement("canvas"); c.width = c.height = 320;
        c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 320, 320);
        const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.86));
        const path = uid() + "/" + Date.now() + ".jpg";
        const up = await S.sb.storage.from("avatars").upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (up.error) throw up.error;
        const url = S.sb.storage.from("avatars").getPublicUrl(path).data.publicUrl;
        const old = avatarPath(S.profiles.get(uid())?.avatar_url);
        const { error } = await S.sb.from("profiles").update({ avatar_url: url }).eq("id", uid());
        if (error) throw error;
        if (old) S.sb.storage.from("avatars").remove([old]);
        toast("Photo de profil mise à jour."); await loadData();
      } catch (err) {
        console.error(err); toast("Envoi de la photo impossible.", true);
      } finally { btn.disabled = false; btn.textContent = "Changer la photo"; }
    });
    $("avatarRemove").addEventListener("click", async () => {
      const old = avatarPath(S.profiles.get(uid())?.avatar_url);
      const { error } = await S.sb.from("profiles").update({ avatar_url: null }).eq("id", uid());
      if (error) return toast("Suppression impossible.", true);
      if (old) S.sb.storage.from("avatars").remove([old]);
      toast("Photo retirée."); loadData();
    });

    $("logoutBtn").addEventListener("click", async () => {
      await S.sb.auth.signOut(); toast("Déconnecté."); location.hash = "#compete";
    });
  }

  /* ---------------- routeur ---------------- */
  let currentView = "compete";
  function show(view) {
    currentView = view;
    $("view-compete").hidden = view !== "compete";
    $("view-auth").hidden = view !== "auth";
    $("view-account").hidden = view !== "account";
    $("view-orga").hidden = view !== "orga";
    renderNav();
  }
  function showAuth(mode) {
    show("auth"); authMsg();
    $("loginForm").hidden = mode !== "login";
    $("signupForm").hidden = mode !== "signup";
    $("forgotForm").hidden = mode !== "forgot";
    $("resetForm").hidden = mode !== "reset";
    $("tabLogin").classList.toggle("on", mode === "login");
    $("tabSignup").classList.toggle("on", mode === "signup");
    document.querySelector(".tabs").hidden = mode === "forgot" || mode === "reset";
    $("authTitle").textContent = { login: "Connexion", signup: "Créer mon compte", forgot: "Mot de passe oublié", reset: "Nouveau mot de passe" }[mode];
    $("authEyebrow").textContent = mode === "signup" ? "Rejoins la compète" : "Ton compte";
  }
  function route() {
    const hash = location.hash.replace(/^#/, "");
    if (/access_token|error_description|type=/.test(hash)) return; // retour d'un lien e-mail, géré par Supabase
    if (S.recovering) return showAuth("reset");
    switch (hash) {
      case "connexion": return S.session ? (location.hash = "#compte") : showAuth("login");
      case "inscription": return S.session ? (location.hash = "#compte") : showAuth("signup");
      case "mot-de-passe-oublie": return showAuth("forgot");
      case "orga":
        if (!S.session) return showAuth("login");
        show("orga"); return renderOrga();
      case "compte":
        if (!S.session) return showAuth("login");
        show("account"); return renderAccount();
      default:
        show("compete"); window.scrollTo({ top: 0 });
    }
  }

  /* ---------------- démarrage ---------------- */
  async function boot() {
    renderAll(); tick(); setInterval(tick, 1000);
    window.addEventListener("hashchange", route);

    if (!CONFIGURED || !window.supabase?.createClient) {
      $("setupSlot").replaceChildren(h("div", { class: "setup glass" },
        h("h3", { text: "Configuration à terminer" }),
        h("p", { class: "hint" }, "Renseigne ", h("code", { text: "SUPABASE_URL" }), " et ", h("code", { text: "SUPABASE_ANON_KEY" }), " dans ", h("code", { text: "config.js" }), ", puis recharge la page. Tout est expliqué dans le README.")));
      route(); return;
    }

    S.sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
    wireAuth();

    const { data } = await S.sb.auth.getSession();
    S.session = data.session;
    S.sb.auth.onAuthStateChange((event, session) => {
      S.session = session;
      if (event === "PASSWORD_RECOVERY") { S.recovering = true; history.replaceState(null, "", baseUrl() + "#nouveau-mdp"); showAuth("reset"); return; }
      if (event === "SIGNED_IN" && /access_token/.test(location.hash)) history.replaceState(null, "", baseUrl() + "#compete");
      renderAll(); if (!S.recovering) route();
    });

    route();
    await loadData();

    S.sb.channel("psy0-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "results" }, reload)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, reload)
      .on("postgres_changes", { event: "*", schema: "public", table: "submissions" }, reload)
      .subscribe();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) reload(); });
  }

  boot();
})();
