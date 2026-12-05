/*
 * year-ring-card — a calendar year, or the year to today, as a ring of equal-angle day
 * slices, each coloured by a threshold test against Home Assistant long-term
 * statistics (so it keeps working long after the recorder purge window).
 *
 * Zero dependencies, no build step. https://github.com/matban666/year-ring-card
 */

const VERSION = "2.3.0";
const REFRESH_MS = 15 * 60 * 1000;
const STAT_TYPES = ["min", "max", "mean", "sum", "change"];
const OPERATORS = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
};

const DEFAULTS = {
  title: "",
  entity: "",
  mode: "threshold", // threshold (binary) | scale (gradient) | balance (two entities either side of a zero ring)
  range: "calendar_year",
  year: null,
  direction: "clockwise",
  anchor: null, // new_year | now; default depends on range
  anchor_angle: null,
  stat_type: "min",
  operator: "<=",
  threshold: 10,
  unit: null,
  valid_min: null,
  valid_max: null,
  inner_radius: 72,
  gap_angle: 0.25,
  bars: false, // false | true (bar from the inner ring to the value) | "min_max" (daily min to max)
  scale_min: null, // null = auto from the period shown
  scale_max: null,
  min_color: "#3b82f6",
  max_color: "#ef4444",
  active_color: "var(--warning-color, #f59e0b)",
  inactive_color: "rgba(148,163,184,0.2)",
  no_data_color: "rgba(148,163,184,0.06)",
  show_month_ticks: true,
  show_month_labels: true,
  show_center_summary: true,
  highlight_today: true,
  slice_more_info: false,
  show_navigation: true,
  show_range_toggle: true,
  // balance mode
  export_entity: "",
  balance_view: "absolute", // absolute (both bars) | net (one bar, import - export)
  import_side: "outer", // which side of the zero ring import goes
  import_color: "#ef4444",
  export_color: "#22c55e",
  show_balance_toggle: true,
};

// Options that only mean something in one mode. Set in the other, they're
// ignored and the card says so.
const THRESHOLD_ONLY = ["operator", "threshold", "active_color", "inactive_color"];
const SCALE_ONLY = ["min_color", "max_color"];
const SCALE_RANGE = ["scale_min", "scale_max"]; // scale mode, or bars in either mode
const BALANCE_ONLY = ["export_entity", "balance_view", "import_side", "import_color", "export_color", "show_balance_toggle"];

const ignoredKeys = (config) => {
  const has = (k) => config[k] !== undefined && config[k] !== null && config[k] !== "";
  const mode = config.mode || "threshold";
  if (mode === "balance") return [...THRESHOLD_ONLY, ...SCALE_ONLY, "scale_min", "bars"].filter(has);
  const out = mode === "scale" ? THRESHOLD_ONLY.filter(has) : SCALE_ONLY.filter(has);
  if (mode !== "scale" && !config.bars) out.push(...SCALE_RANGE.filter(has));
  out.push(...BALANCE_ONLY.filter(has));
  return out;
};

// v1 option names, rewritten to v2. The card rejects them with a pointer to
// the fix; the visual editor rewrites them when it opens.
const migrate = (config) => {
  const c = { ...config };
  const notes = [];
  if (c.range === "calendar" || c.range === "rolling") {
    notes.push(`range: ${c.range} is now range: ${c.range}_year`);
    c.range = `${c.range}_year`;
  }
  if ("start_angle" in c) {
    notes.push("start_angle is now anchor_angle");
    if (c.anchor_angle === undefined) c.anchor_angle = c.start_angle;
    delete c.start_angle;
  }
  if ("slice_length" in c) {
    notes.push(`slice_length: ${c.slice_length} is now ${c.slice_length === "value" ? "bars: true" : "the default (remove it)"}`);
    if (c.slice_length === "value") c.bars = true;
    delete c.slice_length;
  }
  return { config: c, notes };
};

// Keys whose change forces an immediate re-fetch.
const FETCH_KEYS = ["entity", "export_entity", "mode", "range", "year", "threshold", "stat_type", "operator", "valid_min", "valid_max"];

const pad = (n) => String(n).padStart(2, "0");
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) => {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

// Angle in degrees, measured clockwise from 12 o'clock.
const polar = (cx, cy, r, deg) => {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.sin(rad), cy - r * Math.cos(rad)];
};
const f = (n) => n.toFixed(3);

class YearRingCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._cache = new Map(); // `${entity}|${year}` -> { byDate, fetchedAt, unit, error }
    this._inflight = new Set();
    this._renderedKey = null;
    this._gen = 0; // bumped on config changes so in-flight fetches for old settings are dropped
    this._rangeOverride = null; // range picked with the on-card toggle
    this._offset = 0; // years stepped back (<= 0) or forward from the configured period
    this._viewOverride = null; // absolute/net picked with the on-card toggle (balance mode)
  }

  static async getConfigElement() {
    await loadHaForm();
    return document.createElement("year-ring-card-editor");
  }

  static getStubConfig(hass) {
    const states = (hass && hass.states) || {};
    const pick =
      Object.keys(states).find(
        (id) => id.startsWith("sensor.") && states[id].attributes.device_class === "battery" && states[id].attributes.state_class
      ) ||
      Object.keys(states).find((id) => id.startsWith("sensor.") && states[id].attributes.state_class) ||
      "";
    return { entity: pick, stat_type: "min", operator: "<=", threshold: 10 };
  }

  setConfig(config) {
    if (!config || typeof config !== "object") throw new Error("Invalid configuration");
    const { notes } = migrate(config);
    if (notes.length)
      throw new Error(`Year Ring Card v2 renamed some options: ${notes.join("; ")}. Open the visual editor to update them automatically.`);
    const c = { ...DEFAULTS, ...config };
    this._ignored = ignoredKeys(config);

    c.year = num(c.year, null);
    if (c.year !== null) c.year = Math.trunc(c.year);
    if (c.range !== "calendar_year" && c.range !== "rolling_year")
      throw new Error("range must be calendar_year or rolling_year");
    // Unset anchor follows the range in force, including one picked on the card.
    if (c.anchor != null && c.anchor !== "new_year" && c.anchor !== "now")
      throw new Error("anchor must be new_year or now");
    c.anchor_angle = num(c.anchor_angle, 0);
    c.direction = c.direction === "anticlockwise" ? "anticlockwise" : "clockwise";
    // Balance mode plots daily totals, so it defaults to the daily change of a counter.
    if (c.mode === "balance" && config.stat_type === undefined) c.stat_type = "change";
    if (!STAT_TYPES.includes(c.stat_type)) throw new Error(`stat_type must be one of: ${STAT_TYPES.join(", ")}`);
    if (!(c.operator in OPERATORS)) throw new Error(`operator must be one of: ${Object.keys(OPERATORS).join(" ")}`);
    if (!["threshold", "scale", "balance"].includes(c.mode)) throw new Error("mode must be threshold, scale or balance");
    if (c.balance_view !== "absolute" && c.balance_view !== "net") throw new Error("balance_view must be absolute or net");
    if (c.import_side !== "outer" && c.import_side !== "inner") throw new Error("import_side must be outer or inner");
    c.threshold = num(c.threshold, NaN);
    if (c.mode === "threshold" && !Number.isFinite(c.threshold)) throw new Error("threshold must be a number");
    if (c.bars !== true && c.bars !== false && c.bars !== "min_max") throw new Error("bars must be true, false or min_max");
    c.scale_min = num(c.scale_min, null);
    c.scale_max = num(c.scale_max, null);
    if (c.scale_min !== null && c.scale_max !== null && c.scale_min >= c.scale_max)
      throw new Error("scale_min must be less than scale_max");
    c.valid_min = num(c.valid_min, null);
    c.valid_max = num(c.valid_max, null);
    c.inner_radius = clamp(num(c.inner_radius, 72), 20, 92);
    c.gap_angle = Math.max(0, num(c.gap_angle, 0.25)); // upper clamp depends on day count; applied in render

    const prev = this._config;
    const refetch = !prev || FETCH_KEYS.some((k) => prev[k] !== c[k]);
    this._config = c;
    if (refetch) {
      this._cache.clear(); // every cached year is stale under the new settings
      this._inflight.clear();
      this._gen++;
      this._offset = 0;
      this._rangeOverride = null;
      this._viewOverride = null;
    }
    this._renderedKey = null;
    if (this._hass) {
      if (refetch) this._fetch(true);
      this._render();
    }
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this._config) return;
    this._fetch(false);
    // Re-render only when something visible changed (data, day, or first paint),
    // not on every state update elsewhere in HA.
    if (first || this._renderedKey !== this._stateKey()) this._render();
  }

  getCardSize() {
    return 6;
  }

  getGridOptions() {
    return { columns: 6, rows: 6, min_columns: 3, min_rows: 3 };
  }

  // The [first, last] local dates shown. Calendar: 1 Jan to 31 Dec of the year.
  // Rolling: the day after this date last year through today (365 or 366 days).
  // Shifted by this._offset whole years for the navigation arrows.
  _rangeMode() {
    return this._rangeOverride || this._config.range;
  }

  _anchor() {
    return this._config.anchor ?? (this._rangeMode() === "rolling_year" ? "now" : "new_year");
  }

  _balance() {
    return this._config.mode === "balance";
  }

  _view() {
    return this._viewOverride || this._config.balance_view;
  }

  _toggleView(view) {
    if (view === this._view()) return;
    this._viewOverride = view === this._config.balance_view ? null : view;
    this._render();
  }

  // Switch calendar <-> rolling, keeping the year in view: calendar year Y maps
  // to the rolling year ending on today's date in Y, and back.
  _toggleRange(mode) {
    const cur = this._rangeMode();
    if (mode === cur) return;
    const now = new Date().getFullYear();
    const calBase = this._config.year ?? now;
    const endYear = cur === "rolling_year" ? now + this._offset : calBase + this._offset;
    this._rangeOverride = mode === this._config.range ? null : mode;
    const base = mode === "rolling_year" ? now : calBase;
    this._offset = Math.min(endYear, now) - base; // never past the period holding today
    this._render();
    this._fetch(false);
  }

  _range(offset = this._offset) {
    const now = new Date();
    if (this._rangeMode() === "rolling_year") {
      const y = now.getFullYear() + offset;
      const m = now.getMonth();
      const d = now.getDate();
      const first = new Date(y - 1, m, d + 1);
      const last = new Date(y, m, d);
      return { first, last, label: `${this._fmtDate(first)} – ${this._fmtDate(last)}` };
    }
    const year = (this._config.year ?? now.getFullYear()) + offset;
    return { first: new Date(year, 0, 1), last: new Date(year, 11, 31), label: String(year) };
  }

  _fmtDate(d) {
    const lang = this._hass && (this._hass.locale?.language || this._hass.language);
    try {
      return d.toLocaleDateString(lang, { day: "numeric", month: "short", year: "numeric" });
    } catch (_) {
      return d.toDateString();
    }
  }

  // Forward stops at the period containing today; back is unlimited.
  _canGoForward(offset = this._offset) {
    const today = new Date();
    const next = this._range(offset + 1);
    return next.first.getTime() <= new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  }

  _step(delta) {
    if (delta > 0 && !this._canGoForward()) return;
    this._offset += delta;
    this._render();
    this._fetch(false);
  }

  _cacheKey() {
    const { first, last } = this._range();
    const ent = this._balance() ? `${this._config.entity}+${this._config.export_entity}` : this._config.entity;
    return `${ent}|${dateKey(first)}|${dateKey(last)}`;
  }

  _stateKey() {
    const entry = this._cache.get(this._cacheKey());
    return `${this._cacheKey()}|${entry ? entry.fetchedAt : "-"}|${dateKey(new Date())}`;
  }

  async _fetch(force) {
    const { entity } = this._config;
    if (!entity || !this._hass) return;
    const balance = this._balance();
    const exportEntity = this._config.export_entity;
    if (balance && !exportEntity) return;
    const key = this._cacheKey();
    const entry = this._cache.get(key);
    if (this._inflight.has(key)) return;
    const { first, last } = this._range();
    // Finished periods never change, so once cached they are never refetched.
    const finished = last.getTime() < new Date(new Date().setHours(0, 0, 0, 0)).getTime();
    if (!force && entry && ((finished && !entry.error) || Date.now() - entry.fetchedAt < REFRESH_MS)) return;
    const gen = this._gen;

    const firstKey = dateKey(first);
    const lastKey = dateKey(last);
    const { stat_type, valid_min, valid_max } = this._config;
    const filtering = valid_min !== null || valid_max !== null;
    // A daily min/max/mean already contains any bad reading, so with a valid
    // range we rebuild each day from hourly statistics (also kept forever).
    const hourly = !balance && filtering && ["min", "max", "mean"].includes(stat_type);
    const ids = balance ? [entity, exportEntity] : [entity];
    this._inflight.add(key);
    try {
      const [stats, meta] = await Promise.all([
        this._hass.callWS({
          type: "recorder/statistics_during_period",
          start_time: first.toISOString(),
          end_time: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).toISOString(),
          statistic_ids: ids,
          period: hourly ? "hour" : "day",
          types: hourly ? ["min", "max", "mean"] : STAT_TYPES,
        }),
        this._hass
          .callWS({ type: "recorder/get_statistics_metadata", statistic_ids: ids })
          .catch(() => []),
      ]);
      if (gen !== this._gen) return; // settings changed while this was in flight
      const ok = (v) =>
        v !== null && v !== undefined && Number.isFinite(Number(v)) &&
        (valid_min === null || Number(v) >= valid_min) && (valid_max === null || Number(v) <= valid_max);
      const byDate = new Map();
      // Balance: one { imp, exp } per day, each the day's statistic for its entity
      // (null when missing or outside the valid range).
      if (balance) {
        [["imp", entity], ["exp", exportEntity]].forEach(([side, id]) => {
          for (const item of (stats && stats[id]) || []) {
            const k = dateKey(new Date(typeof item.start === "string" ? item.start : Number(item.start)));
            if (k < firstKey || k > lastKey) continue;
            const day = byDate.get(k) || { imp: null, exp: null, ignored: 0 };
            if (ok(item[stat_type])) day[side] = Number(item[stat_type]);
            else if (item[stat_type] !== null && item[stat_type] !== undefined) day.ignored++;
            byDate.set(k, day);
          }
        });
      }
      for (const item of (!balance && stats && stats[entity]) || []) {
        const d = new Date(typeof item.start === "string" ? item.start : Number(item.start));
        const k = dateKey(d);
        if (k < firstKey || k > lastKey) continue;
        if (!hourly) {
          if (filtering && !ok(item[stat_type])) byDate.set(k, { ignoredDay: true });
          else byDate.set(k, item);
          continue;
        }
        const day = byDate.get(k) || { min: null, max: null, mean: null, _sum: 0, _n: 0, ignored: 0 };
        const mn = Number(item.min);
        const mx = Number(item.max);
        const minOk = ok(item.min);
        const maxOk = ok(item.max);
        if (!minOk || !maxOk) day.ignored++;
        // If an hour's min is bad, its max (if good) is still a real reading
        // and can only be >= the true low, so it never causes a false trigger.
        const lo = minOk ? mn : maxOk ? mx : null;
        const hi = maxOk ? mx : minOk ? mn : null;
        if (lo !== null) day.min = day.min === null ? lo : Math.min(day.min, lo);
        if (hi !== null) day.max = day.max === null ? hi : Math.max(day.max, hi);
        if (minOk && maxOk && ok(item.mean)) {
          day._sum += Number(item.mean);
          day._n++;
          day.mean = day._sum / day._n;
        }
        byDate.set(k, day);
      }
      const m = Array.isArray(meta) ? meta.find((x) => x.statistic_id === entity) || meta[0] : null;
      this._cache.set(key, {
        byDate,
        fetchedAt: Date.now(),
        hasMeta: !!m,
        unit: m ? m.statistics_unit_of_measurement || m.display_unit_of_measurement : null,
        error: null,
      });
    } catch (err) {
      if (gen !== this._gen) return;
      this._cache.set(key, {
        byDate: new Map(),
        fetchedAt: Date.now(),
        error: (err && (err.message || err.code)) || String(err),
      });
    } finally {
      if (gen === this._gen) this._inflight.delete(key);
    }
    if (key === this._cacheKey()) this._render();
  }

  _fmtVal(v, withUnit = true) {
    const lang = this._hass && (this._hass.locale?.language || this._hass.language);
    const dp = Math.abs(v) >= 100 ? 0 : 1;
    let out;
    try {
      out = Number(v.toFixed(dp)).toLocaleString(lang, { minimumFractionDigits: dp, maximumFractionDigits: dp });
    } catch (_) {
      out = v.toFixed(dp);
    }
    const unit = this._lastUnit;
    if (!withUnit || !unit) return out;
    return out + (unit === "%" || unit.startsWith("°") ? "" : " ") + unit;
  }

  // Colour-scale ends: configured, or the lowest/highest value in the period shown.
  _scaleRange(days) {
    const rec = days.filter((d) => d.recorded);
    // min_max bars span each day's min to max, so the auto scale covers those.
    const vals =
      this._config.bars === "min_max"
        ? rec.flatMap((d) => [d.stats.min ?? d.value, d.stats.max ?? d.value])
        : rec.map((d) => d.value);
    let lo = this._config.scale_min ?? (vals.length ? Math.min(...vals) : 0);
    let hi = this._config.scale_max ?? (vals.length ? Math.max(...vals) : 1);
    if (hi < lo) [lo, hi] = [hi, lo]; // one end fixed, the other auto past it
    return { lo, hi };
  }

  _unit(entry) {
    if (this._config.unit != null) return String(this._config.unit);
    const st = this._hass && this._hass.states[this._config.entity];
    return (st && st.attributes.unit_of_measurement) || (entry && entry.unit) || "";
  }

  _days() {
    const { first, last } = this._range();
    const lastTime = last.getTime();
    const entry = this._cache.get(this._cacheKey());
    const today = new Date();
    const todayKey = dateKey(today);
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const { stat_type, operator, threshold } = this._config;
    const test = OPERATORS[operator];
    const days = [];
    for (let i = 0; ; i++) {
      // calendar arithmetic, immune to DST
      const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i);
      if (date.getTime() > lastTime) break;
      const key = dateKey(date);
      const item = entry && entry.byDate.get(key);
      if (this._balance()) {
        const future = date.getTime() > todayStart;
        const imp = !future && item && item.imp !== null ? item.imp : null;
        const exp = !future && item && item.exp !== null ? item.exp : null;
        const recorded = imp !== null || exp !== null;
        const net = recorded ? (imp ?? 0) - (exp ?? 0) : null;
        const ignored = item && item.ignored ? "value outside valid range ignored" : "";
        days.push({ i, date, key, value: net, recorded, imp, exp, net, stats: { min: null, max: null, mean: null }, state: null, ignored, isToday: key === todayKey });
        continue;
      }
      const raw = item ? item[stat_type] : null;
      const value = raw === null || raw === undefined || raw === "" ? null : Number(raw);
      const future = date.getTime() > todayStart;
      const recorded = !future && Number.isFinite(value);
      const state = recorded && this._config.mode === "threshold" ? test(value, threshold) : null;
      const ignored = item ? (item.ignoredDay ? "value outside valid range" : item.ignored ? `${item.ignored} h of bad readings ignored` : "") : "";
      // All three daily stats, for the centre summary (true average/lowest/highest).
      const stat = (k) => (recorded && item && Number.isFinite(Number(item[k])) && item[k] !== null ? Number(item[k]) : null);
      const stats = { min: stat("min"), max: stat("max"), mean: stat("mean") };
      days.push({ i, date, key, value: recorded ? value : null, recorded, stats, state, ignored, isToday: key === todayKey });
    }
    return days;
  }

  _render() {
    if (!this._config) return;
    const root = this.shadowRoot;
    const c = this._config;

    if (!c.entity) {
      root.innerHTML = `${this._style()}<ha-card><div class="placeholder">
        <div class="ph-title">Year Ring Card</div>
        <div>Set an <code>entity</code> with long-term statistics to get started.</div></div></ha-card>`;
      this._renderedKey = null;
      return;
    }
    if (!this._hass) return;
    if (this._balance() && !c.export_entity) {
      root.innerHTML = `${this._style()}<ha-card><div class="placeholder">
        <div class="ph-title">${esc(c.title || "Year Ring Card")}</div>
        <div>Balance mode needs an <code>export_entity</code> as well as <code>entity</code> (import).</div></div></ha-card>`;
      this._renderedKey = null;
      return;
    }

    const entry = this._cache.get(this._cacheKey());
    const stateObj = this._hass.states[c.entity];
    let notice = "";
    if (entry && entry.error) {
      notice = `<div class="notice error">Could not load statistics for <b>${esc(c.entity)}</b>: ${esc(entry.error)}</div>`;
    } else if (entry && entry.byDate.size === 0) {
      notice =
        !stateObj && !entry.hasMeta
          ? `<div class="notice error">Entity <b>${esc(c.entity)}</b> not found and has no long-term statistics.</div>`
          : `<div class="notice">No long-term statistics for <b>${esc(c.entity)}</b> in ${esc(this._range().label)}.${this._offset === 0 ? " The entity needs a <code>state_class</code>." : ""}</div>`;
    }
    if (this._ignored.length) {
      notice += `<div class="notice">Not used with these settings: ${this._ignored.map((k) => `<code>${esc(k)}</code>`).join(", ")}.</div>`;
    }

    const days = this._days();
    const loading = !entry;
    this._lastDays = days;
    this._lastUnit = this._unit(entry);

    const title = c.title ? `<div class="title" role="button" tabindex="0">${esc(c.title)}</div>` : "";
    const chevron = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
    const nav = c.show_navigation
      ? `<div class="nav">
          <button class="prev" aria-label="Previous year">${chevron("M15.41 16.58 10.83 12l4.58-4.59L14 6l-6 6 6 6z")}</button>
          <span class="period">${esc(this._range().label)}</span>
          <button class="next" aria-label="Next year"${this._canGoForward() ? "" : " disabled"}>${chevron("M8.59 16.58 13.17 12 8.59 7.41 10 6l6 6-6 6z")}</button>
        </div>`
      : "";
    const mode = this._rangeMode();
    const seg = (m, label, tip) =>
      `<button data-range="${m}" title="${tip}" aria-pressed="${m === mode}"${m === mode ? ' class="on"' : ""}>${label}</button>`;
    const rangeToggle = c.show_range_toggle
      ? `<div class="range-toggle" role="group" aria-label="Range">${seg("calendar_year", "Year", "Calendar year")}${seg("rolling_year", "12 mo", "Last 12 months")}</div>`
      : "";
    const view = this._view();
    const vseg = (v, label, tip) =>
      `<button data-view="${v}" title="${tip}" aria-pressed="${v === view}"${v === view ? ' class="on"' : ""}>${label}</button>`;
    const viewToggle = this._balance() && c.show_balance_toggle
      ? `<div class="range-toggle view-toggle" role="group" aria-label="Balance">${vseg("absolute", "Both", "Import and export")}${vseg("net", "Net", "Import minus export")}</div>`
      : "";
    const toggle = rangeToggle || viewToggle ? `<div class="toggles">${viewToggle}${rangeToggle}</div>` : "";
    // Title and toggle share the top row (the toggle wraps below a long title,
    // still right-aligned); the period navigation always gets its own row so
    // the toggle doesn't move as the period label changes width.
    const top = title || toggle ? `<div class="top">${title}${toggle}</div>` : "";
    const navRow = nav ? `<div class="nav-row${top ? "" : " nav-only"}">${nav}</div>` : "";
    const header = top || navRow ? `<div class="header">${top}${navRow}</div>` : "";
    root.innerHTML = `${this._style()}<style class="focus"></style><ha-card>
      ${header}
      <div class="wrap">
        ${this._svg(days, loading)}
        <div class="tooltip" hidden></div>
      </div>
      ${notice}
    </ha-card>`;
    this._bind();
    this._renderedKey = this._stateKey();
  }

  _svg(days, loading) {
    const c = this._config;
    const total = days.length;
    const step = 360 / total;
    const gap = clamp(c.gap_angle, 0, step * 0.45);
    const dir = c.direction === "anticlockwise" ? -1 : 1;
    const S = 200;
    const cx = S / 2;
    const cy = S / 2;
    const outerR = c.show_month_labels ? 82 : 94;
    const innerR = (outerR * c.inner_radius) / 100;

    // Day i spans [start, start + step] in the travel direction. Normalise to
    // lo < hi so every wedge is drawn as a clockwise arc regardless of direction.
    // Angle of position x, counted in days from the start of the range. The
    // anchor point (1 Jan 00:00, or the end of today) sits at anchor_angle.
    const anchorAt = this._anchorIndex(days);
    const pos = (x) => c.anchor_angle + dir * (x - anchorAt) * step;
    const span = (i) => {
      const a = pos(i);
      const b = pos(i + 1);
      return [Math.min(a, b), Math.max(a, b)];
    };
    const boundary = (i) => pos(i);
    const centre = (i) => pos(i + 0.5);

    const byLength = !!c.bars;
    const spans = c.bars === "min_max";
    const range = c.mode === "scale" || byLength ? this._scaleRange(days) : null;
    const scale = c.mode === "scale" ? range : null;
    const frac = (v) => (range.hi > range.lo ? clamp((v - range.lo) / (range.hi - range.lo), 0, 1) : 0.5);
    // color-mix accepts any CSS colour, including theme variables.
    const mix = (t) => `color-mix(in oklab, ${c.max_color} ${f(t * 100)}%, ${c.min_color})`;
    const colour = (d) => {
      if (scale) {
        if (!d.recorded) return c.no_data_color;
        return mix(frac(d.value));
      }
      return d.state === true ? c.active_color : d.state === false ? c.inactive_color : c.no_data_color;
    };

    const wedge = (r0, r1, a0, a1) => {
      const [ox0, oy0] = polar(cx, cy, r1, a0);
      const [ox1, oy1] = polar(cx, cy, r1, a1);
      const [ix1, iy1] = polar(cx, cy, r0, a1);
      const [ix0, iy0] = polar(cx, cy, r0, a0);
      return (
        `M${f(ox0)} ${f(oy0)}A${f(r1)} ${f(r1)} 0 0 1 ${f(ox1)} ${f(oy1)}` +
        `L${f(ix1)} ${f(iy1)}A${f(r0)} ${f(r0)} 0 0 0 ${f(ix0)} ${f(iy0)}Z`
      );
    };
    // In value-length mode a recorded day's bar is never shorter than this, so
    // a day at the minimum is still distinguishable from a day with no data.
    const minBar = Math.min(1, (outerR - innerR) * 0.04);
    const innerFloor = innerR * 0.72; // deepest an under-range bar may reach
    // scale_min sits on the inner ring and scale_max on the outer ring. Values
    // beyond them overshoot: inward below the inner ring, outward past the
    // outer ring, up to a limit that keeps clear of the centre figures and
    // the card edge.
    const radius = (v) => {
      const t = range.hi > range.lo ? (v - range.lo) / (range.hi - range.lo) : 0.5;
      return clamp(innerR + t * (outerR - innerR), innerFloor, S / 2 - 0.5);
    };
    // min_max bars in scale mode share one radial gradient, so every point of a
    // bar is coloured by the value at that radius.
    const gradId = "yrc-span";
    let defs = "";
    if (spans && scale) {
      const stops = [];
      for (let k = 0; k <= 4; k++) {
        const t = k / 4;
        stops.push(`<stop offset="${f((innerR + t * (outerR - innerR)) / (S / 2))}" style="stop-color:${esc(mix(t))}"/>`);
      }
      defs = `<defs><radialGradient id="${gradId}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${S / 2}">${stops.join("")}</radialGradient></defs>`;
    }
    let wedges = "";
    let bars = "";
    let zero = "";
    // Balance: a zero ring halfway across the band. Import grows one way from it,
    // export the other (absolute), or a single net bar goes whichever way wins.
    // Both sides share one scale so equal kWh look equal.
    const balance = c.mode === "balance";
    if (balance) {
      const zeroR = (innerR + outerR) / 2;
      const half = (outerR - innerR) / 2;
      const net = this._view() === "net";
      const rec = days.filter((d) => d.recorded);
      const auto = Math.max(0, ...rec.map((d) => (net ? Math.abs(d.net) : Math.max(d.imp ?? 0, d.exp ?? 0))));
      const mag = c.scale_max !== null && c.scale_max > 0 ? c.scale_max : auto || 1;
      this._balanceScale = mag;
      // Past scale_max a bar overshoots a little, like scale bars, but stays on the card.
      const len = (v) => Math.max(minBar, Math.min(v / mag, 1.12) * half);
      const impOut = c.import_side === "outer" ? 1 : -1;
      const bar = (v, sign, colour, a0, a1, m) => {
        if (!(v > 0)) return "";
        const r = zeroR + sign * len(v);
        const [r0, r1] = sign > 0 ? [zeroR, Math.min(r, S / 2 - 0.5)] : [Math.max(r, innerR * 0.72), zeroR];
        return `<path class="bar" data-m="${m}" d="${wedge(r0, r1, a0, a1)}" style="fill:${esc(colour)}"/>`;
      };
      for (const d of days) {
        const [lo, hi] = span(d.i);
        const a0 = lo + gap / 2;
        const a1 = hi - gap / 2;
        const m = monthKey(d.date);
        const cls = `day${d.isToday && c.highlight_today ? " today" : ""}`;
        wedges += `<path class="${cls}" data-i="${d.i}" data-m="${m}" d="${wedge(innerR, outerR, a0, a1)}" style="fill:${esc(c.no_data_color)}"/>`;
        if (!d.recorded) continue;
        if (net) {
          bars += d.net >= 0 ? bar(d.net, impOut, c.import_color, a0, a1, m) : bar(-d.net, -impOut, c.export_color, a0, a1, m);
        } else {
          bars += bar(d.imp, impOut, c.import_color, a0, a1, m) + bar(d.exp, -impOut, c.export_color, a0, a1, m);
        }
      }
      zero = `<circle class="zero" cx="${cx}" cy="${cy}" r="${f(zeroR)}"/>`;
    }
    for (const d of balance ? [] : days) {
      const [lo, hi] = span(d.i);
      const a0 = lo + gap / 2;
      const a1 = hi - gap / 2;
      const cls = `day${d.isToday && c.highlight_today ? " today" : ""}`;
      if (!byLength) {
        wedges += `<path class="${cls}" data-i="${d.i}" data-m="${monthKey(d.date)}" d="${wedge(innerR, outerR, a0, a1)}" style="fill:${esc(colour(d))}"/>`;
        continue;
      }
      // Full-length track (hover target) behind a bar whose length is the value.
      wedges += `<path class="${cls}" data-i="${d.i}" data-m="${monthKey(d.date)}" d="${wedge(innerR, outerR, a0, a1)}" style="fill:${esc(c.no_data_color)}"/>`;
      if (!d.recorded) continue;
      let r0;
      let r1;
      let fill = colour(d);
      if (spans && d.stats.min !== null && d.stats.max !== null) {
        // Floating bar from the day's min to its max; never thinner than a stub.
        r0 = radius(d.stats.min);
        r1 = radius(d.stats.max);
        if (r1 - r0 < minBar) {
          const mid = (r0 + r1) / 2;
          [r0, r1] = [mid - minBar / 2, mid + minBar / 2];
        }
        if (scale) fill = `url(#${gradId})`;
      } else {
        // Bar from the inner ring to the value. A value at scale_min is a dot.
        const r = radius(d.value);
        [r0, r1] = r >= innerR ? [innerR, Math.max(r, innerR + minBar)] : [r, innerR];
      }
      bars += `<path class="bar" data-m="${monthKey(d.date)}" d="${wedge(r0, r1, a0, a1)}" style="fill:${esc(fill)}"/>`;
    }
    // Threshold mode with value lengths: a guide circle where the threshold sits.
    let guide = "";
    if (byLength && c.mode === "threshold" && range.hi > range.lo && c.threshold > range.lo && c.threshold < range.hi) {
      guide = `<circle class="guide" cx="${cx}" cy="${cy}" r="${f(innerR + frac(c.threshold) * (outerR - innerR))}"/>`;
    }

    let ticks = "";
    let labels = "";
    const lang = (this._hass && (this._hass.locale?.language || this._hass.language)) || undefined;
    let monthFmt;
    try {
      monthFmt = new Intl.DateTimeFormat(lang, { month: "short" });
    } catch (_) {
      monthFmt = new Intl.DateTimeFormat(undefined, { month: "short" });
    }
    // Runs of consecutive days in the same month. In rolling mode the first and
    // last runs are partial months either side of the "now" seam.
    const runs = [];
    for (const d of days) {
      const run = runs[runs.length - 1];
      if (run && run.month === d.date.getMonth()) run.len++;
      else runs.push({ first: d.i, len: 1, month: d.date.getMonth(), startsMonth: d.date.getDate() === 1 });
    }
    if (this._rangeMode() === "rolling_year" && c.show_month_ticks) {
      const [x0, y0] = polar(cx, cy, innerR - 5, boundary(0));
      const [x1, y1] = polar(cx, cy, outerR + 5, boundary(0));
      ticks += `<line class="tick seam" x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}"/>`;
    }
    for (const { first, len, month: m, startsMonth } of runs) {
      if (c.show_month_ticks && startsMonth && !(this._rangeMode() === "rolling_year" && first === 0)) {
        const a = boundary(first);
        const [x0, y0] = polar(cx, cy, innerR - 3, a);
        const [x1, y1] = polar(cx, cy, outerR + 3, a);
        ticks += `<line class="tick" x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}"/>`;
      }
      if (c.show_month_labels && len >= 8) {
        const a = pos(first + len / 2);
        const [x, y] = polar(cx, cy, outerR + 9, a);
        const name = monthFmt.format(new Date(2000, m, 1)).replace(/\.$/, "");
        labels += `<text class="month" data-m="${monthKey(days[first].date)}" x="${f(x)}" y="${f(y)}">${esc(name)}</text>`;
      }
    }

    let pip = "";
    const today = days.find((d) => d.isToday);
    if (today && c.highlight_today) {
      const [x, y] = polar(cx, cy, outerR + 2.6, centre(today.i));
      pip = `<circle class="pip" cx="${f(x)}" cy="${f(y)}" r="1.4"/>`;
    }

    this._geom = { cx, cy, innerR, scale, mix, loading };
    const summary = c.show_center_summary ? `<g class="summary">${this._summary(days, null)}</g>` : "";

    return `<svg class="ring" viewBox="0 0 ${S} ${S}" role="img" aria-label="${esc(this._ariaLabel(days))}">
      ${defs}<g class="wedges">${wedges}</g><g class="bars">${bars}</g>${zero}${guide}${ticks}${labels}${pip}${summary}</svg>`;
  }

  // Centre readout for a set of days: the whole period, or one month (with a
  // caption) while that month is hovered.
  _summary(subset, caption) {
    const c = this._config;
    const { cx, cy, innerR, scale, mix, loading } = this._geom;
    const rec = subset.filter((d) => d.recorded);
    const n = rec.length;
    const days = (k) => `${k} day${k === 1 ? "" : "s"}`;
    const text = (cls, y, size, body, extra = "") =>
      `<text class="${cls}" x="${cx}" y="${f(y)}" style="font-size:${f(size)}px${extra}">${esc(body)}</text>`;
    let out = "";

    if (c.mode === "balance") {
      const big = clamp(innerR * 0.3, 7, 26);
      const small = clamp(innerR * 0.13, 4, 10);
      const sum = (k) => rec.reduce((a, d) => a + (d[k] ?? 0), 0);
      const imp = sum("imp");
      const exp = sum("exp");
      const net = imp - exp;
      const yBig = cy - small * 0.6;
      if (caption) out += text("caption", yBig - big * 1.05, small, caption);
      if (loading || !n) {
        out += text("big", yBig, big, "–");
        return out + text("sub", yBig + big * 0.85, small, loading ? "loading…" : "no data");
      }
      const bigStr = this._fmtVal(Math.abs(net));
      const tagStr = net >= 0 ? "net import" : "net export";
      const estW = bigStr.length * big * 0.56 + small * (0.3 + tagStr.length * 0.55);
      const bigSize = big * Math.min(1, (innerR * 1.55) / estW);
      const colour = net >= 0 ? c.import_color : c.export_color;
      out += `<text class="big" x="${cx}" y="${f(yBig)}" style="font-size:${f(bigSize)}px">${esc(bigStr)}<tspan class="tag" dx="${f(small * 0.3)}" dy="${f(bigSize * 0.2)}" style="font-size:${f(small)}px;fill:${esc(colour)}">${tagStr}</tspan></text>`;
      const y1 = yBig + big / 2 + small * 0.75;
      out += `<text class="sub" x="${cx}" y="${f(y1)}" style="font-size:${f(small)}px">` +
        `<tspan style="fill:${esc(c.import_color)}">import</tspan> ${esc(this._fmtVal(imp, false))} · ` +
        `<tspan style="fill:${esc(c.export_color)}">export</tspan> ${esc(this._fmtVal(exp, false))}</text>`;
      return out + text("sub", y1 + small * 1.2, small * 0.85, days(n));
    }

    if (scale) {
      const big = clamp(innerR * 0.3, 7, 26);
      const small = clamp(innerR * 0.13, 4, 10);
      // For min/max/mean the centre shows the true average (of daily means), the
      // lowest daily min and the highest daily max, whatever the ring plots.
      // sum/change, or an entity without those stats, falls back to plotted values.
      const vals = rec.map((d) => d.value);
      const pick = (k) => {
        const v = rec.map((d) => d.stats[k]).filter((x) => x !== null);
        return ["min", "max", "mean"].includes(c.stat_type) && v.length ? v : vals;
      };
      const means = pick("mean");
      const avg = n ? means.reduce((a, b) => a + b, 0) / means.length : null;
      const lowest = n ? Math.min(...pick("min")) : null;
      const highest = n ? Math.max(...pick("max")) : null;
      // sum/change are daily totals (energy and the like): headline the period total.
      const totals = ["sum", "change"].includes(c.stat_type);
      const lines = []; // [text, size factor]
      if (loading) lines.push(["loading…", 1]);
      else if (!n) lines.push(["no data", 1]);
      else {
        const mm = `min ${this._fmtVal(lowest, false)} · max ${this._fmtVal(highest, false)}`;
        lines.push([totals ? `avg ${this._fmtVal(avg, false)} · ${mm}` : mm, 1]);
        lines.push([days(n), 0.85]);
      }
      const legend = !loading && n;
      const lineH = small * 1.2;
      const legendH = legend ? small * 0.6 + small * 0.55 + small * 1.1 : 0;
      const height = big + lines.length * lineH + legendH;
      const yBig = cy - height / 2 + big / 2;
      if (caption) out += text("caption", yBig - big * 0.85, small, caption);
      // The big figure: the period total for counters, else the average.
      const bigVal = totals ? (n ? vals.reduce((a, b) => a + b, 0) : null) : avg;
      const bigStr = loading || bigVal === null ? "–" : this._fmtVal(bigVal);
      const tagStr = loading || bigVal === null ? "" : totals ? "total" : "avg";
      // Shrink a long headline (e.g. "10,503 kWh total") to fit inside the ring.
      const estW = bigStr.length * big * 0.56 + (tagStr ? small * (0.3 + tagStr.length * 0.55) : 0);
      const bigSize = big * Math.min(1, (innerR * 1.55) / estW);
      const tag = tagStr
        ? `<tspan class="tag" dx="${f(small * 0.3)}" dy="${f(bigSize * 0.2)}" style="font-size:${f(small)}px">${tagStr}</tspan>`
        : "";
      out += `<text class="big" x="${cx}" y="${f(yBig)}" style="font-size:${f(bigSize)}px">${esc(bigStr)}${tag}</text>`;
      let y = yBig + big / 2 + lineH / 2;
      for (const [body, k] of lines) {
        out += text("sub", y, small * k, body);
        y += lineH;
      }
      if (!legend) return out;
      // Legend: gradient bar with the scale ends either side.
      const w = innerR * 0.75;
      const h = small * 0.55;
      const y0 = y - lineH / 2 + small * 0.6;
      const steps = 24;
      let bar = "";
      for (let k = 0; k < steps; k++)
        bar += `<rect x="${f(cx - w / 2 + (k * w) / steps)}" y="${f(y0)}" width="${f(w / steps + 0.15)}" height="${f(h)}" style="fill:${esc(mix(k / (steps - 1)))}"/>`;
      const ly = y0 + h + small * 0.85;
      const end = (x, anchor, v) =>
        `<text class="sub" x="${f(x)}" y="${f(ly)}" style="font-size:${f(small * 0.85)}px;text-anchor:${anchor}">${esc(this._fmtVal(v, false))}</text>`;
      return out + `<g class="legend">${bar}</g>` + end(cx - w / 2, "start", scale.lo) + end(cx + w / 2, "end", scale.hi);
    }

    const triggered = rec.filter((d) => d.state === true).length;
    const big = clamp(innerR * 0.5, 9, 40);
    const small = clamp(innerR * 0.15, 4, 11);
    const yBig = cy - small * 0.4;
    if (caption) out += text("caption", yBig - big * 0.7, small * 0.9, caption);
    out += text("big", yBig, big, loading ? "–" : String(triggered));
    const sub = loading ? "loading…" : n ? `of ${days(n)} · ${Math.round((triggered / n) * 100)}%` : "no data";
    return out + text("sub", cy + big * 0.42, small, sub);
  }

  // Day-boundary index of the anchor. new_year: start of 1 Jan. now: end of
  // today; when today isn't shown (a past calendar year) use the same date.
  _anchorIndex(days) {
    if (this._anchor() === "new_year") {
      const i = days.findIndex((d) => d.date.getMonth() === 0 && d.date.getDate() === 1);
      return i < 0 ? 0 : i;
    }
    const now = new Date();
    let i = days.findIndex((d) => d.isToday);
    if (i < 0) i = days.findIndex((d) => d.date.getMonth() === now.getMonth() && d.date.getDate() === now.getDate());
    return i < 0 ? 0 : i + 1;
  }

  _ariaLabel(days) {
    const c = this._config;
    const r = days.filter((d) => d.recorded).length;
    if (c.mode === "scale") return `${c.title || c.entity}: daily ${c.stat_type} over ${r} recorded days`;
    if (c.mode === "balance") return `${c.title || c.entity}: daily import and export over ${r} recorded days`;
    const t = days.filter((d) => d.state === true).length;
    return `${c.title || c.entity}: ${t} of ${r} recorded days with ${c.stat_type} ${c.operator} ${c.threshold}`;
  }

  _bind() {
    const root = this.shadowRoot;
    const wrap = root.querySelector(".wrap");
    const tip = root.querySelector(".tooltip");
    const svg = root.querySelector("svg.ring");
    if (!wrap || !svg) return;

    const show = (ev, path) => {
      const d = this._lastDays[Number(path.dataset.i)];
      if (!d) return;
      const c = this._config;
      const lang = this._hass.locale?.language || this._hass.language;
      let dateStr;
      try {
        dateStr = d.date.toLocaleDateString(lang, { day: "numeric", month: "short", year: "numeric" });
      } catch (_) {
        dateStr = d.date.toDateString();
      }
      if (c.mode === "balance") {
        const fv = (v) => (v === null ? "—" : this._fmtVal(v));
        const net = d.net;
        const netRow = net === null
          ? `<div class="t-status">No data</div>`
          : `<div>net ${net >= 0 ? "import" : "export"}: <b style="color:${esc(net >= 0 ? c.import_color : c.export_color)}">${esc(this._fmtVal(Math.abs(net)))}</b></div>`;
        tip.innerHTML = `<div class="t-date">${esc(dateStr)}</div>
          <div><span style="color:${esc(c.import_color)}">import</span>: <b>${esc(fv(d.imp))}</b></div>
          <div><span style="color:${esc(c.export_color)}">export</span>: <b>${esc(fv(d.exp))}</b></div>
          ${netRow}${d.ignored ? `<div class="t-ign">${esc(d.ignored)}</div>` : ""}`;
        this._placeTip(ev, tip, wrap, path);
        return;
      }
      const valStr = d.value === null ? "—" : this._fmtVal(d.value);
      const statName = ["sum", "change"].includes(c.stat_type) ? "total" : c.stat_type;
      // Scale mode: the day's min, max and average. min_max bars in threshold
      // mode: the span, plus the tested statistic unless it's min or max.
      const st = d.stats;
      const fv = (v) => `<b>${esc(this._fmtVal(v))}</b>`;
      const hasSpan = st.min !== null && st.max !== null;
      let spanRow = "";
      if (c.mode === "scale" && statName !== "total" && (hasSpan || st.mean !== null)) {
        if (hasSpan) spanRow += `<div>min ${fv(st.min)} · max ${fv(st.max)}</div>`;
        if (st.mean !== null) spanRow += `<div>average ${fv(st.mean)}</div>`;
      } else if (c.bars === "min_max" && hasSpan) {
        spanRow = `<div>min ${fv(st.min)} · max ${fv(st.max)}</div>`;
        if (!["min", "max"].includes(c.stat_type)) spanRow += `<div>${esc(statName)}: <b>${esc(valStr)}</b></div>`;
      }
      let statusRow = "";
      if (c.mode === "threshold") {
        const status = d.state === true ? "Triggered" : d.state === false ? "Normal" : "No data";
        statusRow = `<div class="t-status"${d.state === true ? ` style="color:${esc(c.active_color)};font-weight:600"` : ""}>${status}</div>`;
      } else if (!d.recorded) {
        statusRow = `<div class="t-status">No data</div>`;
      }
      tip.innerHTML = `<div class="t-date">${esc(dateStr)}</div>
        ${spanRow ? "" : `<div>${esc(statName)}: <b>${esc(valStr)}</b></div>`}${spanRow}
        ${statusRow}${d.ignored ? `<div class="t-ign">${esc(d.ignored)}</div>` : ""}`;
      this._placeTip(ev, tip, wrap, path);
    };
    this._placeTip = (ev, tip, wrap, path) => {
      tip.hidden = false;
      const box = wrap.getBoundingClientRect();
      const x = ev.clientX - box.left;
      const y = ev.clientY - box.top;
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      let left = x + 12;
      if (left + tw > box.width) left = x - tw - 12;
      let top = y - th - 10;
      if (top < 0) top = y + 14;
      tip.style.left = `${clamp(left, 0, Math.max(0, box.width - tw))}px`;
      tip.style.top = `${clamp(top, 0, Math.max(0, box.height - th))}px`;
      root.querySelectorAll("path.active").forEach((p) => p.classList.remove("active"));
      path.classList.add("active");
    };
    // Month focus: centre shows that month's figures and other months dim.
    const focusStyle = root.querySelector("style.focus");
    const summaryG = root.querySelector("g.summary");
    this._focusMonth = null;
    const focus = (m) => {
      if (m === this._focusMonth) return;
      this._focusMonth = m;
      if (focusStyle)
        focusStyle.textContent = m
          ? `.wedges path.day:not([data-m="${m}"]), .bars path:not([data-m="${m}"]) { opacity: .35; }`
          : "";
      if (!summaryG) return;
      if (!m) {
        summaryG.innerHTML = this._summary(this._lastDays, null);
        return;
      }
      const subset = this._lastDays.filter((d) => monthKey(d.date) === m);
      let caption = m;
      try {
        caption = subset[0].date.toLocaleDateString(this._hass.locale?.language || this._hass.language, {
          month: "long",
          year: "numeric",
        });
      } catch (_) {}
      summaryG.innerHTML = this._summary(subset, caption);
    };
    const hideTip = () => {
      tip.hidden = true;
      root.querySelectorAll("path.active").forEach((p) => p.classList.remove("active"));
    };
    // Resetting is deferred so crossing the hairline gaps between days doesn't
    // flash the period summary back between two days of the same month.
    let resetTimer = null;
    const cancelReset = () => {
      clearTimeout(resetTimer);
      resetTimer = null;
    };
    const hide = (now = false) => {
      cancelReset();
      const run = () => {
        hideTip();
        focus(null);
      };
      if (now) run();
      else resetTimer = setTimeout(run, 150);
    };
    // Returns true if the event hit a day or a month label.
    const handle = (ev) => {
      const p = ev.target.closest && ev.target.closest("path.day");
      if (p) {
        cancelReset();
        show(ev, p);
        focus(p.dataset.m);
        return true;
      }
      const label = ev.target.closest && ev.target.closest("text.month");
      if (label) {
        cancelReset();
        hideTip();
        focus(label.dataset.m);
        return true;
      }
      return false;
    };

    svg.addEventListener("pointermove", (ev) => {
      if (ev.pointerType === "touch") return;
      if (!handle(ev)) hide();
    });
    svg.addEventListener("pointerleave", (ev) => {
      if (ev.pointerType !== "touch") hide();
    });
    svg.addEventListener("click", (ev) => {
      if (!handle(ev)) return hide(true);
      if (this._config.slice_more_info && ev.target.closest("path.day")) this._moreInfo();
    });

    const title = root.querySelector(".title");
    if (title) {
      title.addEventListener("click", () => this._moreInfo());
      title.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") this._moreInfo();
      });
    }
    const prev = root.querySelector(".prev");
    const next = root.querySelector(".next");
    if (prev) prev.addEventListener("click", () => this._step(-1));
    if (next) next.addEventListener("click", () => this._step(1));
    root.querySelectorAll(".range-toggle button[data-range]").forEach((b) =>
      b.addEventListener("click", () => this._toggleRange(b.dataset.range))
    );
    root.querySelectorAll(".range-toggle button[data-view]").forEach((b) =>
      b.addEventListener("click", () => this._toggleView(b.dataset.view))
    );
  }

  _moreInfo() {
    this.dispatchEvent(
      new CustomEvent("hass-more-info", { detail: { entityId: this._config.entity }, bubbles: true, composed: true })
    );
  }

  _style() {
    return `<style>
      :host { display: block; }
      ha-card { padding: 12px 16px 16px; box-sizing: border-box; height: 100%;
        background: var(--ha-card-background, var(--card-background-color)); color: var(--primary-text-color); }
      .header { display: flex; flex-direction: column; gap: 4px; padding: 4px 0 8px; }
      .top { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
      .top .toggles { margin-left: auto; display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
      .zero { fill: none; stroke: var(--primary-text-color); stroke-width: .4; opacity: .6; pointer-events: none; }
      .nav-row { display: flex; justify-content: flex-end; }
      .nav-row.nav-only { justify-content: center; }
      .title { font-size: var(--ha-card-header-font-size, 20px); font-weight: 500; line-height: 1.4;
        cursor: pointer; color: var(--ha-card-header-color, var(--primary-text-color)); }
      .nav { display: flex; align-items: center; gap: 2px; }
      .range-toggle { display: inline-flex; border: 1px solid var(--divider-color, rgba(127,127,127,.3)); border-radius: 14px; overflow: hidden; }
      .range-toggle button { border: none; background: none; padding: 3px 10px; font: inherit; font-size: 12px; cursor: pointer;
        color: var(--secondary-text-color); line-height: 1.4; }
      .range-toggle button.on { background: var(--primary-color, #03a9f4); color: var(--text-primary-color, #fff); cursor: default; }
      .range-toggle button:hover:not(.on) { background: var(--secondary-background-color, rgba(127,127,127,.15)); }
      .nav button { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px;
        padding: 0; border: none; border-radius: 50%; background: none; cursor: pointer; color: var(--primary-text-color); }
      .nav button:hover:not(:disabled) { background: var(--secondary-background-color, rgba(127,127,127,.15)); }
      .nav button:disabled { opacity: .3; cursor: default; }
      .nav button svg { width: 22px; height: 22px; fill: currentColor; }
      .period { font-size: 14px; color: var(--secondary-text-color); min-width: 3.5em; text-align: center;
        font-variant-numeric: tabular-nums; white-space: nowrap; }
      .wrap { position: relative; width: 100%; max-width: 480px; margin: 0 auto; }
      svg.ring { display: block; width: 100%; height: auto; overflow: visible; touch-action: manipulation;
        font-family: var(--paper-font-body1_-_font-family, inherit); user-select: none; }
      path.day { cursor: pointer; transition: opacity .12s; }
      path.day.active { stroke: var(--primary-text-color); stroke-width: .6; }
      path.day.today { stroke: var(--primary-text-color); stroke-width: .4; stroke-opacity: .7; }
      .tick { stroke: var(--secondary-text-color); stroke-width: .35; opacity: .55; pointer-events: none; }
      .tick.seam { stroke: var(--primary-text-color); stroke-width: .6; opacity: .8; }
      .month { fill: var(--secondary-text-color); font-size: 6.2px; text-anchor: middle;
        dominant-baseline: central; cursor: default; }
      .caption { fill: var(--primary-text-color); text-anchor: middle; dominant-baseline: central;
        font-weight: 500; pointer-events: none; }
      .summary text { pointer-events: none; }
      .bars path { pointer-events: none; }
      .guide { fill: none; stroke: var(--primary-text-color); stroke-width: .35; stroke-dasharray: 1.2 1.2;
        opacity: .5; pointer-events: none; }
      .pip { fill: var(--primary-text-color); pointer-events: none; }
      .big { fill: var(--primary-text-color); text-anchor: middle; dominant-baseline: central;
        font-weight: 500; pointer-events: none; }
      .sub { fill: var(--secondary-text-color); text-anchor: middle; dominant-baseline: central; pointer-events: none; }
      .big .tag { fill: var(--secondary-text-color); font-weight: 400; letter-spacing: 0; }
      .tooltip { position: absolute; z-index: 2; pointer-events: none; white-space: nowrap;
        padding: 6px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5;
        background: var(--card-background-color, #fff); color: var(--primary-text-color);
        border: 1px solid var(--divider-color, rgba(0,0,0,.12)); box-shadow: 0 2px 8px rgba(0,0,0,.18); }
      .t-date { font-weight: 600; }
      .t-status { color: var(--secondary-text-color); }
      .t-ign { color: var(--secondary-text-color); font-size: 11px; font-style: italic; }
      .notice { margin-top: 8px; font-size: 13px; color: var(--secondary-text-color); }
      .notice.error { color: var(--error-color, #db4437); }
      .placeholder { padding: 16px 4px; color: var(--secondary-text-color); font-size: 14px; }
      .ph-title { color: var(--primary-text-color); font-size: 18px; margin-bottom: 6px; }
      code { font-size: 12px; }
    </style>`;
  }
}


