# Year Ring Card

A Home Assistant Lovelace card that draws a year as a ring of day slices: either a calendar year, or the last 365 days up to today. Each day is coloured by a simple test against the entity's **long-term statistics**, such as "the battery's daily minimum was at or below 10%". Long-term statistics are never purged, so the ring still fills in long after the recorder's 10-day short-term history has gone.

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
| `range` | `calendar` | `calendar` shows 1 January to 31 December. `rolling` shows the year up to today, with today as the last slice and a seam line at `start_angle`. |
| `year` | current year | The calendar year to show. Ignored when `range: rolling`. |
| `stat_type` | `min` | `min`, `max` or `mean` for measurement sensors; `sum` or `change` for total/energy sensors. `change` is the amount the total grew that day. |
| `operator` | `<=` | `<`, `<=`, `>`, `>=`, `==` or `!=`. Quote it in YAML. |
| `threshold` | `10` | The number each day's value is compared against. |
| `valid_min` / `valid_max` | none | Readings outside this range are treated as reporting errors and ignored. See [Ignoring bad readings](#ignoring-bad-readings). |
| `unit` | entity's unit | Unit shown in the tooltip. |
| `direction` | `clockwise` | `clockwise` or `anticlockwise`. |
| `start_angle` | `0` | Where the first day sits (1 January, or the oldest day in `rolling`), in degrees clockwise from 12 o'clock. |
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

The last 12 months up to today, with "now" at 12 o'clock:

```yaml
type: custom:year-ring-card
title: Battery Depleted Days (last year)
entity: sensor.growatt_battery_soc
range: rolling
stat_type: min
operator: "<="
threshold: 10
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

## Ignoring bad readings

Some sensors sometimes report an impossible value, such as a battery at 0% for a moment. That reading ends up in the daily min, so every affected day looks triggered. Set a valid range to ignore it:

```yaml
stat_type: min
operator: "<="
threshold: 10
valid_min: 1    # a reported 0 is always a glitch
```

The daily statistic already contains the bad reading, so the card rebuilds each day from the **hourly** long-term statistics instead. Home Assistant keeps those indefinitely too. A year is about 8,760 rows, fetched in one request when the card loads and refreshed every 15 minutes at most. Without a valid range the card fetches only the 365 daily rows.

- **min:** the lowest valid hourly min. If an hour's min is bad but its max is valid, that max is used for the hour instead. It's a real reading and can only be higher than the true low, so a glitch never causes a false trigger.
- **max:** the same in reverse.
- **mean:** the average of the hours with no bad readings.
- **sum / change:** the valid range applies to the daily value itself. A day outside the range shows as No data.

There is one limitation. If a real low and a glitch fall in the same clock hour, that hour's true minimum is lost. The day can then show as Normal when it should have triggered. The tooltip says how many hours were ignored on each day.

## How it works

The card calls the `recorder/statistics_during_period` websocket API once with `period: day` for the whole range. A rolling ring runs from the day after today's date last year through today. That is 365 days, or 366 when the window includes 29 February, and the window moves on at midnight. Each daily bucket is matched to a local calendar date. Days are built with `new Date(year, 0, 1 + n)` rather than by adding 24 hours, so daylight-saving changes never shift a day. Results are cached for each entity and date range and refreshed every 15 minutes. Changing the entity, range, year, statistic, operator or threshold refreshes them straight away.

Each day ends up in one of three states:

- **Triggered**: there is a value and it meets the condition.
- **Normal**: there is a value and it doesn't meet the condition.
- **No data**: a future day, or a day with no statistics.

Home Assistant cuts daily statistics at midnight in the **server's** time zone, and the card labels them in the **browser's** time zone. If the two differ, days can appear shifted by one.

## Licence

MIT
