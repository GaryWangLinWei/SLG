import { Gem, Swords, Hammer, Users, Settings2, Megaphone, Bug, type LucideIcon } from 'lucide-react';
import type { PanelFeatures, PanelOptions } from '../types';
import {
  FEATURE_GROUPS,
  featuresOfGroup,
  isFeatureOn,
  type FeatureDef,
  type FeatureGroup,
  type GroupIconName,
} from '../featureRegistry';
import { FeatureCard } from './FeatureCard';
import { CompactToggleRow } from './CompactToggleRow';

/** 分组标题图标。注册表里存图标名，映射集中在这里，避免注册表依赖 React 组件 */
const GROUP_ICONS: Record<GroupIconName, LucideIcon> = {
  Gem,
  Swords,
  Hammer,
  Users,
  Settings2,
  Megaphone,
  Bug,
};

interface FeatureGridProps {
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  /** 透传给卡片：canEnable 校验需要读 buildingOptions */
  options: PanelOptions;
  isLocked: (featureId: string) => boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

/**
 * 分组锚点导航。页面仅 PC 使用、内容长，一排胶囊直达各分组。
 * 注意：应用是 HashRouter，不能用 <a href="#id">（会顶掉路由），
 * 一律 getElementById + scrollIntoView。
 */
function SectionNav({ groups }: { groups: FeatureGroup[] }) {
  return (
    <nav aria-label="功能分组导航" className="mb-1 flex flex-wrap items-center gap-1.5">
      {groups.map(group => {
        const Icon = GROUP_ICONS[group.icon];
        return (
          <button
            key={group.id}
            type="button"
            onClick={() => {
              document.getElementById(`group-${group.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="flex items-center gap-1.5 rounded-[var(--radius-full)] border px-2.5 py-1 text-xs font-medium transition-colors hover:border-[var(--border-strong)]"
            style={{
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            <Icon className="h-3 w-3" style={{ color: 'var(--accent)' }} />
            {group.title}
          </button>
        );
      })}
    </nav>
  );
}

/**
 * 分组标题：sticky 吸附在运行控制条下方（控制条高约 64px），
 * 右侧实时显示「已开启 n/m」，滚动时也能看到各分组的启用进度。
 */
function GroupTitle({ group, defs, features }: { group: FeatureGroup; defs: FeatureDef[]; features: PanelFeatures }) {
  const Icon = GROUP_ICONS[group.icon];
  const enabledCount = defs.filter(def => isFeatureOn(def, features)).length;

  return (
    <div
      className="sticky top-[64px] z-20 -mx-1 mb-2 flex items-center gap-1.5 rounded-[var(--radius-sm)] px-1 py-1.5 text-[11px] font-semibold uppercase tracking-wider backdrop-blur-sm"
      style={{ color: 'var(--text-muted)', background: 'rgba(248, 249, 252, 0.92)' }}
    >
      <Icon className="h-3.5 w-3.5" />
      {group.title}
      <span className="ml-1 font-normal normal-case tracking-normal" style={{ color: enabledCount > 0 ? 'var(--accent)' : 'var(--text-disabled)' }}>
        {enabledCount}/{defs.length} 已开启
      </span>
    </div>
  );
}

/**
 * 卡片网格。cols 必须由调用点传字面量字符串——
 * Tailwind 靠扫描源码里的字面量生成 CSS，动态拼接的类名不会被生成，
 * 后果是构建通过而响应式列数静默失效。
 */
function CardGrid({
  defs,
  cols,
  features,
  setFeatures,
  options,
  isLocked,
  onOpenPanel,
}: {
  defs: FeatureDef[];
  cols: string;
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  options: PanelOptions;
  isLocked: (featureId: string) => boolean;
  onOpenPanel: (def: FeatureDef) => void;
}) {
  return (
    <div className={`grid grid-cols-1 gap-[var(--gap-card)] ${cols}`}>
      {defs.map(def => (
        <FeatureCard
          key={def.id}
          def={def}
          features={features}
          setFeatures={setFeatures}
          options={options}
          locked={isLocked(def.id)}
          onOpenPanel={onOpenPanel}
        />
      ))}
    </div>
  );
}

export function FeatureGrid({ features, setFeatures, options, isLocked, onOpenPanel }: FeatureGridProps) {
  // 有内容的分组才进锚点导航
  const visibleGroups = FEATURE_GROUPS
    // 「调试」分组只在开发模式出现，打包后正式用户看不到（同 MAX_SWITCH_SLOTS 的做法）
    .filter(group => group.id !== 'debug' || import.meta.env.DEV)
    .map(group => ({
      group,
      defs: featuresOfGroup(group.id),
    }))
    .filter(({ defs }) => defs.length > 0);

  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {visibleGroups.length > 1 && <SectionNav groups={visibleGroups.map(({ group }) => group)} />}

      {visibleGroups.map(({ group, defs }) => (
        <section key={group.id} id={`group-${group.id}`} className="scroll-mt-24">
          <GroupTitle group={group} defs={defs} features={features} />

          {group.layout === 'compact' && (
            <CompactToggleRow
              defs={defs}
              features={features}
              setFeatures={setFeatures}
              options={options}
              isLocked={isLocked}
              onOpenPanel={onOpenPanel}
            />
          )}

          {group.layout === 'grid' && (
            <CardGrid
              defs={defs}
              /* PC 专用断点：窄窗 2 列 → 1200px 3 列 → 1560px 4 列（容器封顶 1400px） */
              cols="min-[860px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1560px]:grid-cols-4"
              features={features}
              setFeatures={setFeatures}
              options={options}
              isLocked={isLocked}
              onOpenPanel={onOpenPanel}
            />
          )}

          {group.layout === 'exclusive' && (
            <div
              className="rounded-[var(--radius)] border p-2"
              style={{
                background: 'var(--exclusive-bg)',
                borderColor: 'var(--exclusive-border)',
              }}
            >
              <CardGrid
                defs={defs}
                cols="grid-cols-2"
                features={features}
                setFeatures={setFeatures}
                options={options}
                isLocked={isLocked}
                onOpenPanel={onOpenPanel}
              />
              {/*
                这是通用渲染器里唯一一处知道具体功能字段名的地方，属知情的特例：
                目前只有自动喊话一个独占模式。若将来出现第二个，应改为在分组上加
                note?: (f: HomeFeatures) => string | null，由注册表提供这段提示文案。
              */}
              {features.autoWorldChat && (
                <p className="mt-2 px-1 text-xs" style={{ color: 'var(--warning)' }}>
                  喊话模式已开启，其他功能已暂停
                </p>
              )}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
