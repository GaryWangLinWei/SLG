import * as path from 'path';
import * as fsp from 'fs/promises';
import * as os from 'os';
import sharp from 'sharp';
import { checkTeamBusyInStrip, checkTeamStatusInStrip, checkGatherTeamStatusInStrip, captureGatherTeamAvatar, gatherAvatarPathFor, avatarPathFor, resolveSharedHeroConflicts, locateAttackTeamInStrip, captureAttackTeamAvatar, attackAvatarPathFor, locateAvatarOnScreen, ICON_SLOTS, QUEUE_STRIP_REGION, FACE_OFFSET, FACE_SIZE, avatarOwnerKey } from './teamQueueAvatar';

const W = QUEUE_STRIP_REGION.width;
const H = QUEUE_STRIP_REGION.height;
const BG = { r: 40, g: 80, b: 60 };
const T = 120000; // 模板匹配耗时数秒，放宽 jest 默认 5s 超时

let tmpDir: string;

/** 生成一张队列条合成图：在指定槽位画不同颜色的"图标"方块 */
async function genStrip(name: string, iconSlots: number[]): Promise<string> {
  const composites = iconSlots.map(i => ({
    input: {
      create: {
        width: ICON_SLOTS[i].width,
        height: ICON_SLOTS[i].height,
        channels: 3 as const,
        // Vision 判定"同一像素"是任一通道差 ≤48；相邻颜色必须至少一通道差 >48
        background: { r: 30 + i * 75, g: 90, b: 200 - i * 40 },
      },
    },
    left: ICON_SLOTS[i].left,
    top: ICON_SLOTS[i].top,
  }));
  const out = path.join(tmpDir, name);
  await sharp({ create: { width: W, height: H, channels: 3 as const, background: BG } })
    .composite(composites)
    .png()
    .toFile(out);
  return out;
}

beforeAll(async () => {
  tmpDir = path.join(os.tmpdir(), `avatar_test_${Date.now()}`);
  await fsp.mkdir(tmpDir, { recursive: true });
}, 30000);

afterAll(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true });
});

describe('captureAvatarTo（新图标固定在最上方槽位）', () => {
  const gctx = (after: string) => ({
    log: () => {},
    sleep: async () => {},
    captureRegion: async () => after,
  }) as any;

  test('after 槽位1是新图标（before 没有）→ 留档成功', async () => {
    // before: 只有槽位2 的旧队伍；after: 槽位1 出现新图标（新队伍固定在最上方）
    const before = await genStrip('capn_before.png', [2]);
    const after = await genStrip('capn_after.png', [0, 2]);
    const dest = gatherAvatarPathFor('acc_cap_new', 1);
    try {
      expect(await captureGatherTeamAvatar(gctx(after), 'acc_cap_new', 1, before)).toBe(true);
      await fsp.access(dest); // 文件存在
    } finally { await fsp.unlink(dest).catch(() => {}); }
  }, T);

  test('槽位1画面与派出前相同（无新图标）→ 返回 false 不落盘', async () => {
    const before = await genStrip('capx_before.png', [0, 2]);
    const after = await genStrip('capx_after.png', [0, 2]);
    const dest = avatarPathFor('acc_cap_none', 1);
    try {
      expect(await captureGatherTeamAvatar(gctx(after), 'acc_cap_none', 1, before)).toBe(false);
      await expect(fsp.access(dest)).rejects.toThrow();
    } finally { await fsp.unlink(dest).catch(() => {}); }
  }, T);
});

