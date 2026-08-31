import { Gem, Swords, Hammer, Users, Settings2, Megaphone, type LucideIcon } from 'lucide-react';
import type { PanelFeatures, PanelOptions } from '../types';
import {
  FEATURE_GROUPS,
  featuresOfGroup,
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
};

interface FeatureGridProps {
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  /** 透传给卡片：canEnable 校验需要读 buildingOptions */
  options: PanelOptions;
  isLocked: (featureId: string) => boolean;
  onOpenPanel: (def: FeatureDef) => void;
}

function GroupTitle({ group }: { group: FeatureGroup }) {
  const Icon = GROUP_ICONS[group.icon];
  return (
    <div
      className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider"
      style={{ color: 'var(--text-muted)' }}
    >
      <Icon className="h-3.5 w-3.5" />
      {group.title}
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
  return (
    <div className="flex flex-col gap-5">
      {FEATURE_GROUPS.map(group => {
        const defs = featuresOfGroup(group.id);
        if (defs.length === 0) return null;

        return (
          <section key={group.id}>
            <GroupTitle group={group} />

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
                cols="min-[900px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1600px]:grid-cols-4"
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
                  cols="min-[900px]:grid-cols-2"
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
        );
      })}
    </div>
  );
}
