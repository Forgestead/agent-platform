import type { ReactNode } from 'react';

export const PLUS_ICON = 'M12 5v14M5 12h14';

interface ChoiceProps<T> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly id: T; readonly label: string }[];
  readonly disabled?: boolean;
  readonly hint?: string;
  readonly onPick: (id: T) => void;
}

/** 하나를 고르는 한 줄짜리 선택 */
export function Choice<T extends string | null>({ label, value, options, disabled = false, hint, onPick }: ChoiceProps<T>) {
  return (
    <Row label={label} hint={hint}>
      <span className="seg" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.id ?? ''}
            type="button"
            role="radio"
            aria-checked={o.id === value}
            className={`tab ${o.id === value ? 'sel' : ''}`}
            disabled={disabled}
            onClick={() => onPick(o.id)}
          >
            {o.label}
          </button>
        ))}
      </span>
    </Row>
  );
}

export function Row({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className="fld">
      <b>{label}</b>
      {children}
      {hint === undefined ? null : <span className="m">{hint}</span>}
    </div>
  );
}

interface PickProps {
  readonly on: boolean;
  readonly disabled?: boolean;
  readonly title?: string | undefined;
  readonly onClick: () => void;
  readonly children: ReactNode;
}

export function Pick({ on, disabled = false, title, onClick, children }: PickProps) {
  return (
    <button type="button" className={`pick ${on ? 'on' : ''}`} aria-pressed={on} title={title} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}
