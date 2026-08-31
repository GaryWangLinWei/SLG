/**
 * 宝石采集的运行时状态文案。
 *
 * 这三个值（休息倒计时 / 初始数量 / 已采集数量）来自 useHomeLoop 的运行时 state，
 * 不是配置：功能卡片的 summarize(f) 只看得到 HomeFeatures，而且卡片是固定高度、
 * 只放得下一行摘要，所以它们放不进卡片，改由运行控制条展示。
 * 拼装逻辑单独抽成纯函数，是为了能被单测覆盖（控制条本身没有单测）。
 */
export interface GemStatusInput {
  /** 宝石采集功能是否开启 */
  enabled: boolean;
  /** 初始宝石数量，未读到时为 null */
  initialCount: number | null;
  /** 已采集数量，每 5 分钟更新 */
  collectedCount: number;
  /** 休息倒计时，非休息中时为空串 */
  restCountdown: string;
}

/** 返回展示文案；没有任何可展示内容时返回 null（调用方据此整段不渲染）。 */
export function formatGemStatus(input: GemStatusInput): string | null {
  const parts: string[] = [];
  if (input.enabled && input.initialCount !== null) {
    parts.push(`宝石 已采 ${input.collectedCount}/${input.initialCount}`);
  }
  if (input.restCountdown) {
    parts.push(`休息中 ${input.restCountdown}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