describe('checkTeamBusyInStrip', () => {
  const ctx = { log: () => {} } as any;

  test('队列条含该队伍头像 → true（队伍仍在外）', async () => {
    const accountId = 'acc_busy';
    // 队列条槽位 0 有队伍图标；头像模板 = 该图标的脸部区域
    const strip = await genStrip('strip_busy.png', [0]);
    const s = ICON_SLOTS[0];
    const dest = avatarPathFor(accountId, 1);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await sharp(strip)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .png()
      .toFile(dest);
    try {
      expect(await checkTeamBusyInStrip(ctx, strip, accountId, 1)).toBe(true);
    } finally {
      await fsp.unlink(dest).catch(() => {});
    }
  }, T);

  test('队列条无该队伍头像 → false（已回城）', async () => {
    const accountId = 'acc_idle';
    // 头像从"slot0 有图标"的图裁出；再对"该队伍已回城（slot0 无图标）"的图检查
    const withIcon = await genStrip('with_icon.png', [0]);
    const strip = await genStrip('strip_idle.png', [1, 2]); // 其他队伍在，目标队伍不在
    const s = ICON_SLOTS[0];
    const dest = avatarPathFor(accountId, 1);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await sharp(withIcon)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .png()
      .toFile(dest);
    try {
      expect(await checkTeamBusyInStrip(ctx, strip, accountId, 1)).toBe(false);
    } finally {
      await fsp.unlink(dest).catch(() => {});
    }
  }, T);

  test('无头像存档 → false（放行）', async () => {
    const strip = await genStrip('strip_none.png', [0]);
    expect(await checkTeamBusyInStrip(ctx, strip, 'acc_none', 1)).toBe(false);
  }, T);
});

describe('avatarPathFor', () => {
  test('路径包含账号与队伍', () => {
    const p = avatarPathFor('a1', 2);
    expect(p).toContain('.slg-automation');
    expect(p).toContain('avatars');
    expect(p).toMatch(/a1_team2\.png$/);
  }, T);
});

/** 生成队列条：槽位 0 有图标（中性色，模拟人物画像），右下角叠指定颜色徽章 */
async function genStripWithBadge(name: string, badge: { r: number; g: number; b: number }): Promise<string> {
  const BADGE = { x: 48, y: 35, width: 30, height: 30 }; // 与实现中 BADGE_OFFSET 一致
  const s = ICON_SLOTS[0];
  const badgeImg = await sharp({
    create: { width: BADGE.width, height: BADGE.height, channels: 3 as const, background: badge },
  }).png().toBuffer();
  const out = path.join(tmpDir, name);
  await sharp({ create: { width: W, height: H, channels: 3 as const, background: BG } })
    .composite([
      {
        input: {
          create: { width: s.width, height: s.height, channels: 3 as const, background: { r: 180, g: 150, b: 120 } },
        },
        left: s.left,
        top: s.top,
      },
      { input: badgeImg, left: s.left + BADGE.x, top: s.top + BADGE.y },
    ])
    .png()
    .toFile(out);
  return out;
}

