import { decideSilkRoadAction } from './silkRoad';

describe('decideSilkRoadAction', () => {
  it('活动开启 → follow', () => {
    expect(decideSilkRoadAction({ activityOpen: true, distToStart: 100, goingToStart: false })).toBe('follow');
  });

  it('活动未开启、距出发点 <5 → wait', () => {
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: 4.9, goingToStart: false })).toBe('wait');
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: 0, goingToStart: false })).toBe('wait');
  });

  it('活动未开启、距出发点 ≥5、未在前往中 → march', () => {
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: 5, goingToStart: false })).toBe('march');
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: 300, goingToStart: false })).toBe('march');
  });

  it('活动未开启、已在前往中 → wait（不重复出征）', () => {
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: 300, goingToStart: true })).toBe('wait');
  });

  it('OCR 失败（distToStart=null）视为超距离：未在前往中 → march，已在前往中 → wait', () => {
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: null, goingToStart: false })).toBe('march');
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: null, goingToStart: true })).toBe('wait');
  });

  it('出发点未配置 (0,0) 永不 march（避免搜无效坐标）', () => {
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: 300, goingToStart: false, startUnset: true })).toBe('wait');
    expect(decideSilkRoadAction({ activityOpen: false, distToStart: null, goingToStart: false, startUnset: true })).toBe('wait');
  });
});
