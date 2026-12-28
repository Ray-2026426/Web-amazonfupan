import type { AggregatedData, DataRow } from '../types';

/**
 * 经营异常雷达：按固定判断链输出「现象 → 根因候选 → 动作」。
 *
 *   核心指标：毛利额
 *     → 达成率 / 同比 / 环比 是否异常
 *     → 异常则拆三维：销量(Volume) · 成交均价(ASP) · 毛利率(Margin)
 *     → 每一维再用「曝光×CTR×CVR×ASP」和「各项成本占比」继续下钻到最底层
 *
 * 输出只给结论 + 证据 + 动作，不给一堆指标。数据不足以下结论的分支会标 needsCheck。
 */

export type Severity = 'critical' | 'warning' | 'info';
export type Dimension = 'volume' | 'asp' | 'margin';

export type Finding = {
    id: string;
    dimension: Dimension;
    severity: Severity;
    /** 现象标题，带数字 */
    title: string;
    /** 判断树上的路径 */
    path: string[];
    /** 支撑证据 */
    evidence: { label: string; value: string }[];
    /** 【动作】 */
    action: string;
    /** 数据能否直接证实；low 表示需要外部核查 */
    confidence: 'high' | 'medium' | 'low';
    /** 需要人工核对的点 */
    checks?: string[];
    /** 可下钻的嫌疑父体 ASIN（按影响绝对值排序），点一下直接聚焦 */
    drillAsins?: { child: boolean; asin: string; name: string; value: number; delta: number }[];
};

export type RadarReport = {
    core: {
        metric: 'gross_profit';
        value: number;
        attainment: number | null;
        yoy: number | null;
        mom: number | null;
        anomalous: boolean;
        verdict: string;
    };
    /** 三维的量化拆解，用于界面上的小字 */
    mix: {
        basis: string;
        salesDelta: number|null;
        volumeEffect: number|null;
        aspEffect: number|null;
        marginEffect: number|null;
    };
    findings: Finding[];
    normalNotes: string[];
};

const safe = (value: number | null | undefined) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const signedPct = (value: number) => `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`;
const money = (value: number) => (Math.abs(value) >= 10000 ? `${(value / 10000).toFixed(1)} 万`
    : Math.abs(value) < 10 ? value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : value.toFixed(0));

type Side = { label: string; data: AggregatedData | null };

/** 相对变化：基准缺失或为 0 时返回 null（避免出现 +∞ 或假结论） */
const change = (current: number, base: number): number | null => {
    if (!Number.isFinite(base) || base === 0) return null;
    return (current - base) / Math.abs(base);
};

/** 比率差（百分点） */
const ratio = (part: number, total: number) => (total > 0 ? part / total : 0);

/** 诊断的最小颗粒度是「父体」：没有父 ASIN 时退回子 ASIN，避免漏项 */
const known=(s?:string)=>!!s?.trim()&&!['Unknown','—','-','未知','未分配','__UNASSIGNED__'].includes(s.trim());
const parentOf = (r:DataRow) => known(r.parent_asin)?r.parent_asin:known(r.child_asin)?r.child_asin:'';
const groupKey=(r:DataRow)=>JSON.stringify([!known(r.parent_asin),parentOf(r)]);

/** 按父体汇总销售额，用于判断销售结构（低价款占比）是否变化 */
function revenueByAsin(rows: DataRow[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const row of rows) {
        const key = groupKey(row);
        map.set(key, (map.get(key) || 0) + safe(row.sales_amount));
    }
    return map;
}

