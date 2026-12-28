import React, { useEffect, useMemo, useState } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import type { DataRow, FilterState } from '../types';
import { formatSalesProfitUsd, resolveProductImage, type ProductImageLookup } from '../utils';
import { ProductImageThumb } from './ProductImageThumb';
import { cashExact } from './DeskCharts';
import {
    ASIN360_COLUMNS_KEY, ASIN360_FIELDS, ASIN360_LAST_KEY, DEFAULT_ASIN360_FIELDS,
    asin360Parents, asin360Value, buildAsin360Days, filterAsin360Parents, isAsin360Daily,
    pickAsin360Hit, readAsin360Columns, selectAsin360Rows, type Asin360Field, type Asin360FieldId, type Asin360Parent,
} from '../utils/asin360';
import './asin360.css';

const groups = [...new Set(ASIN360_FIELDS.map(field => field.group))];
const fieldOf = (id: Asin360FieldId) => ASIN360_FIELDS.find(field => field.id === id)!;

function show(field: Asin360Field, value: number | null) {
    if (value == null || !Number.isFinite(value)) return '—';
    if (field.kind === 'int') return Math.round(value).toLocaleString('zh-CN');
    if (field.kind === 'sales') return formatSalesProfitUsd(value);
    if (field.kind === 'money' || field.kind === 'price') return cashExact(value);
    if (field.kind === 'pct') return (value * 100).toFixed(2) + '%';
    return value.toFixed(1);
}

function loadColumns() {
    try { return readAsin360Columns(localStorage.getItem(ASIN360_COLUMNS_KEY)); }
    catch { return [...DEFAULT_ASIN360_FIELDS]; }
}

function saveColumns(columns: Asin360FieldId[]) {
    try { localStorage.setItem(ASIN360_COLUMNS_KEY, JSON.stringify(columns)); } catch { /* 无本地存储 */ }
}

function loadLast() {
    try { return JSON.parse(localStorage.getItem(ASIN360_LAST_KEY) || 'null') as { id?: string; child?: string } | null; }
    catch { return null; }
}

function saveLast(id: string, child: string) {
    try { localStorage.setItem(ASIN360_LAST_KEY, JSON.stringify({ id, child })); } catch { /* 无本地存储 */ }
}

