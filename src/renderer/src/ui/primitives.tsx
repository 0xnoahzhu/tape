// Shared building blocks that reproduce the design's controls exactly.
// The design is square (no border radius), uses inset box-shadows as borders,
// and expresses state through color tokens only.

import { useState, type CSSProperties, type ReactNode, type KeyboardEvent, type ChangeEvent, type CompositionEvent, type MouseEvent, type Ref } from 'react';

/** 34×18 switch: accent when on, line color when off. */
export function Toggle({ on, onClick, disabled, title }: { on: boolean; onClick?: (e: MouseEvent) => void; disabled?: boolean; title?: string }) {
  return (
    <div
      role="switch"
      aria-checked={on}
      title={title}
      onClick={disabled ? undefined : onClick}
      style={{
        width: 34,
        height: 18,
        flexShrink: 0,
        background: on ? 'var(--ac)' : 'var(--ln)',
        position: 'relative',
        cursor: disabled ? 'not-allowed' : onClick ? 'pointer' : undefined,
        opacity: disabled ? 0.35 : 1,
      }}
    >
      <div style={{ position: 'absolute', top: 2, left: on ? 18 : 2, width: 14, height: 14, background: 'var(--p)' }} />
    </div>
  );
}

/** A labelled row with a description and a toggle on the right (settings, advanced ticket). */
export function ToggleRow({
  label,
  desc,
  on,
  onToggle,
  height,
  divider,
  disabled,
}: {
  label: ReactNode;
  desc?: ReactNode;
  on: boolean;
  onToggle: () => void;
  height?: number;
  divider?: boolean;
  disabled?: boolean;
}) {
  return (
    <div
      onClick={disabled ? undefined : onToggle}
      style={{
        minHeight: height,
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 16,
        cursor: disabled ? 'not-allowed' : 'pointer',
        boxShadow: divider ? 'inset 0 -1px 0 var(--ln2)' : undefined,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 13 }}>{label}</div>
        {desc != null && <div style={{ fontSize: 12, color: 'var(--dm)', lineHeight: 1.5 }}>{desc}</div>}
      </div>
      <Toggle on={on} disabled={disabled} />
    </div>
  );
}

export interface Option<K extends string | number> {
  key: K;
  label: ReactNode;
  title?: string;
  /** Shown dimmed and not selectable (the title can say why). */
  disabled?: boolean;
}

/** Segmented control: p2 track, selected item on p. */
export function Segmented<K extends string | number>({
  options,
  value,
  onChange,
  itemStyle,
  style,
  trackBg = 'var(--p2)',
  activeBg = 'var(--p)',
}: {
  options: Option<K>[];
  value: K;
  onChange: (k: K) => void;
  itemStyle?: CSSProperties;
  style?: CSSProperties;
  trackBg?: string;
  activeBg?: string;
}) {
  return (
    <div data-glass="seg" style={{ display: 'flex', background: trackBg, padding: 3, ...style }}>
      {options.map((o) => (
        <div
          key={String(o.key)}
          // Hooks for UI tests: which option, and whether it is selected.
          data-key={String(o.key)}
          data-active={value === o.key || undefined}
          title={o.title}
          onClick={o.disabled ? undefined : () => onChange(o.key)}
          style={{
            padding: '6px 12px',
            fontSize: 12,
            cursor: o.disabled ? 'not-allowed' : 'pointer',
            opacity: o.disabled ? 0.45 : undefined,
            whiteSpace: 'nowrap',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: value === o.key ? activeBg : 'transparent',
            color: value === o.key ? 'var(--tx)' : 'var(--dm)',
            ...itemStyle,
          }}
        >
          {o.label}
        </div>
      ))}
    </div>
  );
}

