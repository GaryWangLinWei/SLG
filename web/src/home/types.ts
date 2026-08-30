import type { HomeFeatures } from '../../../plugins/rok/homeFeatures';

/**
 * 面板与注册表共用的类型。
 *
 * 单独成文件是为了打断循环依赖：featureRegistry 值导入各个面板，
 * 面板又需要 PanelProps。放在这里后，面板只依赖类型模块、注册表依赖面板，
 * 依赖图无论后续面板作者怎么写都是 DAG，不再依赖「必须写 import type」这个隐含约定。
 */

/** 参数面板统一的 props。面板内部照旧用 setFeatures 即时写回，不引入草稿态。 */
export interface PanelProps {
  features: HomeFeatures;
  setFeatures: (next: HomeFeatures) => void;
  /** 被独占模式（自动喊话）压制时为 true，面板内控件应整体禁用 */
  disabled: boolean;
  /**
   * 面板内**子选项**的 PRO 判定，例如宝石面板里的 shareGem。
   * 卡片级的 PRO 锁定由 FeatureCard 统一处理，不走这里。
   */
  isLocked: (featureId: string) => boolean;
}
