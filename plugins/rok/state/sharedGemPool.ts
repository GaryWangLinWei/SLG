export interface SharedGemCoord { x: number; y: number; /** 入池时间戳（ms），用于过期淘汰 */ recordedAt?: number; }

/** 坐标在池中的有效期：分享矿是限时共享，超过 1 小时大概率已被采完/失效 */
const EXPIRE_MS = 60 * 60 * 1000;

/**
 * 分享矿坐标池：按账号隔离的 FIFO 待处理队列。
 *
 * - 策略 A（一次消耗）：pop 立即出队，任何后续失败都不重入
 * - 已消耗集合 consumed：pop 出去的坐标记入；addUnique 会先检查 consumed，
 *   防止 collectSharedGemCoords 把已采集过的坐标当新矿重新入池
 * - has 只反映"当前在队列中"，不代表"曾经处理过"
 * - 过期淘汰：入池超过 EXPIRE_MS 的坐标在访问时惰性清除（不计入 consumed，
 *   同一坐标再次被分享时可重新入池）
 * - 生命周期：从"开始运行"到下次"开始运行"（clearAll 由主循环负责，pool + consumed 同时清）
 */
class SharedGemPool {
  private byAccount = new Map<string, SharedGemCoord[]>();
  private consumed = new Map<string, Set<string>>();

  private key(c: SharedGemCoord): string { return `${c.x},${c.y}`; }

  /** 惰性清除该账号池中超过有效期的坐标（不计入 consumed） */
  private pruneExpired(accountId: string): void {
    const list = this.byAccount.get(accountId);
    if (!list) return;
    const now = Date.now();
    const kept = list.filter(c => !c.recordedAt || now - c.recordedAt < EXPIRE_MS);
    if (kept.length !== list.length) this.byAccount.set(accountId, kept);
  }

  size(accountId: string): number {
    this.pruneExpired(accountId);
    return this.byAccount.get(accountId)?.length ?? 0;
  }

  peek(accountId: string): SharedGemCoord | undefined {
    this.pruneExpired(accountId);
    return this.byAccount.get(accountId)?.[0];
  }

  pop(accountId: string): SharedGemCoord | undefined {
    this.pruneExpired(accountId);
    const c = this.byAccount.get(accountId)?.shift();
    if (c) {
      const s = this.consumed.get(accountId) ?? new Set<string>();
      s.add(this.key(c));
      this.consumed.set(accountId, s);
    }
    return c;
  }

  /** 按索引移除并返回；同 pop 一样计入 consumed。用于按最近距离挑取而非 FIFO。 */
  removeAt(accountId: string, index: number): SharedGemCoord | undefined {
    this.pruneExpired(accountId);
    const list = this.byAccount.get(accountId);
    if (!list || index < 0 || index >= list.length) return undefined;
    const [c] = list.splice(index, 1);
    const s = this.consumed.get(accountId) ?? new Set<string>();
    s.add(this.key(c));
    this.consumed.set(accountId, s);
    return c;
  }

  addUnique(accountId: string, c: SharedGemCoord): boolean {
    this.pruneExpired(accountId);
    // 已消耗过的坐标不再入池
    if (this.consumed.get(accountId)?.has(this.key(c))) return false;
    const list = this.byAccount.get(accountId) ?? [];
    if (list.some(x => x.x === c.x && x.y === c.y)) return false;
    list.push({ ...c, recordedAt: c.recordedAt ?? Date.now() });
    this.byAccount.set(accountId, list);
    return true;
  }

  has(accountId: string, c: SharedGemCoord): boolean {
    this.pruneExpired(accountId);
    const list = this.byAccount.get(accountId);
    if (!list) return false;
    return list.some(x => x.x === c.x && x.y === c.y);
  }

  /** 撤销消耗：把 pop/removeAt 取出的坐标放回池中（矿没问题、只是没队伍可派时用） */
  restore(accountId: string, c: SharedGemCoord): void {
    this.consumed.get(accountId)?.delete(this.key(c));
    const list = this.byAccount.get(accountId) ?? [];
    if (list.some(x => x.x === c.x && x.y === c.y)) return;
    list.push({ ...c, recordedAt: c.recordedAt ?? Date.now() });
    this.byAccount.set(accountId, list);
  }

  clearAll(): void {
    this.byAccount.clear();
    this.consumed.clear();
  }

  clear(accountId: string): void {
    this.byAccount.delete(accountId);
    this.consumed.delete(accountId);
  }

  snapshot(accountId: string): SharedGemCoord[] {
    this.pruneExpired(accountId);
    return [...(this.byAccount.get(accountId) ?? [])];
  }
}

export const sharedGemPool = new SharedGemPool();