/** Outlined chip: accent ring when active. */
export function Chip({
  active,
  onClick,
  children,
  style,
  title,
}: {
  active: boolean;
  onClick?: () => void;
  children: ReactNode;
  style?: CSSProperties;
  title?: string;
}) {
  return (
    <div
      title={title}
      onClick={onClick}
      style={{
        padding: '6px 10px',
        fontSize: 12,
        cursor: onClick ? 'pointer' : undefined,
        whiteSpace: 'nowrap',
        boxShadow: `inset 0 0 0 1px ${active ? 'var(--ac)' : 'var(--ln)'}`,
        color: active ? 'var(--tx)' : 'var(--mu)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** Underlined tabs (top nav, view tabs, panel tabs). Rendered as a fragment of items. */
export function TabItems<K extends string>({
  tabs,
  value,
  onChange,
  itemStyle,
}: {
  tabs: Array<{ key: K; label: ReactNode; count?: ReactNode }>;
  value: K;
  onChange: (k: K) => void;
  itemStyle?: CSSProperties;
}) {
  return (
    // No box of its own (display: contents): the items lay out in the caller's row. The glass skin
    // makes it a pill track (styles/glass.css, data-glass="tabs").
    <div data-glass="tabs" style={{ display: 'contents' }}>
      {tabs.map((t) => (
        <div
          key={t.key}
          data-key={t.key}
          data-active={value === t.key || undefined}
          onClick={() => onChange(t.key)}
          className="no-drag"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            cursor: 'pointer',
            fontWeight: 600,
            whiteSpace: 'nowrap',
            color: value === t.key ? 'var(--tx)' : 'var(--dm)',
            boxShadow: value === t.key ? 'inset 0 -2px 0 var(--ac)' : 'none',
            ...itemStyle,
          }}
        >
          {/* The tab centers this pair; inside it the label and the count share a baseline. */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <div>{t.label}</div>
            {t.count != null && t.count !== '' && <div style={{ font: '11px/1 var(--num)', color: 'var(--dm)' }}>{t.count}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Text input styled as in the design: inset ring, no border. */
export function TextInput({
  value,
  onChange,
  onCompositionEnd,
  onKeyDown,
  onBlur,
  placeholder,
  autoFocus,
  align = 'left',
  mono,
  height = 34,
  accent,
  style,
  inputRef,
}: {
  value: string;
  /**
   * `composing`: an IME composition is open (the text holds the unconfirmed pinyin). A caller that
   * rewrites the text (a length cut) leaves it alone then: writing the field back mid-composition
   * breaks the composition. Its final text comes with onCompositionEnd.
   */
  onChange: (v: string, composing: boolean) => void;
  /** An IME composition ended: the field's text (the last change of a composition may still be marked composing). */
  onCompositionEnd?: (v: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  align?: 'left' | 'right' | 'center';
  mono?: boolean;
  height?: number;
  /** Accent ring (focused editors in the design). */
  accent?: boolean;
  style?: CSSProperties;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  return (
    <input
      ref={inputRef}
      value={value}
      autoFocus={autoFocus}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value, (e.nativeEvent as InputEvent).isComposing === true)}
      onCompositionEnd={onCompositionEnd && ((e: CompositionEvent<HTMLInputElement>) => onCompositionEnd(e.currentTarget.value))}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      style={{
        height,
        padding: '0 10px',
        border: 'none',
        boxShadow: `inset 0 0 0 1px ${accent ? 'var(--ac)' : 'var(--ln)'}`,
        background: accent ? 'var(--bg)' : 'var(--p)',
        color: 'var(--tx)',
        font: mono ? '500 13px/1 var(--num)' : '13px/1 var(--sans)',
        textAlign: align,
        width: '100%',
        ...style,
      }}
    />
  );
}

/** Square icon button used in headers (28/34 px). */
export function IconButton({
  onClick,
  title,
  children,
  size = 28,
  active,
  style,
}: {
  onClick?: (e: MouseEvent) => void;
  title?: string;
  children: ReactNode;
  size?: number;
  active?: boolean;
  style?: CSSProperties;
}) {
  return (
    <div
      onClick={onClick}
      title={title}
      className="hover-tx hover-p2 no-drag"
      style={{
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        position: 'relative',
        flexShrink: 0,
        color: active ? 'var(--ac)' : 'var(--dm)',
        background: active ? 'var(--sel)' : 'transparent',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/**
 * 24px glyph button inside a row (✎ / × of watchlist group headers and the list menu). Clicks do
 * not reach the row. A disabled one stays focusable so its title can say why.
 */
export function GlyphButton({
  title,
  fontSize,
  danger,
  disabled,
  onClick,
  children,
}: {
  title: string;
  fontSize: number;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-disabled={disabled || undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onClick();
      }}
      className={disabled ? undefined : danger ? 'hover-r' : 'hover-tx'}
      style={{
        width: 24,
        height: 24,
        flexShrink: 0,
        padding: 0,
        border: 'none',
        background: 'transparent',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize,
        lineHeight: 1,
        color: 'var(--dm)',
        opacity: disabled ? 0.4 : 1,
        cursor: disabled ? 'default' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}

/** Primary / secondary buttons used in dialogs and forms. */
export function Button({
  children,
  onClick,
  kind = 'primary',
  bg,
  height = 44,
  disabled,
  autoFocus,
  style,
  buttonRef,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  kind?: 'primary' | 'secondary';
  /** Background override for primary buttons (e.g. var(--up) / var(--dn) / var(--r)). */
  bg?: string;
  height?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  style?: CSSProperties;
  buttonRef?: Ref<HTMLButtonElement>;
  title?: string;
}) {
  const primary = kind === 'primary';
  return (
    <button
      ref={buttonRef}
      title={title}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      autoFocus={autoFocus}
      style={{
        height,
        padding: '0 20px',
        border: 'none',
        background: primary ? (bg ?? 'var(--ac)') : 'var(--p2)',
        color: primary ? (bg ? 'var(--btnTx)' : 'var(--acI)') : 'var(--tx)',
        boxShadow: primary ? undefined : 'inset 0 0 0 1px var(--ln)',
        font: `${primary ? 600 : 500} 14px/1 var(--sans)`,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        ...style,
      }}
    >
      {children}
    </button>
  );
}

/** How long after a dialog opens a double (or triple) click is taken for the rest of the one that opened it. */
export const CARRIED_CLICK_MS = 500;

/**
 * A click that only continues a multi-click begun before the dialog opened (the second click of a
 * double-click on Submit, which opened the review): it must neither close the dialog on its
 * backdrop nor press a button that has come under the pointer (Confirm over a floating ticket's
 * Submit). `detail` is the click count; a keyboard click has 0.
 */
export const isCarriedOverClick = (detail: number, msSinceOpen: number): boolean => detail > 1 && msSinceOpen < CARRIED_CLICK_MS;

/** Modal overlay with the 400px panel used by every dialog in the design. */
export function Modal({
  onClose,
  children,
  width = 400,
  zIndex = 20,
}: {
  onClose?: () => void;
  children: ReactNode;
  width?: number;
  zIndex?: number;
}) {
  const [openedAt] = useState(() => performance.now());
  return (
    <div
      // Capture phase: before the backdrop or any button inside sees the click.
      onClickCapture={(e) => {
        if (!isCarriedOverClick(e.detail, performance.now() - openedAt)) return;
        e.stopPropagation();
        e.preventDefault();
      }}
      onClick={onClose}
      className="no-drag"
      data-glass="scrim"
      style={{ position: 'absolute', inset: 0, zIndex, background: 'var(--ov)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-glass="float"
        style={{
          width,
          // Never taller than the window: a dialog with long content scrolls a part of it.
          maxHeight: 'calc(100% - 32px)',
          boxSizing: 'border-box',
          background: 'var(--p)',
          boxShadow: '0 0 0 1px var(--ln), 0 20px 60px rgba(0,0,0,.25)',
          padding: 28,
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          animation: 'tape-fade-in .12s ease-out',
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Key/value rows inside dialogs. A `changed` row (a modify's "100 → 200") is marked with an accent
 * bar at its left edge and a semibold value; a `prose` value (a warning sentence) is set in the text
 * font.
 */
export function KeyValueRows({ rows }: { rows: Array<{ label: ReactNode; value: ReactNode; color?: string; parts?: boolean; changed?: boolean; prose?: boolean }> }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {rows.map((r, i) => (
        <div
          key={i}
          data-changed={r.changed || undefined}
          style={{
            minHeight: 36,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            boxShadow: r.changed ? 'inset 2px 0 0 var(--ac), inset 0 -1px 0 var(--ln2)' : 'inset 0 -1px 0 var(--ln2)',
            ...(r.changed ? { paddingLeft: 10 } : null),
            fontSize: 13,
          }}
        >
          <div style={{ color: 'var(--mu)', flexShrink: 0, whiteSpace: 'nowrap' }}>{r.label}</div>
          <div
            className={r.prose ? 'selectable' : 'num selectable'}
            style={{
              color: r.color ?? 'var(--tx)',
              textAlign: 'right',
              minWidth: 0,
              ...(r.changed ? { fontWeight: 600 } : null),
              ...(r.prose ? { lineHeight: 1.45, padding: '8px 0', textWrap: 'pretty' } : null),
            }}
          >
            {r.parts && typeof r.value === 'string'
              ? r.value.split(' · ').map((part, k) => (
                  <span key={k}>
                    {k > 0 && ' · '}
                    <span style={{ whiteSpace: 'nowrap' }}>{part}</span>
                  </span>
                ))
              : r.value}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The account an order goes to, as an outlined mono tag: LIVE in red, PAPER muted; `text` replaces
 * the word (an id after it, OFFLINE). Paper or live is never masked, only the id (lib/account.ts).
 */
export function AccountTag({ paper, text, title, muted, onClick, style }: { paper: boolean; text: string; title?: string; muted?: boolean; onClick?: () => void; style?: CSSProperties }) {
  const live = !paper && !muted;
  return (
    <div
      data-account-tag={muted ? 'offline' : paper ? 'paper' : 'live'}
      title={title}
      onClick={onClick}
      style={{
        height: 22,
        display: 'flex',
        alignItems: 'center',
        padding: '0 7px',
        flexShrink: 0,
        whiteSpace: 'nowrap',
        font: '600 11px/1 var(--mono)',
        color: live ? 'var(--r)' : 'var(--dm)',
        boxShadow: `inset 0 0 0 1px ${live ? 'var(--r)' : 'var(--ln)'}`,
        cursor: onClick ? 'pointer' : undefined,
        ...style,
      }}
    >
      {text}
    </div>
  );
}

/** Popover menu container (absolute; the caller positions it). */
export function Popover({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      data-glass="float"
      data-glass-clip=""
      data-glass-menu=""
      style={{
        position: 'absolute',
        zIndex: 7,
        background: 'var(--p)',
        boxShadow: '0 0 0 1px var(--ln), 0 12px 32px rgba(0,0,0,.2)',
        padding: '6px 0',
        display: 'flex',
        flexDirection: 'column',
        fontSize: 13,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  danger,
  disabled,
  title,
  style,
}: {
  children: ReactNode;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Tooltip, e.g. why the item is disabled. */
  title?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      onClick={disabled ? undefined : onClick}
      title={title}
      className={disabled ? undefined : 'hover-p2'}
      style={{
        height: 32,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '0 12px',
        cursor: disabled ? 'default' : 'pointer',
        color: danger ? 'var(--r)' : disabled ? 'var(--dm)' : 'var(--tx)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function MenuDivider() {
  return <div style={{ height: 1, background: 'var(--ln2)', margin: '6px 0' }} />;
}

/** Empty / placeholder text block. */
export function Empty({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ padding: '10px 24px', fontSize: 13, color: 'var(--dm)', ...style }}>{children}</div>;
}
