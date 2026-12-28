import type { Diagnosis, Signal, Topic } from './signals';

const pct = (v: number) => (v * 100).toFixed(1) + '%';
const usd = (v: number) => (v < 0 ? '−' : '') + '$' + Math.abs(v).toFixed(2);
const salesUsd = (v: number) => {
    const abs = Math.abs(v);
    const text = abs < 10 ? abs.toLocaleString('en-US', { maximumFractionDigits: 2 }) : Math.round(abs).toLocaleString('en-US');
    return (v < 0 ? '−' : '') + '$' + text;
};
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
const processTopics = new Set(['流量', '转化', '广告', '排名', '库存', '评分', '退款']);

type ParentSignal = Signal & { scope: 'parent' };

function sum(children: Diagnosis[], pick: (p: Diagnosis) => number) {
    return children.reduce((total, p) => total + pick(p), 0);
}

function add(signals: ParentSignal[], topic: Topic, title: string, level: Signal['level'], evidence: string, next: string, check: string) {
    signals.push({ scope: 'parent', topic, title, level, evidence, next, check });
}

/** 父体先看整体结果，再拆是单品拖累还是多数子体一起下滑，最后才汇总过程问题。 */
export function judgeParent(children: Diagnosis[]) {
    const selling = children.filter(p => p.now.rows);
    const profitReady = selling.length > 0 && selling.every(p => p.hasProfit);
    const priorReady = selling.length > 0 && selling.every(p => p.hasPriorProfit);
    const profit = profitReady ? sum(selling, p => p.now.profit) : null;
    const prevProfit = priorReady ? sum(selling, p => p.prev.profit) : null;
    const delta = profit != null && prevProfit != null ? profit - prevProfit : null;
    const revenue = sum(selling, p => p.now.revenue);
    const prevRevenue = sum(children.filter(p => p.prev.rows), p => p.prev.revenue);
    const units = sum(selling, p => p.now.units);
    const prevUnits = sum(children.filter(p => p.prev.rows), p => p.prev.units);
    const spend = sum(selling, p => p.now.spend);
    const prevSpend = sum(children.filter(p => p.prev.rows), p => p.prev.spend);
    const trafficReady = selling.length > 0 && selling.every(p => !p.now.incomplete && p.now.samples);
    const priorTraffic = children.some(p => p.prev.rows) && children.filter(p => p.prev.rows).every(p => !p.prev.incomplete && p.prev.samples);
    const sessions = trafficReady ? sum(selling, p => p.now.sessions) : null;
    const prevSessions = priorTraffic ? sum(children.filter(p => p.prev.rows), p => p.prev.sessions) : null;
    const orders = trafficReady && selling.every(p => !p.now.noOrders) ? sum(selling, p => p.now.orders) : null;
    const prevOrders = priorTraffic && children.filter(p => p.prev.rows).every(p => !p.prev.noOrders)
        ? sum(children.filter(p => p.prev.rows), p => p.prev.orders) : null;
    const cvr = sessions && orders != null ? ratio(orders, sessions) : null;
    const prevCvr = prevSessions && prevOrders != null ? ratio(prevOrders, prevSessions) : null;
    const acos = spend > 0 ? ratio(spend, sum(selling, p => p.now.adSales)) : null;
    const drops = selling.filter(p => p.delta != null && p.delta < 0).sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0));
    const dropAmount = drops.reduce((total, p) => total + (p.delta ?? 0), 0);
    const lead = drops[0];
    const concentration = lead && dropAmount < 0 ? (lead.delta ?? 0) / dropAmount : 0;
    const decliningShare = selling.length ? drops.length / selling.length : 0;
    const processKids = children.filter(p => p.signals.some(s => s.level <= 2 && processTopics.has(s.topic)));
    const tight = selling.filter(p => p.cover != null && p.cover < 14 && p.now.units >= 5)
        .sort((a, b) => b.now.revenue - a.now.revenue);
    const signals: ParentSignal[] = [];

    if (profit != null && profit <= -20)
        add(signals, '毛利', '父体亏损', profit <= -100 ? 1 : 2,
            '父体本期毛利 ' + salesUsd(profit) + ' · ' + selling.length + ' 个子体合计',
            '先看亏损最大的子体，再拆销量和单件成本', '下期父体毛利转正');
    if (delta != null && delta <= -50)
        add(signals, '毛利', '父体毛利下降', delta <= -200 ? 1 : 2,
            '父体毛利 ' + salesUsd(prevProfit!) + ' → ' + salesUsd(profit!) + ' · 减少 ' + salesUsd(delta),
            '区分是整体下滑，还是少数子体把父体利润拉下去', '下期父体毛利回到上期水平');
    if (lead && concentration >= 0.6 && (lead.delta ?? 0) <= -50)
        add(signals, '毛利', '单子体拖累', concentration >= 0.8 ? 1 : 2,
            lead.row.child_asin + ' 贡献了父体毛利降幅的 ' + pct(concentration) + ' · 该子体减少 ' + salesUsd(lead.delta ?? 0),
            '优先处理这个主拖累子体，不要平均用力', '该子体毛利止跌后，父体降幅明显收窄');
    else if (drops.length >= 2 && decliningShare >= 0.5 && (delta ?? 0) <= -50)
        add(signals, '毛利', '多子体同步下滑', drops.length >= 3 ? 1 : 2,
            drops.length + ' / ' + selling.length + ' 个在售子体毛利下降 · 合计减少 ' + salesUsd(dropAmount),
            '先查价格、广告和流量是否父体层面一起变差', '过半子体毛利止跌');
    if (prevRevenue >= 200 && revenue <= prevRevenue * 0.7)
        add(signals, '销售', '父体销售额下降', 2,
            '父体销售额 ' + salesUsd(prevRevenue) + ' → ' + salesUsd(revenue),
            '拆主销子体的销量、售价和可售天数', '父体销售额回到上期 90% 以上');
    if (prevUnits >= 20 && units <= prevUnits * 0.7)
        add(signals, '销售', '父体销量下降', 2,
            '父体销量 ' + prevUnits + ' → ' + units + ' 件',
            '核对主销变体转化和缺货', '父体销量回到上期 90% 以上');
    if (prevSessions != null && sessions != null && prevSessions >= 100 && sessions <= prevSessions * 0.7)
        add(signals, '流量', '父体访问减少', prevSessions >= 300 && sessions <= prevSessions * 0.5 ? 1 : 2,
            '父体 Sessions ' + prevSessions + ' → ' + sessions,
            '对照广告曝光、排名和主销子体是否断货', '父体访问恢复到上期 90% 以上');
    if (cvr != null && prevCvr != null && prevSessions! >= 60 && sessions! >= 60 && prevOrders! >= 5
        && cvr <= prevCvr * 0.7 && prevCvr - cvr >= 0.02)
        add(signals, '转化', '父体转化下降', prevCvr - cvr >= 0.05 ? 1 : 2,
            '父体订单 CVR ' + pct(prevCvr) + ' → ' + pct(cvr),
            '先查主销子体价格、评论和可售，再看是不是流量变差', '父体 CVR 回到上期 90%');
    if (acos != null && spend >= 30 && acos >= 0.45)
        add(signals, '广告', '父体广告效率偏低', acos >= 0.8 && spend >= 50 ? 1 : 2,
            '父体 ACOS ' + pct(acos) + ' · 花费 ' + usd(spend),
            '按子体拆广告花费，先停低产出投放', '父体 ACOS 降到 45% 以下且毛利不降');
    if (prevSpend >= 20 && spend >= prevSpend * 1.3 && delta != null && delta < 0)
        add(signals, '广告', '父体加投但毛利下降', 2,
            '广告费 ' + usd(prevSpend) + ' → ' + usd(spend) + ' · 毛利减少 ' + salesUsd(delta),
            '核对新增花费落在哪些子体，以及有没有带来订单', '广告花费回落后毛利不再继续下降');
    if (tight[0] && revenue > 0 && tight[0].now.revenue / revenue >= 0.3)
        add(signals, '库存', '主力子体库存紧张', (tight[0].cover ?? 99) < 7 ? 1 : 2,
            tight[0].row.child_asin + ' 可售约 ' + tight[0].cover!.toFixed(1) + ' 天 · 占父体销售 ' + pct(tight[0].now.revenue / revenue),
            '先保这个主力子体的在途和补货，暂缓继续放量', '主力子体可售覆盖回到 14 天以上');
    if (delta != null && delta > 0 && processKids.length)
        add(signals, '毛利', '毛利增长仍有过程异常', 2,
            '父体毛利增加 ' + salesUsd(delta) + ' · 仍有 ' + processKids.length + ' 个子体过程异常',
            '利润在涨也要处理转化、广告或库存隐患', '过程异常子体清零，毛利不回吐');
    if (processKids.length >= 2)
        add(signals, processKids[0].signals.find(s => processTopics.has(s.topic))?.topic || '流量', '多个子体过程异常', 2,
            processKids.length + ' 个子体同时出现流量、广告、库存或体验问题',
            '先处理占销售最高的异常子体，再看是不是父体共性问题', '过程异常子体降到 1 个以内');

    signals.sort((a, b) => a.level - b.level);
    const childHits = children.flatMap(p => p.signals.filter(s => s.level <= 2));
    const priority = signals[0]?.level ?? (childHits[0] ? Math.min(...childHits.map(s => s.level)) : 4);
    return {
        profit, prevProfit, delta, revenue, units, spend, sessions, cvr, acos,
        drops, lead, concentration, decliningShare, processKids, tight, signals, priority,
        headline: signals[0] || null,
    };
}

export type ParentJudge = ReturnType<typeof judgeParent>;