export default function Asin360Board({ rows, grain, start, end, imageLookup, filters }: {
    rows: DataRow[]; grain?: string; start: string; end: string;
    imageLookup?: ProductImageLookup; filters: FilterState;
}) {
    const daily = isAsin360Daily(rows, grain);
    const parents = useMemo(() => daily ? asin360Parents(rows) : [], [daily, rows]);
    const [query, setQuery] = useState('');
    const [picked, setPicked] = useState<{ id: string; child: string } | null>(null);
    const [columns, setColumns] = useState<Asin360FieldId[]>(loadColumns);
    const [menu, setMenu] = useState(false);
    const visibleFields = columns.map(fieldOf).filter(Boolean);
    const matches = useMemo(() => filterAsin360Parents(parents, query), [parents, query]);
    const current = parents.find(parent => parent.id === picked?.id) || null;
    const child = current && picked?.child && current.children.some(item => item.asin === picked.child) ? picked.child : '';
    const scoped = useMemo(() => current ? selectAsin360Rows(rows, current, child) : [], [rows, current, child]);
    const table = useMemo(() => buildAsin360Days(scoped), [scoped]);
    const titleAsin = child || current?.parent || '';
    const titleName = child ? current?.children.find(item => item.asin === child)?.name : current?.name;

    useEffect(() => {
        if (!parents.length) return;
        const childFilter = filters.childAsins.length === 1 ? filters.childAsins[0] : '';
        const parentFilter = filters.parentAsins.length === 1 ? filters.parentAsins[0] : '';
        const hit = childFilter ? pickAsin360Hit(parents, childFilter) : parentFilter ? pickAsin360Hit(parents, parentFilter) : null;
        if (hit) {
            setPicked({ id: hit.parent.id, child: hit.child });
            return;
        }
        setPicked(prev => {
            if (prev && parents.some(parent => parent.id === prev.id)) return prev;
            const last = loadLast();
            if (last?.id && parents.some(parent => parent.id === last.id)) return { id: last.id, child: last.child || '' };
            return parents.length === 1 ? { id: parents[0].id, child: '' } : prev;
        });
    }, [parents, filters.childAsins, filters.parentAsins]);

    const choose = (parent: Asin360Parent, nextChild = '') => {
        setPicked({ id: parent.id, child: nextChild });
        setQuery('');
        saveLast(parent.id, nextChild);
    };
    const submit = () => {
        const hit = pickAsin360Hit(parents, query) || (matches.length === 1 ? { parent: matches[0], child: '' } : null);
        if (hit) choose(hit.parent, hit.child);
    };
    const toggle = (id: Asin360FieldId) => {
        setColumns(prev => {
            const next = prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id];
            const safe = next.length ? next : [...DEFAULT_ASIN360_FIELDS];
            saveColumns(safe);
            return safe;
        });
    };
    const reset = () => {
        setColumns([...DEFAULT_ASIN360_FIELDS]);
        saveColumns([...DEFAULT_ASIN360_FIELDS]);
    };

    return <section className="a360" aria-label="ASIN360">
        <div className="a360-panel">
            <header>
                <div>
                    <h2>ASIN360</h2>
                    <small>按天查看父体或子体经营数据。字段可自选，默认打开常用列。口径与领星 ASIN360 一致：CVR = 订单量 ÷ Sessions，广告订单量占比 = 广告订单量 ÷ 订单量。</small>
                </div>
                <small>{start} 至 {end}</small>
            </header>
            {!daily ? <div className="a360-empty">
                <h3>需要按天的业绩数据</h3>
                <p>当前是月报或周报，看不到每日明细。请连接云端日数据后再打开 ASIN360。</p>
            </div> : <>
                <div className="a360-tools">
                    <label className="od-search">
                        <Search size={15}/>
                        <input aria-label="搜索父ASIN或子ASIN" type="search" placeholder="输入父ASIN、子ASIN、品名或店铺"
                            value={query} onChange={e => setQuery(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') submit(); }}/>
                    </label>
                    <button type="button" className="od-primary" onClick={submit}>查看</button>
                    {current && <button type="button" onClick={() => { setPicked(null); setQuery(''); }}>重选商品</button>}
                </div>
                {(!current || query.trim()) && <div className="a360-suggest">
                    {!matches.length && <div className="a360-empty">当前范围没有匹配的商品，请核对日期、店铺或筛选。</div>}
                    {(query.trim() ? matches : matches.slice(0, 8)).map(parent =>
                        <button type="button" className="a360-hit" key={parent.id} onClick={() => choose(parent)}>
                            <ProductImageThumb url={resolveProductImage(imageLookup, { asin: parent.parent, productName: parent.name })} asin={parent.children[0]?.asin || parent.parent} label={parent.name}/>
                            <span><b>{parent.name}</b><small>{parent.country} · {parent.shop} · 父体 {parent.parent} · {parent.children.length} 个子体</small></span>
                        </button>)}
                    {!query.trim() && matches.length > 8 && <small>还可以继续搜索其他父体，当前先列出销售额靠前的 8 个。</small>}
                </div>}
                {current && !query.trim() && <>
                    <div className="a360-head">
                        <ProductImageThumb url={resolveProductImage(imageLookup, { asin: titleAsin, productName: titleName })} asin={child || current.children[0]?.asin || current.parent} label={titleName}/>
                        <div>
                            <b>{titleName || titleAsin}</b>
                            <small>{current.country} · {current.shop} · 父体 {current.parent}{child ? ' · 子体 ' + child : ' · 全部子体'}</small>
                        </div>
                    </div>
                    <div className="a360-chips" role="group" aria-label="子体切换">
                        <button type="button" aria-pressed={!child} onClick={() => choose(current, '')}>全部子体</button>
                        {current.children.map(item =>
                            <button type="button" key={item.asin} aria-pressed={child === item.asin} onClick={() => choose(current, item.asin)}>{item.asin}</button>)}
                    </div>
                    <div className="a360-pick">
                        <div className="a360-pick-bar">
                            <small>已选 {visibleFields.length} 列，选择会记在这台电脑上。</small>
                            <button type="button" aria-expanded={menu} onClick={() => setMenu(v => !v)}><SlidersHorizontal size={15}/>选择字段</button>
                        </div>
                        {menu && <div className="a360-menu" role="dialog" aria-label="选择显示字段">
                            <div className="od-between"><strong>显示字段</strong><button type="button" className="od-link" onClick={reset}>恢复默认</button></div>
                            {groups.map(group => <div key={group}>
                                <h3>{group}</h3>
                                {ASIN360_FIELDS.filter(field => field.group === group).map(field =>
                                    <label key={field.id}><input type="checkbox" checked={columns.includes(field.id)} onChange={() => toggle(field.id)}/>{field.label}</label>)}
                            </div>)}
                        </div>}
                    </div>
                    {!table.days.length ? <div className="a360-empty">这段时间没有该商品的日记录。</div> :
                    <div className="od-scroll a360-table"><table>
                        <thead><tr><th>时间</th>{visibleFields.map(field => <th key={field.id}>{field.label}</th>)}</tr></thead>
                        <tbody>{table.days.map(day => <tr key={day.date}>
                            <td>{day.weekday} {day.date.slice(5)}</td>
                            {visibleFields.map(field => <td key={field.id}>{show(field, asin360Value(day, field.id))}</td>)}
                        </tr>)}</tbody>
                        <tfoot><tr>
                            <td>总计</td>
                            {visibleFields.map(field => <td key={field.id}>{show(field, asin360Value(table.total, field.id))}</td>)}
                        </tr></tfoot>
                    </table></div>}
                    <small className="a360-note">金额为美元。比率按合计后的分子分母重算，不是把每天的百分比再平均。流量尚未回齐的日期，CVR 和 Sessions 显示为 —。</small>
                </>}
            </>}
        </div>
    </section>;
}
