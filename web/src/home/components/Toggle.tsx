interface ToggleProps {
  on: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  /** 无障碍标签，通常传功能名 */
  label: string;
}

/**
 * 开关。34×19（PC 鼠标点击的舒适尺寸）。
 * - role="switch" + aria-checked：语义正确，屏幕阅读器读「开关，开/关」
 * - 开启靠颜色 + 滑块位移双重表达，色弱用户可辨
 * - 关闭态轨道用 --toggle-off（比旧 border-strong 深一档），边界可辨
 */
export function Toggle({ on, disabled = false, onChange, label }: ToggleProps) {
  return (
    <label
      className={`relative w-[34px] h-[19px] flex-shrink-0 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
    >
      <input
        type="checkbox"
        role="switch"
        className="sr-only peer"
        checked={on}
        disabled={disabled}
        aria-label={label}
        aria-checked={on}
        onChange={e => onChange(e.target.checked)}
      />
      <span
        className="absolute inset-0 rounded-[var(--radius-full)] transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-white"
        style={{
          background: on ? 'var(--accent)' : 'var(--toggle-off)',
          border: '1px solid ' + (on ? 'var(--accent-600)' : 'var(--toggle-off-border)'),
        }}
      />
      <span
        className={`absolute top-[2px] left-[2px] w-[13px] h-[13px] rounded-[var(--radius-full)] bg-white shadow-sm transition-transform ${on ? 'translate-x-[15px]' : ''}`}
      />
    </label>
  );
}
