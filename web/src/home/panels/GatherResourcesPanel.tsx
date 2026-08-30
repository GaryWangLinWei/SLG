import { useState } from 'react';
import type { TeamPageChoice } from '../../../../plugins/rok/homeFeatures';
import { TEAM_PAGE_OPTIONS } from '../teamPage';
import type { PanelProps } from '../featureRegistry';

const RESOURCE_TYPES = ['农田', '伐木场', '石矿', '金矿'];
const RESOURCE_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

export function GatherResourcesPanel({ features, setFeatures, disabled }: PanelProps) {
  const [showExtraGatherSlots, setShowExtraGatherSlots] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-5 gap-1">
        {features.gatherTasks.slice(0, 5).map((task: { type: string; level: number }, i: number) => (
          <div key={i} className="flex flex-col gap-1">
            <select value={task.type} disabled={disabled} onChange={(e) => {
              const next = [...features.gatherTasks]; next[i] = { ...next[i], type: e.target.value };
              setFeatures({ ...features, gatherTasks: next });
            }}
            className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
              <option value="">-</option>
              {RESOURCE_TYPES.map(t => (<option key={t} value={t}>{t}</option>))}
            </select>
            <select value={task.level} disabled={disabled} onChange={(e) => {
              const next = [...features.gatherTasks]; next[i] = { ...next[i], level: Number(e.target.value) };
              setFeatures({ ...features, gatherTasks: next });
            }}
            className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
              {RESOURCE_LEVELS.map(l => (<option key={l} value={l}>Lv.{l}</option>))}
            </select>
          </div>
        ))}
      </div>
      {/* 队伍6-7 折叠区 */}
      {(() => {
        const extraConfigured = features.gatherTasks.slice(5, 7).filter((t: { type: string }) => t.type).length;
        return (
          <>
            <button type="button"
              onClick={() => setShowExtraGatherSlots(v => !v)}
              className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-700 transition-colors">
              <span>队伍 6-7</span>
              {extraConfigured > 0 && (
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-500 text-white text-[10px] font-bold">
                  {extraConfigured}
                </span>
              )}
              <span className={`transition-transform ${showExtraGatherSlots ? 'rotate-180' : ''}`}>▼</span>
            </button>
            {showExtraGatherSlots && (
              <div className="grid grid-cols-5 gap-1">
                {features.gatherTasks.slice(5, 7).map((task: { type: string; level: number }, idx: number) => {
                  const i = idx + 5;
                  return (
                    <div key={i} className="flex flex-col gap-1">
                      <select value={task.type} disabled={disabled} onChange={(e) => {
                        const next = [...features.gatherTasks]; next[i] = { ...next[i], type: e.target.value };
                        setFeatures({ ...features, gatherTasks: next });
                      }}
                      className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
                        <option value="">-</option>
                        {RESOURCE_TYPES.map(t => (<option key={t} value={t}>{t}</option>))}
                      </select>
                      <select value={task.level} disabled={disabled} onChange={(e) => {
                        const next = [...features.gatherTasks]; next[i] = { ...next[i], level: Number(e.target.value) };
                        setFeatures({ ...features, gatherTasks: next });
                      }}
                      className="px-1 py-1 bg-white border border-slate-200 rounded text-xs w-full">
                        {RESOURCE_LEVELS.map(l => (<option key={l} value={l}>Lv.{l}</option>))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        );
      })()}
      <div className="flex items-center gap-2">
        <span className="text-xs text-slate-400 whitespace-nowrap">队伍页</span>
        <select
          value={features.resourceGatherTeamPage}
          disabled={disabled}
          onChange={(e) => setFeatures({ ...features, resourceGatherTeamPage: e.target.value as TeamPageChoice })}
          className="px-2 py-1 bg-white border border-slate-200 rounded text-xs w-16"
        >
          {TEAM_PAGE_OPTIONS.map(opt => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
        </select>
      </div>
    </div>
  );
}
