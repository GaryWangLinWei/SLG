import * as path from 'path';
import * as fsp from 'fs/promises';
import * as os from 'os';
import sharp from 'sharp';
import { PluginContext } from '../../../core/plugin';

/**
 * 队伍头像指纹：队伍派出后，其统领头像出现在顶部行军队列条；
 * 队伍回城后图标消失。用派出成功时截取的队列图标脸部区域做模板匹配，
 * 即可在不打开任何面板的情况下判断该队伍是否仍在外。
 *
 * 实测数据（1600×900）：正例（行军/集结/返程徽章变化）conf 0.897~1.0，
 * 其他统领图标 conf 0.0，阈值取 0.7 两侧余量充足。
 */

/** 顶部行军队列条（1600×900 屏幕坐标） */
export const QUEUE_STRIP_REGION = { x: 1470, y: 180, width: 130, height: 520 };

/** 队列图标槽位：图标1 左上 (1500,217)，纵向间距约 97（条带内相对坐标） */
export const ICON_SLOTS = [217, 314, 411, 508, 605].map(top => ({
  left: 1500 - QUEUE_STRIP_REGION.x,
  top: top - QUEUE_STRIP_REGION.y,
  width: 72,
  height: 70,
}));

/** 脸部区域在图标内的偏移与尺寸（实测该区域跨徽章状态/光照稳定） */
export const FACE_OFFSET = { x: 8, y: 7 };
export const FACE_SIZE = 56;

/**
 * 采集类功能（城外资源采集 / 采集分享矿）的头像识别开关。
 * 2026-10-22 暂时关闭：这两条流程恢复为原来的「像素探测选队 + onnx 最上方驻扎定位」，
 * 不再做队列条预检/留档。实现与调用点都保留，需要恢复时改回 true 即可。
 */
export const GATHER_AVATAR_ENABLED = false;

/** 队伍仍在外的判定阈值 */
const BUSY_THRESHOLD = 0.7;
/** 槽位与派出前画面匹配低于此值 → 视为新出现的图标 */
const NEW_ICON_CONF_MAX = 0.7;

/** 队伍行军状态：由队列图标右下角徽章颜色区分 */
export type TeamQueueState = 'march_or_rally' | 'returning' | 'unknown';

/** 穷举比对核心（缓冲区级）：2px 步长扫全图 + 最优点 ±3 精化（1px 步长）。
 *  模板 4 通道时按 alpha≥128 构建掩码（留档脸图的徽章区不参与比对），3 通道全参与。 */
function exhaustiveMatch(
  s: { data: Buffer; width: number; height: number },
  t: { data: Buffer; width: number; height: number; channels: number },
  threshold: number,
): { found: boolean; rect: { x: number; y: number; width: number; height: number }; confidence: number } {
  const sW = s.width, sH = s.height;
  const tW = t.width, tH = t.height, tC = t.channels;
  if (tW > sW || tH > sH) {
    return { found: false, rect: { x: 0, y: 0, width: 0, height: 0 }, confidence: 0 };
  }
  const opaque: boolean[] = [];
  for (let i = 0; i < tW * tH; i++) opaque.push(tC >= 4 ? t.data[i * tC + 3] >= 128 : true);

  const score = (ox: number, oy: number): number => {
    let diff = 0, sampled = 0;
    for (let ty = 0; ty < tH; ty += 2) {
      for (let tx = 0; tx < tW; tx += 2) {
        const ti = ty * tW + tx;
        if (!opaque[ti]) continue;
        sampled++;
        const si = ((oy + ty) * sW + (ox + tx)) * 3;
        const pi = ti * tC;
        for (let c = 0; c < 3; c++) {
          if (Math.abs(s.data[si + c] - t.data[pi + c]) > 48) { diff++; break; }
        }
      }
    }
    return sampled === 0 ? 0 : 1 - diff / sampled;
  };

  let best = { x: 0, y: 0, conf: 0 };
  for (let oy = 0; oy <= sH - tH; oy += 2) {
    for (let ox = 0; ox <= sW - tW; ox += 2) {
      const c = score(ox, oy);
      if (c > best.conf) best = { x: ox, y: oy, conf: c };
    }
  }
  for (let oy = best.y - 3; oy <= best.y + 3; oy++) {
    for (let ox = best.x - 3; ox <= best.x + 3; ox++) {
      if (ox < 0 || oy < 0 || ox > sW - tW || oy > sH - tH) continue;
      const c = score(ox, oy);
      if (c > best.conf) best = { x: ox, y: oy, conf: c };
    }
  }
  return { found: best.conf >= threshold, rect: { x: best.x, y: best.y, width: tW, height: tH }, confidence: best.conf };
}

