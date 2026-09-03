import { MIN_GEM_DETECT_TEST_INTERVAL_MINUTES } from '../../../../plugins/rok/homeFeatures';
import type { PanelProps } from '../types';

/**
 * 调试用宝石检测的参数面板：只有一个间隔输入。
 *
 * 阈值刻意不做成可输入（固定 0.5，写在 detectGemTest.ts）——这里改成两个输入框
 * 会让人以为阈值是运行时可调的，实际每次改都要重启后端才生效。
 */
export function GemDetectTestPanel({ features, setFeatures, disabled }: PanelProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
        <span className="whitespace-nowrap">每</span>
        <input
          type="number"
          min={MIN_GEM_DETECT_TEST_INTERVAL_MINUTES}
          step={1}
          value={features.gemDetectTestIntervalMinutes}
          disabled={disabled}
          aria-label="宝石检测测试间隔（分钟）"
          onChange={(e) => setFeatures({
            ...features,
            gemDetectTestIntervalMinutes: Math.max(
              MIN_GEM_DETECT_TEST_INTERVAL_MINUTES,
              Number(e.target.value) || MIN_GEM_DETECT_TEST_INTERVAL_MINUTES,
            ),
          })}
          className="w-16 px-2 py-1 border rounded-[var(--radius-sm)] text-xs"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border-default)', color: 'var(--text-primary)' }}
        />
        <span className="whitespace-nowrap">分钟全屏检测一次</span>
      </div>
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
        用 gem.onnx 对整屏跑一次检测，阈值固定 0.5，结果写进运行日志（数量 + 每个目标坐标与置信度）。
        只读操作，不点击、不改变游戏状态。
      </p>
    </div>
  );
}
