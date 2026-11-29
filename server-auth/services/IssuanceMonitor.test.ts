import {
  countRecent,
  pruneRecent,
  evaluateIssuanceAlert,
  checkIssuanceHealth,
  recordAuthOk,
  recordTicketIssued,
  runIssuanceHealthCheck,
  __resetIssuanceMonitorForTesting,
  INITIAL_ALERT_STATE,
  ISSUANCE_WINDOW_MS,
  ISSUANCE_ALERT_AFTER_MS,
} from './IssuanceMonitor';

const MINUTE = 60_000;
const T0 = 1_700_000_000_000;

beforeEach(() => {
  __resetIssuanceMonitorForTesting();
  jest.restoreAllMocks();
});

describe('countRecent / pruneRecent（纯函数）', () => {
  test('只统计 (now - window, now] 区间内的时间戳', () => {
    const timestamps = [T0 - 2 * 60 * MINUTE, T0 - 30 * MINUTE, T0 - 1 * MINUTE, T0 + 1 * MINUTE];

    expect(countRecent(timestamps, T0, ISSUANCE_WINDOW_MS)).toBe(2);
    expect(pruneRecent(timestamps, T0, ISSUANCE_WINDOW_MS)).toEqual([T0 - 30 * MINUTE, T0 - 1 * MINUTE]);
  });

  test('窗口边界：恰好在 cutoff 上不计，恰好等于 now 计入', () => {
    expect(countRecent([T0 - ISSUANCE_WINDOW_MS], T0, ISSUANCE_WINDOW_MS)).toBe(0);
    expect(countRecent([T0], T0, ISSUANCE_WINDOW_MS)).toBe(1);
  });
});

describe('evaluateIssuanceAlert（纯函数）', () => {
  test('无数据 / 鉴权为 0 / 已签发 → 不告警并复位', () => {
    const cases = [
      { health: null, prev: { alertSince: T0 - MINUTE, alerted: true } },
      { health: { authOk: 0, issued: 0 }, prev: INITIAL_ALERT_STATE },
      { health: { authOk: 5, issued: 3 }, prev: { alertSince: T0 - MINUTE, alerted: true } },
    ];

    for (const c of cases) {
      const r = evaluateIssuanceAlert(c.health as any, c.prev, T0);
      expect(r.alert).toBe(false);
      expect(r.state).toEqual(INITIAL_ALERT_STATE);
    }
  });

  test('有鉴权但签发为 0：未满 10 分钟不告警，满 10 分钟告警一次', () => {
    const health = { authOk: 5, issued: 0 };

    let r = evaluateIssuanceAlert(health, INITIAL_ALERT_STATE, T0);
    expect(r.alert).toBe(false);
    expect(r.state).toEqual({ alertSince: T0, alerted: false });

    r = evaluateIssuanceAlert(health, r.state, T0 + 9 * MINUTE);
    expect(r.alert).toBe(false);
    expect(r.state).toEqual({ alertSince: T0, alerted: false });

    r = evaluateIssuanceAlert(health, r.state, T0 + ISSUANCE_ALERT_AFTER_MS);
    expect(r.alert).toBe(true);
    expect(r.state).toEqual({ alertSince: T0, alerted: true });

    // 条件持续成立也不重复告警（同一轮只提醒一次）
    r = evaluateIssuanceAlert(health, r.state, T0 + 15 * MINUTE);
    expect(r.alert).toBe(false);
    expect(r.state.alerted).toBe(true);
  });

  test('条件恢复后重新计时，可再次告警', () => {
    let r = evaluateIssuanceAlert({ authOk: 5, issued: 0 }, INITIAL_ALERT_STATE, T0);
    r = evaluateIssuanceAlert({ authOk: 5, issued: 0 }, r.state, T0 + 10 * MINUTE);
    expect(r.alert).toBe(true);

    // 签发恢复 → 复位
    r = evaluateIssuanceAlert({ authOk: 5, issued: 1 }, r.state, T0 + 11 * MINUTE);
    expect(r.alert).toBe(false);
    expect(r.state).toEqual(INITIAL_ALERT_STATE);

    // 再次归零 → 从新时刻重新计时
    r = evaluateIssuanceAlert({ authOk: 5, issued: 0 }, r.state, T0 + 12 * MINUTE);
    expect(r.state).toEqual({ alertSince: T0 + 12 * MINUTE, alerted: false });
  });
});

describe('模块计数 + runIssuanceHealthCheck（注入 now，无定时器）', () => {
  test('checkIssuanceHealth 返回窗口内计数，窗口外自动裁剪', () => {
    recordAuthOk(T0 - 90 * MINUTE); // 窗口外
    recordAuthOk(T0 - 30 * MINUTE);
    recordAuthOk(T0 - MINUTE);
    recordTicketIssued(T0 - 2 * MINUTE);

    expect(checkIssuanceHealth(T0)).toEqual({ authOk: 2, issued: 1 });

    // 再过 61 分钟，窗口内所有事件都过期 → null
    expect(checkIssuanceHealth(T0 + 61 * MINUTE)).toBeNull();
  });

  test('只有鉴权成功、无签发持续 10 分钟 → 打一次 ERROR', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    recordAuthOk(T0);

    expect(runIssuanceHealthCheck(T0).alert).toBe(false);
    expect(runIssuanceHealthCheck(T0 + 9 * MINUTE).alert).toBe(false);
    expect(errorSpy).not.toHaveBeenCalled();

    const crossed = runIssuanceHealthCheck(T0 + 10 * MINUTE);
    expect(crossed.alert).toBe(true);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0][0]).toContain('[ticket] ALERT');
    expect(errorSpy.mock.calls[0][0]).toContain('签发为 0');
    expect(errorSpy.mock.calls[0][0]).toContain('鉴权成功 1 次');

    // 同一轮不重复刷日志
    expect(runIssuanceHealthCheck(T0 + 11 * MINUTE).alert).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  test('有签发时永不告警', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    recordAuthOk(T0);
    recordTicketIssued(T0 + MINUTE);

    runIssuanceHealthCheck(T0 + 20 * MINUTE);

    expect(errorSpy).not.toHaveBeenCalled();
  });
});
