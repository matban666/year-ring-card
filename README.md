# Year Ring Card

<p>
  <img src="https://raw.githubusercontent.com/matban666/year-ring-card/main/images/screenshot.png" alt="Threshold mode: battery-empty days over the last 12 months" width="270">
  <img src="https://raw.githubusercontent.com/matban666/year-ring-card/main/images/screenshot-min-max.png" alt="Scale mode with min-to-max bars: daily outside temperature over the last 12 months" width="270">
  <img src="https://raw.githubusercontent.com/matban666/year-ring-card/main/images/screenshot-solar.png" alt="Scale mode with value bars: daily solar generation over the last 12 months" width="270">
  <img src="https://raw.githubusercontent.com/matban666/year-ring-card/main/images/screenshot-balance.png" alt="Balance mode: daily grid import and export for 2026" width="270">
</p>

A Home Assistant Lovelace card that draws a year as a ring of day slices: either a calendar year, or the last 365 days up to today. Each day is drawn from the entity's **long-term statistics** in one of three ways. In threshold mode it is a yes/no test, such as "the battery's daily minimum was at or below 10%". In scale mode it is a colour gradient, such as each day's low temperature on a blue-to-red scale. In balance mode two entities face each other across a zero ring, such as grid import and export. Long-term statistics are never purged, so the ring still fills in long after the recorder's 10-day short-term history has gone.

- Every day gets the same angle (360 / 365 or 366), so February really is narrower than January.
- Clockwise or anticlockwise, with any start angle.
- Month ticks and labels, a marker for today, and a centre summary: the count of matching days, or the average value with a colour legend.
- Hover or tap a day to see its date, value and status. The centre also switches to that month's figures, and the other months dim.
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

Every option can be set in the visual editor: add the card from the card picker, or click **Edit** on an existing card. The editor shows only the options that apply to the chosen mode. Switching mode, or turning bars off, removes the options that no longer apply. Less common settings are under **Period and orientation**, **Bad readings** and **Appearance**.

If an option in your YAML doesn't apply to the current settings, such as `threshold` in scale mode, the card still renders and lists the option under the ring as not used.

### Upgrading from v1

v2 removed some old option names. A card that still uses them shows an error naming each one. Opening the card in the visual editor rewrites them for you, then click **Save**. To fix them by hand instead:

| v1 | v2 |
| --- | --- |
| `slice_length: value` | `bars: true` |
| `slice_length: full` | remove it |
| `range: calendar` / `range: rolling` | `range: calendar_year` / `range: rolling_year` |
| `start_angle` | `anchor_angle` |