/** 变化最大的父体（按绝对值排序），用于「结论 → 元凶」下钻 */
function asinMovers(currentRows: DataRow[], lastRows: DataRow[], metric: 'sales_amount' | 'gross_profit', limit = 4) {
    const now = new Map<string, { name: string; value: number }>();
    const past = new Map<string, { name: string; value: number }>();
    const collect = (target: Map<string, { name: string; value: number }>, rows: DataRow[]) => {
        for (const row of rows) {
            if(!parentOf(row))continue;
            const key = groupKey(row);
            const entry = target.get(key) || { name: row.product_name || parentOf(row), value: 0 };
            entry.value += safe(row[metric]);
            target.set(key, entry);
        }
    };
    collect(now, currentRows);
    collect(past, lastRows);
    const out: { child:boolean; asin: string; name: string; value: number; delta: number }[] = [];
    for (const key of new Set([...now.keys(), ...past.keys()])) {
        if(!now.has(key)||!past.has(key))continue;
        const [child,asin]=JSON.parse(key);
        const currentValue = now.get(key).value;
        const pastValue = past.get(key)?.value || 0;
        const delta = currentValue - pastValue;
        if (Math.abs(delta) < 1) continue;
        out.push({
            child,asin,
            name: now.get(key)?.name || past.get(key)?.name || '',
            value: currentValue,
            delta,
        });
    }
    return out.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, limit);
}

