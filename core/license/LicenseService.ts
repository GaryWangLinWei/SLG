import { LicenseStatus, ActivationResult, HeartbeatResult, StoredLicenseData } from './types';
import { loadLicense, loadLicenseSync, saveLicense, clearLicense } from './LicenseStorage';
import { generateFingerprint, verifyFingerprint, verifyFingerprintSync } from './DeviceFingerprint';
import { evaluateLicense, ClockReading } from './clockTrust';
import { readTicket, writeTicket, verifyTicket, clearTicket, fingerprintHash, TICKET_PATH, TicketTier } from './ticket';
import { APP_VERSION } from '../version';
import { performance } from 'perf_hooks';
import { existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

// 授权服务基址：优先 HTTPS 网关。只有网络错误/超时/404/5xx/响应非 JSON
// 才回退到直连 http（见 requestLicenseApi）；400/401 属于服务端明确拒绝，不回退。
// AUTH_SERVER_URL 仍可覆盖（测试/自建部署）。
const LICENSE_BASE_URL = process.env.AUTH_SERVER_URL || 'https://slgbot.com/authsvc';
const LICENSE_FALLBACK_BASE_URL = 'http://106.15.11.158:3456';

/** 一次授权接口请求的结果（响应体只读一次，失败/成功路径共用）。 */
interface LicenseHttpResult {
  ok: boolean;
  status: number;
  data: any;
  /** 响应体不是合法 JSON（nginx 回滚后官网返回 HTML 等） */
  nonJson: boolean;
}

type LicenseHttpOutcome =
  | { kind: 'response'; result: LicenseHttpResult }
  | { kind: 'network-error'; error: Error };

/** 请求失败时是否回退到 http 直连：仅网络错误（调用方处理）、404、5xx、非 JSON。 */
function shouldFallback(result: LicenseHttpResult): boolean {
  return result.nonJson || result.status === 404 || result.status >= 500;
}

// 离线宽限：最后一次成功心跳后，允许断网/服务端不可用的最长时间。
// 仅用于容忍网络抖动和服务端短暂故障，到期后立即失效（不会额外宽限）。
const GRACE_PERIOD = 12 * 60 * 60 * 1000;

/**
 * 旧格式（无票据）许可证的最后允许日期（ms）。占位值，发版前定稿。
 * 截止日后，`license.json` 有效但拿不到有效票据 → 判“授权服务暂不可用”，
 * 不再走旧格式的指纹+有效期放行逻辑。
 */
export const LEGACY_LICENSE_ALLOWED_UNTIL = Date.UTC(2027, 2, 1);

/** 票据三态判定的离线结果。 */
type TicketState =
  | { state: 'valid'; tier: TicketTier }
  | { state: 'expired'; tier: TicketTier }
  | { state: 'none' };

class LicenseService {
  private heartbeatTimer: NodeJS.Timeout | null = null;
  // 本进程启动点：单调时钟在进程重启后归零，用它判断存储的 mono 锚点是否属于本进程
  private readonly sessionStartWall = Date.now();
  private readonly sessionStartMono = performance.now();
  // 是否已有一次"时钟异常自愈心跳"在进行中，避免高频 getStatus 重复发起
  private recoveryInProgress = false;
  // 服务端 401「Token已过期」（JWT 一年期到，激活码本身可能仍有效）：
  // 不清理本地状态，只在 getStatus 里提示需要重新激活。
  private needsReactivation = false;
  // 服务端 401「许可证已过期」但本地票据仍在有效期内：保留票据，但状态立即标 isExpired
  // （否则订阅到期后要等票据 exp 过了才显示已过期）。
  private serverRejectedExpired = false;

  /**
   * 发一次授权接口请求。响应体只解析一次，供成功/失败路径共用。
   * 仅在网络错误/超时/404/5xx/非 JSON 时回退到 http 直连；400/401 不回退。
   */
  private async requestLicenseApi(path: string, init: Parameters<typeof fetch>[1]): Promise<LicenseHttpOutcome> {
    const primary = await this.fetchLicenseJson(LICENSE_BASE_URL + path, init);
    const fallback = LICENSE_BASE_URL !== LICENSE_FALLBACK_BASE_URL;
    if (primary.kind === 'network-error') {
      return fallback ? this.fetchLicenseJson(LICENSE_FALLBACK_BASE_URL + path, init) : primary;
    }
    if (!fallback || !shouldFallback(primary.result)) return primary;
    // 回退请求自身失败时直接用其失败结果（网络错误/仍 404/5xx），调用方按失败保留本地状态
    return this.fetchLicenseJson(LICENSE_FALLBACK_BASE_URL + path, init);
  }

  private async fetchLicenseJson(url: string, init: Parameters<typeof fetch>[1]): Promise<LicenseHttpOutcome> {
    try {
      const response = await fetch(url, init);
      let data: any;
      let nonJson = false;
      try {
        data = await response.json();
      } catch {
        nonJson = true;
      }
      return { kind: 'response', result: { ok: response.ok, status: response.status, data, nonJson } };
    } catch (e: any) {
      return { kind: 'network-error', error: e instanceof Error ? e : new Error(String(e)) };
    }
  }

  /** 从响应票据的载荷里取 exp/kid（不验签，读取时由 resolveTicketState/verifyTicket 验签）。 */
  private parseTicketPayload(ticket: string): { exp: number; kid: string } | null {
    try {
      const parts = ticket.split('.');
      if (parts.length !== 3) return null;
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (!payload || typeof payload.exp !== 'number' || typeof payload.kid !== 'string') return null;
      return { exp: payload.exp, kid: payload.kid };
    } catch {
      return null;
    }
  }

  /** 保存服务端下发的票据；响应里的 ticketExpiresAt 仅用于展示，落盘以载荷 exp/kid 为准。 */
  private storeTicketFromResponse(ticket: unknown): void {
    if (typeof ticket !== 'string') return;
    const payload = this.parseTicketPayload(ticket);
    // 载荷不可解析时宁可不写：坏文件会在 getStatus 被删掉，等价于没有票据
    if (!payload) return;
    try {
      writeTicket(ticket, payload.exp, payload.kid);
    } catch {
      /* 票据写入失败不影响本次激活/心跳，下次心跳自愈 */
    }
  }

  /** 上报给服务端的本地票据状态（灰度统计用，不参与放行判断）。 */
  private localTicketState(fpHash: string, trustedNow: number): 'ok' | 'missing' | 'invalid' | 'expired' {
    const storedTicket = readTicket();
    if (!storedTicket) return existsSync(TICKET_PATH) ? 'invalid' : 'missing';
    const result = verifyTicket(storedTicket.ticket, fpHash, trustedNow);
    if (result.ok) return 'ok';
    return result.reason === 'expired' ? 'expired' : 'invalid';
  }

  private readClock(): ClockReading {
    return {
      wallNow: Date.now(),
      monoNow: performance.now(),
      sessionStartWall: this.sessionStartWall,
      sessionStartMono: this.sessionStartMono,
    };
  }

  /**
   * 删除坏票据前重读一次：若两次读取之间被并发心跳写入新票据（原始票据字符串已变），
   * 则保留新票据，避免把刚写好的有效票据误删（读写之间的 TOCTOU）。
   * `readOnce` 为第一次读到的原始票据字符串；第一次读取为 null 时同样适用。
   */
  private clearTicketIfUnchanged(readOnce: string | null): void {
    const latest = readTicket();
    if (latest && latest.ticket !== readOnce) return;
    clearTicket();
  }

  /**
   * 离线判定一张本地票据。坏票据（缺文件/截断/坏签名/fp 不符）会被删除并按无票据处理。
   * 过期票据保留（仍携带 tier），仅以 now=0 再验一次签名取回载荷（签名/指纹已通过）。
   */
  private resolveTicketState(fpHash: string, trustedNow: number): TicketState {
    const storedTicket = readTicket();
    if (!storedTicket) {
      // 区分“文件不存在”和“文件损坏/被截断”：只在文件确实存在时删除，
      // 避免每个 getStatusSync tick 都对缺失文件触发一次 ENOENT unlink。
      // 删除前重读：并发心跳刚写入的新票据不得被误删。
      if (existsSync(TICKET_PATH)) this.clearTicketIfUnchanged(null);
      return { state: 'none' };
    }

    const result = verifyTicket(storedTicket.ticket, fpHash, trustedNow);
    if (result.ok) {
      return { state: 'valid', tier: result.payload.tier };
    }
    if (result.reason === 'expired') {
      // 签名与指纹已通过，仅时间过期：用 now=0 再验一次取回载荷，过期后仍要知道 tier
      const unexpired = verifyTicket(storedTicket.ticket, fpHash, 0);
      return { state: 'expired', tier: unexpired.ok ? unexpired.payload.tier : 'basic' };
    }
    // 坏签名 / 未知 kid / 格式错 / fp 不符：删除坏票据，按无票据处理。
    // 删除前重读：并发心跳可能已写入新票据，内容变了就保留。
    this.clearTicketIfUnchanged(storedTicket.ticket);
    return { state: 'none' };
  }

  async getStatus(): Promise<LicenseStatus> {
    // 1) 激活凭据以 license.json 为准：不存在 → 未激活，忽略 ticket.json。
    //    否则解绑/取消激活后残留票据会让状态继续显示已激活。
    const stored = await loadLicense();
    if (!stored) {
      return { activated: false, isExpired: true, isOffline: false };
    }

    // 2) 指纹校验失败：保留防御性分支（ActivationPage 靠它提示指纹不匹配）。
    //    注意它几乎不可达（指纹变化会导致解密失败，文件被清空 → loadLicense 已返回 null）。
    const fingerprintMatches = await verifyFingerprint(stored.fingerprint);
    if (!fingerprintMatches) {
      return {
        activated: false,
        isExpired: false,
        isOffline: false,
        fingerprintMismatch: true,
        storedFingerprint: stored.fingerprint,
      };
    }

    const evalResult = evaluateLicense(stored, this.readClock(), GRACE_PERIOD);

    // 时钟异常自愈：检测到 clockRollback 时在后台触发一次心跳（非阻塞、去抖）。
    // 用户运行中把系统时间调回正确后，无需等 1 小时定时心跳或重启即可解除异常。
    // 纯后端/无人值守场景（前端未主动 syncStatus）也能自愈。
    if (evalResult.clockRollback && !this.recoveryInProgress) {
      this.recoveryInProgress = true;
      this.heartbeat()
        .catch(() => {})
        .finally(() => {
          this.recoveryInProgress = false;
        });
    }

    // 各分支共用的元信息（不含随分支变化的 isExpired/isOffline/grace 字段）
    const common = {
      expiresAt: stored.expiresAt,
      clockRollback: evalResult.clockRollback,
      trustedNow: evalResult.trustedNow,
      deviceFingerprint: stored.fingerprint,
      lastUnboundAt: stored.lastUnboundAt,
      // 仅由心跳 401「Token已过期」置位（不参与放行判断，只影响提示文案）
      ...(this.needsReactivation ? { needsReactivation: true } : {}),
    };

    // 3) 票据三态：有效 → 在线；过期 → 已激活但离线超限（tier 仍取票据）；无/坏 → 旧逻辑
    //    指纹已通过校验，stored.fingerprint 即当前设备指纹，直接派生票据 fp 绑定值。
    //    graceRemainingMinutes 是旧格式的 12h 宽限展示字段，对票据授权没有意义：
    //    票据分支直接不返回该字段（undefined），旧格式分支才沿用 evalResult 的宽限计算。
    const ticket = this.resolveTicketState(fingerprintHash(stored.fingerprint), evalResult.trustedNow);
    if (ticket.state === 'valid') {
      return {
        activated: true,
        // 订阅已到期但票据仍在有效期内时，心跳 401 会置位，立即显示已过期
        isExpired: this.serverRejectedExpired,
        isOffline: false,
        tier: ticket.tier,
        ...common,
      };
    }
    if (ticket.state === 'expired') {
      return {
        activated: true,
        isExpired: false,
        isOffline: true,
        tier: ticket.tier,
        ...common,
      };
    }

    // 4) 无票据/坏票据：旧格式允许期内走现有指纹+有效期逻辑（tier 取本地）；
    //    超过截止日 → 本地推断“授权服务不可用”，提示重试/联系客服（不是“请先激活”）。
    //    截止日判定用可信时间（trustedNow），防止把墙钟回拨到允许期内绕过迁移。
    if (evalResult.trustedNow >= LEGACY_LICENSE_ALLOWED_UNTIL) {
      return { activated: false, isExpired: true, isOffline: false, authServiceUnavailable: true };
    }

    return {
      activated: true,
      isExpired: evalResult.isExpired,
      isOffline: evalResult.isOffline,
      tier: stored.tier || 'basic',
      graceRemainingMinutes: evalResult.isOffline ? 0 : Math.ceil(evalResult.graceRemainingMs / 60000),
      ...common,
    };
  }

  // Synchronous license check for use in non-async callbacks (e.g. checkStop).
  // 同步读 license.json + 同步 crypto.verify 验票；tier 是 Task 6 的数据源。
  getStatusSync(): {
    activated: boolean;
    isExpired: boolean;
    isOffline: boolean;
    tier: 'basic' | 'pro';
  } {
    const stored = loadLicenseSync();
    if (!stored) return { activated: false, isExpired: true, isOffline: false, tier: 'basic' };

    if (!verifyFingerprintSync(stored.fingerprint)) {
      return { activated: false, isExpired: true, isOffline: false, tier: 'basic' };
    }

    const evalResult = evaluateLicense(stored, this.readClock(), GRACE_PERIOD);

    const ticket = this.resolveTicketState(fingerprintHash(stored.fingerprint), evalResult.trustedNow);
    if (ticket.state === 'valid') {
      return { activated: true, isExpired: false, isOffline: false, tier: ticket.tier };
    }
    if (ticket.state === 'expired') {
      return { activated: true, isExpired: false, isOffline: true, tier: ticket.tier };
    }

    if (evalResult.trustedNow >= LEGACY_LICENSE_ALLOWED_UNTIL) {
      return { activated: false, isExpired: true, isOffline: false, tier: 'basic' };
    }

    return {
      activated: true,
      isExpired: evalResult.isExpired,
      isOffline: evalResult.isOffline,
      tier: stored.tier || 'basic',
    };
  }

  async activate(activationCode: string, inviteCode?: string): Promise<ActivationResult> {
    // 时钟回拨防护：若本地许可证显示系统时间被篡改，拒绝激活/续费。
    // 否则用户可在错误时间下通过输入激活码重新进入，绕过时间校验，
    // 且写入的锚点会被错误的本地墙钟污染。必须先校准时间并联网验证。
    // 同时记录可信时间，供下方旧格式截止日判定复用（避免再用可被篡改的墙钟）。
    let trustedNowForCutoff: number | undefined;
    const existingForCheck = await loadLicense().catch(() => null);
    if (existingForCheck) {
      const evalResult = evaluateLicense(existingForCheck, this.readClock(), GRACE_PERIOD);
      trustedNowForCutoff = evalResult.trustedNow;
      if (evalResult.clockRollback) {
        return {
          success: false,
          error: '系统时间异常，请校准到正确的网络时间并联网后重试',
        };
      }
    }

    const fingerprint = await generateFingerprint();

    try {
      const outcome = await this.requestLicenseApi('/api/auth/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: activationCode, fingerprint, inviteCode })
      });

      if (outcome.kind === 'network-error') {
        return { success: false, error: '无法连接授权服务器，请检查网络: ' + outcome.error.message };
      }

      const { ok, data, nonJson } = outcome.result;
      const payload = data && typeof data === 'object' ? data : {};

      // 主备地址都返回非 JSON（回滚后官网 HTML）：不动本地票据与许可证
      if (nonJson) {
        return { success: false, error: '授权服务响应异常，请稍后重试' };
      }

      if (!ok) {
        // 服务端明确拒绝（400/401/409…）：旧票据与 license 保持不动，
        // 否则续费时一次网络抖动/输错码就会掉线。
        return { success: false, error: payload.error || '激活失败，请检查激活码' };
      }

      // 服务端签发不可用 + 已过旧格式截止日 → 视为激活失败、不写 license，
      // 否则会“激活成功 → 立刻未激活”地无限循环（spec §5.3/§5.4）。
      // 截止日只在客户端判断；有本地许可证/锚点时用可信时间（trustedNow），
      // 防止把墙钟前拨/回拨到允许期内绕过迁移；确实没有许可证时才退回墙钟。
      const cutoffNow = trustedNowForCutoff ?? Date.now();
      if (payload.ticketUnavailable === true && cutoffNow >= LEGACY_LICENSE_ALLOWED_UNTIL) {
        return { success: false, error: '授权服务暂不可用，请稍后重试或联系客服' };
      }

      // Safety: never let expiration go backward from existing license (same tier only)
      const existing = await loadLicense();
      const newTier = (payload.tier || 'basic') as 'basic' | 'pro';
      const oldTier = existing?.tier || 'basic';
      const tierChanged = oldTier !== newTier;
      // 同 tier 累加 → 保留更晚的到期时间；不同 tier → 用服务端返回的时间（可能重置）
      const safeExpiresAt = (existing && !tierChanged)
        ? Math.max(payload.expiresAt, existing.expiresAt)
        : payload.expiresAt;

      const nowLocal = Date.now();
      const licenseData: StoredLicenseData = {
        token: payload.token,
        expiresAt: safeExpiresAt,
        fingerprint,
        activatedAt: existing?.activatedAt || nowLocal,
        lastHeartbeatAt: nowLocal,
        tier: newTier,
        lastUnboundAt: typeof payload.lastUnboundAt === 'number' ? payload.lastUnboundAt : undefined,
        // 激活响应携带服务端时间；旧服务端不返回时用本地时间兜底
        serverNowAt: payload.serverNow ?? nowLocal,
        serverNowLocalAt: nowLocal,
        lastVerifiedAt: nowLocal,
        // 单调时钟锚点（本进程），防墙钟冻结/精确回拨
        monoWallAt: nowLocal,
        monoAt: performance.now(),
      };

      // 响应成功后、写 license 前替换旧票据：响应没带 ticket 时也不保留旧票据，
      // 否则换码/降级后旧 pro 票据还会放行。请求失败（上面的网络/4xx/签发不可用）一律不动票据。
      clearTicket();
      this.storeTicketFromResponse(payload.ticket);

      await saveLicense(licenseData);
      this.needsReactivation = false;
      this.serverRejectedExpired = false;
      this.startHeartbeatInterval();

      return {
        success: true,
        expiresAt: safeExpiresAt,
        inviteBonus: payload.inviteBonus,
        inviteError: payload.inviteError,
        inviterBonusDays: payload.inviterBonusDays,
        inviteeBonusDays: payload.inviteeBonusDays,
      };
    } catch (e: any) {
      return { success: false, error: '无法连接授权服务器，请检查网络: ' + e.message };
    }
  }

  // 预览激活码信息（续费前使用）
  async preview(activationCode: string): Promise<{ success: boolean; durationDays?: number; changeType?: 'same' | 'up' | 'down'; error?: string }> {
    try {
      const outcome = await this.requestLicenseApi('/api/auth/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: activationCode })
      });
      if (outcome.kind === 'network-error') {
        return { success: false, error: '无法连接授权服务器: ' + outcome.error.message };
      }
      const { ok, data, nonJson } = outcome.result;
      if (nonJson) {
        return { success: false, error: '授权服务响应异常，请稍后重试' };
      }
      if (!ok) {
        return { success: false, error: data?.error || '无法预览激活码' };
      }
      return data;
    } catch (e: any) {
      return { success: false, error: '无法连接授权服务器: ' + e.message };
    }
  }

  async heartbeat(): Promise<HeartbeatResult> {
    const stored = await loadLicense();
    if (!stored) {
      return { success: false, isOffline: false, error: '未激活' };
    }

    const fpHash = fingerprintHash(stored.fingerprint);
    const trustedNow = evaluateLicense(stored, this.readClock(), GRACE_PERIOD).trustedNow;

    try {
      const outcome = await this.requestLicenseApi('/api/auth/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${stored.token}`
        },
        // clientVersion / ticketState 是灰度统计指标，服务端只落库，不参与放行判断
        body: JSON.stringify({
          fingerprint: stored.fingerprint,
          clientVersion: APP_VERSION,
          ticketState: this.localTicketState(fpHash, trustedNow),
        })
      });

      if (outcome.kind === 'network-error') {
        // 网络错误/超时：本地 license 与票据全部保留，等下次心跳
        return { success: false, isOffline: true, error: '离线模式 - 无法连接授权服务器' };
      }

      const { ok, status, data, nonJson } = outcome.result;

      if (ok && !nonJson) {
        const updatedExpiresAt = data?.expiresAt && data.expiresAt > stored.expiresAt
          ? data.expiresAt : stored.expiresAt;
        const updatedTier = (data?.tier || data?.status?.tier) as ('basic' | 'pro') | undefined;
        const nowLocal = Date.now();
        // 服务端时间权威：以服务端返回的 serverNow 为可信时间锚点
        const serverNow = typeof data?.serverNow === 'number' ? data.serverNow : nowLocal;
        // 换票：响应带票据就保存（读取时验签；ticketUnavailable 时保留旧票据）
        this.storeTicketFromResponse(data?.ticket);
        await saveLicense({
          ...stored,
          lastHeartbeatAt: nowLocal,
          expiresAt: updatedExpiresAt,
          serverNowAt: serverNow,
          serverNowLocalAt: nowLocal,
          // 回拨检测用本地时间域（与 getStatus 中的 Date.now() 同域）
          lastVerifiedAt: nowLocal,
          // 单调时钟锚点（本进程），每次成功心跳刷新，防墙钟冻结/精确回拨
          monoWallAt: nowLocal,
          monoAt: performance.now(),
          ...(updatedTier ? { tier: updatedTier } : {}),
          ...(typeof data?.lastUnboundAt === 'number' ? { lastUnboundAt: data.lastUnboundAt } : {}),
        });
        this.needsReactivation = false;
        this.serverRejectedExpired = false;
        return {
          success: true,
          isOffline: false,
          expiresAt: updatedExpiresAt,
          serverNow,
          lastUnboundAt: typeof data?.lastUnboundAt === 'number' ? data.lastUnboundAt : stored.lastUnboundAt,
        };
      }

      const errMsg = !nonJson && typeof data?.error === 'string' && data.error
        ? data.error
        : '心跳验证失败';

      // 401 按错误类型分支（见 handleUnauthorized）；400/5xx/非 JSON 一律保留本地状态。
      if (status === 401 && !nonJson) {
        return await this.handleUnauthorized(errMsg, fpHash, trustedNow);
      }
      // 5xx（服务端临时故障/重启）/非预期状态：按离线处理，保留本地许可证，等下次心跳
      return { success: false, isOffline: true, error: errMsg };
    } catch {
      return { success: false, isOffline: true, error: '离线模式 - 无法连接授权服务器' };
    }
  }

  /**
   * 心跳 401 分支（spec §5.4 表，无票据视同已过期）：
   * - 无效的许可证 / 设备不匹配 → 吊销/换绑是确定性事实，立即清除 license + ticket；
   * - 许可证已过期 → 本地票据仍在有效期内则保留到票据到期，否则清除；
   * - Token已过期（JWT 一年期到）→ 不清理、不换票，仅标记 needsReactivation；
   * - 其他 401 → 保守保留本地状态。
   */
  private async handleUnauthorized(
    errMsg: string,
    fpHash: string,
    trustedNow: number
  ): Promise<HeartbeatResult> {
    if (errMsg.includes('Token已过期')) {
      this.needsReactivation = true;
      return { success: false, isOffline: false, error: errMsg };
    }

    if (errMsg.includes('无效的许可证') || errMsg.includes('设备不匹配')) {
      // 吊销/换绑：clearLicense() 按 Task 4 的契约同时删除 ticket.json
      await clearLicense();
      return { success: false, isOffline: false, error: errMsg };
    }

    if (errMsg.includes('许可证已过期')) {
      const local = readTicket();
      const localValid = !!local && verifyTicket(local.ticket, fpHash, trustedNow).ok;
      if (!localValid) {
        // 无票据（视同已过期）/票据已过期：清除
        await clearLicense();
        return { success: false, isOffline: false, error: errMsg };
      }
      // 票据 exp 已被钳到激活码到期时间，仍有效说明在容忍服务端时钟偏差的窗口内：
      // 保留到票据到期，但状态立即标 isExpired（不必等票据 exp 过）。
      this.serverRejectedExpired = true;
      return { success: false, isOffline: false, error: errMsg };
    }

    return { success: false, isOffline: false, error: errMsg };
  }

  startHeartbeatInterval(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => { this.heartbeat().catch(() => {}); }, 60 * 60 * 1000);
  }

  stopHeartbeatInterval(): void {
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
  }

  async deactivate(): Promise<void> {
    this.stopHeartbeatInterval();
    await clearLicense();
  }

  /**
   * 请求云端解绑本机。只负责网络请求并返回结果，不清除本地 license、
   * 不碰 RemoteClient —— 由调用方（本地路由层）在成功/401 后决定清本地与停远程。
   */
  async unbind(): Promise<{
    success: boolean;
    alreadyUnbound?: boolean;
    activationCode?: string;
    code?: string;
    error?: string;
    retryAfterMs?: number;
    status?: number;
  }> {
    const stored = await loadLicense();
    if (!stored) {
      return { success: false, code: 'NOT_ACTIVATED', error: '未激活', status: 400 };
    }
    try {
      const outcome = await this.requestLicenseApi('/api/auth/unbind', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${stored.token}`,
        },
        body: JSON.stringify({ fingerprint: stored.fingerprint }),
      });
      if (outcome.kind === 'network-error') {
        return { success: false, code: 'NETWORK_ERROR', error: '无法连接授权服务器，请检查网络', status: 502 };
      }
      const { ok, status, data } = outcome.result;
      if (ok) {
        return { success: true, alreadyUnbound: data?.alreadyUnbound, activationCode: data?.activationCode };
      }
      return {
        success: false,
        code: data?.code,
        error: data?.error || '解绑失败',
        retryAfterMs: data?.retryAfterMs,
        status,
      };
    } catch {
      return { success: false, code: 'NETWORK_ERROR', error: '无法连接授权服务器，请检查网络', status: 502 };
    }
  }

  async init(): Promise<void> {
    // 清理历史版本明文落盘的设备指纹文件。
    // 指纹是解密 license.json 的密钥来源，明文存放会让本机用户能直接解密并篡改。
    try {
      const legacyFile = join(homedir(), '.slg-automation', '设备指纹.txt');
      if (existsSync(legacyFile)) unlinkSync(legacyFile);
    } catch { /* 删除失败不影响正常使用 */ }

    // 只要 license.json 里有 token 就无条件尝试一次启动心跳：
    // - 正常情况：例行校验与换票；
    // - 票据文件丢失（清目录/杀软/迁移）：截止日后 getStatus 可能返回 activated:false，
    //   按旧条件永远不会心跳 → 正版用户被锁在激活页，这里无条件心跳自愈；
    // - 时钟异常/离线：心跳成功会用服务端权威时间重写被污染的本地锚点；确实过期则 401 清理。
    const stored = loadLicenseSync();
    if (stored?.token) {
      await this.heartbeat().catch(() => {});
      this.startHeartbeatInterval();
    }
  }
}

export const licenseService = new LicenseService();
