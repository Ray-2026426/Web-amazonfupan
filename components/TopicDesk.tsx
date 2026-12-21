import React, { useEffect, useMemo, useState } from 'react';
import { CLOUD_API_URL, getCloudToken } from '../cloudData';
import './operating-desk.css';
import './topic-desk.css';

type Kind = 'returns' | 'reviews' | 'terms';
type Field = 'parent_asin' | 'asin' | 'local_name';
type Shop = { sid: string; name: string; country: string };
type Saved = { kind: Kind; field: Field; value: string; from: string; to: string; sid: string; report: any; savedAt: string };

const STORE = 'telos-topic-v1';
const TABS: [Kind, string][] = [['returns', '退货分析'], ['reviews', '评论分析'], ['terms', '搜索词分析']];

function iso(date: Date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function defaultRange() {
    const end = new Date();
    end.setDate(end.getDate() - 1);
    const start = new Date(end);
    start.setDate(start.getDate() - 29);
    return { from: iso(start), to: iso(end) };
}
function readSaved(): Partial<Record<Kind, Saved>> {
    try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; }
}
function writeSaved(kind: Kind, value: Saved) {
    const all = readSaved();
    all[kind] = value;
    localStorage.setItem(STORE, JSON.stringify(all));
}
function show(value: number | null | undefined, suffix = '') {
    return value == null || Number.isNaN(value) ? '—' : `${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}${suffix}`;
}

async function readJson(res: Response) {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || '领星数据暂时读不到');
    return body;
}
async function loadTopic(params: Record<string, string>, signal: AbortSignal) {
    const query = new URLSearchParams(params);
    const local = await fetch('/api/local-topic?' + query, { signal });
    if (local.status !== 404) return readJson(local);
    const token = getCloudToken();
    return readJson(await fetch((CLOUD_API_URL || '') + '/api/topic?' + query, { signal, headers: token ? { Authorization: 'Bearer ' + token } : {} }));
}

function Thumb({ src, alt }: { src?: string; alt: string }) {
    return src ? <img src={src} alt={alt} referrerPolicy="no-referrer" /> : <span className="td-child" aria-hidden="true" />;
}

