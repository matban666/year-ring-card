# Year Ring Card

A Home Assistant Lovelace card that draws a whole calendar year as a ring of day slices. Each day is coloured by a simple test against the entity's **long-term statistics**, such as "the battery's daily minimum was at or below 10%". Long-term statistics are never purged, so the ring still fills in long after the recorder's 10-day short-term history has gone.

- Every day gets the same angle (360 / 365 or 366), so February really is narrower than January.
- Clockwise or anticlockwise, with any start angle.
- Month ticks and labels, a marker for today, and a centre count of matching days.
- Hover or tap a day to see its date, value and status.
- Follows your Home Assistant theme in light and dark mode.
- One JavaScript file with no dependencies and no build step.

## Installation

### HACS

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/matban666/year-ring-card`, category **Dashboard** (called **Lovelace** in older HACS).
2. Install **Year Ring Card**, then hard-refresh the browser.

### Manual

1. Copy `year-ring-card.js` to `/config/www/year-ring-card.js`.
2. Settings → Dashboards → ⋮ → **Resources** → add `/local/year-ring-card.js` as a **JavaScript module**.
3. Hard-refresh the browser.

## Configuration

```yaml
type: custom:year-ring-card
entity: sensor.growatt_battery_soc
title: Battery Depleted Days
stat_type: min
operator: "<="
threshold: 10
```

| Option | Default | Description |
| --- | --- | --- |
| `entity` | **required** | An entity or statistic ID with long-term statistics. Sensors need a `state_class`. |
| `title` | none | Card header. Clicking it opens the entity's more-info dialog. |
| `year` | current year | The calendar year to show. |
| `stat_type` | `min` | `min`, `max` or `mean` for measurement sensors; `sum` or `change` for total/energy sensors. `change` is the amount the total grew that day. |
| `operator` | `<=` | `<`, `<=`, `>`, `>=`, `==` or `!=`. Quote it in YAML. |
| `threshold` | `10` | The number each day's value is compared against. |
| `unit` | entity's unit | Unit shown in the tooltip. |
| `direction` | `clockwise` | `clockwise` or `anticlockwise`. |
| `start_angle` | `0` | Where 1 January sits, in degrees clockwise from 12 o'clock. |
| `inner_radius` | `72` | Inner radius as a percentage of the outer radius (20–92). Lower values make a thicker ring. |
| `gap_angle` | `0.25` | Gap between day slices in degrees, capped at 45% of a slice. |
| `active_color` | `var(--warning-color)` | Colour for days that meet the condition. |
| `inactive_color` | `rgba(148,163,184,0.2)` | Colour for recorded days that don't meet it. |
| `no_data_color` | `rgba(148,163,184,0.06)` | Colour for future days and days with no statistics. |
| `show_month_ticks` | `true` | Thin line at the start of each month. |
| `show_month_labels` | `true` | Short month names around the outside, in your HA language. |
| `show_center_summary` | `true` | Count of matching days, plus recorded days and the percentage. |
| `highlight_today` | `true` | Outline today's slice and add a dot outside it. |
| `slice_more_info` | `false` | Open more-info when a slice is clicked, as well as showing the tooltip. |

Colours accept any CSS colour, including theme variables such as `var(--error-color)`.

## Examples

Days the house battery ran flat, drawn anticlockwise:

```yaml
type: custom:year-ring-card
title: Battery Depleted Days
entity: sensor.growatt_battery_soc
direction: anticlockwise
stat_type: min
operator: "<="
threshold: 10
inner_radius: 74
active_color: "#f59e0b"
```

Frost days, starting the year at 9 o'clock:

```yaml
type: custom:year-ring-card
title: Frost days 2025
entity: sensor.outside_temperature
year: 2025
start_angle: 270
stat_type: min
operator: "<"
threshold: 0
active_color: "#38bdf8"
```

Days the solar panels produced more than 10 kWh:

```yaml
type: custom:year-ring-card
title: Good solar days
entity: sensor.solar_energy_total
stat_type: change
operator: ">"
threshold: 10
active_color: "#22c55e"
```

## How it works

The card calls the `recorder/statistics_during_period` websocket API once with `period: day` for the whole year. Each daily bucket is matched to a local calendar date. Days are built with `new Date(year, 0, 1 + n)` rather than by adding 24 hours, so daylight-saving changes never shift a day. Results are cached for each entity and year and refreshed every 15 minutes. Changing the entity, year, statistic, operator or threshold refreshes them straight away.

Each day ends up in one of three states:

- **Triggered**: there is a value and it meets the condition.
- **Normal**: there is a value and it doesn't meet the condition.
- **No data**: a future day, or a day with no statistics.

Home Assistant cuts daily statistics at midnight in the **server's** time zone, and the card labels them in the **browser's** time zone. If the two differ, days can appear shifted by one.

## Licence

MIT