describe('checkTeamStatusInStrip', () => {
  const ctx = { log: () => {} } as any;

  async function saveAvatar(accountId: string): Promise<void> {
    const withIcon = await genStripWithBadge(`icon_src_${accountId}.png`, { r: 230, g: 140, b: 40 });
    const s = ICON_SLOTS[0];
    const dest = avatarPathFor(accountId, 1);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await sharp(withIcon)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .png()
      .toFile(dest);
  }

  async function removeAvatar(accountId: string): Promise<void> {
    await fsp.unlink(avatarPathFor(accountId, 1)).catch(() => {});
  }

  test('橙箭头徽章 → returning', async () => {
    const id = 'st_return';
    await saveAvatar(id);
    try {
      const strip = await genStripWithBadge('st_return_strip.png', { r: 230, g: 140, b: 40 });
      const r = await checkTeamStatusInStrip(ctx, strip, id, 1);
      expect(r.busy).toBe(true);
      expect(r.state).toBe('returning');
    } finally { await removeAvatar(id); }
  }, T);

  test('蓝旗徽章 → march_or_rally', async () => {
    const id = 'st_blue';
    await saveAvatar(id);
    try {
      const strip = await genStripWithBadge('st_blue_strip.png', { r: 40, g: 150, b: 220 });
      const r = await checkTeamStatusInStrip(ctx, strip, id, 1);
      expect(r.busy).toBe(true);
      expect(r.state).toBe('march_or_rally');
    } finally { await removeAvatar(id); }
  }, T);

  test('绿脚印徽章 → march_or_rally', async () => {
    const id = 'st_green';
    await saveAvatar(id);
    try {
      const strip = await genStripWithBadge('st_green_strip.png', { r: 60, g: 170, b: 60 });
      const r = await checkTeamStatusInStrip(ctx, strip, id, 1);
      expect(r.busy).toBe(true);
      expect(r.state).toBe('march_or_rally');
    } finally { await removeAvatar(id); }
  }, T);

  test('红叉攻击徽章 → march_or_rally（不误判为返程）', async () => {
    const id = 'st_red';
    await saveAvatar(id);
    try {
      const strip = await genStripWithBadge('st_red_strip.png', { r: 200, g: 40, b: 50 });
      const r = await checkTeamStatusInStrip(ctx, strip, id, 1);
      expect(r.busy).toBe(true);
      expect(r.state).toBe('march_or_rally');
    } finally { await removeAvatar(id); }
  }, T);

  test('橙色图标背景 + 蓝色徽章 → march_or_rally（背景不参与判定）', async () => {
    const id = 'st_orange_bg';
    const s = ICON_SLOTS[0];
    // 图标整块橙色背景（模拟橙底统领图标）
    const icon = await sharp({ create: { width: s.width, height: s.height, channels: 3 as const, background: { r: 230, g: 140, b: 40 } } }).png().toBuffer();
    // 徽章：蓝盘 + 白色图案（所有游戏徽章都有的白色图标）
    const badge = await sharp({ create: { width: 30, height: 30, channels: 3 as const, background: { r: 40, g: 150, b: 220 } } })
      .composite([{ input: await sharp({ create: { width: 12, height: 10, channels: 3 as const, background: { r: 250, g: 250, b: 250 } } }).png().toBuffer(), left: 9, top: 10 }])
      .png().toBuffer();
    const stripPath = path.join(tmpDir, 'orange_bg_strip.png');
    await sharp({ create: { width: W, height: H, channels: 3 as const, background: BG } })
      .composite([{ input: icon, left: s.left, top: s.top }, { input: badge, left: s.left + 48, top: s.top + 35 }])
      .png()
      .toFile(stripPath);
    // 档案 = 该图标的脸部裁剪
    const dest = avatarPathFor(id, 1);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await sharp(stripPath)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .png()
      .toFile(dest);
    try {
      const r = await checkTeamStatusInStrip(ctx, stripPath, id, 1);
      expect(r.busy).toBe(true);
      // 修复前会因橙色背景占比超阈值误判 returning
      expect(r.state).toBe('march_or_rally');
    } finally { await fsp.unlink(dest).catch(() => {}); }
  }, T);

  test('无徽章颜色 → busy 但 state=unknown', async () => {
    const id = 'st_none';
    await saveAvatar(id);
    try {
      const strip = await genStripWithBadge('st_none_strip.png', { r: 128, g: 128, b: 128 });
      const r = await checkTeamStatusInStrip(ctx, strip, id, 1);
      expect(r.busy).toBe(true);
      expect(r.state).toBe('unknown');
    } finally { await removeAvatar(id); }
  }, T);
});

