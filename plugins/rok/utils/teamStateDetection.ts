import { PluginContext } from '../../../core/plugin';

export type TeamState = 'back' | 'caiji' | 'totarget' | 'zhuzha' | 'jijie';

const STATE_CLASS_INDEX: Record<TeamState, number> = {
  back: 0, caiji: 1, totarget: 2, zhuzha: 3, jijie: 4,
};
const CLASS_INDEX_STATE: Record<number, TeamState> = {
  0: 'back', 1: 'caiji', 2: 'totarget', 3: 'zhuzha', 4: 'jijie',
};
const STATE_DETECT_THRESHOLD = 0.35;
const STATE_CONF_THRESHOLD = 0.4;
export const STATUS_REGION = { x: 1530, y: 202, w: 52, h: 478 };

export interface DetectedState {
  state: TeamState;
  x: number;
  y: number;
  confidence: number;
}

type Detection = Awaited<ReturnType<PluginContext['detectStateWithScreenshot']>>[number];

function mapDetections(
  ctx: PluginContext,
  detections: Detection[],
  states: TeamState[]
): DetectedState[] {
  const results: DetectedState[] = [];
  for (const detection of detections) {
    const state = CLASS_INDEX_STATE[detection.classIndex];
    if (!state || !states.includes(state) || detection.confidence < STATE_CONF_THRESHOLD) continue;
    const x = Math.round(detection.x);
    const y = Math.round(detection.y);
    results.push({ state, x, y, confidence: detection.confidence });
    ctx.log(`  [${state}] (${x},${y}) conf=${(detection.confidence * 100).toFixed(1)}%`);
  }
  results.sort((a, b) => a.y - b.y);
  return results;
}

/**
 * 全屏 state.onnx 检测。
 *
 * 注意：ONNX 输入固定 640×640，喂窄区域会严重拉伸导致漏检，
 * 因此本函数只做全屏检测；如需限制在某区域，由调用方用坐标过滤。
 */
export async function detectTeamStates(
  ctx: PluginContext,
  states: TeamState[] = ['zhuzha', 'caiji', 'back', 'totarget']
): Promise<DetectedState[]> {
  const classIndices = states.map(state => STATE_CLASS_INDEX[state]);
  ctx.log(`[状态检测] state.onnx 全屏检测 states=[${states.join(',')}]`);
  const detections = await ctx.detectStateWithScreenshot(STATE_DETECT_THRESHOLD, classIndices);
  return mapDetections(ctx, detections, states);
}

/**
 * 临时方案（2026-11-07）：模型在部分画面（亮背景 / 放大队列）把驻扎（蓝房子徽章）
 * 误判为集结（class 4）。集结状态目前只有自动攻打城寨（rallyFort）使用，
 * 其余调用点在结果里把 jijie 视同 zhuzha。
 * 请求时额外带上集结类，检出后映射为 zhuzha 并按位置去重（同徽章可能两类同时输出）。
 * 模型补样本重训后移除此函数，恢复各调用点的直接检测。
 */
export async function detectTeamStatesZhuzhaAlias(
  ctx: PluginContext,
  states: TeamState[],
): Promise<DetectedState[]> {
  const aliasJijie = states.includes('zhuzha') && !states.includes('jijie');
  const request: TeamState[] = aliasJijie ? [...states, 'jijie'] : states;
  const dets = await detectTeamStates(ctx, request);
  if (!aliasJijie) return dets;
  const mapped = dets.map(d => (d.state === 'jijie' ? { ...d, state: 'zhuzha' as TeamState } : d));
  const out: DetectedState[] = [];
  for (const d of mapped) {
    const dup = out.find(o => Math.abs(o.x - d.x) <= 10 && Math.abs(o.y - d.y) <= 10);
    if (dup) {
      if (d.confidence > dup.confidence) { dup.state = d.state; dup.confidence = d.confidence; }
    } else {
      out.push(d);
    }
  }
  return out.sort((a, b) => a.y - b.y);
}

export async function detectStatusRegionTeamStates(
  ctx: PluginContext,
  states: TeamState[] = ['zhuzha', 'caiji', 'back', 'totarget']
): Promise<DetectedState[]> {
  const all = await detectTeamStates(ctx, states);
  const r = STATUS_REGION;
  return all.filter(d =>
    d.x >= r.x && d.x <= r.x + r.w && d.y >= r.y && d.y <= r.y + r.h
  );
}
