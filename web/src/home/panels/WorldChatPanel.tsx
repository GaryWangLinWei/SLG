import type { PanelProps } from '../types';

/** 消息内容输入框的槽位。原 JSX 里是内联的 [0, 1, 2]。 */
const MESSAGE_SLOTS = [0, 1, 2];

/**
 * 自动喊话参数面板。
 *
 * 这个功能本身**就是**独占模式，所以不接 disabled——它不会被别的功能压制，
 * 注册表里也没给它 disabledWhen。控件上的 disabled 读的是 features.autoWorldChat
 * 本身（喊话跑起来之后不允许改消息 / 间隔），与原 JSX 语义一致。
 *
 * 「喊话模式已开启，其他功能已暂停」这句提示不在这里——FeatureGrid 已经为独占
 * 分组统一渲染了，抄进来会重复。
 */
export function WorldChatPanel({ features, setFeatures }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>消息内容（轮换发送，空消息自动跳过）</span>
        {MESSAGE_SLOTS.map(i => (
          <input
            key={i}
            type="text"
            value={features.worldChatMessages?.[i] ?? ''}
            onChange={(e) => {
              const msgs = [...(features.worldChatMessages || ['', '', ''])];
              msgs[i] = e.target.value;
              setFeatures({ ...features, worldChatMessages: msgs });
            }}
            placeholder={`消息 ${i + 1}`}
            aria-label={`消息 ${i + 1}`}
            disabled={features.autoWorldChat}
            className="px-2 py-1 border rounded-[var(--radius-sm)] text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50"
            style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
          />
        ))}
      </div>
      <div className="flex items-center gap-2">
        <span className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>间隔（秒）</span>
        <input
          type="number"
          value={features.worldChatInterval}
          onChange={(e) => setFeatures({ ...features, worldChatInterval: Number(e.target.value) })}
          disabled={features.autoWorldChat}
          min={15}
          aria-label="喊话间隔（秒）"
          className="w-20 px-2 py-1 border rounded-[var(--radius-sm)] text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)] disabled:opacity-50"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
        />
      </div>
    </div>
  );
}
