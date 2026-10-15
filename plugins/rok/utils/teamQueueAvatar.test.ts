import * as path from 'path';
import * as fsp from 'fs/promises';
import * as os from 'os';
import sharp from 'sharp';
import { detectNewIconSlot, checkTeamBusyInStrip, checkTeamStatusInStrip, avatarPathFor, ICON_SLOTS, QUEUE_STRIP_REGION, FACE_OFFSET, FACE_SIZE } from './teamQueueAvatar';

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

describe('detectNewIconSlot', () => {
  test('新出现的图标槽位被识别为新增', async () => {
    // before: 槽位 0/1/2 已有队伍；after: 槽位 0/1/2/3 —— 新图标在槽位 3
    const before = await genStrip('before_a.png', [0, 1, 2]);
    const after = await genStrip('after_a.png', [0, 1, 2, 3]);
    expect(await detectNewIconSlot(after, before)).toBe(3);
  }, T);

  test('画面无变化时返回 null', async () => {
    const before = await genStrip('before_c.png', [0, 1, 2]);
    const after = await genStrip('after_c.png', [0, 1, 2]);
    expect(await detectNewIconSlot(after, before)).toBeNull();
  }, T);

  test('before 为空（无图标）时，after 有图标 → 返回该槽位', async () => {
    const before = await genStrip('before_d.png', []);
    const after = await genStrip('after_d.png', [0]);
    expect(await detectNewIconSlot(after, before)).toBe(0);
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

describe('checkTeamStatusInStrip', () => {
  const ctx = { log: () => {} } as any;
  const BADGE = { x: 48, y: 35, width: 30, height: 30 }; // 与实现中 BADGE_OFFSET 一致

  /** 生成队列条：槽位 0 有图标（中性色，模拟人物画像），右下角叠指定颜色徽章 */
  async function genStripWithBadge(name: string, badge: { r: number; g: number; b: number }): Promise<string> {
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