// ---------------------------------------------------------------------------
// Visual editor, built on Home Assistant's own <ha-form>.

// ha-form and its selectors are lazy-loaded by the frontend. Opening a
// built-in card's editor once pulls them in.
async function loadHaForm() {
  if (customElements.get("ha-form") && customElements.get("ha-entity-picker")) return;
  try {
    const helpers = await window.loadCardHelpers();
    const card = await helpers.createCardElement({ type: "entities", entities: [] });
    if (card && card.constructor.getConfigElement) await card.constructor.getConfigElement();
  } catch (_) {
    // Fall through: the editor shows a message if ha-form still isn't there.
  }
  await Promise.race([customElements.whenDefined("ha-form"), new Promise((r) => setTimeout(r, 3000))]);
}

const opts = (pairs) => pairs.map(([value, label]) => ({ value, label }));
const SELECTOR = {
  text: { text: {} },
  number: { number: { mode: "box", step: "any" } },
  bool: { boolean: {} },
};

const LABELS = {
  entity: "Entity",
  export_entity: "Export entity",
  balance_view: "Show",
  import_side: "Import side",
  import_color: "Import colour",
  export_color: "Export colour",
  show_balance_toggle: "Both / Net toggle",
  title: "Title",
  mode: "Mode",
  stat_type: "Daily statistic",
  operator: "Operator",
  threshold: "Threshold",
  active_color: "Triggered colour",
  inactive_color: "Not triggered colour",
  min_color: "Low colour",
  max_color: "High colour",
  bars: "Bars",
  scale_min: "Scale min",
  scale_max: "Scale max",
  range: "Range at load",
  year: "Year",
  show_navigation: "Year navigation arrows",
  show_range_toggle: "Year / 12 mo toggle",
  anchor: "Anchor",
  anchor_angle: "Anchor angle (°)",
  direction: "Direction",
  valid_min: "Valid min",
  valid_max: "Valid max",
  unit: "Unit",
  inner_radius: "Inner radius (%)",
  gap_angle: "Gap between days (°)",
  no_data_color: "No data colour",
  show_month_ticks: "Month ticks",
  show_month_labels: "Month labels",
  show_center_summary: "Centre summary",
  highlight_today: "Highlight today",
  slice_more_info: "Clicking a day opens more-info",
};