describe('gather 队伍头像（独立建档）', () => {
  const ctx = { log: () => {} } as any;

  async function saveGatherAvatar(id: string, team: number): Promise<void> {
    const strip = await genStripWithBadge(`gather_src_${id}_${team}.png`, { r: 230, g: 140, b: 40 });
    const s = ICON_SLOTS[0];
    const dest = gatherAvatarPathFor(id, team);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await sharp(strip)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .png()
      .toFile(dest);
  }

  async function removeGatherAvatar(id: string, team: number): Promise<void> {
    await fsp.unlink(gatherAvatarPathFor(id, team)).catch(() => {});
  }

  test('gatherAvatarPathFor 与城寨档案路径独立', () => {
    const g = gatherAvatarPathFor('a1', 2);
    expect(g).toMatch(/a1_gather_team2\.png$/);
    expect(g).not.toBe(avatarPathFor('a1', 2));
  }, T);

  describe('avatarOwnerKey（profile 维度）', () => {
    test('无 profile 时沿用原 accountId（向后兼容）', () => {
      expect(avatarOwnerKey('acc1', '')).toBe('acc1');
      expect(avatarOwnerKey('acc1', '   ')).toBe('acc1');
      expect(avatarOwnerKey('acc1', undefined)).toBe('acc1');
    });

    test('accountId 为空时不因 profile 变成非空键（保持“未启用头像识别”）', () => {
      expect(avatarOwnerKey('', 'A')).toBe('');
      expect(avatarOwnerKey('   ', 'A')).toBe('   ');
    });

    test('带 profile 时包含账号与 profile，且不同 profile 互不串档', () => {
      expect(avatarOwnerKey('acc1', 'A')).toBe('acc1__A');
      expect(avatarOwnerKey('acc1', 'B')).toBe('acc1__B');
      expect(avatarOwnerKey('acc1', 'A')).not.toBe(avatarOwnerKey('acc1', 'B'));
    });

    test('profile 文件名非法字符被替换，避免路径穿越', () => {
      expect(avatarOwnerKey('acc1', '../evil')).toBe('acc1__.._evil');
      expect(avatarOwnerKey('acc1', 'a/b:c*d?e"f<g>h|i')).toBe('acc1__a_b_c_d_e_f_g_h_i');
    });

    test('profile 两端空格被裁剪，中文保留', () => {
      expect(avatarOwnerKey('acc1', ' 大号 ')).toBe('acc1__大号');
    });

    test('数字 accountId 转字符串', () => {
      expect(avatarOwnerKey(123, 'A')).toBe('123__A');
    });
  });

  test('无存档 → hasArchive=false 放行', async () => {
    const strip = await genStripWithBadge('gather_none_strip.png', { r: 230, g: 140, b: 40 });
    const r = await checkGatherTeamStatusInStrip(ctx, strip, 'acc_no_g', 3);
    expect(r.hasArchive).toBe(false);
    expect(r.busy).toBe(false);
  }, T);

  test('有存档且图标在队列条 → busy', async () => {
    const id = 'acc_g_busy';
    await saveGatherAvatar(id, 3);
    try {
      const strip = await genStripWithBadge('gather_busy_strip.png', { r: 230, g: 140, b: 40 });
      const r = await checkGatherTeamStatusInStrip(ctx, strip, id, 3);
      expect(r.hasArchive).toBe(true);
      expect(r.busy).toBe(true);
    } finally { await removeGatherAvatar(id, 3); }
  }, T);

  test('有存档但图标不在队列条 → 空闲', async () => {
    const id = 'acc_g_idle';
    await saveGatherAvatar(id, 3);
    try {
      // 槽位0/1 放别的颜色图标，不含队伍3的头像
      const strip = await genStrip('gather_idle_strip.png', [0, 1]);
      const r = await checkGatherTeamStatusInStrip(ctx, strip, id, 3);
      expect(r.hasArchive).toBe(true);
      expect(r.busy).toBe(false);
    } finally { await removeGatherAvatar(id, 3); }
  }, T);

  test('captureGatherTeamAvatar 留档到 gather 路径（槽位1新图标）', async () => {
    const id = 'acc_g_cap';
    // after 槽位1 是新派出的队伍图标；before 里没有它
    const before = await genStrip('gcap_before.png', [2]);
    const after = await genStrip('gcap_after.png', [0, 2]);
    const gctx = {
      log: () => {},
      sleep: async () => {},
      captureRegion: async () => after,
    } as any;
    try {
      const ok = await captureGatherTeamAvatar(gctx, id, 2, before);
      expect(ok).toBe(true);
      await fsp.access(gatherAvatarPathFor(id, 2)); // 文件存在
    } finally { await removeGatherAvatar(id, 2); }
  }, T);
});