export function buildRadarReport(input: {
    current: AggregatedData;
    last: AggregatedData | null;
    year: AggregatedData | null;
    target: { gross_profit: number; sales_amount: number } | null;
    currentRows?: DataRow[];
    lastRows?: DataRow[];
    yearRows?: DataRow[];
    dayCount?:number;
}): RadarReport {
    const {current,last,year,target,currentRows=[]}=input;
    const lastRows=(last?input.lastRows:input.yearRows)??[];
    const basis=last?'上期':year?'去年同期':'';

    const gp = safe(current.gross_profit);
    const sales = safe(current.sales_amount);
    const units = safe(current.sales_quantity);
    const margin = ratio(gp, sales);
    const asp = units > 0 ? sales / units : 0;

    const attainment = target && safe(target.gross_profit) > 0 ? gp / safe(target.gross_profit) : null;
    const yoy = year ? change(gp, safe(year.gross_profit)) : null;
    const mom = last ? change(gp, safe(last.gross_profit)) : null;

    const triggerAttainment = attainment !== null && attainment < 0.9;
    const triggerYoy = yoy !== null && yoy < -0.1;
    const triggerMom = mom !== null && mom < -0.1;
    const anomalous = triggerAttainment || triggerYoy || triggerMom;

    const findings: Finding[] = [];
    const normalNotes: string[] = [];

    // 毛利额 = 销售额 × 毛利率；销售额 = 销量 × ASP
    const base = last || year;
    const baseSales = base ? safe(base.sales_amount) : 0;
    const baseMargin = base ? ratio(safe(base.gross_profit), baseSales) : 0;
    const salesDelta = base ? sales - baseSales : null;
    const baseUnits=safe(base?.sales_quantity);
    const baseAsp = baseUnits>0 ? baseSales/baseUnits : 0;
    const valid=base&&sales>0&&baseSales>0&&units>0&&baseUnits>0;
    // Aggregate bridge. Price includes changes in mix. This is separate from per-variant drivers.
    const volumeEffect=valid?(units-baseUnits)*baseAsp*baseMargin:null;
    const aspEffect=valid?units*(asp-baseAsp)*baseMargin:null;
    const marginEffect=valid?sales*(margin-baseMargin):null;

    const pushVolume = () => {
        if (!base) return;
        const baseUnits = safe(base.sales_quantity);
        const unitChange = change(units, baseUnits);
        const active=(rows:DataRow[])=>rows.filter(r=>r.sessions_status!=='cost_only');
        const now=active(currentRows), before=active(lastRows);
        const validVisits=(rows:DataRow[])=>rows.every(r=>!r.traffic_conflict &&
            r.sessions_status!=='pending'&&r.sessions_status!=='missing'&&Number.isFinite(r.sessions)&&
            (r.sessions>0 || r.sessions===0&&!r.order_quantity&&!r.sales_quantity));
        const visits=validVisits(now)&&validVisits(before)&&current.sessions>=60&&base.sessions>=60;
        const orders=(rows:DataRow[])=>rows.length&&rows.every(r=>Number.isFinite(r.order_quantity)&&r.order_quantity>=0)
            ?rows.reduce((sum,r)=>sum+r.order_quantity,0):null;
        const currentOrders=orders(now),priorOrders=orders(before);
        const sessionsChange=visits?change(current.sessions,base.sessions):null;
        const compareCvr=visits&&currentOrders!==null&&priorOrders>=5;
        const cvr=compareCvr?currentOrders/current.sessions:null;
        const baseCvr=compareCvr?priorOrders/base.sessions:null;
        const cvrChange=compareCvr?change(cvr,baseCvr):null;
        const ads=[...now,...before].every(r=>!r.ads_missing&&r.clicks>=0&&r.impressions>=0);
        const impressionsChange=ads?change(current.impressions,base.impressions):null;
        const ctrChange=ads&&current.impressions>0&&base.impressions>0?
            change(current.clicks/current.impressions,base.clicks/base.impressions):null;
        const spendChange=change(current.ad_spend,base.ad_spend);
        const rating=current.average_rating>0&&current.average_rating<=5?current.average_rating.toFixed(2):'—';

        if (unitChange !== null && unitChange < -0.08) {
            // 先判断是流量少了还是转化差了
            const trafficDriven = sessionsChange !== null && sessionsChange < -0.05 && (cvrChange === null || cvrChange > -0.05);
            if (trafficDriven) {
                findings.push({
                    id: 'volume-traffic',
                    dimension: 'volume',
                    severity: 'critical',
                    title: `销量 ${signedPct(unitChange)}，同期访问量下降（Sessions ${signedPct(sessionsChange!)}）`,
                    path: ['销量', '访问量下降'],
                    evidence: [
                        { label: 'Sessions', value: `${safe(current.sessions).toFixed(0)}（${signedPct(sessionsChange!)}）` },
                        { label: '订单 CVR', value: compareCvr?pct(cvr)+'（'+signedPct(cvrChange)+'）':'订单或样本不足' },
                    ],
                    action: '核对搜索排名和收录变化，区分自然与广告流量，再检查广告预算、曝光和点击。',
                    confidence: 'medium',
                    checks: ['核心关键词自然排名是否掉页', '广告后台是否出现预算受限/竞价不足', '搜索词报告是否有明显偏移'],
                });
            } else if (cvrChange !== null && cvrChange < -0.05) {
                findings.push({
                    id: 'volume-cvr',
                    dimension: 'volume',
                    severity: 'critical',
                    title: `订单 CVR ${signedPct(cvrChange)}，同期销量 ${signedPct(unitChange)}`,
                    path: ['销量', '转化率下降'],
                    evidence: [
                        { label: '订单 CVR', value: pct(baseCvr)+' → '+pct(cvr) },
                        { label: '订单量', value: priorOrders+' → '+currentOrders },
                        { label: '退款成本占比', value: sales>0?pct(ratio(safe(current.refund_cost), sales)):'—' },
                        { label: '评分', value: rating },
                    ],
                    action: '核查访问和订单是否回补，再查主销变体可售、配送、优惠和评价变化。',
                    confidence: 'medium',
                    checks: ['退款原因分布（缺陷/破损/描述不符）', '是否被贴高退货率标签', '近期是否改过主图/价格'],
                });
            } else if (impressionsChange !== null && impressionsChange < -0.08) {
                findings.push({
                    id: 'volume-impressions',
                    dimension: 'volume',
                    severity: 'warning',
                    title: `广告曝光 ${signedPct(impressionsChange)}，销量 ${signedPct(unitChange)}`,
                    path: ['销量', '展示量下降', '广告流量减少'],
                    evidence: [
                        { label: '广告曝光', value: `${safe(current.impressions).toFixed(0)}（${signedPct(impressionsChange)}）` },
                        { label: '广告花费', value: `${money(safe(current.ad_spend))}（${spendChange==null?'—':signedPct(spendChange)}）` },
                        { label: 'CPC', value: current.clicks>0?(current.ad_spend/current.clicks).toFixed(2):'—' },
                    ],
                    action: '按活动核对预算、竞价、匹配方式和流量规模，确认曝光变化集中在哪一组。',
                    confidence: 'high',
                });
            }
        }

        if (ctrChange !== null && ctrChange < -0.1) {
            findings.push({
                id: 'volume-ctr',
                dimension: 'volume',
                severity: 'warning',
                title: `广告点击率 ${signedPct(ctrChange)}，核对曝光和点击量`,
                path: ['销量', '点击率下降'],
                evidence: [
                    { label: 'CTR', value: `${pct(ratio(safe(current.clicks), safe(current.impressions)))}（${signedPct(ctrChange)}）` },
                    { label: '评分', value: rating },
                ],
                action: '对照主图、标题和价格变更日期，检查广告位与搜索词构成是否变化。',
                confidence: 'medium',
                checks: ['主图/标题是否近期改动', '竞品主图与价格', '首页差评与评分变化'],
            });
        }

        // 库存与购物车
        const stockNow = safe(current.fba_sellable_qty);
        const stockBase = safe(base.fba_sellable_qty);
        const stockComparable=Number.isFinite(current.fba_sellable_qty)&&stockNow>=0&&
            [...now,...before].every(r=>!r.stock_missing&&!r.stockPools?.length&&Number.isFinite(r.fba_sellable_qty));
        if (stockComparable && stockBase > 0 && stockNow / stockBase < 0.6) {
            findings.push({
                id: 'volume-stock',
                dimension: 'volume',
                severity: 'critical',
                title: `可售库存为${basis}的 ${pct(stockNow / stockBase)}`,
                path: ['库存', '可售快照变化'],
                evidence: [
                    { label: '可售库存', value: `${stockNow.toFixed(0)}（${basis} ${stockBase.toFixed(0)}）` },
                    { label: '日均销量', value: input.dayCount>0?(units/input.dayCount).toFixed(1):'覆盖不足' },
                ],
                action: '核对库存快照日期、在途和到仓日。期末库存不能证明此前发生断货。',
                confidence: 'high',
            });
        }
    };

    // ---------- 维度二：成交均价 ----------
    const pushAsp = () => {
        if (!base || baseAsp <= 0 || asp <= 0) return;
        const aspChange = change(asp, baseAsp);
        if (aspChange === null || aspChange > -0.02) return;

        // 销售结构：低价款占比是否上升
        let mixNote: string | null = null;
        if (currentRows.length && lastRows.length) {
            const now = revenueByAsin(currentRows);
            const past = revenueByAsin(lastRows);
            const keys = new Set([...now.keys(), ...past.keys()]);
            let shift = 0;
            for (const key of keys) {
                const nowShare = ratio(now.get(key) || 0, sales || 1);
                const pastShare = ratio(past.get(key) || 0, baseSales || 1);
                shift += Math.abs(nowShare - pastShare);
            }
            mixNote = `销售结构变动幅度 ${pct(shift / 2)}`;
        }

        findings.push({
            id: 'asp-drop',
            dimension: 'asp',
            severity: 'warning',
            title: `成交均价 ${signedPct(aspChange)}（${baseAsp.toFixed(1)} → ${asp.toFixed(1)}）`,
            path: ['成交均价', '折扣与促销 / 销售结构 / 价格战'],
            evidence: [
                { label: 'ASP', value: `${asp.toFixed(2)}（${signedPct(aspChange)}）` },
                { label: '销量变化', value: signedPct(change(units, safe(base.sales_quantity)) || 0) },
                ...(mixNote ? [{ label: '结构', value: mixNote }] : []),
            ],
            action: '核对促销叠加和低价变体销量占比，再复核实际成交价。',
            confidence: 'medium',
            checks: ['Coupon/Deal 是否叠加', '各变体销量占比变化', '竞品价格走势'],
        });
    };

    // ---------- 维度三：毛利率 ----------
    const pushMargin = () => {
        if (!base || baseSales <= 0 || sales <= 0) return;
        const marginChange = margin - baseMargin;
        if (marginChange > -0.01) return;

        const items: { key: string; label: string; path: string[]; action: string; checks?: string[] }[] = [
            { key: 'procurement_cost', label: '采购成本', path: ['毛利率', '基础成本', '采购成本占比'], action: '供应链谈判或寻找备用供应商；确认是否因成交均价下降被动拉高占比' },
            { key: 'first_mile_cost', label: '头程物流', path: ['毛利率', '基础成本', '头程物流占比'], action: '核运费单价与发货渠道（空运/海运）；检查外箱是否超材/泡重', checks: ['运费单价是否上涨', '外箱尺寸重量是否变化'] },
            { key: 'platform_commission', label: '平台佣金', path: ['毛利率', '基础成本', '平台佣金占比'], action: '检查类目节点是否被错放，申请修正类目' },
            { key: 'refund_cost', label: '退款成本', path: ['毛利率', '基础成本', '退款成本占比'], action: '做退款原因深度分析（缺陷/破损/描述不符），必要时更新变体或改包装', checks: ['退款原因分布', '是否同比/环比突发偏离'] },
            { key: 'fba_fee', label: 'FBA 配送费', path: ['毛利率', '基础成本', 'FBA 配送费占比'], action: '若包装/尺寸变更导致 Fee Tier 升级，立即申请重测（Remeasure）', checks: ['FBA 费率是否升级', '尺寸重量是否被重新测量'] },
            { key: 'storage_fee', label: '仓储费', path: ['毛利率', '基础成本', '仓储费占比'], action: '严控冗余库存，清理长期库龄，提高库容利用率' },
            { key: 'ad_spend', label: '广告（TACOS）', path: ['毛利率', '营销成本', 'TACOS 上升'], action: '拆 ACOS：CPC 飙升→避锋芒打长尾；广告 CVR 跌→查搜索词做否定；自然位下滑→减少核心词内耗', checks: ['CPC 是否飙升', '广告 CVR 与搜索词报告'] },
        ];

        const scored = items.map(item => {
            const nowRatio = ratio(safe((current as any)[item.key]), sales);
            const baseRatio = ratio(safe((base as any)[item.key]), baseSales);
            return { ...item, nowRatio, baseRatio, delta: nowRatio - baseRatio };
        }).filter(item => item.delta > 0.005).sort((a, b) => b.delta - a.delta).slice(0, 3);

        for (const item of scored) {
            findings.push({
                id: `margin-${item.key}`,
                dimension: 'margin',
                severity: item.delta > 0.03 ? 'critical' : 'warning',
                title: `${item.label}占比上升 ${(item.delta * 100).toFixed(1)}pp（毛利率 ${(marginChange * 100).toFixed(1)}pp）`,
                path: item.path,
                evidence: [
                    { label: `${item.label}占销售额`, value: `${pct(item.nowRatio)}（${basis} ${pct(item.baseRatio)}）` },
                    { label: '毛利率', value: `${pct(margin)}（${(marginChange * 100).toFixed(1)}pp）` },
                ],
                action: item.action,
                confidence: 'high',
                checks: item.checks,
            });
        }
    };

    pushVolume();
    pushAsp();
    pushMargin();

    // 给每条结论挂上「嫌疑 ASIN」，界面点一下就能聚焦下钻
    if (currentRows.length && lastRows.length) {
        const salesMovers = asinMovers(currentRows, lastRows, 'sales_amount');
        const gpMovers = asinMovers(currentRows, lastRows, 'gross_profit');
        for (const finding of findings) {
            finding.drillAsins = finding.dimension === 'margin' ? gpMovers : salesMovers;
        }
    }

    const order: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
    findings.sort((a, b) => order[a.severity] - order[b.severity]);

    if (!anomalous) {
        normalNotes.push(attainment===null && yoy===null && mom===null ?
            '缺少可比基期与序时目标，暂不判断毛利达成。' : '已有可比指标未触发毛利预警，缺失项不参与判断。');
        normalNotes.push('可在商品分析中核对广告、评分、排名和库存变化。');
    }

    const verdict = anomalous
        ? `毛利额 ${money(gp)}，${[
            attainment !== null ? `达成 ${pct(attainment)}` : '',
            yoy !== null ? `同比 ${signedPct(yoy)}` : '',
            mom !== null ? `环比 ${signedPct(mom)}` : '',
        ].filter(Boolean).join(' · ')}，已触发诊断`
        : `毛利额 ${money(gp)}，未触发毛利对比预警`;

    return {
        core: { metric: 'gross_profit', value: gp, attainment, yoy, mom, anomalous, verdict },
        mix: { basis, salesDelta, volumeEffect, aspEffect, marginEffect },
        findings: findings.slice(0, 8),
        normalNotes,
    };
}
