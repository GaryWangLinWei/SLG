import {
  classifyStaminaColor,
  classifyStaminaLevel,
  countGreenColumns,
  countGreenPixels,
  isGovernorStaminaAboveHalf,
} from './stamina';

describe('classifyStaminaColor', () => {
  it('绿色通道：G 明显大于 R 和 B', () => {
    expect(classifyStaminaColor(80, 180, 90)).toBe('green');
  });
  it('黄色通道：R/G 都高且接近，B 低', () => {
    expect(classifyStaminaColor(180, 160, 80)).toBe('yellow');
  });
  it('其他返回 unknown', () => {
    expect(classifyStaminaColor(50, 50, 50)).toBe('unknown');
  });
});

describe('classifyStaminaLevel', () => {
  it('实测像素数：满 381 → full', () => {
    expect(classifyStaminaLevel(381)).toBe('full');
  });
  it('实测像素数：一半 215 → usable', () => {
    expect(classifyStaminaLevel(215)).toBe('usable');
  });
  it('实测像素数：快没 104（约 17%）→ usable', () => {
    expect(classifyStaminaLevel(104)).toBe('usable');
  });
  it('实测像素数：接近见底 91（约 13%）→ low', () => {
    expect(classifyStaminaLevel(91)).toBe('low');
  });
  it('阈值边界（low = <15%，约 100 像素）', () => {
    expect(classifyStaminaLevel(330)).toBe('full');
    expect(classifyStaminaLevel(329)).toBe('usable');
    expect(classifyStaminaLevel(100)).toBe('usable');
    expect(classifyStaminaLevel(99)).toBe('low');
    expect(classifyStaminaLevel(0)).toBe('low');
  });
});

describe('isGovernorStaminaAboveHalf', () => {
  it('实测：满条 200/200 → 过半', () => {
    expect(isGovernorStaminaAboveHalf(200 / 200)).toBe(true);
  });
  it('实测：421/1500≈25% → 不过半', () => {
    expect(isGovernorStaminaAboveHalf(49 / 200)).toBe(false);
  });
  it('阈值边界：>50% 过半', () => {
    expect(isGovernorStaminaAboveHalf(0.51)).toBe(true);
    expect(isGovernorStaminaAboveHalf(0.5)).toBe(false);
    expect(isGovernorStaminaAboveHalf(0)).toBe(false);
  });
});

describe('countGreenColumns', () => {
  it('按列统计：白字挖空但列仍有绿像素则该列计入', () => {
    // 4x3 图（宽 4）：列 0/1/3 有 ≥3 个绿像素，列 2 只有 1 个
    const w = 4, h = 3;
    const buf = Buffer.alloc(w * h * 3, 0);
    const set = (x: number, y: number, r: number, g: number, b: number) => {
      const i = (y * w + x) * 3;
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
    };
    for (const y of [0, 1, 2]) {
      set(0, y, 80, 180, 90);
      set(1, y, 80, 180, 90);
      set(3, y, 80, 180, 90);
    }
    set(2, 1, 80, 180, 90); // 列 2 仅 1 个绿像素（被文字覆盖的模拟）
    expect(countGreenColumns(buf, w)).toBe(3);
  });
  it('宽高从 buffer 长度推断', () => {
    expect(countGreenColumns(Buffer.alloc(0), 4)).toBe(0);
  });
});

describe('countGreenPixels', () => {
  it('统计 g 显著大于 r、b 的像素', () => {
    // 2 个像素（RGB）+ 1 个残缺尾字节应忽略
    const buf = Buffer.from([
      80, 180, 90,   // 绿
      200, 200, 60,  // 黄，不计数
      0, 0, 0,       // 黑
      30, 150, 40,   // 绿
      255,           // 残缺尾字节
    ]);
    expect(countGreenPixels(buf)).toBe(2);
  });
  it('空 buffer 返回 0', () => {
    expect(countGreenPixels(Buffer.alloc(0))).toBe(0);
  });
});
