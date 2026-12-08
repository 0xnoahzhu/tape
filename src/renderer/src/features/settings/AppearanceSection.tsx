// Settings › General: language, time format, the time zone (chart and top bar clock), theme, appearance
// (solid or glass: lib/skin.ts), up/down
// color convention, color-blind mode (red–green set further apart, or blue and orange, for up / down:
// tokens.css, data-cb), the top bar clock (layout/TopBarClock.tsx), and whether the top bar's index
// ticker leaves out indices without data (features/watchlist/IndexTicker.tsx).

import { CHART_ZONE_SETTINGS, CLOCK_DATES, localZone, topBarClockText, type ChartZone, type ClockDate, type TimeFormat } from '@shared/timeFormat';
import type { ColorBlind, Lang, ThemeSetting, UiStyle, UpColor } from '@shared/types';
import { useStore } from '../../state/store';
import { Select } from '../../ui/select';
import { zoneOffsetText } from './logic';
import { useSettingsMessages } from './messages';
import { shownTimeZone } from '../chart/chartMath';
import { disabledRow, LabelBlock, OptionRow, SectionHeader, saveSettings, SubHeader } from './parts';

export function AppearanceSection() {
  const m = useSettingsMessages();
  const a = useStore((s) => s.settings.appearance);

  // The icon shows each convention with the colors the user sees for "red" and "green"
  // under the current convention, expressed through var(--up) / var(--dn).
  const red = a.upColor === 'cn' ? 'var(--up)' : 'var(--dn)';
  const green = a.upColor === 'cn' ? 'var(--dn)' : 'var(--up)';
  const hollow = a.colorBlind !== 'off';
  const colorLabel = (k: UpColor, text: string) => (
    <>
      <CandleIcon up={k === 'cn' ? red : green} down={k === 'cn' ? green : red} hollow={hollow} />
      <div>{text}</div>
    </>
  );
  // Each color-blind option previews its own colors in the current convention ("green" first).
  const palettes: Record<ColorBlind, [string, string]> = {
    off: ['var(--g)', 'var(--r)'],
    redGreen: ['var(--rgGreen)', 'var(--rgRed)'],
    blueOrange: ['var(--cbBlue)', 'var(--cbOrange)'],
  };
  const modeLabel = (k: ColorBlind, text: string) => {
    const [g, r] = palettes[k];
    return (
      <>
        <CandleIcon up={a.upColor === 'cn' ? r : g} down={a.upColor === 'cn' ? g : r} hollow={k !== 'off'} />
        <div>{text}</div>
      </>
    );
  };

  return (
    <>
      <SectionHeader title={m.nav.view} />
      {/* As in the design, the rows sit directly in the section column (28px apart). */}
      <OptionRow<Lang>
        label={m.language}
        options={[
          { key: 'en', label: 'English' },
          { key: 'zh', label: '中文' },
        ]}
        value={a.language}
        onChange={(language) => saveSettings({ appearance: { language } })}
      />
      <OptionRow<TimeFormat>
        label={m.timeFormat}
        options={[
          { key: '12h', label: m.hour12 },
          { key: '24h', label: m.hour24 },
        ]}
        value={a.timeFormat}
        onChange={(timeFormat) => saveSettings({ appearance: { timeFormat } })}
      />
      <ChartZoneRow />
      <OptionRow<ThemeSetting>
        label={m.theme}
        options={[
          { key: 'system', label: m.system },
          { key: 'light', label: m.light },
          { key: 'dark', label: m.dark },
        ]}
        value={a.theme}
        onChange={(theme) => saveSettings({ appearance: { theme } })}
      />
      <OptionRow<UiStyle>
        label={m.uiStyle}
        desc={m.uiStyleDesc}
        options={[
          { key: 'solid', label: m.solid },
          { key: 'glass', label: m.glass },
        ]}
        value={a.style}
        onChange={(style) => saveSettings({ appearance: { style } })}
      />
      <OptionRow<UpColor>
        label={m.upColors}
        options={[
          // In blue–orange the conventions are named by the colors they show.
          { key: 'cn', label: colorLabel('cn', a.colorBlind === 'blueOrange' ? m.cnColorBlind : m.cn) },
          { key: 'us', label: colorLabel('us', a.colorBlind === 'blueOrange' ? m.usColorBlind : m.us) },
        ]}
        value={a.upColor}
        onChange={(upColor) => saveSettings({ appearance: { upColor } })}
      />
      <OptionRow<ColorBlind>
        label={m.colorBlind}
        desc={m.colorBlindDesc}
        options={[
          { key: 'off', label: modeLabel('off', m.off) },
          { key: 'redGreen', label: modeLabel('redGreen', m.redGreen) },
          { key: 'blueOrange', label: modeLabel('blueOrange', m.blueOrange) },
        ]}
        value={a.colorBlind}
        onChange={(colorBlind) => saveSettings({ appearance: { colorBlind } })}
      />
      <ClockRows />
      <div style={{ marginTop: 20 }}>
        <SubHeader title={m.tickerTitle} />
      </div>
      <OptionRow<'show' | 'hide'>
        label={m.tickerNoData}
        desc={m.tickerNoDataD}
        options={[
          { key: 'show', label: m.show },
          { key: 'hide', label: m.hide },
        ]}
        value={a.tickerHideNoData ? 'hide' : 'show'}
        onChange={(k) => saveSettings({ appearance: { tickerHideNoData: k === 'hide' } })}
      />
    </>
  );
}