export default function TopicDesk() {
    const saved = useMemo(() => readSaved(), []);
    const initial = defaultRange();
    const [kind, setKind] = useState<Kind>('returns');
    const [field, setField] = useState<Field>(saved.returns?.field || 'parent_asin');
    const [value, setValue] = useState(saved.returns?.value || '');
    const [from, setFrom] = useState(saved.returns?.from || initial.from);
    const [to, setTo] = useState(saved.returns?.to || initial.to);
    const [sid, setSid] = useState(saved.terms?.sid || '');
    const [shops, setShops] = useState<Shop[]>([]);
    const [report, setReport] = useState<any>(saved.returns?.report || null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [savedAt, setSavedAt] = useState(saved.returns?.savedAt || '');

    useEffect(() => {
        const current = readSaved()[kind];
        setField(current?.field || 'parent_asin');
        setValue(current?.value || '');
        setFrom(current?.from || initial.from);
        setTo(current?.to || initial.to);
        setSid(current?.sid || '');
        setReport(current?.report || null);
        setSavedAt(current?.savedAt || '');
        setError('');
    }, [kind]);

    useEffect(() => {
        if (kind !== 'terms' || shops.length) return;
        const ac = new AbortController();
        loadTopic({ kind: 'shops' }, ac.signal).then(body => {
            if (!ac.signal.aborted) setShops(Array.isArray(body.shops) ? body.shops : []);
        }).catch(err => {
            if (!ac.signal.aborted && err?.name !== 'AbortError') setError(err instanceof Error ? err.message : '店铺列表暂时读不到');
        });
        return () => ac.abort();
    }, [kind, shops.length]);

    const run = async () => {
        setBusy(true);
        setError('');
        const ac = new AbortController();
        try {
            const next = await loadTopic({ kind, field, value: value.trim(), from, to, sid }, ac.signal);
            const stamp = new Date().toISOString();
            writeSaved(kind, { kind, field, value: value.trim(), from, to, sid, report: next, savedAt: stamp });
            setReport(next);
            setSavedAt(stamp);
        } catch (err) {
            setError(err instanceof Error ? err.message : '领星数据暂时读不到');
        } finally {
            setBusy(false);
        }
    };

    return <div className="od">
        <div className="tl-diag-tabs" aria-label="专题选择">
            {TABS.map(([id, label]) => <button key={id} aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>)}
        </div>
        <section className="od-panel">
            <header>
                <div>
                    <h2>{TABS.find(item => item[0] === kind)?.[1]}</h2>
                    <small>填写商品和日期后，直接读取领星。结果只保存在这台电脑的浏览器里，刷新后还在，不会上传云端。</small>
                </div>
            </header>
            <form className="td-form" onSubmit={event => { event.preventDefault(); void run(); }}>
                <label>查找方式
                    <select value={field} onChange={event => setField(event.target.value as Field)}>
                        <option value="parent_asin">父体 ASIN</option>
                        <option value="asin">子体 ASIN</option>
                        <option value="local_name">品名</option>
                    </select>
                </label>
                <label className="td-grow">商品
                    <input value={value} onChange={event => setValue(event.target.value)} placeholder={field === 'local_name' ? '输入品名' : '例如 B0XXXXXXXX'} />
                </label>
                <label>开始日期<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
                <label>结束日期<input type="date" value={to} onChange={event => setTo(event.target.value)} /></label>
                {kind === 'terms' && <label>店铺
                    <select value={sid} onChange={event => setSid(event.target.value)}>
                        <option value="">请选择店铺</option>
                        {shops.map(shop => <option key={shop.sid} value={shop.sid}>{shop.name || shop.sid}{shop.country ? ` · ${shop.country}` : ''}</option>)}
                    </select>
                </label>}
                <button className="od-primary" type="submit" disabled={busy}>{busy ? '正在读取领星…' : '开始分析'}</button>
            </form>
            <p className="td-note">
                {kind === 'returns' && '默认看最近 30 天。会同时对照销量，避免把销量下降误看成退货变差。'}
                {kind === 'reviews' && '按评论日期读取，并分开好评和差评，把反复出现的问题归在一起。'}
                {kind === 'terms' && '搜索词一次最多 31 天、最多 10 个子体。需要先选店铺。'}
                {savedAt && ` 上次结果保存在 ${savedAt.slice(0, 16).replace('T', ' ')}。`}
            </p>
            {busy && <p className="td-note" role="status">领星读取需要排队，可能要几十秒，请稍等。</p>}
            {error && <p className="td-note od-bad" role="alert">{error}</p>}
        </section>
        {report?.kind === 'returns' && <ReturnsView report={report} />}
        {report?.kind === 'reviews' && <ReviewsView report={report} />}
        {report?.kind === 'terms' && <TermsView report={report} />}
    </div>;
}

function ReturnsView({ report }: { report: any }) {
    const totals = report.totals || {};
    return <>
        <section className="od-panel">
            <div className="td-hero">
                <Thumb src={report.product?.imageUrl} alt="" />
                <div>
                    <h3>{report.product?.title || report.query?.value}</h3>
                    <small>{report.product?.parentAsin ? `父体 ${report.product.parentAsin}` : report.query?.value} · {report.query?.from} ~ {report.query?.to}</small>
                </div>
            </div>
            <div className="td-kpis">
                <article><small>退货件数</small><b>{show(totals.returnUnits)}</b></article>
                <article><small>仅退款件数</small><b>{show(totals.refundOnlyUnits)}</b></article>
                <article><small>同期销量</small><b>{show(totals.salesUnits)}</b></article>
                <article><small>当期退货率</small><b>{show(totals.naiveRate, '%')}</b></article>
                <article><small>按退货周期对齐后</small><b>{show(totals.lagRate, '%')}</b></article>
            </div>
            <p className="td-note"><b>{report.verdict?.label}</b> {report.verdict?.explanation}</p>
            {(report.gaps || []).map((gap: string) => <p key={gap} className="td-note">{gap}</p>)}
        </section>
        <section className="od-panel">
            <header><h2>退货原因</h2></header>
            <div className="od-scroll"><table><thead><tr><th>原因</th><th>件数</th><th>占比</th></tr></thead><tbody>
                {(report.reasons || []).map((row: any) => <tr key={row.reason}><td>{row.reason}</td><td>{show(row.units)}</td><td>{show(row.share, '%')}</td></tr>)}
            </tbody></table></div>
        </section>
        <section className="od-panel">
            <header><h2>子体退货对照</h2><small>退货占比明显高于销量占比的子体，优先核对。</small></header>
            <div className="od-scroll"><table><thead><tr><th>子体</th><th>销量</th><th>退货</th><th>销量占比</th><th>退货占比</th><th>退货/销量</th></tr></thead><tbody>
                {(report.children || []).map((row: any) => <tr key={row.asin}><td><span className="td-child"><Thumb src={row.imageUrl} alt="" />{row.name}<small>{row.asin}</small></span></td><td>{show(row.salesUnits)}</td><td>{show(row.returnUnits)}</td><td>{show(row.salesShare, '%')}</td><td>{show(row.returnShare, '%')}</td><td>{show(row.disparity)}</td></tr>)}
            </tbody></table></div>
        </section>
        <section className="od-panel">
            <header><h2>买家备注</h2></header>
            <div className="td-list">
                {(report.notes || []).map((row: any) => <p key={row.theme}><b>{row.theme}</b> · {row.count} 条<br />{(row.samples || []).join(' / ')}</p>)}
                {!(report.notes || []).length && <p>这段时间没有买家备注。</p>}
            </div>
        </section>
    </>;
}

function ReviewsView({ report }: { report: any }) {
    const totals = report.totals || {};
    return <>
        <section className="od-panel">
            <div className="td-hero">
                <Thumb src={report.product?.imageUrl} alt="" />
                <div>
                    <h3>{report.product?.title || report.query?.value}</h3>
                    <small>{report.query?.from} ~ {report.query?.to}</small>
                </div>
            </div>
            <div className="td-kpis">
                <article><small>评论数</small><b>{show(totals.count)}</b></article>
                <article><small>好评 4-5 星</small><b>{show(totals.good)}</b></article>
                <article><small>中评 3 星</small><b>{show(totals.mid)}</b></article>
                <article><small>差评 1-2 星</small><b>{show(totals.bad)}</b></article>
                <article><small>平均星级</small><b>{show(totals.avgStar)}</b></article>
            </div>
            {(report.gaps || []).map((gap: string) => <p key={gap} className="td-note">{gap}</p>)}
        </section>
        <section className="od-panel">
            <header><h2>差评里反复出现的问题</h2></header>
            <div className="td-list">
                {(report.problems || []).map((row: any) => <p key={row.theme}><b>{row.theme}</b> · {row.count} 条<br />{(row.samples || []).join(' / ')}</p>)}
                {!(report.problems || []).length && <p>{report.totals?.count ? '这段时间没有可归类的差评。' : '这段时间没有读到评论。'}</p>}
            </div>
        </section>
        <section className="od-panel">
            <header><h2>差评原文</h2></header>
            <div className="td-list">{(report.bad || []).length ? (report.bad || []).map((row: any) => <p key={row.id}><small>{row.date} · {row.star} 星 · {row.asin}</small><b>{row.title}</b> {row.content}</p>) : <p>这段时间没有差评原文。</p>}</div>
        </section>
        <section className="od-panel">
            <header><h2>好评摘录</h2></header>
            <div className="td-list">{(report.good || []).length ? (report.good || []).map((row: any) => <p key={row.id}><small>{row.date} · {row.star} 星</small><b>{row.title}</b> {row.content}</p>) : <p>这段时间没有好评摘录。</p>}</div>
        </section>
    </>;
}

function TermsView({ report }: { report: any }) {
    const totals = report.totals || {};
    return <>
        <section className="od-panel">
            <div className="td-hero">
                <Thumb src={report.product?.imageUrl} alt="" />
                <div>
                    <h3>{report.product?.title || report.query?.value}</h3>
                    <small>{report.shop?.name || report.query?.sid} · {report.query?.from} ~ {report.query?.to}</small>
                </div>
            </div>
            <div className="td-kpis">
                <article><small>花费</small><b>{show(totals.spend)}</b></article>
                <article><small>广告订单</small><b>{show(totals.orders)}</b></article>
                <article><small>广告销售</small><b>{show(totals.sales)}</b></article>
                <article><small>只花钱不出单</small><b>{show(totals.wasteCount)}</b></article>
                <article><small>这些词的花费</small><b>{show(totals.wasteSpend)}</b></article>
            </div>
            {(report.gaps || []).map((gap: string) => <p key={gap} className="td-note">{gap}</p>)}
        </section>
        <section className="od-panel">
            <header><h2>花钱但没有订单的搜索词</h2></header>
            <div className="od-scroll"><table><thead><tr><th>搜索词</th><th>类型</th><th>花费</th><th>点击</th><th>订单</th></tr></thead><tbody>
                {(report.waste || []).map((row: any) => <tr key={row.query}><td>{row.query}</td><td>{row.type}</td><td>{show(row.spend)}</td><td>{show(row.clicks)}</td><td>{show(row.orders)}</td></tr>)}
            </tbody></table></div>
            {!(report.waste || []).length && <p className="td-note">这段时间没有找到只花钱不出单的搜索词。</p>}
        </section>
        <section className="od-panel">
            <header><h2>搜索词花费与订单</h2></header>
            <div className="od-scroll"><table><thead><tr><th>搜索词</th><th>类型</th><th>花费</th><th>点击</th><th>订单</th><th>销售</th><th>ACOS</th></tr></thead><tbody>
                {(report.terms || []).map((row: any) => <tr key={row.query + row.type}><td>{row.query}</td><td>{row.type}</td><td>{show(row.spend)}</td><td>{show(row.clicks)}</td><td>{show(row.orders)}</td><td>{show(row.sales)}</td><td>{show(row.acos, '%')}</td></tr>)}
            </tbody></table></div>
        </section>
    </>;
}
