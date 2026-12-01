/*
 * year-ring-card — a calendar year, or the year to today, as a ring of equal-angle day
 * slices, each coloured by a threshold test against Home Assistant long-term
 * statistics (so it keeps working long after the recorder purge window).
 *
 * Zero dependencies, no build step. https://github.com/matban666/year-ring-card
 */

const VERSION = "1.1.0";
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
  range: "calendar",
  year: null,
  direction: "clockwise",
  start_angle: 0,
  stat_type: "min",
  operator: "<=",
  threshold: 10,
  unit: null,
  valid_min: null,
  valid_max: null,
  inner_radius: 72,
  gap_angle: 0.25,
  active_color: "var(--warning-color, #f59e0b)",
  inactive_color: "rgba(148,163,184,0.2)",
  no_data_color: "rgba(148,163,184,0.06)",
  show_month_ticks: true,
  show_month_labels: true,
  show_center_summary: true,
  highlight_today: true,
  slice_more_info: false,
};

// Keys whose change forces an immediate re-fetch.
const FETCH_KEYS = ["entity", "range", "year", "threshold", "stat_type", "operator", "valid_min", "valid_max"];

const pad = (n) => String(n).padStart(2, "0");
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
    const c = { ...DEFAULTS, ...config };

    c.year = num(c.year, null);
    if (c.year !== null) c.year = Math.trunc(c.year);
    if (c.range !== "calendar" && c.range !== "rolling") throw new Error("range must be calendar or rolling");
    c.direction = c.direction === "anticlockwise" ? "anticlockwise" : "clockwise";
    c.start_angle = num(c.start_angle, 0);
    if (!STAT_TYPES.includes(c.stat_type)) throw new Error(`stat_type must be one of: ${STAT_TYPES.join(", ")}`);
    if (!(c.operator in OPERATORS)) throw new Error(`operator must be one of: ${Object.keys(OPERATORS).join(" ")}`);
    c.threshold = num(c.threshold, NaN);
    if (!Number.isFinite(c.threshold)) throw new Error("threshold must be a number");
    c.valid_min = num(c.valid_min, null);
    c.valid_max = num(c.valid_max, null);
    c.inner_radius = clamp(num(c.inner_radius, 72), 20, 92);
    c.gap_angle = Math.max(0, num(c.gap_angle, 0.25)); // upper clamp depends on day count; applied in render

    const prev = this._config;
    const refetch = !prev || FETCH_KEYS.some((k) => prev[k] !== c[k]);
    this._config = c;
    if (refetch && c.entity) this._cache.delete(this._cacheKey());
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
  _range() {
    const now = new Date();
    if (this._config.range === "rolling") {
      const y = now.getFullYear();
      const m = now.getMonth();
      const d = now.getDate();
      return { first: new Date(y - 1, m, d + 1), last: new Date(y, m, d), label: "the last year" };
    }
    const year = this._config.year ?? now.getFullYear();
    return { first: new Date(year, 0, 1), last: new Date(year, 11, 31), label: String(year) };
  }

  _cacheKey() {
    const { first, last } = this._range();
    return `${this._config.entity}|${dateKey(first)}|${dateKey(last)}`;
  }

  _stateKey() {
    const entry = this._cache.get(this._cacheKey());
    return `${this._cacheKey()}|${entry ? entry.fetchedAt : "-"}|${dateKey(new Date())}`;
  }

  async _fetch(force) {
    const { entity } = this._config;
    if (!entity || !this._hass) return;
    const key = this._cacheKey();
    const entry = this._cache.get(key);
    if (this._inflight.has(key)) return;
    if (!force && entry && Date.now() - entry.fetchedAt < REFRESH_MS) return;

    const { first, last } = this._range();
    const firstKey = dateKey(first);
    const lastKey = dateKey(last);
    const { stat_type, valid_min, valid_max } = this._config;
    const filtering = valid_min !== null || valid_max !== null;
    // A daily min/max/mean already contains any bad reading, so with a valid
    // range we rebuild each day from hourly statistics (also kept forever).
    const hourly = filtering && ["min", "max", "mean"].includes(stat_type);
    this._inflight.add(key);
    try {
      const [stats, meta] = await Promise.all([
        this._hass.callWS({
          type: "recorder/statistics_during_period",
          start_time: first.toISOString(),
          end_time: new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).toISOString(),
          statistic_ids: [entity],
          period: hourly ? "hour" : "day",
          types: hourly ? ["min", "max", "mean"] : STAT_TYPES,
        }),
        this._hass
          .callWS({ type: "recorder/get_statistics_metadata", statistic_ids: [entity] })
          .catch(() => []),
      ]);
      const ok = (v) =>
        v !== null && v !== undefined && Number.isFinite(Number(v)) &&
        (valid_min === null || Number(v) >= valid_min) && (valid_max === null || Number(v) <= valid_max);
      const byDate = new Map();
      for (const item of (stats && stats[entity]) || []) {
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
      const m = Array.isArray(meta) ? meta[0] : null;
      this._cache.set(key, {
        byDate,
        fetchedAt: Date.now(),
        hasMeta: !!m,
        unit: m ? m.statistics_unit_of_measurement || m.display_unit_of_measurement : null,
        error: null,
      });
    } catch (err) {
      this._cache.set(key, {
        byDate: new Map(),
        fetchedAt: Date.now(),
        error: (err && (err.message || err.code)) || String(err),
      });
    } finally {
      this._inflight.delete(key);
    }
    if (key === this._cacheKey()) this._render();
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
      const raw = item ? item[stat_type] : null;
      const value = raw === null || raw === undefined || raw === "" ? null : Number(raw);
      const future = date.getTime() > todayStart;
      let state = null;
      if (!future && Number.isFinite(value)) state = test(value, threshold);
      const ignored = item ? (item.ignoredDay ? "value outside valid range" : item.ignored ? `${item.ignored} h of bad readings ignored` : "") : "";
      days.push({ i, date, key, value: future ? null : value, state, ignored, isToday: key === todayKey });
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

    const entry = this._cache.get(this._cacheKey());
    const stateObj = this._hass.states[c.entity];
    let notice = "";
    if (entry && entry.error) {
      notice = `<div class="notice error">Could not load statistics for <b>${esc(c.entity)}</b>: ${esc(entry.error)}</div>`;
    } else if (entry && entry.byDate.size === 0) {
      notice =
        !stateObj && !entry.hasMeta
          ? `<div class="notice error">Entity <b>${esc(c.entity)}</b> not found and has no long-term statistics.</div>`
          : `<div class="notice">No long-term statistics for <b>${esc(c.entity)}</b> in ${this._range().label}. The entity needs a <code>state_class</code>.</div>`;
    }

    const days = this._days();
    const loading = !entry;
    this._lastDays = days;
    this._lastUnit = this._unit(entry);

    const title = c.title
      ? `<div class="header" role="button" tabindex="0">${esc(c.title)}</div>`
      : "";
    root.innerHTML = `${this._style()}<ha-card>
      ${title}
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
    const span = (i) => {
      const a = c.start_angle + dir * i * step;
      const b = c.start_angle + dir * (i + 1) * step;
      return [Math.min(a, b), Math.max(a, b)];
    };
    const boundary = (i) => c.start_angle + dir * i * step;
    const centre = (i) => c.start_angle + dir * (i + 0.5) * step;

    const colour = (d) => (d.state === true ? c.active_color : d.state === false ? c.inactive_color : c.no_data_color);

    let wedges = "";
    for (const d of days) {
      const [lo, hi] = span(d.i);
      const a0 = lo + gap / 2;
      const a1 = hi - gap / 2;
      const [ox0, oy0] = polar(cx, cy, outerR, a0);
      const [ox1, oy1] = polar(cx, cy, outerR, a1);
      const [ix1, iy1] = polar(cx, cy, innerR, a1);
      const [ix0, iy0] = polar(cx, cy, innerR, a0);
      const path =
        `M${f(ox0)} ${f(oy0)}A${outerR} ${outerR} 0 0 1 ${f(ox1)} ${f(oy1)}` +
        `L${f(ix1)} ${f(iy1)}A${f(innerR)} ${f(innerR)} 0 0 0 ${f(ix0)} ${f(iy0)}Z`;
      const cls = `day${d.isToday && c.highlight_today ? " today" : ""}`;
      wedges += `<path class="${cls}" data-i="${d.i}" d="${path}" style="fill:${esc(colour(d))}"/>`;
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
    if (c.range === "rolling" && c.show_month_ticks) {
      const [x0, y0] = polar(cx, cy, innerR - 5, boundary(0));
      const [x1, y1] = polar(cx, cy, outerR + 5, boundary(0));
      ticks += `<line class="tick seam" x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}"/>`;
    }
    for (const { first, len, month: m, startsMonth } of runs) {
      if (c.show_month_ticks && startsMonth && !(c.range === "rolling" && first === 0)) {
        const a = boundary(first);
        const [x0, y0] = polar(cx, cy, innerR - 3, a);
        const [x1, y1] = polar(cx, cy, outerR + 3, a);
        ticks += `<line class="tick" x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}"/>`;
      }
      if (c.show_month_labels && len >= 8) {
        const a = c.start_angle + dir * (first + len / 2) * step;
        const [x, y] = polar(cx, cy, outerR + 9, a);
        const name = monthFmt.format(new Date(2000, m, 1)).replace(/\.$/, "");
        labels += `<text class="month" x="${f(x)}" y="${f(y)}">${esc(name)}</text>`;
      }
    }

    let pip = "";
    const today = days.find((d) => d.isToday);
    if (today && c.highlight_today) {
      const [x, y] = polar(cx, cy, outerR + 2.6, centre(today.i));
      pip = `<circle class="pip" cx="${f(x)}" cy="${f(y)}" r="1.4"/>`;
    }

    let summary = "";
    if (c.show_center_summary) {
      const triggered = days.filter((d) => d.state === true).length;
      const recorded = days.filter((d) => d.state !== null).length;
      const big = clamp(innerR * 0.5, 9, 40);
      const small = clamp(innerR * 0.15, 4, 11);
      const sub = loading
        ? "loading…"
        : recorded
          ? `of ${recorded} day${recorded === 1 ? "" : "s"} · ${Math.round((triggered / recorded) * 100)}%`
          : "no data";
      summary = `<text class="big" x="${cx}" y="${cy - small * 0.4}" style="font-size:${f(big)}px">${loading ? "–" : triggered}</text>
        <text class="sub" x="${cx}" y="${cy + big * 0.42}" style="font-size:${f(small)}px">${esc(sub)}</text>`;
    }

    return `<svg viewBox="0 0 ${S} ${S}" role="img" aria-label="${esc(this._ariaLabel(days))}">
      <g class="wedges">${wedges}</g>${ticks}${labels}${pip}${summary}</svg>`;
  }

  _ariaLabel(days) {
    const t = days.filter((d) => d.state === true).length;
    const r = days.filter((d) => d.state !== null).length;
    const c = this._config;
    return `${c.title || c.entity}: ${t} of ${r} recorded days with ${c.stat_type} ${c.operator} ${c.threshold}`;
  }

  _bind() {
    const root = this.shadowRoot;
    const wrap = root.querySelector(".wrap");
    const tip = root.querySelector(".tooltip");
    const svg = root.querySelector("svg");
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
      const unit = this._lastUnit;
      const valStr =
        d.value === null
          ? "—"
          : `${Number(d.value.toFixed(Math.abs(d.value) >= 100 ? 0 : 1)).toLocaleString(lang, { minimumFractionDigits: Math.abs(d.value) >= 100 ? 0 : 1 })}${unit ? (unit === "%" ? "" : " ") + unit : ""}`;
      const status = d.state === true ? "Triggered" : d.state === false ? "Normal" : "No data";
      tip.innerHTML = `<div class="t-date">${esc(dateStr)}</div>
        <div>${esc(c.stat_type)}: <b>${esc(valStr)}</b></div>
        <div class="t-status"${d.state === true ? ` style="color:${esc(c.active_color)};font-weight:600"` : ""}>${status}</div>${d.ignored ? `<div class="t-ign">${esc(d.ignored)}</div>` : ""}`;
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
    const hide = () => {
      tip.hidden = true;
      root.querySelectorAll("path.active").forEach((p) => p.classList.remove("active"));
    };

    svg.addEventListener("pointermove", (ev) => {
      if (ev.pointerType === "touch") return;
      const p = ev.target.closest && ev.target.closest("path.day");
      p ? show(ev, p) : hide();
    });
    svg.addEventListener("pointerleave", (ev) => {
      if (ev.pointerType !== "touch") hide();
    });
    svg.addEventListener("click", (ev) => {
      const p = ev.target.closest && ev.target.closest("path.day");
      if (!p) return hide();
      show(ev, p);
      if (this._config.slice_more_info) this._moreInfo();
    });

    const header = root.querySelector(".header");
    if (header) {
      header.addEventListener("click", () => this._moreInfo());
      header.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") this._moreInfo();
      });
    }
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
      .header { font-size: var(--ha-card-header-font-size, 20px); font-weight: 500; line-height: 1.4;
        padding: 4px 0 8px; cursor: pointer; color: var(--ha-card-header-color, var(--primary-text-color)); }
      .wrap { position: relative; width: 100%; max-width: 480px; margin: 0 auto; }
      svg { display: block; width: 100%; height: auto; overflow: visible; touch-action: manipulation;
        font-family: var(--paper-font-body1_-_font-family, inherit); user-select: none; }
      path.day { cursor: pointer; transition: opacity .12s; }
      .wedges:hover path.day:not(.active) { opacity: .75; }
      path.day.active { stroke: var(--primary-text-color); stroke-width: .6; }
      path.day.today { stroke: var(--primary-text-color); stroke-width: .4; stroke-opacity: .7; }
      .tick { stroke: var(--secondary-text-color); stroke-width: .35; opacity: .55; pointer-events: none; }
      .tick.seam { stroke: var(--primary-text-color); stroke-width: .6; opacity: .8; }
      .month { fill: var(--secondary-text-color); font-size: 6.2px; text-anchor: middle;
        dominant-baseline: central; pointer-events: none; }
      .pip { fill: var(--primary-text-color); pointer-events: none; }
      .big { fill: var(--primary-text-color); text-anchor: middle; dominant-baseline: central;
        font-weight: 500; pointer-events: none; }
      .sub { fill: var(--secondary-text-color); text-anchor: middle; dominant-baseline: central; pointer-events: none; }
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

if (!customElements.get("year-ring-card")) customElements.define("year-ring-card", YearRingCard);

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "year-ring-card")) {
  window.customCards.push({
    type: "year-ring-card",
    name: "Year Ring Card",
    description: "A full year as a ring of day slices, coloured by a threshold test on long-term statistics.",
    preview: false,
    documentationURL: "https://github.com/matban666/year-ring-card",
  });
}

console.info(`%c YEAR-RING-CARD %c v${VERSION} `, "color:#fff;background:#f59e0b;font-weight:700", "color:#f59e0b");
