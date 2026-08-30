import { MIN_COLLECT_RESOURCES_INTERVAL_MINUTES } from '../../../../plugins/rok/homeFeatures';
import type { PanelProps } from '../featureRegistry';

export function CollectResourcesPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-slate-500 whitespace-nowrap">收集间隔</span>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={MIN_COLLECT_RESOURCES_INTERVAL_MINUTES}
            step={1}
            value={features.collectResourcesIntervalMinutes}
            disabled={disabled}
            onChange={(e) => setFeatures({
              ...features,
              collectResourcesIntervalMinutes: Math.max(MIN_COLLECT_RESOURCES_INTERVAL_MINUTES, Number(e.target.value) || MIN_COLLECT_RESOURCES_INTERVAL_MINUTES),
            })}
            className="w-16 px-2 py-1 bg-white border border-slate-200 rounded text-xs"
          />
          <span className="text-xs text-slate-400">分钟</span>
        </div>
      </div>
    </div>
  );
}
