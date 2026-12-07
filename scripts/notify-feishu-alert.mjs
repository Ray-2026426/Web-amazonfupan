#!/usr/bin/env node
/**
 * 把运维告警推到飞书群（同步失败、漏跑等）。
 *
 * 用法：
 *   node scripts/notify-feishu-alert.mjs --title "领星同步失败" --body "详情..."
 *
 * 环境变量：
 *   FEISHU_WEBHOOK  —— 飞书自定义机器人 Webhook；未配置时跳过（退出码 0）
 *
 * 设计原则：没配 Webhook 不拖垮主流程；配了才真正“问题找人”。
 */
const argv = process.argv;
const arg = (name, fallback = '') => {
    const i = argv.indexOf(`--${name}`);
    return i !== -1 && argv[i + 1] ? String(argv[i + 1]) : fallback;
};

const WEBHOOK = (process.env.FEISHU_WEBHOOK || '').trim();
const title = arg('title', '业绩看板告警').slice(0, 80);
const body = arg('body', '请打开 GitHub Actions 查看详情。').slice(0, 3500);
const level = arg('level', 'red'); // red | orange | yellow | green | blue | purple

if (!WEBHOOK) {
    console.log('未配置 FEISHU_WEBHOOK，跳过告警推送');
    process.exit(0);
}

const template = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'].includes(level) ? level : 'red';
const card = {
    msg_type: 'interactive',
    card: {
        config: { wide_screen_mode: true },
        header: {
            template,
            title: { tag: 'plain_text', content: title },
        },
        elements: [
            { tag: 'div', text: { tag: 'lark_md', content: body } },
            { tag: 'hr' },
            {
                tag: 'note',
                elements: [{ tag: 'plain_text', content: '来源：业绩看板 GitHub Actions 自动告警' }],
            },
        ],
    },
};

const response = await fetch(WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(card),
});
const text = await response.text();
if (!response.ok || /"code":\s*[1-9]/.test(text)) {
    console.error(`飞书告警失败 HTTP ${response.status}: ${text.slice(0, 200)}`);
    process.exit(1);
}
console.log(`已推送飞书告警：${title}`);
