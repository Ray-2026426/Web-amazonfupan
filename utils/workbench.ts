import type { ActionItem, DataRow, TargetRow, ProcessDay } from '../types';

export type Breakdown = 'manager' | 'country' | 'brand' | 'sub_category';
export type TaskDraft = Pick<ActionItem, 'title' | 'owner' | 'issueId' | 'sourceRuleId' | 'scope' | 'evidence' | 'acceptance' | 'dueDate' | 'productKey' | 'signalTitle'>;
const groupName = (v: string) => !v || v === 'Unknown' ? '未分配' : v;
const bucket = () => ({ profit:0, revenue:0, spend:0, orders:0, units:0, sessions:0, views:0,
    channels:{sp:[0,0],sb:[0,0],sd:[0,0],sbv:[0,0]},
    clicks:0, impressions:0, adSales:0, adOrders:0, refunds:0, noAds:false,
    incomplete:false, noOrders:false, noViews:false, samples:0, rows:0 });
type Totals = ReturnType<typeof bucket>;
function add(t: Totals, r: DataRow) {
    t.rows++;
    t.profit += r.gross_profit;
    t.revenue += r.sales_amount;
    t.spend += r.ad_spend;
    t.units += r.sales_quantity;
    t.refunds += Math.abs(r.refund_cost||0);
    for(const k of ['sp','sb','sd','sbv'] as const){
        t.channels[k][0]+=r[`${k}_spend`]||0;
        t.channels[k][1]+=r[`${k}_sales`]||0;
    }
    t.adSales += r.ad_sales||0;
    t.adOrders += r.ad_orders||0;
    t.impressions += r.impressions||0;
    t.clicks += r.clicks||0;
    if (r.sessions_status === 'cost_only') return;
    t.noAds ||= !!r.ads_missing || [r.ad_orders,r.ad_sales,r.impressions,r.clicks,r.ad_spend].some(v=>!Number.isFinite(v));
    t.samples++;
    t.orders += r.order_quantity ?? 0;
    t.noOrders ||= r.order_quantity == null;
    t.incomplete ||= r.sessions_status === 'missing' || r.sessions_status === 'pending' ||
        r.sessions == null || (!r.sessions && (r.sales_quantity > 0 || (r.order_quantity ?? 0) > 0 || !r.sessions_status));
    t.sessions += r.sessions || 0;
    t.noViews ||= r.page_views == null;
    t.views += r.page_views || 0;
}
export const trafficReady = (t:Totals) => !!t.samples && !t.incomplete;
export const orderCvr = (t:Totals) => trafficReady(t) && !t.noOrders && t.sessions > 0 ? t.orders / t.sessions : null;
export function management(rows: DataRow[], previous: DataRow[], targets: TargetRow[], by: Breakdown,
    allocate: (group: TargetRow[]) => { gross_profit:number; sales_amount:number } | null) {
    const groups = new Map<string, { name:string; now:Totals; prev:Totals; plan:TargetRow[] }>();
    function get(v:string) {
        const name=groupName(v);
        if (!groups.has(name)) groups.set(name, { name, now:bucket(), prev:bucket(), plan:[] });
        return groups.get(name)!;
    }
    for(const r of rows) add(get(r[by]).now,r);
    for(const r of previous) add(get(r[by]).prev,r);
    for(const r of targets) get(r[by]).plan.push(r);
    return [...groups.values()].map(({name,now,prev,plan})=>{
        const expected = plan.length ? allocate(plan) : null;
        const gap = expected?.gross_profit > 0 && now.rows ? now.profit - expected.gross_profit : null;
        return {name,now,prev,expected,gap,delta:now.rows && prev.rows ? now.profit-prev.profit : null};
    }).filter(g=>g.now.rows || g.expected?.gross_profit || g.expected?.sales_amount)
      .sort((a,b)=>(a.gap ?? Infinity)-(b.gap ?? Infinity) || a.now.profit-b.now.profit);
}

export function productList(rows:DataRow[], previous:DataRow[]) {
    const entities = new Map<string, { key:string; row:DataRow; now:Totals; prev:Totals; rank?:DataRow; days:ProcessDay[]; prior?:DataRow; conflict:boolean }>();
    function visit(r:DataRow, current:boolean) {
        const key=JSON.stringify([r.country,r.shop_name,r.child_asin || r.id]);
        let e=entities.get(key);
        if(!e) {
            if(!current) return;
            e={key,row:r,now:bucket(),prev:bucket(),days:[],conflict:false};
            entities.set(key,e);
        }
        add(current ? e.now : e.prev,r);
        if(!current){
            if(r.sessions_status!=='cost_only' && (!e.prior || r.date >= e.prior.date)) e.prior=r;
            return;
        }
        e.conflict ||= !!r.traffic_conflict;
        if(r.sessions_status!=='cost_only' && (e.row.sessions_status==='cost_only'||r.date >= e.row.date)) e.row=r;
        if(r.processDays) e.days.push(...r.processDays);
        else if(r.granularity==='day' && r.sessions_status!=='cost_only') e.days.push(r);
        if((r.bsr_rank || r.sub_rank) && (!e.rank || (r.rank_date || '') >= (e.rank.rank_date || '')))
            e.rank=r;
    }
    rows.forEach(r=>visit(r,true));
    previous.forEach(r=>visit(r,false));
    return [...entities.values()].map(e=>{
        const {row, now, prev}=e;
        const delta=prev.rows ? now.profit-prev.profit : null;
        const search=[row.child_asin,row.parent_asin,row.product_name,row.shop_name,row.manager,row.country,row.brand,row.sub_category].join(' ').toLowerCase();
        return {...e,delta,search};
    });
}

export function phase(a:ActionItem,today:string){
    if(a.status==='ignored') return '搁置';
    if(a.status==='done') return a.reviewedAt && a.resultType ? '已复盘' : '待复盘';
    if(a.dueDate && a.dueDate<today) return '已逾期';
    return a.status==='doing' ? '进行中' : '待开始';
}
export function addTask(actions:ActionItem[],draft:TaskDraft, now=Date.now()) {
    if(actions.some(a=>a.issueId===draft.issueId && a.status!=='ignored' && phase(a,'')!=='已复盘')) return actions;
    return [{...draft,id:draft.issueId+'-'+now,createdAt:now,status:'open' as const},...actions];
}