/**
 * 条带内直接穷举比对头像模板（替代 vision.findImage 通用匹配器）。
 *
 * 为什么不用通用匹配器：它的粗扫步长是模板宽度的 1/4（56px 模板 → 14px 一格），
 * 而逐像素差判据非常苛刻（详细内容错位 2~3px 就会大面积超差），真实位置即使
 * 逐像素完美，也可能距最近的粗扫格点数像素而进不了候选表——实测真机档案与自己
 * 所在条带逐像素完全一致（平均差 0.0/255），通用匹配器却返回 scale=1.0 全图 0.0、
 * 0.9 仅 0.549。这里做确定性穷举，差异判据与置信度定义和通用匹配器一致。
 */
async function matchTemplateInStrip(
  stripPath: string,
  tplPath: string,
  threshold: number = BUSY_THRESHOLD,
): Promise<{ found: boolean; rect: { x: number; y: number; width: number; height: number }; confidence: number }> {
  const strip = await sharp(stripPath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const tpl = await sharp(tplPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return exhaustiveMatch(
    { data: strip.data, width: strip.info.width, height: strip.info.height },
    { data: tpl.data, width: tpl.info.width, height: tpl.info.height, channels: tpl.info.channels },
    threshold,
  );
}

/**
 * 徽章区域，相对"脸部模板匹配 rect"的偏移与尺寸（比例形式，兼容图标放大态）。
 * rect 是图标脸部 56×56 的匹配位置；脸在图标内偏移 (8,7)、图标 72×70、
 * 徽章中心在图标内约 (55,53) → 相对 rect 左上 = (29,28)，区域 36×36 全包徽章。
 */
const BADGE_REL = { x: 0.52, y: 0.5, size: 0.64 };
/**
 * 徽章颜色分类阈值（在彩色像素内归一化，避免红披风/地图背景稀释）。
 * 实测（0.64 区域）：返程橙占彩色像素 52~70%，蓝旗 77%，绿脚印 75%，红叉 ~98%；
 * 无徽章/干扰基线的橙占比 ~2%。
 */
const BADGE_SHARE_THRESHOLD = 0.4;
/** 彩色像素占区域总面积低于此值 → 没采到徽章信息 */
const BADGE_COLORED_MIN = 0.05;

/**
 * 头像档案归属键：本地账号 + profile（游戏账号/角色维度）。
 *
 * 同一本地账号下切换 profile 时，两个游戏账号的统领头像不同；若共用同一份档案，
 * 新号预检会先拿旧号的模板比对，可能误判忙碌。把 profile 拼进档案键即可分开存档。
 * profile 为空（旧调用方/脚本直调）时沿用原 accountId，保持向后兼容。
 */
export function avatarOwnerKey(accountId: string | number, profile?: string): string {
  const base = String(accountId);
  // accountId 为空表示调用方未启用头像识别；不能被 profile 拼成非空键
  if (!base.trim()) return base;
  const p = (profile ?? '').trim();
  if (!p) return base;
  // 只替换文件系统非法字符，保留中文/空格等可读内容，便于排查
  return `${base}__${p.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}`;
}

export function avatarPathFor(accountId: string | number, team: number): string {
  return path.join(os.homedir(), '.slg-automation', 'avatars', `${accountId}_team${team}.png`);
}

/** 截取顶部行军队列条，返回临时文件路径（调用方负责清理） */
export async function captureQueueStrip(ctx: PluginContext): Promise<string> {
  return ctx.captureRegion(
    QUEUE_STRIP_REGION.x, QUEUE_STRIP_REGION.y,
    QUEUE_STRIP_REGION.width, QUEUE_STRIP_REGION.height,
  );
}

/**
 * 按徽章颜色分类队伍状态：橙箭头=返程，蓝旗/绿脚印/红叉(攻击)=行军或交战中。
 * faceRect 为"脸部模板"在 stripPath 图片内的匹配位置（56×56）。
 *
 * 只采徽章本体：先在脸部右下区域找徽章的白色图案（所有徽章都有白色图标），
 * 以其为中心只采样 16×16 的徽章圆盘——图标背景（橙/红等）不再进入样本，
 * 修掉"橙色背景被误判成返程"的问题。找不到白色图案时退回整区域统计。
 */
export async function classifyBadgeState(stripPath: string, faceRect: { x: number; y: number; width: number; height: number }): Promise<TeamQueueState> {
  const size = Math.round(faceRect.width * BADGE_REL.size);
  const regionLeft = Math.round(faceRect.x + faceRect.width * BADGE_REL.x);
  const regionTop = Math.round(faceRect.y + faceRect.height * BADGE_REL.y);
  const { data, info } = await sharp(stripPath)
    .extract({ left: regionLeft, top: regionTop, width: size, height: size })
    .raw().toBuffer({ resolveWithObject: true });

  // 在区域右下 60% 找白色图案块（徽章白色图标），取白色像素最密的 10×10 窗口中心
  const searchX0 = Math.floor(size * 0.35);
  const searchY0 = Math.floor(size * 0.35);
  let bestCx = -1, bestCy = -1, bestWhite = 0;
  for (let wy = searchY0; wy <= size - 10; wy += 2) {
    for (let wx = searchX0; wx <= size - 10; wx += 2) {
      let white = 0;
      for (let y = wy; y < wy + 10; y++) {
        for (let x = wx; x < wx + 10; x++) {
          const i = (y * size + x) * info.channels;
          if (Math.min(data[i], data[i + 1], data[i + 2]) >= 190) white++;
        }
      }
      if (white > bestWhite) { bestWhite = white; bestCx = wx + 5; bestCy = wy + 5; }
    }
  }

  // 采样范围：有白色图案 → 只采徽章圆盘 16×16；否则退回整区域
  let sx0 = 0, sy0 = 0, sw = size, sh = size;
  if (bestWhite >= 12) {
    sw = 16; sh = 16;
    sx0 = Math.max(0, Math.min(size - sw, bestCx - 8));
    sy0 = Math.max(0, Math.min(size - sh, bestCy - 8));
  }

  let orange = 0, blue = 0, green = 0, red = 0, total = 0;
  for (let y = sy0; y < sy0 + sh; y++) {
    for (let x = sx0; x < sx0 + sw; x++) {
      const i = (y * size + x) * info.channels;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      total++;
      if (r > 180 && g > 90 && g < 190 && b < 110 && r - b > 100) orange++;
      else if (b > 140 && b - r > 60) blue++;
      else if (g > 130 && g - r > 50 && g - b > 50) green++;
      else if (r > 170 && g < 90 && b < 90) red++;
    }
  }
  const colored = orange + blue + green + red;
  if (colored / total < BADGE_COLORED_MIN) return 'unknown';
  if (orange / colored > BADGE_SHARE_THRESHOLD) return 'returning';
  if (blue / colored > BADGE_SHARE_THRESHOLD || green / colored > BADGE_SHARE_THRESHOLD || red / colored > BADGE_SHARE_THRESHOLD) return 'march_or_rally';
  return 'unknown';
}

/**
 * 按模板路径判断队伍是否仍在外，并识别状态（返程/行军集结）。
 * 无存档时返回 { busy: false, hasArchive: false }（放行，不影响首次流程）。
 */
export interface AvatarStripStatus {
  busy: boolean;
  state: TeamQueueState;
  /** 是否存在头像存档（false = 从未建档，调用方应走旧探测兜底） */
  hasArchive: boolean;
  /** 命中位置（条带内），用于多队同统领的消歧 */
  matchRect?: { x: number; y: number; width: number; height: number };
  confidence?: number;
}

export async function checkAvatarInStrip(
  ctx: Pick<PluginContext, 'log'>,
  stripPath: string,
  tplPath: string,
  label: string,
  withState: boolean = true,
): Promise<AvatarStripStatus> {
  try {
    await fsp.access(tplPath);
  } catch {
    return { busy: false, state: 'unknown', hasArchive: false }; // 无存档，放行
  }
  const r = await matchTemplateInStrip(stripPath, tplPath, BUSY_THRESHOLD);
  if (!r.found) {
    ctx.log(`  [预检] ${label} 头像匹配 conf=${r.confidence.toFixed(3)} → 队伍空闲`);
    return { busy: false, state: 'unknown', hasArchive: true, confidence: r.confidence };
  }
  let state: TeamQueueState = 'unknown';
  if (withState) {
    try {
      state = await classifyBadgeState(stripPath, r.rect);
    } catch { /* 徽章分类失败不阻塞，按 unknown 处理 */ }
  }
  ctx.log(`  [预检] ${label} 头像匹配 conf=${r.confidence.toFixed(3)} → 队伍仍在外${withState ? ` (${state})` : ''}`);
  return { busy: true, state, hasArchive: true, matchRect: r.rect, confidence: r.confidence };
}

/**
 * 判断队伍是否仍在外，并识别状态（返程/行军集结）。城寨档案。
 */
export async function checkTeamStatusInStrip(
  ctx: Pick<PluginContext, 'log'>,
  stripPath: string,
  accountId: string | number,
  team: number,
): Promise<{ busy: boolean; state: TeamQueueState; matchRect?: { x: number; y: number; width: number; height: number }; confidence?: number }> {
  const { busy, state, matchRect, confidence } = await checkAvatarInStrip(ctx, stripPath, avatarPathFor(accountId, team), `队伍${team}`);
  return { busy, state, matchRect, confidence };
}

/**
 * 判断采集队伍是否仍在外。采集档案（独立于城寨）。
 * 只判在外/空闲，不做徽章状态分类——采集不关心返程与否，在外即跳过。
 * hasArchive=false 表示未建档，调用方应走旧的像素探测兜底。
 */
export async function checkGatherTeamStatusInStrip(
  ctx: Pick<PluginContext, 'log'>,
  stripPath: string,
  accountId: string | number,
  team: number,
): Promise<AvatarStripStatus> {
  return checkAvatarInStrip(ctx, stripPath, gatherAvatarPathFor(accountId, team), `采集队伍${team}`, false);
}

/** 判定"同一图标被多队模板命中"的邻近距离（图标 72px，取 48px；槽位间距 97px 不会误伤相邻图标） */
const HERO_CONFLICT_DISTANCE = 48;
/** 置信度差超过此值才认为高者是图标真正的主人；接近则无法区分归属 */
const HERO_CONFLICT_CONF_GAP = 0.1;

/** 各槽位图标与 before 条带的穷举比对置信度（纯内存，不再落盘临时裁片） */
async function slotConfidencesInBefore(afterPath: string, beforePath: string): Promise<number[]> {
  const before = await sharp(beforePath).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out: number[] = [];
  for (let i = 0; i < ICON_SLOTS.length; i++) {
    const s = ICON_SLOTS[i];
    const cand = await sharp(afterPath)
      .extract({ left: s.left, top: s.top, width: s.width, height: s.height })
      .removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const r = exhaustiveMatch(
      { data: before.data, width: before.info.width, height: before.info.height },
      { data: cand.data, width: cand.info.width, height: cand.info.height, channels: cand.info.channels },
      0,
    );
    out.push(r.confidence);
  }
  return out;
}

/**
 * 找出所有"新增"图标槽位（与 before 条带匹配 conf 低于阈值）。
 * 多选出征时会有多个新图标；返回按槽位序号（从上到下）排序。
 */
export async function detectNewIconSlots(afterPath: string, beforePath: string): Promise<number[]> {
  const confs = await slotConfidencesInBefore(afterPath, beforePath);
  return confs.map((c, i) => (c < NEW_ICON_CONF_MAX ? i : -1)).filter(i => i >= 0);
}

/**
 * 多选出征留档：所有队伍同时出征、状态一致，取最上方（第一个）新增图标
 * 裁脸存到 {accountId}_attack_team0.png，作为整批队伍的状态代表。
 */
export async function captureFirstMultiTeamAvatar(
  ctx: PluginContext,
  accountId: string | number,
  beforeStripPath: string,
): Promise<boolean> {
  const destPath = attackAvatarPathFor(accountId, 0);
  await ctx.sleep(2); // 等队列图标出现
  const afterPath = await captureQueueStrip(ctx);
  try {
    const slots = await detectNewIconSlots(afterPath, beforeStripPath);
    if (slots.length === 0) {
      ctx.log(`  [留档] 未检测到新队列图标，跳过多选留档`);
      return false;
    }
    const slot = Math.min(...slots); // 最上方 = 派出的第一个队伍
    const s = ICON_SLOTS[slot];
    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    const face = await sharp(afterPath)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .raw().toBuffer({ resolveWithObject: true });
    for (let y = FACE_SIZE - 24; y < FACE_SIZE; y++) {
      for (let x = FACE_SIZE - 24; x < FACE_SIZE; x++) {
        face.data[(y * FACE_SIZE + x) * face.info.channels + 3] = 0; // 徽章区置透明
      }
    }
    await sharp(face.data, { raw: { width: face.info.width, height: face.info.height, channels: face.info.channels } })
      .png()
      .toFile(destPath);
    ctx.log(`  [留档] 多选队伍头像已保存 (第一个队伍，槽位${slot + 1})`);
    return true;
  } finally {
    await fsp.unlink(afterPath).catch(() => {});
  }
}

/**
 * 在队列条中定位打野队伍的头像（不做状态判断）。
 * 无档案 → { found:false }。状态判断由调用方完成（青色徽章无法区分行军/驻扎，
 * 打野的驻扎判定走「头像定位 + state.onnx zhuzha 帐篷确认」的混合方案）。
 */
export async function locateAttackTeamInStrip(
  ctx: Pick<PluginContext, 'log'>,
  stripPath: string,
  accountId: string | number,
  team: number,
): Promise<{ found: boolean; rect?: { x: number; y: number; width: number; height: number }; confidence?: number }> {
  const tpl = attackAvatarPathFor(accountId, team);
  try {
    await fsp.access(tpl);
  } catch {
    return { found: false };
  }
  const r = await matchTemplateInStrip(stripPath, tpl, BUSY_THRESHOLD);
  if (!r.found) {
    ctx.log(`  [定位] 打野队伍${team} 头像未匹配 conf=${r.confidence.toFixed(3)}`);
    return { found: false, confidence: r.confidence };
  }
  return { found: true, rect: r.rect, confidence: r.confidence };
}

/** 条带内 rect → 屏幕坐标（取中心）。offsetY：抬视野（raised）后右侧队伍列整体下移约 32px */
export function locateAvatarOnScreen(
  matchRect: { x: number; y: number; width: number; height: number },
  offsetY: number = 0,
): { x: number; y: number } {
  return {
    x: QUEUE_STRIP_REGION.x + Math.round(matchRect.x + matchRect.width / 2),
    y: QUEUE_STRIP_REGION.y + Math.round(matchRect.y + matchRect.height / 2) + offsetY,
  };
}

/**
 * 多队同统领消歧：一个统领同时只能带一支行军队伍。若队伍 A、B 的模板命中了
 * 同一个图标位置且 B 明显更可信，则图标属于 B，A 必然空闲。
 * 返回应从"忙"降级为"空闲"的队伍集合；置信度接近的组不动，交由像素探测兜底。
 */
export function resolveSharedHeroConflicts(
  statuses: Array<{ team: number; busy: boolean; confidence?: number; matchRect?: { x: number; y: number } }>,
): Set<number> {
  const demoted = new Set<number>();
  const busy = statuses.filter(s => s.busy && s.matchRect && s.confidence !== undefined);
  for (const a of busy) {
    for (const b of busy) {
      if (a.team === b.team) continue;
      if (Math.abs(a.matchRect!.x - b.matchRect!.x) > HERO_CONFLICT_DISTANCE) continue;
      if (Math.abs(a.matchRect!.y - b.matchRect!.y) > HERO_CONFLICT_DISTANCE) continue;
      if ((b.confidence as number) - (a.confidence as number) > HERO_CONFLICT_CONF_GAP) {
        demoted.add(a.team);
      }
    }
  }
  return demoted;
}

/**
 * 判断队伍是否仍在外：队列条中匹配已存档的头像模板。
 * 无存档时返回 false（放行，不影响首次流程）。
 */
export async function checkTeamBusyInStrip(
  ctx: Pick<PluginContext, 'log'>,
  stripPath: string,
  accountId: string | number,
  team: number,
): Promise<boolean> {
  return (await checkTeamStatusInStrip(ctx, stripPath, accountId, team)).busy;
}

/**
 * 派出成功后留档队伍头像。新派出的队伍图标固定出现在队列条最上方槽位，
 * 直接裁槽位 1 的脸部区域；与派出前条带匹配做行军验证——还能匹配上
 * 说明没有新图标（行军未生效），返回 false 不落盘。
 * 城寨与采集各自的公开封装都走这里。
 */
async function captureAvatarTo(
  ctx: PluginContext,
  destPath: string,
  label: string,
  beforeStripPath: string,
): Promise<boolean> {
  await ctx.sleep(2); // 等队列图标出现
  const afterPath = await captureQueueStrip(ctx);
  const tmpFacePath = path.join(path.dirname(destPath), `_tmp_face_${path.basename(destPath)}`);
  try {
    // 调试留底：覆盖式保存建档瞬间的队列条截图（每标签只留最新），用于排查错档
    try {
      const dbg = path.join(path.dirname(destPath), `_debug_after_${path.basename(destPath)}`);
      await fsp.copyFile(afterPath, dbg);
    } catch { /* 忽略 */ }
    const s = ICON_SLOTS[0];
    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    // 脸部裁剪 + 右下角徽章区 alpha=0：徽章随状态变化（行军绿脚印/驻扎蓝帐篷/返程橙箭头…），
    // 留进模板会让状态切换后的匹配置信度崩掉（实测 0.995→0.0）；Vision 匹配跳过透明像素
    const face = await sharp(afterPath)
      .extract({ left: s.left + FACE_OFFSET.x, top: s.top + FACE_OFFSET.y, width: FACE_SIZE, height: FACE_SIZE })
      .raw().toBuffer({ resolveWithObject: true });
    const BADGE_MASK = 24; // 右下 24x24 徽章区置透明
    for (let y = FACE_SIZE - BADGE_MASK; y < FACE_SIZE; y++) {
      for (let x = FACE_SIZE - BADGE_MASK; x < FACE_SIZE; x++) {
        face.data[(y * FACE_SIZE + x) * face.info.channels + 3] = 0;
      }
    }
    await sharp(face.data, { raw: { width: face.info.width, height: face.info.height, channels: face.info.channels } })
      .png()
      .toFile(tmpFacePath);
    // 行军验证：这张脸若在派出前的条带里就能匹配到，说明顶部不是新图标
    const inBefore = await matchTemplateInStrip(beforeStripPath, tmpFacePath, NEW_ICON_CONF_MAX);
    if (inBefore.found) {
      ctx.log(`  [留档] 未检测到新队列图标（槽位1与派出前匹配 conf=${inBefore.confidence.toFixed(3)}），跳过头像留档`);
      return false;
    }
    await fsp.rm(destPath, { force: true }); // Windows 上 rename 目标存在会报错
    await fsp.rename(tmpFacePath, destPath);
    ctx.log(`  [留档] ${label} 头像已保存 (槽位1)`);
    return true;
  } finally {
    await fsp.unlink(afterPath).catch(() => {});
    await fsp.unlink(tmpFacePath).catch(() => {});
  }
}

/**
 * 派出成功后留档队伍头像：存到 ~/.slg-automation/avatars/{accountId}_team{team}.png。
 */
export async function captureTeamAvatar(
  ctx: PluginContext,
  accountId: string | number,
  team: number,
  beforeStripPath: string,
): Promise<boolean> {
  return captureAvatarTo(ctx, avatarPathFor(accountId, team), `队伍${team}`, beforeStripPath);
}

/** 采集队伍头像路径：与城寨档案独立，{accountId}_gather_team{N}.png */
export function gatherAvatarPathFor(accountId: string | number, team: number): string {
  return path.join(os.homedir(), '.slg-automation', 'avatars', `${accountId}_gather_team${team}.png`);
}

/** 打野队伍头像路径：独立建档 {accountId}_attack_team{N}.png */
export function attackAvatarPathFor(accountId: string | number, team: number): string {
  return path.join(os.homedir(), '.slg-automation', 'avatars', `${accountId}_attack_team${team}.png`);
}

/**
 * 采集派出成功后留档：存到 {accountId}_gather_team{team}.png。
 */
export async function captureGatherTeamAvatar(
  ctx: PluginContext,
  accountId: string | number,
  team: number,
  beforeStripPath: string,
): Promise<boolean> {
  return captureAvatarTo(ctx, gatherAvatarPathFor(accountId, team), `采集队伍${team}`, beforeStripPath);
}

/**
 * 打野首次派遣成功后留档：存到 {accountId}_attack_team{team}.png。
 * 仅从城内出发的首攻会新增队列图标，驻扎续攻无新图标 diff 可用、不留档。
 */
export async function captureAttackTeamAvatar(
  ctx: PluginContext,
  accountId: string | number,
  team: number,
  beforeStripPath: string,
): Promise<boolean> {
  return captureAvatarTo(ctx, attackAvatarPathFor(accountId, team), `打野队伍${team}`, beforeStripPath);
}

/**
 * 清空全部头像档案。头像只在一次「运行」（开始→停止）期间可信——
 * 两次运行之间统领可能被更换，上次运行的档案不能用于本次运行，
 * 因此每次点击开始运行时调用，档案由本轮任务重新建档。
 */
export async function clearAvatarArchives(): Promise<number> {
  const dir = path.join(os.homedir(), '.slg-automation', 'avatars');
  try {
    const files = await fsp.readdir(dir);
    let cleared = 0;
    for (const f of files) {
      if (!f.endsWith('.png')) continue;
      await fsp.unlink(path.join(dir, f)).catch(() => {});
      cleared++;
    }
    return cleared;
  } catch {
    return 0; // 目录不存在等，视为无档案
  }
}
