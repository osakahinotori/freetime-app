// ===== アプリ本体: UI と Google Calendar 連携 =====
(function () {
  const $ = (id) => document.getElementById(id);
  const SCOPES = "https://www.googleapis.com/auth/calendar.readonly";
  let tokenClient = null;
  let accessToken = null;
  let calendars = []; // {id, summary, bgColor, selected}
  let lastDays = null;
  let lastCanvases = []; // 出力画像（複数枚に分かれることがある）

  // ---------- 初期化 ----------
  function init() {
    const cfg = window.APP_CONFIG || {};
    const ok = cfg.GOOGLE_CLIENT_ID && !cfg.GOOGLE_CLIENT_ID.includes("ここに");
    if (!ok) $("setupWarning").hidden = false;

    setupDefaults();
    setupDayWindow();
    loadSettings();
    setupWorkDefaults();
    bindUI();

    renderShowDays();
    renderPresets();

    // ホーム画面アイコンの長押しメニューから開いたとき（?quick=t1week&go=1）
    const qs = new URLSearchParams(location.search);
    const quick = qs.get("quick");
    if (quick && document.querySelector(`.chip[data-quick="${quick}"]`)) applyQuick(quick);
    if (qs.toString()) try { history.replaceState(null, "", location.pathname); } catch (e) {}

    showRange();
    updateTiles();

    // 前回のトークンが有効なら、Googleの読み込みを待たずに接続済みにする
    restoreToken();
    if (quick && qs.get("go")) {
      if (hasValidToken()) generate();
      else setStatus("「空き時間を計算して画像化」を押すと作ります。");
    }

    // GIS 読み込み待ち
    waitForGoogle().then(() => {
      if (!ok) return;
      const tcfg = {
        client_id: cfg.GOOGLE_CLIENT_ID,
        scope: SCOPES,
        callback: onToken,
        error_callback: onAuthError,
      };
      let hint = null;
      try { hint = localStorage.getItem(HINT_KEY); } catch (e) {}
      if (hint) tcfg.hint = hint; // 前回のアカウントを伝えて、アカウント選択を省く
      tokenClient = google.accounts.oauth2.initTokenClient(tcfg);
    });
  }

  function waitForGoogle() {
    return new Promise((res) => {
      const t = setInterval(() => {
        if (window.google && google.accounts && google.accounts.oauth2) {
          clearInterval(t);
          res();
        }
      }, 100);
    });
  }

  // ---------- 既定値 ----------
  function toLocalInput(d) {
    const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return z.toISOString().slice(0, 16);
  }
  function setupDefaults() {
    // 初期値は「明日から1週間」
    const now = new Date();
    const start = new Date(now); start.setDate(start.getDate() + 1); start.setHours(9, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 6); end.setHours(21, 0, 0, 0);
    $("rangeStart").value = toLocalInput(start);
    $("rangeEnd").value = toLocalInput(end);
    activeQuick = "t1week";
  }

  // ---------- 日程範囲の表示（選んだタイルの色と、範囲の1行表示） ----------
  let activeQuick = null;
  const WDS = ["日", "月", "火", "水", "木", "金", "土"];
  function fmtDT(v) {
    const d = new Date(v);
    if (isNaN(+d)) return "未設定";
    return `${d.getMonth() + 1}/${d.getDate()}(${WDS[d.getDay()]}) ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  function showRange() {
    document.querySelectorAll(".chip[data-quick]").forEach((c) => c.classList.toggle("on", c.dataset.quick === activeQuick));
    $("rangeText").textContent = `${fmtDT($("rangeStart").value)} 〜 ${fmtDT($("rangeEnd").value)}`;
  }
  // ---------- 1日の時間帯（端末に記憶） ----------
  const DAY_KEY = "ft_day_v1", CAL_KEY = "ft_cals_v1", SET_KEY = "ft_set_v1";

  function setupDayWindow() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(DAY_KEY)); } catch (e) {}
    $("dayStart").value = (d && d.dayStart) || "08:00";
    $("dayEnd").value = (d && d.dayEnd) || "02:00";
  }
  function getDayWindow() {
    return { dayStart: $("dayStart").value || "08:00", dayEnd: $("dayEnd").value || "02:00" };
  }
  function saveDayWindow() { try { localStorage.setItem(DAY_KEY, JSON.stringify(getDayWindow())); } catch (e) {} }
  function dwHours() {
    const w = getDayWindow();
    const sm = window.FreeBusy.timeToMin(w.dayStart);
    let em = window.FreeBusy.timeToMin(w.dayEnd);
    if (em <= sm) em += 1440; // 翌日まで
    return { dayStart: w.dayStart, dayEnd: w.dayEnd, dayStartHour: sm / 60, dayEndHour: em / 60 };
  }

  // ---------- その他設定の記憶（最小空き/終日/タイトル/表示/テーマ） ----------
  const SET_IDS = ["minSlot", "allDayBusy", "title", "layout", "theme", "memo", "bufferMin", "showDays"];
  function saveSettings() {
    const o = {};
    SET_IDS.forEach((id) => { const el = $(id); o[id] = el.type === "checkbox" ? el.checked : el.value; });
    try { localStorage.setItem(SET_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function loadSettings() {
    let o = null;
    try { o = JSON.parse(localStorage.getItem(SET_KEY)); } catch (e) {}
    if (!o) return;
    SET_IDS.forEach((id) => {
      if (o[id] == null) return;
      const el = $(id);
      if (el.type === "checkbox") el.checked = o[id]; else el.value = o[id];
    });
  }

  // ---------- 出す曜日（hidden の #showDays に "0,1,…" で持つ） ----------
  function getShowDays() {
    const v = $("showDays").value;
    if (v === "") return [];
    return v.split(",").map(Number).filter((n) => n >= 0 && n <= 6);
  }
  function renderShowDays() {
    const on = getShowDays();
    $("showDowBox").innerHTML = WD.map((w, i) =>
      `<button type="button" class="dow${on.includes(i) ? " on" : ""}" data-d="${i}">${w}</button>`).join("");
    $("showDowBox").querySelectorAll(".dow").forEach((b) => (b.onclick = () => {
      b.classList.toggle("on");
      $("showDays").value = [...$("showDowBox").querySelectorAll(".dow.on")].map((x) => x.dataset.d).join(",");
      saveSettings();
      renderPresets();
      updateTiles();
    }));
  }
  function saveCals() {
    try { localStorage.setItem(CAL_KEY, JSON.stringify(calendars.filter((c) => c.selected).map((c) => c.id))); } catch (e) {}
  }

  // ---------- 仕事の時間帯（カレンダー外・端末に記憶） ----------
  const WORK_KEY = "ft_work_v1", OFF_KEY = "ft_off_v1";

  const WD = ["日", "月", "火", "水", "木", "金", "土"];

  function setupWorkDefaults() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(WORK_KEY)); } catch (e) {}
    // 旧形式（daysなし）は「毎日」として移行
    if (saved && saved.length) saved.forEach((w) => addWorkRow(w.from, w.to, w.days || [0, 1, 2, 3, 4, 5, 6], w.weeks || [1, 2, 3, 4, 5]));
    else addWorkRow("09:00", "17:00", [1, 2, 3, 4, 5], [1, 2, 3, 4, 5]); // 既定は毎週平日

    let off = null;
    try { off = JSON.parse(localStorage.getItem(OFF_KEY)); } catch (e) {}
    if (off && off.length) off.forEach((o) => addOffRow(o.start, o.end));
  }

  function addWorkRow(from = "09:00", to = "17:00", days = [1, 2, 3, 4, 5], weeks = [1, 2, 3, 4, 5]) {
    const wrap = document.createElement("div");
    wrap.className = "work-row";
    const dowHtml = WD.map((w, i) =>
      `<button type="button" class="dow${days.includes(i) ? " on" : ""}" data-d="${i}">${w}</button>`
    ).join("");
    const weekHtml = [1, 2, 3, 4, 5].map((n) =>
      `<button type="button" class="week${weeks.includes(n) ? " on" : ""}" data-w="${n}">${n}</button>`
    ).join("");
    wrap.innerHTML = `
      <div class="dow-toggles">${dowHtml}</div>
      <div class="week-toggles"><span class="wlabel">第</span>${weekHtml}<span class="wlabel">週</span></div>
      <div class="exclude-row">
        <input type="time" class="wk-from" value="${from}" />
        <span>〜</span>
        <input type="time" class="wk-to" value="${to}" />
        <button class="del" title="削除">×</button>
      </div>`;
    wrap.querySelectorAll(".dow, .week").forEach((b) => (b.onclick = () => { b.classList.toggle("on"); saveWork(); }));
    wrap.querySelector(".del").onclick = () => { wrap.remove(); saveWork(); };
    wrap.querySelectorAll("input").forEach((i) => (i.onchange = saveWork));
    $("workList").appendChild(wrap);
  }
  function getWorkBands() {
    return [...document.querySelectorAll("#workList .work-row")].map((r) => ({
      from: r.querySelector(".wk-from").value || "00:00",
      to: r.querySelector(".wk-to").value || "00:00",
      days: [...r.querySelectorAll(".dow.on")].map((b) => +b.dataset.d),
      weeks: [...r.querySelectorAll(".week.on")].map((b) => +b.dataset.w),
    }));
  }
  function saveWork() { try { localStorage.setItem(WORK_KEY, JSON.stringify(getWorkBands())); } catch (e) {} }

  function addOffRow(start = "", end = "") {
    const row = document.createElement("div");
    row.className = "exclude-row";
    row.innerHTML = `
      <input type="date" class="off-from" value="${start}" />
      <span>〜</span>
      <input type="date" class="off-to" value="${end}" />
      <button class="del" title="削除">×</button>`;
    row.querySelector(".del").onclick = () => { row.remove(); saveOff(); };
    row.querySelectorAll("input").forEach((i) => (i.onchange = saveOff));
    $("offList").appendChild(row);
  }
  function getOffRanges() {
    return [...document.querySelectorAll("#offList .exclude-row")]
      .map((r) => ({ start: r.querySelector(".off-from").value, end: r.querySelector(".off-to").value }))
      .filter((o) => o.start);
  }
  function saveOff() { try { localStorage.setItem(OFF_KEY, JSON.stringify(getOffRanges())); } catch (e) {} }

  // 休みの日（期間）を YYYY-MM-DD の集合に展開
  function getOffDateSet() {
    const set = new Set();
    for (const o of getOffRanges()) {
      const s = new Date(o.start + "T00:00:00");
      if (isNaN(+s)) continue;
      const e = new Date((o.end || o.start) + "T00:00:00");
      let d = new Date(s);
      while (d <= e) { set.add(window.FreeBusy.dateKey(d)); d.setDate(d.getDate() + 1); }
    }
    return set;
  }

  // ---------- UI バインド ----------
  function bindUI() {
    $("signInBtn").onclick = () => requestToken().catch((e) => setStatus(e.message, true));
    $("signOutBtn").onclick = signOut;
    $("dayStart").onchange = saveDayWindow;
    $("dayEnd").onchange = saveDayWindow;
    SET_IDS.forEach((id) => $(id).addEventListener("change", saveSettings));
    $("addWorkBtn").onclick = () => { addWorkRow(); saveWork(); };
    $("addOffBtn").onclick = () => { addOffRow(); };
    $("generateBtn").onclick = generate;
    $("downloadBtn").onclick = download;
    $("shareBtn").onclick = share;
    $("syncCopyBtn").onclick = syncCopy;
    $("syncLoadBtn").onclick = syncLoad;
    document.querySelectorAll(".chip[data-quick]").forEach((c) => (c.onclick = () => applyQuick(c.dataset.quick)));
    $("copyTextBtn").onclick = copyText;
    // 設定を変えたら、いまの設定に合う組み合わせに色を付け直す
    SET_IDS.forEach((id) => $(id).addEventListener("change", () => { renderPresets(); updateTiles(); }));
    ["dayStart", "dayEnd"].forEach((id) => $(id).addEventListener("change", renderPresets));
    ["rangeStart", "rangeEnd"].forEach((id) => $(id).addEventListener("change", () => { activeQuick = null; showRange(); }));
    // 設定タイル → 小窓。閉じたらタイルの値を更新する
    document.querySelectorAll(".tile").forEach((t) => (t.onclick = () => {
      const dg = $(t.dataset.sheet);
      if (dg.showModal) dg.showModal(); else dg.setAttribute("open", "");
    }));
    document.querySelectorAll("dialog.sheet").forEach((dg) => {
      const shut = () => { dg.close(); updateTiles(); };
      dg.addEventListener("close", updateTiles);                     // Esc などで閉じたとき
      dg.addEventListener("click", (e) => { if (e.target === dg) shut(); }); // 背景を押したら閉じる
      dg.querySelectorAll("[data-close]").forEach((b) => (b.onclick = shut));
    });
  }

  // ---------- 設定タイルに今の値を出す ----------
  function hm(t) { return String(t || "").replace(/^0(\d)/, "$1"); }   // "09:00" → "9:00"
  function daysLabel(days) {
    const k = [...days].sort((a, b) => a - b).join(",");
    if (k === "1,2,3,4,5") return "平日";
    if (k === "0,6") return "土日";
    if (k === "0,1,2,3,4,5,6") return "毎日";
    if (!days.length) return "曜日なし";
    return [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => WD[d]).join("");
  }
  function md(iso) { const p = String(iso || "").split("-"); return p.length === 3 ? `${+p[1]}/${+p[2]}` : ""; }
  function optText(id) { const el = $(id); return el.options[el.selectedIndex] ? el.options[el.selectedIndex].text : ""; }
  function more(n) { return n > 1 ? `\nほか${n - 1}件` : ""; }
  function updateTiles() {
    try {
      let cal;
      if (calendars.length) {
        const sel = calendars.filter((c) => c.selected);
        cal = sel.length ? sel.map((c) => c.summary).join("・") : "未選択";
      } else {
        let ids = null;
        try { ids = JSON.parse(localStorage.getItem(CAL_KEY)); } catch (e) {}
        cal = ids && ids.length ? `前回の${ids.length}件` : "未接続";
      }
      $("tvCal").textContent = cal;

      const w = getDayWindow(), tm = window.FreeBusy.timeToMin;
      const next = tm(w.dayEnd) <= tm(w.dayStart) ? "翌" : "";
      const opt2 = [];
      if ($("minSlot").value !== "0") opt2.push(optText("minSlot"));
      if ($("bufferMin").value !== "0") opt2.push("前後" + optText("bufferMin"));
      const sd = getShowDays();
      const dl = sd.length === 7 ? "" : `\n${sd.length ? daysLabel(sd) : "曜日なし"}のみ`;
      $("tvDay").textContent = `${hm(w.dayStart)}〜${next}${hm(w.dayEnd)}${opt2.length ? "\n" + opt2.join("・") : ""}${dl}`;

      const bands = getWorkBands();
      $("tvWork").textContent = bands.length
        ? (() => {
            const b = bands[0];
            const wk = b.weeks.length && b.weeks.length < 5 ? `第${b.weeks.join("・")}週 ` : "";
            return `${wk}${daysLabel(b.days)} ${hm(b.from)}–${hm(b.to)}${more(bands.length)}`;
          })()
        : "なし";

      const offs = getOffRanges();
      $("tvOff").textContent = offs.length
        ? (offs[0].end && offs[0].end !== offs[0].start ? `${md(offs[0].start)}〜${md(offs[0].end)}` : md(offs[0].start)) + more(offs.length)
        : "なし";

      $("tvLook").textContent = `${optText("layout")}\n${optText("theme")}${$("memo").value.trim() ? "\n一言メモあり" : ""}`;
      $("tvSync").textContent = "コピー・読み込み";
    } catch (e) {
      console.warn("設定タイルの表示を更新できませんでした:", e);
    }
  }

  function applyQuick(kind) {
    const now = new Date();
    let s = new Date(now), e;
    if (kind === "t1week") { s.setDate(s.getDate() + 1); e = new Date(s); e.setDate(e.getDate() + 6); }
    else if (kind === "t2week") { s.setDate(s.getDate() + 1); e = new Date(s); e.setDate(e.getDate() + 13); }
    else if (kind === "nextweek") { s.setDate(s.getDate() + ((6 - s.getDay() + 7) % 7)); e = new Date(s); e.setDate(e.getDate() + 9); } // 直近の土曜〜9日目の月曜
    else if (kind === "t3days") { s.setDate(s.getDate() + 1); e = new Date(s); e.setDate(e.getDate() + 2); }
    else if (kind === "thismonth") { e = new Date(s.getFullYear(), s.getMonth() + 1, 0); }
    else if (kind === "nextmonth") { s = new Date(s.getFullYear(), s.getMonth() + 1, 1); e = new Date(s.getFullYear(), s.getMonth() + 1, 0); }
    else { e = new Date(s); }
    s.setHours(9, 0, 0, 0); e.setHours(21, 0, 0, 0);
    $("rangeStart").value = toLocalInput(s);
    $("rangeEnd").value = toLocalInput(e);
    activeQuick = kind;
    showRange();
  }

  // ---------- 認証 ----------
  // 接続の手間を減らすしくみ:
  //  ・アクセストークン(約1時間有効)を端末に保存し、有効なうちは開くだけで接続済みにする
  //  ・前回のアカウント(メール)をGoogleに伝えて、アカウント選択を省く
  //  ・未接続のまま「画像化」を押したら、その場で接続してから続ける
  const TOKEN_KEY = "ft_tok_v1", HINT_KEY = "ft_hint_v1";
  let tokenExpiresAt = 0;
  let authWaiter = null;       // 接続の完了待ち {resolve, reject}
  let calendarsLoading = null; // 復元直後のカレンダー読み込み

  function hasValidToken() { return !!accessToken && Date.now() < tokenExpiresAt; }

  function showSignedIn() {
    $("signInBtn").hidden = true;
    $("signOutBtn").hidden = false;
  }
  function showSignedOut() {
    $("signInBtn").hidden = false;
    $("signOutBtn").hidden = true;
    $("calendarList").innerHTML = "";
    $("calHint").hidden = false;
    updateTiles();
  }
  function clearToken() {
    accessToken = null; tokenExpiresAt = 0; calendars = [];
    try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
  }

  // 保存済みの有効なトークンがあれば、ログイン操作なしで接続済みにする
  function restoreToken() {
    let t = null;
    try { t = JSON.parse(localStorage.getItem(TOKEN_KEY)); } catch (e) {}
    if (!t || !t.token || !(t.exp > Date.now())) { clearToken(); return; }
    accessToken = t.token;
    tokenExpiresAt = t.exp;
    showSignedIn();
    calendarsLoading = loadCalendars();
  }

  // Googleへ接続（ポップアップ）。タップした操作の流れの中で呼ぶこと
  function requestToken() {
    return new Promise((resolve, reject) => {
      if (!tokenClient) { reject(new Error("Googleの準備中です。数秒待ってからもう一度押してください。")); return; }
      const timer = setTimeout(
        () => settleAuth(new Error("Googleのログインが完了しませんでした。もう一度押してください。")), 120000);
      authWaiter = {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      const cfg = { prompt: "" };
      let hint = null;
      try { hint = localStorage.getItem(HINT_KEY); } catch (e) {}
      if (hint) cfg.hint = hint;
      tokenClient.requestAccessToken(cfg);
    });
  }
  function settleAuth(err) {
    if (!authWaiter) return;
    const w = authWaiter; authWaiter = null;
    if (err) w.reject(err); else w.resolve();
  }
  function onAuthError(err) {
    const t = err && err.type;
    settleAuth(new Error(
      t === "popup_closed" ? "Googleのログインが完了しませんでした。もう一度押してください。"
      : t === "popup_failed_to_open" ? "ポップアップがブロックされました。許可してからもう一度押してください。"
      : "Googleに接続できませんでした。"));
  }

  async function onToken(resp) {
    if (resp.error) { settleAuth(new Error("認証に失敗しました: " + resp.error)); return; }
    accessToken = resp.access_token;
    // 期限の2分前までを有効とみなす（expires_in は通常 3599 秒）
    tokenExpiresAt = Date.now() + Math.max(60, (Number(resp.expires_in) || 3600) - 120) * 1000;
    try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: accessToken, exp: tokenExpiresAt })); } catch (e) {}
    showSignedIn();
    await loadCalendars();
    settleAuth();
  }
  function signOut() {
    if (accessToken) google.accounts.oauth2.revoke(accessToken, () => {});
    clearToken();
    try { localStorage.removeItem(HINT_KEY); } catch (e) {}
    showSignedOut();
  }

  async function gapi(url) {
    const r = await fetch(url, { headers: { Authorization: "Bearer " + accessToken } });
    if (r.status === 401) {
      // 期限切れ・取り消し。保存したトークンを捨てる（次に「画像化」を押すと自動で接続し直す）
      clearToken();
      showSignedOut();
      const e = new Error("Googleとの接続の有効期限が切れました。もう一度押してください。");
      e.code = 401;
      throw e;
    }
    if (!r.ok) throw new Error(`API ${r.status}: ${await r.text()}`);
    return r.json();
  }

  // ---------- カレンダー一覧 ----------
  async function loadCalendars() {
    try {
      const data = await gapi("https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader");
      let savedCals = null;
      try { savedCals = JSON.parse(localStorage.getItem(CAL_KEY)); } catch (e) {}
      calendars = (data.items || []).map((c) => ({
        id: c.id,
        summary: c.summaryOverride || c.summary,
        bgColor: c.backgroundColor || "#0f766e",
        selected: savedCals ? savedCals.includes(c.id) : (c.primary === true || c.selected === true),
      }));
      // 主カレンダーのIDはアカウントのメールアドレス。次回のアカウント選択を省くために覚える
      const primary = (data.items || []).find((c) => c.primary === true);
      if (primary && primary.id) { try { localStorage.setItem(HINT_KEY, primary.id); } catch (e) {} }
      renderCalendars();
    } catch (e) {
      // 保存トークンが期限切れ・取り消し済みだったときは、エラーを出さず未接続の表示に戻す
      if (e.code !== 401) setStatus("カレンダー取得に失敗: " + e.message, true);
    }
  }

  function renderCalendars() {
    $("calHint").hidden = true;
    const box = $("calendarList");
    box.innerHTML = "";
    calendars.forEach((c, i) => {
      const el = document.createElement("div");
      el.className = "cal-item";
      el.innerHTML = `
        <span class="dot" style="background:${c.bgColor}"></span>
        <label for="cal_${i}">${escapeHtml(c.summary)}</label>
        <input type="checkbox" id="cal_${i}" ${c.selected ? "checked" : ""} />`;
      el.querySelector("input").onchange = (ev) => { c.selected = ev.target.checked; saveCals(); updateTiles(); renderPresets(); };
      box.appendChild(el);
    });
    updateTiles();
    renderPresets();
  }

  // ---------- 予定取得 ----------
  async function fetchBusy(rangeStart, rangeEnd, allDayBusy) {
    const selected = calendars.filter((c) => c.selected);
    if (selected.length === 0) throw new Error("カレンダーを1つ以上選択してください。");
    const busy = [];
    const allDayDates = new Set();
    const timeMin = rangeStart.toISOString();
    const timeMax = rangeEnd.toISOString();
    for (const cal of selected) {
      let pageToken = "";
      do {
        const url =
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events` +
          `?singleEvents=true&orderBy=startTime&maxResults=2500` +
          `&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}` +
          (pageToken ? `&pageToken=${pageToken}` : "");
        const data = await gapi(url);
        for (const ev of data.items || []) {
          if (ev.transparency === "transparent") continue; // 「予定なし」表示は無視
          if (ev.status === "cancelled") continue;
          if (ev.start && ev.start.date) {
            // 終日予定
            if (allDayBusy) {
              let d = new Date(ev.start.date + "T00:00:00");
              const end = new Date((ev.end && ev.end.date ? ev.end.date : ev.start.date) + "T00:00:00");
              while (d < end) { allDayDates.add(window.FreeBusy.dateKey(d)); d.setDate(d.getDate() + 1); }
            }
            continue;
          }
          if (ev.start && ev.start.dateTime) {
            busy.push({ start: new Date(ev.start.dateTime), end: new Date(ev.end.dateTime) });
          }
        }
        pageToken = data.nextPageToken || "";
      } while (pageToken);
    }
    return { busy, allDayDates };
  }

  // ---------- 祝日（Googleの「日本の祝日」カレンダー） ----------
  // 日付ラベルを日曜と同じ赤にするために使う。取得に失敗しても画像づくりは止めない。
  const HOLIDAY_CAL = "ja.japanese#holiday@group.v.calendar.google.com";
  async function fetchHolidays(rangeStart, rangeEnd) {
    const set = new Set();
    try {
      const min = new Date(rangeStart); min.setHours(0, 0, 0, 0);
      const max = new Date(rangeEnd); max.setDate(max.getDate() + 2); max.setHours(0, 0, 0, 0);
      const url =
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(HOLIDAY_CAL)}/events` +
        `?singleEvents=true&maxResults=250` +
        `&timeMin=${encodeURIComponent(min.toISOString())}&timeMax=${encodeURIComponent(max.toISOString())}`;
      const data = await gapi(url);
      for (const ev of data.items || []) {
        if (!(ev.start && ev.start.date)) continue; // 祝日は終日予定
        const end = new Date((ev.end && ev.end.date ? ev.end.date : ev.start.date) + "T00:00:00");
        let d = new Date(ev.start.date + "T00:00:00");
        do { set.add(window.FreeBusy.dateKey(d)); d.setDate(d.getDate() + 1); } while (d < end);
      }
    } catch (e) {
      if (e.code === 401) throw e; // 接続切れは通常の流れ（もう一度押してください）へ
      console.warn("祝日の取得に失敗。赤表示なしで続けます:", e.message);
    }
    return set;
  }

  // ---------- 生成 ----------
  async function generate() {
    try {
      $("generateBtn").disabled = true;
      // 未接続・期限切れなら、ここでGoogleに接続してから続ける（タップの流れのまま呼ぶ）
      if (!hasValidToken()) {
        setStatus("Googleに接続しています…");
        await requestToken();
      }
      if (calendarsLoading) await calendarsLoading;
      if (!calendars.length) throw new Error("カレンダーを取得できませんでした。もう一度押してください。");
      setStatus("予定を取得中…");
      const rangeStart = new Date($("rangeStart").value);
      const rangeEnd = new Date($("rangeEnd").value);
      if (!(rangeEnd > rangeStart)) throw new Error("終了は開始より後にしてください。");

      const allDayBusy = $("allDayBusy").checked;
      const [{ busy, allDayDates }, holidays] = await Promise.all([
        fetchBusy(rangeStart, rangeEnd, allDayBusy),
        fetchHolidays(rangeStart, rangeEnd),
      ]);

      saveWork(); saveOff(); saveDayWindow(); saveSettings(); saveCals();
      const dw = dwHours();
      const showDaySet = new Set(getShowDays());
      const days = window.FreeBusy.computeFreeSlots({
        rangeStart, rangeEnd, busy,
        dayStart: dw.dayStart, dayEnd: dw.dayEnd,
        workBands: getWorkBands(),
        offDateSet: getOffDateSet(),
        minMinutes: parseInt($("minSlot").value, 10),
        bufferMin: parseInt($("bufferMin").value, 10) || 0,
        allDayBusyDates: allDayDates,
      }).filter((d) => showDaySet.has(d.date.getDay()));
      if (!days.length) throw new Error("出す曜日がこの期間にありません。「1日の時間帯」で曜日を選んでください。");
      lastDays = days;
      const pageCount = draw(days, rangeStart, rangeEnd, dw, holidays);
      const total = days.reduce((n, d) => n + d.slots.length, 0);
      setStatus(`完了: ${days.length}日間で空き ${total} 枠${pageCount > 1 ? ` / 画像 ${pageCount} 枚` : ""}`);
    } catch (e) {
      setStatus("エラー: " + e.message, true);
    } finally {
      $("generateBtn").disabled = false;
    }
  }

  function draw(days, rangeStart, rangeEnd, dw, holidays) {
    dw = dw || dwHours();
    // 1枚 = 最大2段 × 7日。15日以上は等分して複数枚に分ける。
    const pages = window.Renderer.paginate(days);
    const list = $("previewList");
    list.innerHTML = "";
    lastCanvases = [];
    pages.forEach((pageDays, i) => {
      if (pages.length > 1) {
        const label = document.createElement("p");
        label.className = "preview-label";
        label.textContent = `${i + 1} / ${pages.length} 枚目`;
        list.appendChild(label);
      }
      const wrap = document.createElement("div");
      wrap.className = "preview-wrap";
      const cv = document.createElement("canvas");
      wrap.appendChild(cv);
      list.appendChild(wrap);
      window.Renderer.render(cv, pageDays, {
        title: $("title").value,
        memo: $("memo").value,
        rangeStart, rangeEnd,
        layout: $("layout").value,
        theme: $("theme").value,
        dayStartHour: dw.dayStartHour,
        dayEndHour: dw.dayEndHour,
        holidays,
        pageIndex: i,
        pageCount: pages.length,
        scale: 4,
      });
      lastCanvases.push(cv);
    });
    $("resultCard").hidden = false;
    $("resultCard").scrollIntoView({ behavior: "smooth", block: "start" });
    return pages.length;
  }

  // ---------- 保存 / 共有 ----------
  function fileName(i) {
    const d = $("rangeStart").value.slice(0, 10);
    // 複数枚のときは連番を付ける
    return lastCanvases.length > 1 ? `freetime_${d}_${i + 1}.png` : `freetime_${d}.png`;
  }
  async function download() {
    if (!lastCanvases.length) return;
    for (let i = 0; i < lastCanvases.length; i++) {
      const blob = await window.PngDpi.canvasToDpiPng(lastCanvases[i], 400);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName(i);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      // 連続ダウンロードがブロックされないよう少し間を空ける
      if (i < lastCanvases.length - 1) await new Promise((r) => setTimeout(r, 500));
    }
  }
  async function share() {
    if (!lastCanvases.length) return;
    const files = [];
    for (let i = 0; i < lastCanvases.length; i++) {
      const blob = await window.PngDpi.canvasToDpiPng(lastCanvases[i], 400);
      files.push(new File([blob], fileName(i), { type: "image/png" }));
    }
    if (navigator.canShare && navigator.canShare({ files })) {
      try { await navigator.share({ files, title: $("title").value }); }
      catch (e) { /* キャンセル */ }
    } else {
      setStatus("この端末は共有に未対応です。保存をお使いください。", true);
    }
  }

  // ---------- 文字でコピー（LINE・メールに貼る用） ----------
  function slotHM(h) {
    const next = h >= 24 ? "翌" : "";
    const t = Math.round((h % 24) * 60);
    return `${next}${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  }
  function buildText(days) {
    const lines = [$("title").value.trim() || "空き時間のご案内"];
    const memo = $("memo").value.trim();
    if (memo) lines.push(memo);
    lines.push("");
    const withSlots = days.filter((d) => d.slots.length);
    if (!withSlots.length) lines.push("この期間に空き時間はありません。");
    withSlots.forEach((d) => {
      const dt = d.date;
      lines.push(`${dt.getMonth() + 1}/${dt.getDate()}(${WD[dt.getDay()]}) ` +
        d.slots.map((s) => `${slotHM(s.sh)}〜${slotHM(s.eh)}`).join("、"));
    });
    return lines.join("\n");
  }
  async function copyText() {
    if (!lastDays) return;
    const text = buildText(lastDays);
    let ok = false;
    try {
      await Promise.race([navigator.clipboard.writeText(text), new Promise((_, rj) => setTimeout(() => rj(new Error("timeout")), 1500))]);
      ok = true;
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand("copy"); } catch (e2) {}
      ta.remove();
    }
    setStatus(ok ? "空き時間を文字でコピーしました。LINEやメールに貼り付けられます。" : "コピーできませんでした。", !ok);
  }

  // ---------- 設定の組み合わせ（相手ごとの題名・時間帯・見た目などを名前をつけて保存） ----------
  // 仕事の時間帯・休みの日は自分の予定なので含めない。
  const PRESET_KEY = "ft_preset_v1";
  function loadPresets() {
    try { const a = JSON.parse(localStorage.getItem(PRESET_KEY)); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function savePresets(a) { try { localStorage.setItem(PRESET_KEY, JSON.stringify(a)); } catch (e) {} }
  function selectedCalIds() {
    if (calendars.length) return calendars.filter((c) => c.selected).map((c) => c.id).sort();
    try { const a = JSON.parse(localStorage.getItem(CAL_KEY)); return Array.isArray(a) ? a.slice().sort() : null; } catch (e) { return null; }
  }
  function snapshot() {
    const set = {};
    SET_IDS.forEach((id) => { const el = $(id); set[id] = el.type === "checkbox" ? el.checked : el.value; });
    return { set, day: getDayWindow(), cals: selectedCalIds() };
  }
  function sameSnap(a, b) {
    const norm = (x) => JSON.stringify({ set: x.set, day: x.day, cals: x.cals || null });
    return norm(a) === norm(b);
  }
  function applyPreset(p) {
    const sn = p.snap;
    SET_IDS.forEach((id) => {
      if (sn.set[id] == null) return;
      const el = $(id);
      if (el.type === "checkbox") el.checked = sn.set[id]; else el.value = sn.set[id];
    });
    $("dayStart").value = sn.day.dayStart; $("dayEnd").value = sn.day.dayEnd;
    if (sn.cals) {
      if (calendars.length) { calendars.forEach((c) => (c.selected = sn.cals.includes(c.id))); renderCalendars(); saveCals(); }
      else try { localStorage.setItem(CAL_KEY, JSON.stringify(sn.cals)); } catch (e) {}
    }
    saveSettings(); saveDayWindow();
    renderShowDays(); renderPresets(); updateTiles();
    setStatus(`「${p.name}」の設定にしました。`);
  }
  function addPreset() {
    const name = (prompt("この組み合わせの名前（例：保護者向け）") || "").trim();
    if (!name) return;
    const a = loadPresets();
    const i = a.findIndex((p) => p.name === name);
    if (i >= 0 && !confirm(`「${name}」を今の設定で上書きしますか？`)) return;
    const item = { name, snap: snapshot() };
    if (i >= 0) a[i] = item; else a.push(item);
    savePresets(a); renderPresets();
    setStatus(`「${name}」を保存しました。`);
  }
  function renderPresets() {
    const a = loadPresets(), bar = $("presetBar");
    if (!bar) return;
    const cur = snapshot();
    bar.innerHTML = "";
    a.forEach((p) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip preset" + (sameSnap(p.snap, cur) ? " on" : "");
      b.textContent = p.name;
      b.onclick = () => applyPreset(p);
      bar.appendChild(b);
    });
    const add = document.createElement("button");
    add.type = "button"; add.className = "chip preset-add"; add.textContent = "＋ 今の設定を保存";
    add.onclick = addPreset;
    bar.appendChild(add);
    if (a.length) {
      const ed = document.createElement("button");
      ed.type = "button"; ed.className = "chip preset-add"; ed.textContent = "編集";
      ed.onclick = () => { renderPresetList(); $("sheetPreset").showModal(); };
      bar.appendChild(ed);
    }
  }
  function renderPresetList() {
    const box = $("presetList"), a = loadPresets();
    box.innerHTML = "";
    if (!a.length) { $("sheetPreset").close(); return; }
    a.forEach((p, i) => {
      const row = document.createElement("div");
      row.className = "preset-row";
      row.innerHTML = `<input type="text" value="${escapeHtml(p.name)}" maxlength="20" />
        <button type="button" class="btn btn-ghost small" data-act="over">今の設定で上書き</button>
        <button type="button" class="del" title="削除">×</button>`;
      const inp = row.querySelector("input");
      inp.onchange = () => {
        const v = inp.value.trim(); const b = loadPresets();
        if (!v) { inp.value = b[i].name; return; }
        b[i].name = v; savePresets(b); renderPresets();
      };
      row.querySelector('[data-act="over"]').onclick = () => {
        const b = loadPresets(); b[i].snap = snapshot(); savePresets(b); renderPresets();
        setStatus(`「${b[i].name}」を今の設定で上書きしました。`);
      };
      row.querySelector(".del").onclick = () => {
        const b = loadPresets();
        if (!confirm(`「${b[i].name}」を削除しますか？`)) return;
        b.splice(i, 1); savePresets(b); renderPresets(); renderPresetList();
      };
      box.appendChild(row);
    });
  }

  // ---------- 設定の引き継ぎ（端末どうしでコピー＆貼り付け） ----------
  // 引き継ぐのは設定だけ。ログイン情報（トークン・アカウント）は含めない。
  const SYNC_PREFIX = "FTSET1:";
  function syncKeys() { return [WORK_KEY, OFF_KEY, DAY_KEY, CAL_KEY, SET_KEY, PRESET_KEY]; }
  function toB64(str) {
    let bin = "";
    new TextEncoder().encode(str).forEach((c) => (bin += String.fromCharCode(c)));
    return btoa(bin);
  }
  function fromB64(b64) {
    return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  }
  function setSyncStatus(msg, isError) {
    const el = $("syncStatus");
    el.textContent = msg;
    el.className = "status" + (isError ? " error" : "");
  }
  function buildSyncCode() {
    // 画面の今の状態を保存してから書き出す（カレンダーは読み込み済みのときだけ。空のまま保存すると選択が消える）
    saveWork(); saveOff(); saveDayWindow(); saveSettings();
    if (calendars.length) saveCals();
    const d = {};
    for (const k of syncKeys()) {
      let v = null;
      try { v = JSON.parse(localStorage.getItem(k)); } catch (e) {}
      if (v != null) d[k] = v;
    }
    return SYNC_PREFIX + toB64(JSON.stringify({ v: 1, d }));
  }
  async function syncCopy() {
    const box = $("syncBox");
    box.value = buildSyncCode();
    // クリップボードが応答しない環境でも待ち続けないよう、1.5秒で打ち切って手動コピーの案内に切り替える
    const copied = await Promise.race([
      (navigator.clipboard ? navigator.clipboard.writeText(box.value) : Promise.reject()).then(() => true, () => false),
      new Promise((r) => setTimeout(() => r(false), 1500)),
    ]);
    if (copied) {
      setSyncStatus("設定をコピーしました。もう一方の端末に貼り付けて読み込んでください。");
    } else {
      box.focus(); box.select();
      setSyncStatus("自動でコピーできませんでした。選択した文字を手動でコピーしてください。", true);
    }
  }
  function syncLoad() {
    try {
      const raw = $("syncBox").value.trim();
      if (!raw.startsWith(SYNC_PREFIX)) throw new Error("設定のコードではありません。コピーしたものをそのまま貼り付けてください。");
      let obj;
      try { obj = JSON.parse(fromB64(raw.slice(SYNC_PREFIX.length))); }
      catch (e) { throw new Error("コードを読み取れませんでした。途中で切れていないか確認してください。"); }
      if (!obj || obj.v !== 1 || !obj.d || typeof obj.d !== "object") throw new Error("このコードは読み込めない形式です。");
      const allowed = new Set(syncKeys());
      const keys = Object.keys(obj.d).filter((k) => allowed.has(k) && obj.d[k] != null && typeof obj.d[k] === "object");
      if (!keys.length) throw new Error("読み込める設定が入っていませんでした。");
      if (!confirm("この端末の設定を、貼り付けた設定で置き換えます。よろしいですか？")) return;
      keys.forEach((k) => localStorage.setItem(k, JSON.stringify(obj.d[k])));
      location.reload(); // 画面は保存された設定から組み立て直す
    } catch (e) {
      setSyncStatus(e.message, true);
    }
  }

  // ---------- ユーティリティ ----------
  function setStatus(msg, isError) {
    const el = $("status");
    el.textContent = msg;
    el.className = "status" + (isError ? " error" : "");
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // テスト/プレビュー用: ダミーデータで描画
  window.__demo = function () {
    const base = new Date(); base.setHours(0, 0, 0, 0);
    const rangeStart = new Date(base);
    const rangeEnd = new Date(base); rangeEnd.setDate(rangeEnd.getDate() + 5);
    const busy = [];
    for (let i = 0; i < 5; i++) {
      const d = new Date(base); d.setDate(d.getDate() + i);
      busy.push({ start: new Date(d.getTime() + 13 * 3600e3), end: new Date(d.getTime() + 15 * 3600e3) });
      if (i % 2 === 0) busy.push({ start: new Date(d.getTime() + 10 * 3600e3), end: new Date(d.getTime() + 11.5 * 3600e3) });
    }
    const dw = dwHours();
    const days = window.FreeBusy.computeFreeSlots({
      rangeStart, rangeEnd, busy,
      dayStart: dw.dayStart, dayEnd: dw.dayEnd,
      workBands: getWorkBands(),
      offDateSet: getOffDateSet(),
      minMinutes: 30, allDayBusyDates: new Set(),
    });
    draw(days, rangeStart, rangeEnd, dw);
    return days;
  };

  document.addEventListener("DOMContentLoaded", init);
})();
