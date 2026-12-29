/* 競艇予想AI 静的サイト
 * 静的ホスティングされた予測JSON (api/v1/predict/today.json) を
 * クライアントサイドで fetch して描画する (サーバーレス構成)。
 *
 * today.json は「既定日のレース」と「1週間分の日付インデックス(days)」を持つ。
 * 既定日以外を選択した場合は per-date JSON (api/v1/predict/YYYYMMDD.json) を
 * 遅延読み込みする。過去日は実際の着順・的中結果も併記する。
 */
"use strict";

const API_BASE = "api/v1/predict/";
const API_URL = API_BASE + "today.json";
const FALLBACK_JS_URL = API_BASE + "today.js";
const FAV_STADIUM_KEY = "kyotei_fav_stadium";

const state = {
  data: null, // today.json 全体
  selectedDate: null, // 表示中の日付 (YYYY-MM-DD)
  selectedStadium: null,
  stadiumRestored: false, // 起動時に前回選択の競艇場を1回だけ復元する
  dayCache: {}, // { "YYYY-MM-DD": { races: [...], ... } }
};

document.addEventListener("DOMContentLoaded", init);
document.addEventListener("DOMContentLoaded", bindRaceListEvents);

function bindRaceListEvents() {
  const wrap = document.getElementById("races");
  if (!wrap) return;
  wrap.addEventListener("click", (e) => {
    const btn = e.target.closest(".share-btn");
    if (!btn || !window.KyoteiUI) return;
    const url = `${location.origin}${location.pathname}#${btn.dataset.anchor}`;
    window.KyoteiUI.share(btn.dataset.title || document.title, url);
  });
}

async function init() {
  // #status はビルド時に SSR 済みの本文があるときは存在しない。
  // JS が無くても予想が読める構成なので、要素の有無に依存しない。
  const status = document.getElementById("status");
  try {
    state.data = await loadPredictData();
    // 既定日のレースをキャッシュに登録 (today.json に同梱されている)
    state.selectedDate = state.data.default_date ?? state.data.race_date ?? null;
    if (state.selectedDate) {
      const meta = dayMetaFor(state.selectedDate) || {};
      state.dayCache[state.selectedDate] = {
        race_date: state.selectedDate,
        race_count: state.data.race_count,
        has_results: meta.has_results ?? false,
        result_summary: meta.result_summary ?? null,
        races: state.data.races,
      };
    }
    if (status) status.remove();
    renderModelStats();
    renderDayNav();
    await selectDate(state.selectedDate);
  } catch (err) {
    showLoadError(status, err);
  }
}

/* 読み込み失敗の通知。SSR 済みの本文はそのまま残し、上に注意書きを足す。 */
function showLoadError(status, err) {
  const message =
    "最新の予想データを読み込めませんでした。表示中の内容は前回ビルド時点のものです。 (" +
    err.message + ")";
  if (status) {
    status.textContent = message;
    status.classList.add("error");
    return;
  }
  const wrap = document.getElementById("races");
  if (!wrap) return;
  const box = document.createElement("div");
  box.className = "status error";
  box.textContent = message;
  wrap.prepend(box);
}

