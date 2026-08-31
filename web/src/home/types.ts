import type { HomeFeatures } from '../../../plugins/rok/homeFeatures';

/**
 * 面板与注册表共用的类型。
 *
 * 单独成文件是为了打断循环依赖：featureRegistry 值导入各个面板，
 * 面板又需要 PanelProps。放在这里后，面板只依赖类型模块、注册表依赖面板，
 * 依赖图无论后续面板作者怎么写都是 DAG，不再依赖「必须写 import type」这个隐含约定。
 */

/**
 * 面板与卡片组件看到的 features。
 *
 * 比 HomeFeatures 多两个字段：completedBuildings / completedTechs 是「本轮已完成」
 * 的会话内标记，useHomeLoop 在持久化前用 featuresToPersist 把它们剥掉，
 * 所以它们不属于 HomeFeatures。升级建筑 / 研究科技两个面板的核心功能就是这两个字段。
 *
 * 这也是 useHomeLoop 里 features state 的真实类型（typeof DEFAULT_FEATURES）。
 */
export type PanelFeatures = HomeFeatures & {
  completedBuildings: boolean[];
  completedTechs: boolean[];
};

/** 后端拉取的下拉选项数据。由 useHomeLoop 取得，经 ParamModal 透传给需要的面板。 */
export interface PanelOptions {
  /** 可升级建筑名列表 */
  buildingOptions: string[];
  /** 经济科技名列表 */
  economicTechs: string[];
  /** 军事科技名列表 */
  militaryTechs: string[];
}

/** 参数面板统一的 props。面板内部照旧用 setFeatures 即时写回，不引入草稿态。 */
export interface PanelProps {
  features: PanelFeatures;
  setFeatures: (next: PanelFeatures) => void;
  /** 被独占模式（自动喊话）压制时为 true，面板内控件应整体禁用 */
  disabled: boolean;
  /**
   * 面板内**子选项**的 PRO 判定，例如宝石面板里的 shareGem。
   * 卡片级的 PRO 锁定由 FeatureCard 统一处理，不走这里。
   */
  isLocked: (featureId: string) => boolean;
  /** 下拉选项数据。只有升级建筑 / 研究科技两个面板需要读它。 */
  options: PanelOptions;
  /**
   * 把「清除已完成」的结果同步回调度层的模块级进度记录。
   *
   * 为什么走 prop 而不是直接 import：那两个 setter 住在 useHomeLoop.ts，
   * 面板 import 它会让加载面板的测试连带求值整个 2756 行调度模块。
   */
  syncLoopCompleted: (kind: 'buildings' | 'techs', completed: boolean[]) => void;
}