const HELPERS = {
  stat_type: "Which daily long-term statistic each day uses.",
  export_entity: "Balance mode: plotted on the other side of the zero ring from Entity (import).",
  threshold: "A day is triggered when its statistic passes this test.",
  active_color: `Any CSS colour. Default ${DEFAULTS.active_color}`,
  inactive_color: `Default ${DEFAULTS.inactive_color}`,
  min_color: `Colour at scale min. Default ${DEFAULTS.min_color}`,
  max_color: `Colour at scale max. Default ${DEFAULTS.max_color}`,
  scale_min: "Value at the inner ring and low colour. Blank = lowest in period.",
  scale_max: "Value at the outer ring and high colour (balance: at the band's edges). Blank = highest in period.",
  year: "Calendar year to show. Blank = this year.",
  anchor: "What sits at the anchor angle.",
  anchor_angle: "0 = top, 90 = right.",
  valid_min: "Readings below this are treated as errors and ignored.",
  valid_max: "Readings above this are treated as errors and ignored.",
  unit: "Blank = the entity's unit.",
};

function editorSchema(c) {
  const scale = c.mode === "scale";
  const balance = c.mode === "balance";
  const grid = (schema) => ({ type: "grid", name: "", schema });
  const section = (title, icon, schema) => ({ type: "expandable", name: "", title, icon, schema });
  const main = [
    { name: "entity", required: true, selector: { entity: {} } },
    { name: "title", selector: SELECTOR.text },
    grid([
      {
        name: "mode",
        selector: {
          select: {
            mode: "dropdown",
            options: opts([["threshold", "Threshold (count days)"], ["scale", "Scale (colour by value)"], ["balance", "Balance (import vs export)"]]),
          },
        },
      },
      {
        name: "stat_type",
        selector: { select: { mode: "dropdown", options: opts([["min", "Min"], ["max", "Max"], ["mean", "Mean"], ["sum", "Sum"], ["change", "Change"]]) } },
      },
    ]),
  ];
  if (balance) {
    main.splice(1, 0, { name: "export_entity", required: true, selector: { entity: {} } });
    main.push(
      grid([
        { name: "balance_view", selector: { select: { mode: "dropdown", options: opts([["absolute", "Import and export"], ["net", "Net (import - export)"]]) } } },
        { name: "import_side", selector: { select: { mode: "dropdown", options: opts([["outer", "Outside the zero ring"], ["inner", "Inside the zero ring"]]) } } },
      ]),
      grid([
        { name: "import_color", selector: SELECTOR.text },
        { name: "export_color", selector: SELECTOR.text },
      ]),
      grid([
        { name: "scale_max", selector: SELECTOR.number },
        { name: "show_balance_toggle", selector: SELECTOR.bool },
      ])
    );
  } else if (!scale) {
    main.push(
      grid([
        { name: "operator", selector: { select: { mode: "dropdown", options: Object.keys(OPERATORS).map((o) => ({ value: o, label: o })) } } },
        { name: "threshold", required: true, selector: SELECTOR.number },
      ]),
      grid([
        { name: "active_color", selector: SELECTOR.text },
        { name: "inactive_color", selector: SELECTOR.text },
      ])
    );
  } else {
    main.push(grid([{ name: "min_color", selector: SELECTOR.text }, { name: "max_color", selector: SELECTOR.text }]));
  }
  if (!balance) main.push({
    name: "bars",
    selector: {
      select: {
        mode: "dropdown",
        options: opts([["off", "Off (full slices)"], ["value", "Inner ring to value"], ["min_max", "Daily min to max"]]),
      },
    },
  });
  if (!balance && (scale || c.bars)) {
    main.push(grid([{ name: "scale_min", selector: SELECTOR.number }, { name: "scale_max", selector: SELECTOR.number }]));
  }

  const period = [
    grid([
      { name: "range", selector: { select: { mode: "dropdown", options: opts([["calendar_year", "Calendar year"], ["rolling_year", "Last 12 months"]]) } } },
      { name: "year", selector: { number: { mode: "box", min: 1970, max: 2100, step: 1 } } },
    ]),
    grid([
      { name: "show_navigation", selector: SELECTOR.bool },
      { name: "show_range_toggle", selector: SELECTOR.bool },
    ]),
    grid([
      {
        name: "anchor",
        selector: { select: { mode: "dropdown", options: opts([["auto", "Follow range"], ["new_year", "1 January"], ["now", "Now"]]) } },
      },
      { name: "anchor_angle", selector: { number: { mode: "box", min: -360, max: 360, step: 1 } } },
    ]),
    { name: "direction", selector: { select: { mode: "dropdown", options: opts([["clockwise", "Clockwise"], ["anticlockwise", "Anticlockwise"]]) } } },
  ];

  const readings = [
    grid([
      { name: "valid_min", selector: SELECTOR.number },
      { name: "valid_max", selector: SELECTOR.number },
    ]),
    { name: "unit", selector: SELECTOR.text },
  ];

  const look = [
    { name: "inner_radius", selector: { number: { mode: "slider", min: 20, max: 92, step: 1 } } },
    grid([
      { name: "gap_angle", selector: { number: { mode: "box", min: 0, max: 0.45, step: 0.05 } } },
      { name: "no_data_color", selector: SELECTOR.text },
    ]),
    grid([
      { name: "show_month_ticks", selector: SELECTOR.bool },
      { name: "show_month_labels", selector: SELECTOR.bool },
      { name: "show_center_summary", selector: SELECTOR.bool },
      { name: "highlight_today", selector: SELECTOR.bool },
      { name: "slice_more_info", selector: SELECTOR.bool },
    ]),
  ];

  return [
    ...main,
    section("Period and orientation", "mdi:rotate-right", period),
    section("Bad readings", "mdi:alert-circle-outline", readings),
    section("Appearance", "mdi:palette-outline", look),
  ];
}

