/**
 * 激活页提示文案选择（纯函数，与 React 解耦，便于单测）。
 *
 * 两个"不可用"要分清（spec §5.4）：
 * - `authServiceUnavailable`：截止日后本地推断"授权服务不可用"，此时 `activated === false`，
 *   不能显示普通的"请输入激活码"（否则会被当成正常的重新激活）。
 * - `needsReactivation`：JWT 过期、需要重新激活，此时 `activated` 仍为 true，
 *   但应引导用户回到激活页重新激活，而不是放行。
 */

export interface LicenseStatusForMessage {
  activated: boolean;
  isExpired?: boolean;
  isOffline?: boolean;
  needsReactivation?: boolean;
  authServiceUnavailable?: boolean;
}

export const ACTIVATION_DEFAULT_MESSAGE = '请输入激活码以继续使用';
export const AUTH_SERVICE_UNAVAILABLE_MESSAGE = '授权服务暂不可用，请稍后重试或联系客服';
export const NEEDS_REACTIVATION_MESSAGE = '登录凭据已过期，请重新激活';

export type ActivationNoticeKind = 'default' | 'authServiceUnavailable' | 'needsReactivation';

export interface ActivationNotice {
  kind: ActivationNoticeKind;
  /** 激活卡片标题下方的说明文案 */
  message: string;
  /** 需要醒目展示的横幅文案；default 时为 null */
  banner: string | null;
}

/**
 * 根据状态轮询得到的 LicenseStatus 选择激活页文案。
 * 只影响提示，不影响放行判断（放行仍由 `activated` 决定）。
 */
export function selectActivationNotice(
  status: LicenseStatusForMessage | null | undefined
): ActivationNotice {
  if (status && status.activated === false && status.authServiceUnavailable) {
    return {
      kind: 'authServiceUnavailable',
      message: AUTH_SERVICE_UNAVAILABLE_MESSAGE,
      banner: AUTH_SERVICE_UNAVAILABLE_MESSAGE,
    };
  }
  if (status && status.activated === true && status.needsReactivation) {
    return {
      kind: 'needsReactivation',
      message: NEEDS_REACTIVATION_MESSAGE,
      banner: NEEDS_REACTIVATION_MESSAGE,
    };
  }
  return { kind: 'default', message: ACTIVATION_DEFAULT_MESSAGE, banner: null };
}
