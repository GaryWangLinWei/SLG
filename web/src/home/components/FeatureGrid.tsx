import { Gem, Swords, Hammer, Users, Settings2, Megaphone, type LucideIcon } from 'lucide-react';
import type { HomeFeatures } from '../../../../plugins/rok/homeFeatures';
import {
  FEATURE_GROUPS,
  featuresOfGroup,
  type FeatureDef,
  type FeatureGroup,
} from '../featureRegistry';
import { FeatureCard } from './FeatureCard';
import { CompactToggleRow } from './CompactToggleRow';

/** 分组标题图标。注册表里存图标名，映射集中在这里，避免注册表依赖 React 组件 */
const GROUP_ICONS: Record<string, LucideIcon> = {
  Gem,
  Swords,
  Hammer,
  Users,
  Settings2,
  Megaphone,
};

interface FeatureGridProps {
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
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
      {Icon && <Icon className="h-3.5 w-3.5" />}
      {group.title}
    </div>
  );
}

export function FeatureGrid({ features, setFeatures, isLocked, onOpenPanel }: FeatureGridProps) {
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
                isLocked={isLocked}
                onOpenPanel={onOpenPanel}
              />
            )}

            {group.layout === 'grid' && (
              <div className="grid grid-cols-1 gap-[var(--gap-card)] min-[900px]:grid-cols-2 min-[1200px]:grid-cols-3 min-[1600px]:grid-cols-4">
                {defs.map(def => (
                  <FeatureCard
                    key={def.id}
                    def={def}
                    features={features}
                    setFeatures={setFeatures}
                    locked={isLocked(def.id)}
                    onOpenPanel={onOpenPanel}
                  />
                ))}
              </div>
            )}

            {group.layout === 'exclusive' && (
              <div
                className="rounded-[var(--radius)] border p-2"
                style={{
                  background: 'var(--exclusive-bg)',
                  borderColor: 'var(--exclusive-border)',
                }}
              >
                <div className="grid grid-cols-1 gap-[var(--gap-card)] min-[900px]:grid-cols-2">
                  {defs.map(def => (
                    <FeatureCard
                      key={def.id}
                      def={def}
                      features={features}
                      setFeatures={setFeatures}
                      locked={isLocked(def.id)}
                      onOpenPanel={onOpenPanel}
                    />
                  ))}
                </div>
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
