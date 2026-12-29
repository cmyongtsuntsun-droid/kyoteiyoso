// コース別1着率比較: 2場比較・並べ替え・共有URL (#24-2)・出典つきコピー
(() => {
  "use strict";
  const table = document.getElementById("course-table");
  if (!table) return;
  const rows = [...table.tBodies[0].rows];
  const byId = new Map(rows.map((r) => [r.dataset.stadium, r]));
  const selectA = document.getElementById("stadium-a");
  const selectB = document.getElementById("stadium-b");
  const status = document.getElementById("copy-status");
  const rates = (row) => [...row.cells].slice(1).map((c) => (c.dataset.rate === "" ? null : Number(c.dataset.rate) * 100));
  const show = (v) => (v === null ? "-" : `${v.toFixed(1)}%`);

  function cell(tag, value) {
    const el = document.createElement(tag);
    el.textContent = value;
    return el;
  }

  function line(tag, values) {
    const tr = document.createElement("tr");
    values.forEach((v) => tr.append(cell(tag, v)));
    return tr;
  }

  function render() {
    const a = byId.get(selectA.value);
    const b = byId.get(selectB.value);
    const [ra, rb] = [rates(a), rates(b)];
    document.getElementById("pair-head").replaceChildren(line("th", ["コース", a.dataset.name, b.dataset.name, "差(pt)"]));
    document.getElementById("pair-body").replaceChildren(...ra.map((v, i) => {
      const diff = v === null || rb[i] === null ? "-" : (v - rb[i]).toFixed(1);
      const tr = line("td", [`${i + 1}コース`, show(v), show(rb[i]), diff]);
      [v, rb[i]].forEach((value, side) => {
        const meter = document.createElement("span");
        meter.className = `meter m-${i + 1}`;
        meter.style.setProperty("--v", `${value ?? 0}%`);
        tr.cells[side + 1].append(meter);
      });
      return tr;
    }));
    history.replaceState(null, "", `#${selectA.value}-${selectB.value}`);
  }

  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      status.textContent = "コピーしました";
    } catch {
      status.textContent = value;
    }
  }

  function readHash() {
    const [a, b] = location.hash.slice(1).split("-");
    selectA.value = byId.has(a) ? a : rows[0].dataset.stadium;
    selectB.value = byId.has(b) ? b : rows[rows.length - 1].dataset.stadium;
    render();
  }

  document.getElementById("compare").hidden = false;
  selectA.addEventListener("change", render);
  selectB.addEventListener("change", render);
  window.addEventListener("hashchange", readHash);
  document.getElementById("copy-url").addEventListener("click", () => copy(location.href));
  document.getElementById("copy-text").addEventListener("click", () => {
    const [a, b] = [byId.get(selectA.value), byId.get(selectB.value)];
    const period = document.querySelector(".detail-card > p").textContent.split("集計期間:")[1].replace("。", "").trim();
    copy(`1コース1着率は${a.dataset.name}が${show(rates(a)[0])}、${b.dataset.name}が${show(rates(b)[0])}（集計期間: ${period} 出典: ${location.href}）`);
  });

  // 見出しはボタンにして、読み上げでも押せることと並び順が分かるようにする
  const headers = [...table.tHead.querySelectorAll("th[data-course]")];
  headers.forEach((th) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sort-btn";
    button.textContent = th.textContent;
    th.replaceChildren(button);
    button.addEventListener("click", () => {
      const i = Number(th.dataset.course) - 1;
      table.tBodies[0].append(...[...rows].sort((x, y) => (rates(y)[i] ?? -1) - (rates(x)[i] ?? -1)));
      headers.forEach((other) => other.removeAttribute("aria-sort"));
      th.setAttribute("aria-sort", "descending");
    });
  });

  readHash();
})();