async function loadPredictData() {
  // 通常は fetch で JSON を取得。file:// で直接開いた場合などは
  // fetch がブロックされるため、<script> 読み込みにフォールバックする。
  try {
    const res = await fetch(API_URL, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (fetchErr) {
    const data = await loadViaScriptTag();
    if (data) return data;
    throw fetchErr;
  }
}

function loadViaScriptTag() {
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = FALLBACK_JS_URL;
    script.onload = () => resolve(window.__KYOTEI_PREDICT__ ?? null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });
}

/* ===== 日付選択 ===== */

function dayMetaFor(dateStr) {
  return (state.data.days || []).find((d) => d.race_date === dateStr) || null;
}

async function loadDay(dateStr) {
  if (state.dayCache[dateStr]) return state.dayCache[dateStr];
  const meta = dayMetaFor(dateStr);
  const file = meta && meta.file ? meta.file : dateStr.replace(/-/g, "") + ".json";
  const res = await fetch(API_BASE + file, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const day = await res.json();
  state.dayCache[dateStr] = day;
  return day;
}

async function selectDate(dateStr) {
  if (!dateStr) {
    renderRaces([]);
    return;
  }
  state.selectedDate = dateStr;
  state.selectedStadium = null;
  renderDayNav();
  const wrap = document.getElementById("races");
  let day;
  try {
    day = await loadDay(dateStr);
  } catch (err) {
    wrap.innerHTML = `<div class="status error">${esc(dateStr)} の予想データを読み込めませんでした。(${esc(err.message)})</div>`;
    return;
  }
  state.currentDay = day;
  restoreFavoriteStadium(day.races);
  renderMeta(day);
  renderHighlights(day.races);
  renderStadiumNav(day.races);
  renderRaces(day.races);
}

/* ===== 注目レース (AI信頼度ランキング) ===== */

function topBoat(race) {
  return [...race.boats].sort((a, b) => a.predicted_rank - b.predicted_rank)[0];
}

function renderHighlights(races) {
  const section = document.getElementById("highlight");
  if (!section) return;
  const grid = document.getElementById("highlight-grid");
  const ranked = (races || [])
    .map((r) => ({ race: r, top: topBoat(r) }))
    .filter((x) => x.top && x.top.win_probability != null)
    .sort((a, b) => (b.top.win_probability ?? 0) - (a.top.win_probability ?? 0))
    .slice(0, 6);

  if (ranked.length === 0) {
    section.hidden = true;
    grid.innerHTML = "";
    return;
  }
  section.hidden = false;
  grid.innerHTML = ranked
    .map(({ race, top }, i) => {
      const prob = ((top.win_probability ?? 0) * 100).toFixed(1);
      const anchor = `race-${race.stadium_number}-${race.race_number}`;
      return `<button class="highlight-card" data-anchor="${anchor}" data-stadium="${race.stadium_number}">
        <span class="highlight-rank">信頼度 ${i + 1}位</span>
        <span class="highlight-where">${esc(race.stadium_name)} ${race.race_number}R</span>
        <span class="highlight-pick"><span class="boat-badge boat-${top.boat_number}">${top.boat_number}<span class="sr-only">号艇</span></span>${esc(top.racer_name ?? "-")}</span>
        <span class="highlight-conf">AI相対評価 ${prob}%</span>
        <span class="meter m-${top.boat_number}" style="--v:${prob}%"></span>
      </button>`;
    })
    .join("");

  grid.querySelectorAll(".highlight-card").forEach((btn) => {
    btn.addEventListener("click", () => {
      const stadium = Number(btn.dataset.stadium);
      if (state.selectedStadium != null && state.selectedStadium !== stadium) {
        state.selectedStadium = null;
        renderStadiumNav(state.currentDay.races);
        renderRaces(state.currentDay.races);
      }
      const el = document.getElementById(btn.dataset.anchor);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });
}

/* レース本命の予想根拠を生成する (買い目だけでなく解説を添える) */
function raceReason(race) {
  const boats = race.boats || [];
  const top = topBoat(race);
  if (!top) return "";
  const reasons = [];
  if (top.boat_number === 1) reasons.push("1コースからのイン逃げが期待できる");
  // 値があり、他艇と差があるうえで最良の場合だけ根拠にする (racecard.py と同じ)
  const isBest = (key, pick = Math.max) => {
    const values = boats.map((b) => b[key]).filter((v) => v != null);
    return top[key] != null && new Set(values).size > 1 && top[key] === pick(...values);
  };
  if (isBest("national_top1")) reasons.push("全国勝率がレース内トップ");
  if (top.motor_top2 > 0 && isBest("motor_top2")) reasons.push("モーター2連率が上位");
  if (isBest("exhibition_time", Math.min)) reasons.push("展示タイムが最速");
  const prob = Math.round((top.win_probability ?? 0) * 1000) / 10;
  if (reasons.length === 0) reasons.push("総合力でわずかに上位");
  return `<strong>本命 ${top.boat_number}号艇 ${esc(top.racer_name ?? "-")}</strong>（AI相対評価 ${prob.toFixed(1)}%）。`
    + `${reasons.join("・")}。`;
}

function renderDayNav() {
  const nav = document.getElementById("day-nav");
  if (!nav) return;
  const days = state.data.days || [];
  if (days.length <= 1) {
    nav.innerHTML = "";
    return;
  }
  nav.innerHTML = days
    .map((d) => {
      const active = d.race_date === state.selectedDate ? " active" : "";
      const tag = d.is_today ? "本日" : d.is_future ? "予定" : "結果";
      const sub = d.has_results && d.result_summary
        ? `的中 ${d.result_summary.win_hits}/${d.result_summary.races_with_result}`
        : `${d.race_count}R`;
      return `<button class="day-btn${active}" data-date="${esc(d.race_date)}">
        <span class="day-date">${esc(formatDate(d.race_date))}</span>
        <span class="day-tag day-tag-${d.is_today ? "today" : d.is_future ? "future" : "past"}">${tag}</span>
        <span class="day-sub">${esc(sub)}</span>
      </button>`;
    })
    .join("");
  // 横スクロールする端末では、選んでいる日を中央に寄せる
  const active = nav.querySelector(".day-btn.active");
  if (active) {
    const [a, n] = [active.getBoundingClientRect(), nav.getBoundingClientRect()];
    nav.scrollLeft += a.left - n.left - (n.width - a.width) / 2;
  }
  nav.querySelectorAll(".day-btn").forEach((btn) => {
    btn.addEventListener("click", () => selectDate(btn.dataset.date));
  });
}

/* ===== メタ情報 ===== */

function renderMeta(day) {
  const el = document.getElementById("meta-info");
  const generated = state.data.generated_at
    ? new Date(state.data.generated_at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }) + "（日本時間）"
    : "-";
  let line = `対象日: ${day.race_date ?? "-"} / 全${day.race_count}レース / 予測生成: ${generated}`;
  if (day.has_results && day.result_summary) {
    const s = day.result_summary;
    line += ` ／ 実績: 単勝的中 ${s.win_hits}/${s.races_with_result} (${pct(s.win_hit_rate)})`
      + ` ・ 3連単的中 ${s.trifecta_hits}/${s.races_with_result} (${pct(s.trifecta_hit_rate)})`;
  }
  el.textContent = line;
}

function renderModelStats() {
  const el = document.getElementById("model-stats");
  const m = state.data.model || {};
  const items = [
    ["単勝的中率(検証)", pct(m.win_hit_rate)],
    ["2連単的中率(検証)", pct(m.exacta_hit_rate)],
    ["3連単的中率(検証)", pct(m.trifecta_hit_rate)],
    ["検証レース数", m.valid_races != null ? String(m.valid_races) : "-"],
  ];
  el.innerHTML = items
    .map(([label, value]) => `<div class="stat-chip">${esc(label)}<strong>${esc(value)}</strong></div>`)
    .join("");
}

/* ===== 競艇場ナビ ===== */

/* 前回選んだ競艇場をこのブラウザで記憶し、次回訪問時に自動で絞り込む (1ページ読み込みにつき1回だけ) */
function restoreFavoriteStadium(races) {
  if (state.stadiumRestored) return;
  state.stadiumRestored = true;
  let fav = null;
  try {
    fav = localStorage.getItem(FAV_STADIUM_KEY);
  } catch (err) {
    return;
  }
  if (fav == null) return;
  const favNum = Number(fav);
  if (races.some((r) => r.stadium_number === favNum)) {
    state.selectedStadium = favNum;
  }
}

function saveFavoriteStadium(num) {
  try {
    if (num == null) localStorage.removeItem(FAV_STADIUM_KEY);
    else localStorage.setItem(FAV_STADIUM_KEY, String(num));
  } catch (err) {
    /* プライベートブラウジング等で保存できない場合は無視 */
  }
}

function renderStadiumNav(races) {
  const nav = document.getElementById("stadium-nav");
  const stadiums = [...new Map(
    races.map((r) => [r.stadium_number, r.stadium_name])
  ).entries()].sort((a, b) => a[0] - b[0]);

  const buttons = [[null, "全場"], ...stadiums];
  nav.innerHTML = buttons
    .map(([num, name]) =>
      `<button class="stadium-btn${num === state.selectedStadium ? " active" : ""}" data-stadium="${num ?? ""}">${esc(name)}</button>`)
    .join("");

  nav.querySelectorAll(".stadium-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const v = btn.dataset.stadium;
      state.selectedStadium = v === "" ? null : Number(v);
      saveFavoriteStadium(state.selectedStadium);
      renderStadiumNav(races);
      renderRaces(races);
    });
  });
}

