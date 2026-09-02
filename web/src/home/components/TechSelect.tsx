import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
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
  const menuRef = useRef<HTMLDivElement>(null);
  // 下拉浮层通过 portal 挂到 body：ParamModal 的内容区是 overflow-y-auto，
  // 滚动容器会裁掉 absolute 后代（跟 z-index 无关），所以只能脱离该容器再用 fixed 定位。
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

  const updatePos = useCallback(() => {
    const btn = ref.current?.getBoundingClientRect();
    if (!btn) return;
    const MENU_W = 192; // w-48
    const MENU_MAX_H = 320; // max-h-80
    const GAP = 4;
    const EDGE = 8;
    const spaceBelow = window.innerHeight - btn.bottom - GAP - EDGE;
    const spaceAbove = btn.top - GAP - EDGE;
    // 下方放不下且上方更宽敞时向上翻，避免贴着视口底部只露出一两行
    const flipUp = spaceBelow < Math.min(MENU_MAX_H, 200) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(MENU_MAX_H, flipUp ? spaceAbove : spaceBelow));
    setPos({
      top: flipUp ? btn.top - GAP - maxHeight : btn.bottom + GAP,
      left: Math.min(Math.max(EDGE, btn.left), window.innerWidth - MENU_W - EDGE),
      maxHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    // 捕获阶段监听，才能收到弹窗内容区（非 window）的滚动
    window.addEventListener('scroll', updatePos, true);
    window.addEventListener('resize', updatePos);
    return () => {
      window.removeEventListener('scroll', updatePos, true);
      window.removeEventListener('resize', updatePos);
    };
  }, [open, updatePos]);

  // 展开分组会改变浮层高度，重算一次以便贴边时仍能正确翻转
  useLayoutEffect(() => {
    if (open) updatePos();
  }, [activeTab, open, updatePos]);

  // 变成禁用态时立刻收起已展开的下拉，避免留下一个可点击的浮层。
  useEffect(() => {
    if (!disabled) return;
    setOpen(false);
    setActiveTab(null);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      // 浮层已脱离 ref 子树，必须一并判断，否则点菜单项会先被判成「点了外面」
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
      setActiveTab(null);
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
      {open && !disabled && pos && createPortal(
        <div
          ref={menuRef}
          className="fixed z-[60] w-48 border rounded-[var(--radius)] shadow-lg overflow-y-auto"
          style={{
            top: pos.top,
            left: pos.left,
            maxHeight: pos.maxHeight,
            background: 'var(--bg-surface)',
            borderColor: 'var(--border-default)',
          }}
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
        </div>,
        document.body
      )}
    </div>
  );
}
