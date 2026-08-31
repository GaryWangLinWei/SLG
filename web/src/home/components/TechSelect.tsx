import { useState, useEffect, useRef } from 'react';
import { Check } from 'lucide-react';

// 从 Home.tsx 原样搬迁，逻辑未改。
export function TechSelect({ value, onChange, excludeValues, economicTechs, militaryTechs, completed, disabled = false }: {
  value: string;
  onChange: (v: string) => void;
  excludeValues: string[];
  economicTechs: string[];
  militaryTechs: string[];
  completed?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'economic' | 'military' | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // 变成禁用态时立刻收起已展开的下拉，避免留下一个可点击的浮层。
  useEffect(() => {
    if (!disabled) return;
    setOpen(false);
    setActiveTab(null);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveTab(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const isExcluded = (name: string) => excludeValues.includes(name) && name !== value;

  return (
    <div ref={ref} className="relative">
      <button
        disabled={disabled}
        onClick={() => { if (disabled) return; setOpen(!open); setActiveTab(null); }}
        className="px-2 py-1 rounded-[var(--radius-sm)] text-sm border w-24 text-left truncate flex items-center justify-between disabled:opacity-50 disabled:cursor-not-allowed"
        style={{
          background: 'var(--bg-subtle)',
          color: completed ? 'var(--accent)' : 'var(--text-primary)',
          borderColor: completed ? 'var(--accent)' : 'var(--border-strong)',
        }}
      >
        <span className="truncate flex items-center gap-1">
          {completed && value && <Check className="h-3.5 w-3.5 flex-shrink-0" />}
          <span className="truncate">{value || <span style={{ color: 'var(--text-muted)' }}>-</span>}</span>
        </span>
        {value && (
          <span
            className={`ml-1 flex-shrink-0 text-[var(--text-muted)] transition-colors${disabled ? '' : ' hover:text-[var(--text-primary)]'}`}
            onClick={(e) => { if (disabled) return; e.stopPropagation(); onChange(''); }}
          >×</span>
        )}
      </button>
      {open && !disabled && (
        <div
          className="absolute z-20 mt-1 w-48 border rounded-[var(--radius)] shadow-lg max-h-80 overflow-y-auto"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
        >
          <button
            onClick={() => setActiveTab(activeTab === 'economic' ? null : 'economic')}
            className="w-full text-left px-3 py-1.5 text-xs font-bold border-b sticky top-0 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] transition-colors"
            style={{ color: 'var(--text-primary)', borderColor: 'var(--border-default)' }}
          >
            {activeTab === 'economic' ? '▼' : '▶'} 经济科技
          </button>
          {activeTab === 'economic' && economicTechs.filter(t => !isExcluded(t)).map(name => (
            <button
              key={name}
              onClick={() => { onChange(name); setOpen(false); setActiveTab(null); }}
              className="w-full text-left px-5 py-1 text-sm hover:bg-[var(--bg-hover)] transition-colors"
              style={{ color: name === value ? 'var(--text-primary)' : 'var(--text-secondary)', fontWeight: name === value ? 600 : 400 }}
            >{name}</button>
          ))}
          <button
            onClick={() => setActiveTab(activeTab === 'military' ? null : 'military')}
            className="w-full text-left px-3 py-1.5 text-xs font-bold border-b sticky top-0 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] transition-colors"
            style={{ color: 'var(--text-primary)', borderColor: 'var(--border-default)' }}
          >
            {activeTab === 'military' ? '▼' : '▶'} 军事科技
          </button>
          {activeTab === 'military' && militaryTechs.filter(t => !isExcluded(t)).map(name => (
            <button
              key={name}
              onClick={() => { onChange(name); setOpen(false); setActiveTab(null); }}
              className="w-full text-left px-5 py-1 text-sm hover:bg-[var(--bg-hover)] transition-colors"
              style={{ color: name === value ? 'var(--text-primary)' : 'var(--text-secondary)', fontWeight: name === value ? 600 : 400 }}
            >{name}</button>
          ))}
        </div>
      )}
    </div>
  );
}