/** The chart's time zone: the exchange's, this computer's (named), or a city's, each with its offset now. */
function ChartZoneRow() {
  const m = useSettingsMessages();
  const value = useStore((s) => s.settings.appearance.chartZone);
  const now = Date.now();
  const local = localZone();
  const options = CHART_ZONE_SETTINGS.map((key) => {
    if (key === 'exchange') return { key, label: m.chartZones.exchange, hint: m.chartZoneExchangeD };
    const zone = key === 'local' ? local : key;
    const name = key === 'local' ? `${m.chartZones.local} · ${local}` : m.chartZones[key];
    return { key, label: key === 'UTC' ? name : `${name} · ${zoneOffsetText(zone, now)}` };
  });
  return (
    <div data-setting="chart-zone" style={{ minHeight: 60, padding: '10px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, boxShadow: 'inset 0 -1px 0 var(--ln2)' }}>
      <LabelBlock label={m.chartZone} desc={m.chartZoneD} />
      <Select<ChartZone>
        options={options}
        value={value}
        onChange={(chartZone) => chartZone !== value && saveSettings({ appearance: { chartZone } })}
        width={340}
        style={{ width: 240, flexShrink: 0 }}
      />
    </div>
  );
}

/** The top bar clock: shown or not, its date, seconds and zone label (each date option previews now). */
function ClockRows() {
  const m = useSettingsMessages();
  const a = useStore((s) => s.settings.appearance);
  const c = a.clock;
  const hidden = !c.show;
  const now = Date.now();
  // The preview reads in New York when the zone follows the chart's instrument, as the clock does without one.
  const zone = shownTimeZone(a.chartZone, undefined, localZone());
  const showHide = [
    { key: 'show' as const, label: m.show },
    { key: 'hide' as const, label: m.hide },
  ];
  const save = (clock: Partial<typeof c>) => saveSettings({ appearance: { clock } });
  return (
    <>
      <div style={{ marginTop: 20 }}>
        <SubHeader title={m.clockTitle} desc={m.clockDesc} />
      </div>
      <OptionRow<'show' | 'hide'> label={m.clockShow} options={showHide} value={c.show ? 'show' : 'hide'} onChange={(k) => save({ show: k === 'show' })} />
      <div data-setting="clock-date" style={{ minHeight: 60, padding: '10px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, boxShadow: 'inset 0 -1px 0 var(--ln2)', ...disabledRow(hidden) }}>
        <LabelBlock label={m.clockDate} />
        <Select<ClockDate>
          options={CLOCK_DATES.map((key) => ({ key, label: topBarClockText(now, zone, { ...c, date: key }, a.timeFormat, a.language), hint: m.clockDates[key] }))}
          value={c.date}
          onChange={(date) => date !== c.date && save({ date })}
          width={340}
          style={{ width: 240, flexShrink: 0 }}
        />
      </div>
      <OptionRow<'show' | 'hide'> label={m.clockSeconds} options={showHide} value={c.seconds ? 'show' : 'hide'} onChange={(k) => save({ seconds: k === 'show' })} disabled={hidden} />
      <OptionRow<'show' | 'hide'> label={m.clockZoneLabel} options={showHide} value={c.zoneLabel ? 'show' : 'hide'} onChange={(k) => save({ zoneLabel: k === 'show' })} disabled={hidden} />
    </>
  );
}

/** Four little bars and ▲▼ in the convention's up / down colors; up bars outlined when `hollow` (color-blind modes). */
function CandleIcon({ up, down, hollow }: { up: string; down: string; hollow?: boolean }) {
  const bar = (color: string, h: number, isUp: boolean) => (
    <div style={{ width: 4, height: h, boxSizing: 'border-box', ...(isUp && hollow ? { boxShadow: `inset 0 0 0 1px ${color}` } : { background: color }) }} />
  );
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 16 }}>
        {bar(up, 9, true)}
        {bar(up, 14, true)}
        {bar(down, 6, false)}
        {bar(up, 11, true)}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, font: '600 9px/1 var(--num)' }}>
        <div style={{ color: up }}>▲</div>
        <div style={{ color: down }}>▼</div>
      </div>
    </>
  );
}
