(() => {
  "use strict";

  const COLUMNS = [
    "WAREHOUSE_ID",
    "FBM_ISSUE_ID",
    "FBM_ISSUE_CREATED_DATE",
    "INVENTORY_ID",
    "ITEM_TITLE",
    "FBM_ISSUE_CURRENT_QTY",
    "FBM_ISSUE_CURRENT_INSURANCE_COST_USD_AMT",
    "INBOUND_SHIPMENT",
    "DESTINO_ORIGEM",
    "END_VALIDAR",
  ];

  const NUMERIC_COLUMNS = new Set([
    "FBM_ISSUE_CURRENT_QTY",
    "FBM_ISSUE_CURRENT_INSURANCE_COST_USD_AMT",
  ]);

  const state = {
    rows: [],
    filtered: [],
    sortKey: "FBM_ISSUE_CURRENT_INSURANCE_COST_USD_AMT",
    sortDir: "desc",
    search: "",
    destino: "",
  };

  const el = (id) => document.getElementById(id);

  // ---------- CSV parsing (handles quoted fields, commas, escaped quotes) ----------
  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += c;
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ""));
  }

  function rowsFromCSV(text) {
    const raw = parseCSV(text);
    if (raw.length === 0) return [];
    const headers = raw[0].map((h) => h.trim().toUpperCase());
    const out = [];
    for (let i = 1; i < raw.length; i++) {
      const values = raw[i];
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = values[idx] !== undefined ? values[idx] : "";
      });
      NUMERIC_COLUMNS.forEach((key) => {
        const n = parseFloat(String(obj[key]).replace(",", "."));
        obj[key] = Number.isFinite(n) ? n : 0;
      });
      out.push(obj);
    }
    return out;
  }

  // ---------- Formatting ----------
  const fmtInt = (n) => new Intl.NumberFormat("pt-BR").format(Math.round(n));
  const fmtUSD = (n) =>
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" }).format(n);

  // ---------- Rendering ----------
  function populateDestinoFilter(rows) {
    const select = el("destinoFilter");
    const current = select.value;
    const values = Array.from(
      new Set(rows.map((r) => r.DESTINO_ORIGEM || "").filter((v) => v !== ""))
    ).sort();
    select.innerHTML = '<option value="">Todos os destinos/origens</option>';
    values.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v;
      opt.textContent = v;
      select.appendChild(opt);
    });
    if (values.includes(current)) select.value = current;
  }

  function applyFilters() {
    const search = state.search.trim().toLowerCase();
    state.filtered = state.rows.filter((r) => {
      if (state.destino && r.DESTINO_ORIGEM !== state.destino) return false;
      if (!search) return true;
      return [r.ITEM_TITLE, r.INVENTORY_ID, r.FBM_ISSUE_ID]
        .join(" ")
        .toLowerCase()
        .includes(search);
    });
    sortFiltered();
    renderStats();
    renderChart();
    renderTable();
  }

  function sortFiltered() {
    const { sortKey, sortDir } = state;
    const dir = sortDir === "asc" ? 1 : -1;
    state.filtered.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (NUMERIC_COLUMNS.has(sortKey)) return (av - bv) * dir;
      return String(av || "").localeCompare(String(bv || "")) * dir;
    });
  }

  function renderStats() {
    const rows = state.filtered;
    const totalQty = rows.reduce((s, r) => s + (r.FBM_ISSUE_CURRENT_QTY || 0), 0);
    const totalCost = rows.reduce(
      (s, r) => s + (r.FBM_ISSUE_CURRENT_INSURANCE_COST_USD_AMT || 0),
      0
    );
    const pendingAddr = rows.filter((r) => r.END_VALIDAR && r.END_VALIDAR.trim() !== "").length;

    el("statIssues").textContent = fmtInt(rows.length);
    el("statQty").textContent = fmtInt(totalQty);
    el("statCost").textContent = fmtUSD(totalCost);
    el("statAddr").textContent = fmtInt(pendingAddr);
  }

  function renderChart() {
    const container = el("chart");
    const rows = state.filtered;

    if (rows.length === 0) {
      container.innerHTML = '<p class="empty-state text-muted">Carregue um CSV para ver o gráfico.</p>';
      return;
    }

    const byDestino = new Map();
    rows.forEach((r) => {
      const key = r.DESTINO_ORIGEM && r.DESTINO_ORIGEM.trim() !== "" ? r.DESTINO_ORIGEM : "Não identificado";
      byDestino.set(key, (byDestino.get(key) || 0) + (r.FBM_ISSUE_CURRENT_INSURANCE_COST_USD_AMT || 0));
    });

    const top = Array.from(byDestino.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    const maxVal = Math.max(...top.map((d) => d[1]), 1);
    const rowH = 32;
    const barH = 16;
    const chartW = 640;
    const labelW = 160;
    const plotW = chartW - labelW - 90;
    const chartH = top.length * rowH + 10;

    let svg = `<svg viewBox="0 0 ${chartW} ${chartH}" preserveAspectRatio="xMinYMin meet" xmlns="http://www.w3.org/2000/svg">`;

    // gridlines at 0/25/50/75/100%
    for (let f = 0; f <= 1; f += 0.25) {
      const x = labelW + plotW * f;
      svg += `<line class="chart-gridline" x1="${x}" y1="0" x2="${x}" y2="${chartH - 10}" />`;
    }

    top.forEach(([name, value], i) => {
      const y = i * rowH + 6;
      const w = Math.max((value / maxVal) * plotW, 2);
      const label = name.length > 20 ? name.slice(0, 19) + "…" : name;
      svg += `
        <text class="chart-row-label" x="${labelW - 10}" y="${y + barH / 2 + 4}" text-anchor="end">${escapeXML(label)}</text>
        <rect class="chart-bar" x="${labelW}" y="${y}" width="${w}" height="${barH}" rx="4" />
        <text class="chart-value-label" x="${labelW + w + 8}" y="${y + barH / 2 + 4}">${escapeXML(fmtUSD(value))}</text>
        <title>${escapeXML(name)}: ${escapeXML(fmtUSD(value))}</title>
      `;
    });

    svg += "</svg>";
    container.innerHTML = svg;
  }

  function escapeXML(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderTable() {
    const tbody = el("tableBody");
    const rows = state.filtered;

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-state text-muted">Nenhum registro encontrado.</td></tr>';
    } else {
      tbody.innerHTML = rows
        .map(
          (r) => `
        <tr>
          <td>${escapeXML(r.FBM_ISSUE_ID)}</td>
          <td>${escapeXML(r.FBM_ISSUE_CREATED_DATE)}</td>
          <td>${escapeXML(r.INVENTORY_ID)}</td>
          <td class="truncate" title="${escapeXML(r.ITEM_TITLE)}">${escapeXML(r.ITEM_TITLE)}</td>
          <td class="num">${fmtInt(r.FBM_ISSUE_CURRENT_QTY)}</td>
          <td class="num">${fmtUSD(r.FBM_ISSUE_CURRENT_INSURANCE_COST_USD_AMT)}</td>
          <td>${escapeXML(r.INBOUND_SHIPMENT)}</td>
          <td>${escapeXML(r.DESTINO_ORIGEM)}</td>
          <td class="truncate" title="${escapeXML(r.END_VALIDAR)}">${escapeXML(r.END_VALIDAR)}</td>
        </tr>
      `
        )
        .join("");
    }

    document.querySelectorAll("#dataTable thead th").forEach((th) => {
      th.removeAttribute("aria-sort");
      if (th.dataset.key === state.sortKey) {
        th.setAttribute("aria-sort", state.sortDir === "asc" ? "ascending" : "descending");
      }
    });

    el("rowCount").textContent = `${fmtInt(rows.length)} de ${fmtInt(state.rows.length)} registros`;
  }

  // ---------- File loading ----------
  function handleFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.rows = rowsFromCSV(String(reader.result));
      el("fileStatus").textContent = `${file.name} — ${fmtInt(state.rows.length)} linhas`;
      populateDestinoFilter(state.rows);
      applyFilters();
    };
    reader.onerror = () => {
      el("fileStatus").textContent = "Falha ao ler o arquivo.";
    };
    reader.readAsText(file, "utf-8");
  }

  // ---------- Theme ----------
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    el("themeToggleIcon").textContent = theme === "dark" ? "☀️" : "🌙";
    el("themeToggleLabel").textContent = theme === "dark" ? "Claro" : "Escuro";
    localStorage.setItem("auditoriarz-theme", theme);
  }

  function initTheme() {
    const saved = localStorage.getItem("auditoriarz-theme");
    applyTheme(saved === "dark" || saved === "light" ? saved : "light");
  }

  // ---------- Events ----------
  function initEvents() {
    el("fileInput").addEventListener("change", (e) => handleFile(e.target.files[0]));

    const dropZone = el("dropZone");
    dropZone.addEventListener("click", (e) => {
      if (e.target.closest("label, input")) return;
      el("fileInput").click();
    });
    ["dragenter", "dragover"].forEach((evt) =>
      dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropZone.classList.add("is-dragover");
      })
    );
    ["dragleave", "drop"].forEach((evt) =>
      dropZone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropZone.classList.remove("is-dragover");
      })
    );
    dropZone.addEventListener("drop", (e) => {
      const file = e.dataTransfer.files[0];
      if (file) handleFile(file);
    });

    el("searchInput").addEventListener("input", (e) => {
      state.search = e.target.value;
      applyFilters();
    });

    el("destinoFilter").addEventListener("change", (e) => {
      state.destino = e.target.value;
      applyFilters();
    });

    document.querySelectorAll("#dataTable thead th").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.key;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          state.sortDir = "asc";
        }
        sortFiltered();
        renderTable();
      });
    });

    el("exportBtn").addEventListener("click", exportFilteredCSV);

    el("themeToggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "dark" ? "light" : "dark");
    });
  }

  function exportFilteredCSV() {
    if (state.filtered.length === 0) return;
    const header = COLUMNS.join(",");
    const lines = state.filtered.map((r) =>
      COLUMNS.map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(",")
    );
    const csv = [header, ...lines].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "shortage_brmg01_filtrado.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function loadSQLPreview() {
    try {
      const res = await fetch("query.sql");
      if (res.ok) el("sqlBox").textContent = await res.text();
    } catch {
      el("sqlBox").textContent = "Não foi possível carregar query.sql (abra o arquivo diretamente).";
    }
  }

  initTheme();
  initEvents();
  loadSQLPreview();
})();
