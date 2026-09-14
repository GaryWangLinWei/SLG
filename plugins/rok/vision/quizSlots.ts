export interface SlotRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 选项整框(含底色),1600×900 坐标系;与 quizOcr.ts 中的文字区不同,这里是判定颜色的整框
export const SLOT_BOXES: Record<'A' | 'B' | 'C' | 'D', SlotRegion> = {
  A: { x: 360, y: 370, w: 530, h: 85 },
  B: { x: 910, y: 370, w: 530, h: 85 },
  C: { x: 360, y: 490, w: 530, h: 85 },
  D: { x: 910, y: 490, w: 530, h: 85 },
};
