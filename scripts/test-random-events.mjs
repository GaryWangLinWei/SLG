// 一键串跑 8 个随机事件（用于正式接线进采集前，人工逐个验证每个事件能否走通）。
//
// 前置：
//   1. 后端已重启（plugins/rok/index.ts 新增的 random-event-* action 需要重新加载）
//   2. 模拟器里游戏登录好，停在城外地图（事件依赖底部栏 / 左上执政官 / 任务 / 活动入口）
//   3. 设置要测试的账号：node scripts/test-random-events.mjs <accountId>
//      （或环境变量 ACCOUNT_ID）
//
// 用法：
//   node scripts/test-random-events.mjs 1234
//   node scripts/test-random-events.mjs 1234 view-items          # 只跑指定的一个
//   ACCOUNT_ID=1234 node scripts/test-random-events.mjs
//
// 默认连 http://localhost:3000，可用 BASE_URL 覆盖。

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const PLUGIN_ID = 'com.rok.automation';

// 与 randomEvents.ts 的 RANDOM_EVENTS 键一致，按下发顺序
const EVENTS = [
  'view_items',
  'view_commander',
  'view_mail',
  'view_governor',
  'view_ranking',
  'view_kill_points',
  'view_quests',
  'view_events',
];

const accountId = process.argv[2] || process.env.ACCOUNT_ID;
if (!accountId) {
  console.error('❌ 缺少 accountId：node scripts/test-random-events.mjs <accountId> [event]');
  process.exit(1);
}

const only = process.argv[3]; // 可选：只跑某个事件

async function main() {
  const targets = only ? EVENTS.filter((e) => only === e) : EVENTS;
  if (only && targets.length === 0) {
    console.error(`❌ 未知事件名: ${only}，可选项: ${EVENTS.join(', ')}`);
    process.exit(1);
  }

  console.log(`base=${BASE_URL} account=${accountId} 待跑 ${targets.length} 个事件`);
  let passed = 0;
  let failed = 0;

  for (const name of targets) {
    const actionId = `random-event-${name}`;
    console.log(`\n=== ${actionId} ===`);
    try {
      const created = await postJson('/api/tasks', {
        accountId, pluginId: PLUGIN_ID, actionId, config: {},
      });
      const taskId = created?.task?.id;
      if (!taskId) {
        console.error('❌ 创建任务失败:', JSON.stringify(created));
        failed++;
        continue;
      }

      const ran = await postJson(`/api/tasks/${taskId}/run`, {});
      const task = ran?.task;
      const status = task?.status ?? 'unknown';
      const ok = status === 'completed';
      console.log(`  结果: ${ok ? '✅ 走通' : `❌ ${status}`}${task?.error ? ` (${task.error})` : ''}`);
      if (ok) passed++;
      else failed++;
    } catch (e) {
      console.error(`❌ 请求异常: ${e?.message ?? e}`);
      failed++;
    }
  }

  console.log(`\n===== 完成: 走通 ${passed} / ${targets.length}${failed ? `，失败 ${failed}` : ''} =====`);
  process.exit(failed ? 1 : 0);
}

async function postJson(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

main().catch((e) => {
  console.error('异常:', e);
  process.exit(1);
});