/* ===== レース描画 ===== */

function renderRaces(allRaces) {
  const wrap = document.getElementById("races");
  const races = (allRaces || []).filter(
    (r) => state.selectedStadium == null || r.stadium_number === state.selectedStadium
  );

  // 場ごとにグルーピング
  const byStadium = new Map();
  for (const race of races) {
    if (!byStadium.has(race.stadium_number)) byStadium.set(race.stadium_number, []);
    byStadium.get(race.stadium_number).push(race);
  }

  wrap.innerHTML = [...byStadium.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([num, list]) => {
      const name = list[0].stadium_name;
      const cards = list
        .sort((a, b) => a.race_number - b.race_number)
        .map(renderRaceCard)
        .join("");
      return `<section class="stadium-section"><h2>${esc(name)}</h2><div class="race-grid">${cards}</div></section>`;
    })
    .join("") || '<div class="status">表示できるレースがありません。</div>';
}

function renderRaceCard(race) {
  const result = race.result || {};
  const showResult = result.has_result;
  const boats = [...race.boats].sort((a, b) => a.predicted_rank - b.predicted_rank);
  const rows = boats
    .map((b) => {
      const prob = Math.round((b.win_probability ?? 0) * 1000) / 10;
      const rankClass = b.predicted_rank <= 2 ? ` r${b.predicted_rank}` : "";
      const placeCell = showResult
        ? `<td class="place-cell${b.actual_place ? " place-" + b.actual_place : ""}">${b.actual_place ?? "-"}</td>`
        : "";
      return `<tr class="rank-${b.predicted_rank}">
        <td class="rank-cell${rankClass}">${b.predicted_rank}</td>
        ${placeCell}
        <td><span class="boat-badge boat-${b.boat_number}">${b.boat_number}</span></td>
        <td>${racerLink(b)} <small style="color:var(--text-dim)">${esc(b.racer_class ?? "-")}</small></td>
        <td>${fmt(b.national_top1)}</td>
        <td>${fmt(b.motor_top2)}</td>
        <td>${fmt(b.exhibition_time)}</td>
        <td>
          <div class="prob-bar-wrap"><div class="prob-bar" style="width:${Math.min(prob * 2.2, 100)}%"></div></div>
        </td>
        <td class="prob-label">${prob.toFixed(1)}%</td>
      </tr>`;
    })
    .join("");

  const combos = (race.trifecta || [])
    .map((c) =>
      `<span class="combo-chip">${comboBadges(c.combination)}<span>${(c.probability * 100).toFixed(1)}%</span></span>`)
    .join("");

  const closeTime = typeof race.race_closed_at === "string" ? race.race_closed_at.slice(11, 16) : "-";
  const cond = [
    race.wind != null ? `風 ${race.wind}m` : null,
    race.wave != null ? `波 ${race.wave}cm` : null,
  ].filter(Boolean).join(" / ") || "風・波: 直前情報 未発表";

  const placeHead = showResult ? "<th>着</th>" : "";
  const resultBadge = showResult ? renderResultBadge(result) : "";
  const resultLine = showResult ? renderResultLine(result) : "";

  const anchor = `race-${race.stadium_number}-${race.race_number}`;
  const top = topBoat(race);
  const shareTitle = `${race.stadium_name} ${race.race_number}R 本命${top ? top.boat_number + "号艇" : ""} | 競艇予想AI`;

  return `<article class="race-card" id="${anchor}">
    <div class="race-head">
      <span class="race-no">${race.race_number}R</span>
      <span class="race-title">${esc(typeof race.race_title === "string" ? race.race_title : "")}</span>
      <span class="race-close">締切 ${esc(closeTime)}</span>
      <button class="share-btn" data-anchor="${anchor}" data-title="${esc(shareTitle)}">🔗 共有</button>
    </div>
    ${cond ? `<div class="race-cond">${esc(cond)}</div>` : ""}
    ${race.predicted_at && race.race_closed_at && race.predicted_at > race.race_closed_at
      ? '<div class="race-cond">締切後の算出（事前公開の予想ではないため、的中率には含めません）</div>' : ""}
    ${resultBadge}
    <div class="race-reason">${raceReason(race)}</div>
    <div class="table-scroll">
      <table class="boats">
        <thead><tr>
          <th>予測</th>${placeHead}<th>艇</th><th>選手</th><th>全国勝率</th><th>M2連率</th><th>展示T</th><th colspan="2">AI相対評価</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="trifecta"><span class="trifecta-label">3連単推奨:</span>${combos}</div>
    ${resultLine}
  </article>`;
}