### Options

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
| `range` | `calendar_year` | `calendar_year` shows 1 January to 31 December. `rolling_year` shows the 365 days up to and including today (366 when the window includes 29 February), with a seam line where the newest day meets the oldest. This is the range at load; the header toggle switches it on the card. |
| `year` | current year | The calendar year to show. Ignored for `rolling_year`. |
| `anchor` | `new_year` for a calendar year, `now` for a rolling year | The point in the year that sits at `anchor_angle`. `new_year` is the start of 1 January. `now` is the end of today, so today is the last slice before the anchor. See [Orientation](#orientation). |
| `anchor_angle` | `0` | Where the anchor sits, in degrees clockwise from 12 o'clock. |
| `mode` | `threshold` | `threshold` colours each day by a yes/no test. `scale` colours each day along a gradient. `balance` plots `entity` (import) and `export_entity` either side of a zero ring. See [Scale mode](#scale-mode) and [Balance mode](#balance-mode). |
| `export_entity` | none | Balance mode, **required** there. The entity plotted on the other side of the zero ring from `entity`. |
| `balance_view` | `absolute` | Balance mode. `absolute` draws import and export as two bars; `net` draws one bar of import minus export, on whichever side wins. This is the view at load; the header toggle switches it on the card. |
| `import_side` | `outer` | Balance mode. `outer` puts import outside the zero ring and export inside; `inner` swaps them. |
| `import_color` / `export_color` | `#ef4444` / `#22c55e` | Balance mode. Bar colours, also used in the tooltip and centre. |
| `show_balance_toggle` | `true` | Balance mode. A **Both / Net** toggle in the header. |
| `stat_type` | `min` (`change` in balance mode) | `min`, `max` or `mean` for measurement sensors; `sum` or `change` for total/energy sensors. `change` is the amount the total grew that day. |
| `operator` | `<=` | Threshold mode. `<`, `<=`, `>`, `>=`, `==` or `!=`. Quote it in YAML. |
| `threshold` | `10` | Threshold mode. The number each day's value is compared against. |
| `bars` | `false` | `false` fills every slice from the inner to the outer ring. `true` draws each day as a bar from the inner ring to its value. `min_max` draws each day as a bar from its daily min to its daily max. Works in either mode. See [Bar length](#bar-length). |
| `scale_min` / `scale_max` | auto | The values at the two ends of the scale: `min_color` and `max_color` in scale mode, and the inner and outer ring with `bars: true`. With bars, values outside them overshoot the rings. Leave either out to use the lowest or highest value in the period shown. |
| `min_color` / `max_color` | `#3b82f6` / `#ef4444` | Scale mode. Colours for the two ends of the scale. |
| `valid_min` / `valid_max` | none | Readings outside this range are treated as reporting errors and ignored. See [Ignoring bad readings](#ignoring-bad-readings). |
| `unit` | entity's unit | Unit shown in the tooltip. |
| `direction` | `clockwise` | `clockwise` or `anticlockwise`. |
| `inner_radius` | `72` | Inner radius as a percentage of the outer radius (20–92). Lower values make a thicker ring. |
| `gap_angle` | `0.25` | Gap between day slices in degrees, capped at 45% of a slice. |
| `active_color` | `var(--warning-color)` | Threshold mode. Colour for days that meet the condition. |
| `inactive_color` | `rgba(148,163,184,0.2)` | Colour for recorded days that don't meet it. |
| `no_data_color` | `rgba(148,163,184,0.06)` | Colour for future days and days with no statistics. |
| `show_month_ticks` | `true` | Thin line at the start of each month. |
| `show_month_labels` | `true` | Short month names around the outside, in your HA language. |
| `show_center_summary` | `true` | Threshold mode: the count of matching days, plus recorded days and the percentage. Scale mode: the average, minimum and maximum, the number of recorded days and a colour legend. With `stat_type` `min`, `max` or `mean`, these are the true average (of daily means), the lowest daily min and the highest daily max, whatever the ring plots. Hovering a month swaps in that month's figures. |
| `highlight_today` | `true` | Outline today's slice and add a dot outside it. |
| `show_navigation` | `true` | Previous/next arrows and the period label in the header. See [Stepping through years](#stepping-through-years). |
| `show_range_toggle` | `true` | A **Year / 12 mo** toggle in the header that switches between calendar and rolling year on the card. See [Switching range](#switching-range). |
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
range: rolling_year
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
anchor_angle: 270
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

## Scale mode

Set `mode: scale` to colour each day by its value instead of a yes/no test. That suits things like temperature:

```yaml
type: custom:year-ring-card
title: Daily low
entity: sensor.outside_temperature
mode: scale
stat_type: min
scale_min: -5          # optional; this value and below get min_color
scale_max: 25          # optional; this value and above get max_color
min_color: "#3b82f6"   # optional
max_color: "#ef4444"   # optional
gap_angle: 0           # optional; a smoother ring
```

- **Range:** with `scale_min` and `scale_max` both left out, the scale runs from the lowest to the highest value in the period shown. Each year is therefore scaled on its own as you step through. Set both ends to compare years on the same scale, or set just one and leave the other automatic.
- **Colours:** in between, colours blend smoothly in the OKLab colour space. Any CSS colour works for the ends, including theme variables such as `var(--info-color)`. The blend uses CSS `color-mix()`, which needs Chrome 111, Safari 16.2 or Firefox 113 or later.
- **Ignoring bad readings:** `valid_min` and `valid_max` still apply, so glitches don't stretch the scale.

## Bar length

Set `bars: true` to show each day's value as the length of its slice. A value at `scale_min` is a dot on the inner ring, and a value at `scale_max` reaches the outer ring. Values outside that range overshoot the rings. With `scale_min: 0` and `scale_max: 30`, a reading of -2 draws inward from the inner ring towards the centre, and 35 draws outward past the outer ring. Overshoot stops before it reaches the centre figures or the edge of the card, and the colour stays at `min_color` or `max_color`. As with colour, either end is automatic if you leave it out. An automatic end matches the data, so nothing overshoots it.

```yaml
type: custom:year-ring-card
title: Daily high
entity: sensor.outside_temperature
mode: scale
stat_type: max
bars: true
scale_min: -5
scale_max: 30
```

- **Scale mode:** the length and the colour both show the value. Set `min_color` and `max_color` to the same colour to show it by length alone.
- **Threshold mode:** the length shows the value and the colour still shows Triggered or Normal. A dashed circle marks where the threshold falls.
- **Small values:** a recorded day always gets a small stub, so a day at the minimum still looks different from a day with no data.
- **Hover:** each day's full slot is drawn faintly behind its bar, so you can hover anywhere along it.

### Daily min to max

For a measurement such as temperature, each day has a low and a high as well as an average. Set `bars: min_max` to draw each day as a floating bar from its daily min to its daily max, against the same `scale_min`/`scale_max` rings:

```yaml
type: custom:year-ring-card
title: Outside Temp
entity: sensor.outside_temperature
mode: scale
stat_type: mean
bars: min_max
scale_min: -5
scale_max: 30
```

- **Colour:** in scale mode each bar shades along its length, from `min_color` at the inner ring to `max_color` at the outer ring, so a bar is coloured by the temperature at each point. In threshold mode bars keep the triggered and not-triggered colours.
- **`stat_type`:** still sets what the centre figures and threshold test use. The bar always shows min to max.
- **Automatic scale:** covers the lowest daily min and the highest daily max in the period.
- **Tooltip:** shows the day's min and max. In scale mode every day's tooltip shows its min, max and average, whatever the bar style.
- **Days without min and max:** statistics that only have a sum (energy meters and similar) have no min or max, so those days fall back to a bar from the inner ring.

## Balance mode

Two daily totals that pull in opposite directions, such as grid import and export, drawn either side of a zero ring halfway across the band.

```yaml
type: custom:year-ring-card
title: Grid
mode: balance
entity: sensor.grid_import_today      # daily-resetting or ever-growing kWh counters both work
export_entity: sensor.grid_export_today
```

- **Both** (`balance_view: absolute`): import grows outward from the zero ring and export inward (or the other way with `import_side: inner`), so a day with both shows two bars.
- **Net**: one bar of import minus export, outward on a net-import day and inward on a net-export day.
- **Scale:** both sides share one scale, so equal amounts look equal. `scale_max` sets the amount that reaches the band's edge; leave it out to use the largest day in the period. Bigger days overshoot slightly.
- **Tooltip:** the day's import, export and net.
- **Centre:** the period's net total, labelled net import or net export, with the import and export totals and the number of days. Hovering a month shows that month's figures.
- **`stat_type`** defaults to `change`, the amount each counter grew that day. `valid_min` / `valid_max` drop a side's daily value outside that range.
- Money works too: an import-cost and an export-earnings sensor give a ring of daily £ in and out.

## Orientation

`range` decides which days are shown. `anchor` and `anchor_angle` decide how the ring is turned. All combinations work:

| `range` | `anchor` | Result |
| --- | --- | --- |
| `calendar_year` | `new_year` | 1 January at the anchor angle. The ring stays still. |
| `calendar_year` | `now` | Today at the anchor angle, with the ring turning one slice a day. For a past year, today's date in that year sits there, so rings for different years line up. |
| `rolling_year` | `now` | Today at the anchor angle, with the oldest day just after it. The ring turns one slice a day. |
| `rolling_year` | `new_year` | 1 January stays at the anchor angle and the seam moves round one slice a day. |

`direction` sets which way time runs from the anchor.

## Month figures

Hover over any day, or over a month label, to see that month's figures in the centre:

- **Threshold mode:** how many of the month's recorded days met the condition, with the percentage.
- **Scale mode:** the month's average, minimum and maximum of the chosen statistic. For daily totals (`stat_type: sum` or `change`, such as solar kWh) the headline figure is the total for the month or the whole period, with the average, min and max per day underneath. Day tooltips label the value "total".

The month's name appears above the figures and the other months dim. Move off the ring and the centre goes back to the whole period. On a touchscreen, tap a day or a label, and tap the empty centre or anywhere around the ring to go back.

## Stepping through years

The ‹ and › arrows in the header move the ring back or forward a whole year. A calendar year steps from 2026 to 2025. A rolling year steps from the year to today to the same window a year earlier. You can step back as far as you like, but not forward past the period that contains today. The period being shown appears between the arrows.

Only the period on screen is loaded. Each earlier year is fetched the first time you step to it and then kept in memory, so moving between years you've already seen is instant. A finished year is never fetched again. The period containing today refreshes every 15 minutes. Changing the card's settings clears the cache and returns to the configured period.

## Switching range

The **Year / 12 mo** toggle in the header switches between the calendar year and the rolling 12 months without editing the card. `range` still sets which one shows when the dashboard loads, and the choice isn't saved.

The year in view is kept when you switch. 2025 becomes the 12 months ending on today's date in 2025, and back again. If you haven't set `anchor`, it follows the range: 1 January for the calendar year and today for the rolling year. An explicit `anchor` stays fixed. Each range is cached separately, so switching back and forth is instant once both have loaded. Set `show_range_toggle: false` to hide the toggle.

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

The card calls the `recorder/statistics_during_period` websocket API once with `period: day` for the whole range. A rolling year runs from the day after today's date last year through today. That is 365 days, or 366 when the window includes 29 February, and the window moves on at midnight. Each daily bucket is matched to a local calendar date. Days are built with `new Date(year, 0, 1 + n)` rather than by adding 24 hours, so daylight-saving changes never shift a day. Results are cached for each entity and date range and refreshed every 15 minutes. Changing the entity, range, year, valid range, statistic, operator or threshold refreshes them straight away. Changing the scale or colours just redraws the ring.

In threshold mode, each day ends up in one of three states:

- **Triggered**: there is a value and it meets the condition.
- **Normal**: there is a value and it doesn't meet the condition.
- **No data**: a future day, or a day with no statistics.

Home Assistant cuts daily statistics at midnight in the **server's** time zone, and the card labels them in the **browser's** time zone. If the two differ, days can appear shifted by one.

## Licence

MIT
