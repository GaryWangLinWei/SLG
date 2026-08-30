interface ToggleProps {
  on: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  /** 无障碍标签，通常传功能名 */
  label: string;
}

export function Toggle({ on, disabled = false, onChange, label }: ToggleProps) {
  return (
    <label
      className={`relative w-[30px] h-[17px] flex-shrink-0 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
    >
      <input
        type="checkbox"
        className="sr-only peer"
        checked={on}
        disabled={disabled}
        aria-label={label}
        onChange={e => onChange(e.target.checked)}
      />
      <span
        className="absolute inset-0 rounded-[var(--radius-full)] transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]"
        style={{ background: on ? 'var(--accent)' : 'var(--border-default)' }}
      />
      <span
        className={`absolute top-[2px] left-[2px] w-[13px] h-[13px] rounded-[var(--radius-full)] bg-white shadow-sm transition-transform ${on ? 'translate-x-[13px]' : ''}`}
      />
    </label>
  );
}