describe('resolveSharedHeroConflicts（多队同统领消歧）', () => {
  // 复刻真实场景：team4 conf 0.959 与 team5 conf 0.754 命中同一图标
  const mk = (team: number, conf: number, x: number) => ({ team, busy: true, confidence: conf, matchRect: { x, y: 37, width: 56, height: 56 } });

  test('命中同一图标且置信度差距明显 → 低者降级为空闲', () => {
    const demoted = resolveSharedHeroConflicts([mk(4, 0.959, 30), mk(5, 0.754, 30)]);
    expect(demoted.has(5)).toBe(true);
    expect(demoted.has(4)).toBe(false);
  }, T);

  test('置信度接近（无法区分归属）→ 不降级，交由像素探测', () => {
    const demoted = resolveSharedHeroConflicts([mk(4, 0.90, 30), mk(5, 0.85, 30)]);
    expect(demoted.size).toBe(0);
  }, T);

  test('命中不同图标（相邻槽位）→ 不消歧', () => {
    const demoted = resolveSharedHeroConflicts([mk(4, 0.959, 30), mk(5, 0.754, 30 + 97)]);
    expect(demoted.size).toBe(0);
  }, T);

  test('不重叠的远处命中 → 不消歧', () => {
    const demoted = resolveSharedHeroConflicts([mk(4, 0.959, 30), mk(5, 0.754, 30 + 200)]);
    expect(demoted.size).toBe(0);
  }, T);

  test('三方同图标：最高者保留，其余全部降级', () => {
    const demoted = resolveSharedHeroConflicts([mk(1, 0.95, 30), mk(2, 0.80, 30), mk(3, 0.75, 30)]);
    expect(demoted.has(2)).toBe(true);
    expect(demoted.has(3)).toBe(true);
    expect(demoted.has(1)).toBe(false);
  }, T);

  test('空闲/无档队伍不参与消歧', () => {
    const demoted = resolveSharedHeroConflicts([
      mk(4, 0.959, 30),
      { team: 5, busy: false, confidence: 0.754 }, // 空闲，无 matchRect
    ]);
    expect(demoted.size).toBe(0);
  }, T);
});

describe('attack 打野头像（独立建档 + 驻扎判定）', () => {
  const ctx = { log: () => {} } as any;

  async function saveAttackAvatar(id: string, team: number): Promise<void> {
    const strip = await genStripWithBadge(`attack_src_${id}_${team}.png`, { r: 230, g: 140, b: 40 });
    const s = ICON_SLOTS[0];
    const dest = attackAvatarPathFor(id, team);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await sharp(strip)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .png()
      .toFile(dest);
  }

  async function removeAttackAvatar(id: string, team: number): Promise<void> {
    await fsp.unlink(attackAvatarPathFor(id, team)).catch(() => {});
  }

  test('路径与城寨/采集档案独立', () => {
    expect(attackAvatarPathFor('a1', 1)).toMatch(/a1_attack_team1\.png$/);
    expect(locateAvatarOnScreen({ x: 30, y: 37, width: 72, height: 70 })).toEqual({ x: 1470 + 66, y: 180 + 72 });
  }, T);

  test('无档案 → found=false（调用方回退蓝环）', async () => {
    const strip = await genStripWithBadge('attack_none_strip.png', { r: 40, g: 150, b: 220 });
    const r = await locateAttackTeamInStrip(ctx, strip, 'acc_no_a', 1);
    expect(r.found).toBe(false);
  }, T);

  test('有档案且图标在队列条 → found=true 带位置', async () => {
    const id = 'acc_a_blue';
    await saveAttackAvatar(id, 1);
    try {
      const strip = await genStripWithBadge('attack_blue_strip.png', { r: 40, g: 150, b: 220 });
      const r = await locateAttackTeamInStrip(ctx, strip, id, 1);
      expect(r.found).toBe(true);
      expect(r.rect).toBeDefined();
    } finally { await removeAttackAvatar(id, 1); }
  }, T);

  test('有档案但图标不在队列条 → found=false', async () => {
    const id = 'acc_a_green';
    await saveAttackAvatar(id, 1);
    try {
      // 槽位0/1 放别的颜色图标，不含打野队伍的头像
      const strip = await genStrip('attack_absent_strip.png', [0, 1]);
      const r = await locateAttackTeamInStrip(ctx, strip, id, 1);
      expect(r.found).toBe(false);
    } finally { await removeAttackAvatar(id, 1); }
  }, T);

  test('captureAttackTeamAvatar 留档到 attack 路径（槽位1新图标）', async () => {
    const id = 'acc_a_cap';
    const before = await genStrip('acap_before.png', [2]);
    const after = await genStrip('acap_after.png', [0, 2]);
    const gctx = {
      log: () => {},
      sleep: async () => {},
      captureRegion: async () => after,
    } as any;
    try {
      const ok = await captureAttackTeamAvatar(gctx, id, 2, before);
      expect(ok).toBe(true);
      await fsp.access(attackAvatarPathFor(id, 2));
    } finally { await removeAttackAvatar(id, 2); }
  }, T);
});