// 「1-3-2」を艇番バッジで描く (racecard.py の _combo と同じ)
function comboBadges(combination) {
  const badges = String(combination)
    .split("-")
    .map((n) => `<span class="boat-badge boat-${esc(n)}">${esc(n)}</span>`)
    .join("-");
  return `<strong class="combo">${badges}</strong>`;
}

function renderResultBadge(result) {
  const win = result.win_hit
    ? '<span class="hit-badge hit">単勝的中</span>'
    : '<span class="hit-badge miss">単勝不的中</span>';
  const tri = result.trifecta_hit
    ? '<span class="hit-badge hit">3連単的中</span>'
    : '<span class="hit-badge miss">3連単不的中</span>';
  return `<div class="result-badges">${win}${tri}</div>`;
}

function renderResultLine(result) {
  if (!result.actual_trifecta) return "";
  return `<div class="result-line">結果(3連単): ${comboBadges(result.actual_trifecta)}</div>`;
}

function racerLink(boat) {
  // 静的な選手ページ (racers/{登番}.html) へ直接リンクする。
  // ハッシュ URL (racers.html#登番) では個別ページがクロールされないため。
  const name = esc(boat.racer_name ?? "-");
  if (boat.racer_number == null) return name;
  return `<a class="racer-link" href="racers/${boat.racer_number}.html">${name}</a>`;
}

/* ===== ユーティリティ ===== */

function formatDate(dateStr) {
  if (!dateStr) return "-";
  const [, m, d] = dateStr.split("-");
  const wd = ["日", "月", "火", "水", "木", "金", "土"][new Date(dateStr).getDay()] ?? "";
  return `${Number(m)}/${Number(d)}(${wd})`;
}
function pct(v) {
  return v == null ? "-" : (v * 100).toFixed(1) + "%";
}
function fmt(v) {
  return v == null ? "-" : String(v);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
