import {
  selectActivationNotice,
  ACTIVATION_DEFAULT_MESSAGE,
  AUTH_SERVICE_UNAVAILABLE_MESSAGE,
  NEEDS_REACTIVATION_MESSAGE,
} from './licenseMessages';

describe('selectActivationNotice', () => {
  test('无状态 → 默认激活提示', () => {
    expect(selectActivationNotice(null)).toEqual({
      kind: 'default',
      message: ACTIVATION_DEFAULT_MESSAGE,
      banner: null,
    });
    expect(selectActivationNotice(undefined)).toEqual({
      kind: 'default',
      message: ACTIVATION_DEFAULT_MESSAGE,
      banner: null,
    });
  });

  test('activated:false + authServiceUnavailable → 授权服务暂不可用（不是普通重新激活）', () => {
    const notice = selectActivationNotice({
      activated: false,
      isExpired: true,
      authServiceUnavailable: true,
    });

    expect(notice.kind).toBe('authServiceUnavailable');
    expect(notice.message).toBe(AUTH_SERVICE_UNAVAILABLE_MESSAGE);
    expect(notice.banner).toBe(AUTH_SERVICE_UNAVAILABLE_MESSAGE);
    expect(notice.message).not.toBe(ACTIVATION_DEFAULT_MESSAGE);
  });

  test('activated:false 但没有 authServiceUnavailable → 默认提示', () => {
    expect(selectActivationNotice({ activated: false, isExpired: true }).kind).toBe('default');
  });

  test('activated:true + needsReactivation → 登录凭据已过期，请重新激活', () => {
    const notice = selectActivationNotice({ activated: true, needsReactivation: true });

    expect(notice.kind).toBe('needsReactivation');
    expect(notice.message).toBe(NEEDS_REACTIVATION_MESSAGE);
    expect(notice.banner).toBe(NEEDS_REACTIVATION_MESSAGE);
  });

  test('activated:true 且无 needsReactivation → 默认提示', () => {
    expect(selectActivationNotice({ activated: true }).kind).toBe('default');
  });

  test('authServiceUnavailable 只在 activated:false 时生效（不覆盖已激活状态）', () => {
    expect(selectActivationNotice({ activated: true, authServiceUnavailable: true }).kind).toBe('default');
  });

  test('needsReactivation 只在 activated:true 时生效', () => {
    expect(selectActivationNotice({ activated: false, needsReactivation: true }).kind).toBe('default');
  });
});