class YearRingCardEditor extends HTMLElement {
  setConfig(config) {
    const { config: c, notes } = migrate(config || {});
    this._config = c;
    this._render();
    // Rewrite v1 option names straight away so the preview works and Save keeps them.
    if (notes.length) this._fire(c);
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
  }

  // Fill in defaults for display, so toggles and dropdowns show what the card uses.
  _display() {
    const c = this._config;
    const d = {};
    for (const k of ["mode", "stat_type", "operator", "range", "direction", "bars", "show_navigation", "show_range_toggle",
      "balance_view", "import_side", "show_balance_toggle",
      "show_month_ticks", "show_month_labels", "show_center_summary", "highlight_today", "slice_more_info", "inner_radius", "gap_angle"]) {
      d[k] = DEFAULTS[k];
    }
    const bars = c.bars === "min_max" ? "min_max" : c.bars ? "value" : "off";
    if (c.mode === "balance") d.stat_type = "change";
    return { ...d, anchor_angle: 0, ...c, anchor: c.anchor ?? "auto", bars };
  }

  _render() {
    if (!this._config) return;
    if (!customElements.get("ha-form")) {
      this.innerHTML = `<p>The visual editor needs Home Assistant's form components, which didn't load. Use the code editor.</p>`;
      return;
    }
    if (!this._form) {
      this.innerHTML = "";
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) => LABELS[s.name] ?? s.name;
      this._form.computeHelper = (s) => HELPERS[s.name];
      this._form.addEventListener("value-changed", (ev) => {
        ev.stopPropagation();
        this._changed(ev.detail.value);
      });
      this.appendChild(this._form);
    }
    if (this._hass) this._form.hass = this._hass;
    this._form.data = this._display();
    this._form.schema = editorSchema(this._form.data);
  }

  _changed(value) {
    const prev = this._config;
    // Keep the existing key order; new keys go at the end.
    const c = {};
    for (const k of Object.keys(prev)) if (k in value) c[k] = value[k];
    for (const k of Object.keys(value)) if (!(k in c)) c[k] = value[k];
    if (c.anchor === "auto") delete c.anchor;
    if (c.bars !== undefined) c.bars = { off: false, value: true, min_max: "min_max" }[c.bars] ?? c.bars;
    // Drop blanks, and defaults the user didn't already have in their YAML,
    // so the config stays short.
    for (const k of Object.keys(c)) {
      if (k === "type" || k === "entity" || k === "export_entity") continue;
      // Balance defaults stat_type to change, so an explicit min must stay.
      if (k === "stat_type" && c.mode === "balance") continue;
      if (c[k] === undefined || c[k] === null || c[k] === "") delete c[k];
      else if (c[k] === (k === "anchor_angle" ? 0 : DEFAULTS[k]) && prev[k] !== c[k]) delete c[k];
    }
    // Switching mode, or turning bars off, removes the options that no longer apply.
    const mode = c.mode || "threshold";
    if (mode !== (prev.mode || "threshold")) {
      const drop = { scale: [...THRESHOLD_ONLY, ...BALANCE_ONLY], threshold: [...SCALE_ONLY, ...BALANCE_ONLY], balance: [...THRESHOLD_ONLY, ...SCALE_ONLY, "bars", "scale_min"] }[mode];
      for (const k of drop) delete c[k];
      if (mode === "threshold" && c.threshold === undefined) c.threshold = DEFAULTS.threshold;
      if (mode === "balance") c.stat_type = "change";
      else if (prev.mode === "balance" && c.stat_type === "change") delete c.stat_type;
    }
    if (mode !== "scale" && mode !== "balance" && !c.bars) for (const k of SCALE_RANGE) delete c[k];
    this._config = c;
    this._render();
    this._fire(c);
  }

  _fire(config) {
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config }, bubbles: true, composed: true }));
  }
}

if (!customElements.get("year-ring-card-editor")) customElements.define("year-ring-card-editor", YearRingCardEditor);

if (!customElements.get("year-ring-card")) customElements.define("year-ring-card", YearRingCard);

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "year-ring-card")) {
  window.customCards.push({
    type: "year-ring-card",
    name: "Year Ring Card",
    description: "A year of days as a ring, from long-term statistics: count days past a threshold, colour each day by its value, or balance import against export.",
    preview: true,
    documentationURL: "https://github.com/matban666/year-ring-card",
  });
}

console.info(`%c YEAR-RING-CARD %c v${VERSION} `, "color:#fff;background:#f59e0b;font-weight:700", "color:#f59e0b");
