import React, { useMemo, useState } from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import type { DataRow } from '../types';
import type { ProductImageLookup } from '../utils';
import { resolveProductImage } from '../utils';
import { buildAnomalyCards, type AnomalyCard, type AnomalyDimension, type AnomalyPolarity } from '../utils/anomalyCards';

const DIMENSIONS: { id: AnomalyDimension; label: string }[] = [
    { id: 'manager', label: '负责人' },
    { id: 'categorySite', label: '二级类目 × 站点' },
    { id: 'parent', label: '父体' },
];

const money = (value: number) => {
    const sign = value < 0 ? '-' : '';
    const abs = Math.abs(value);
    if (abs >= 10000) return `${sign}$${(abs / 10000).toFixed(2)}万`;
    if (abs < 10) return `${sign}$${abs.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
};
const pct = (value: number | null) => (value === null ? '—' : `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`);
const marginText = (value: number) => `${(value * 100).toFixed(1)}%`;
const pp = (value: number | null) => (value === null ? '—' : `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}pt`);

const CardFace: React.FC<{
    card: AnomalyCard;
    imageLookup: ProductImageLookup | null;
    onOpen: (card: AnomalyCard) => void;
}> = ({ card, imageLookup, onOpen }) => {
    const bad = card.polarity === 'bad';
    const image = resolveProductImage(imageLookup, { asin: card.imageAsin, productName: card.productName });
    const [failedUrl,setFailedUrl]=useState<string|null>(null);
    const broken=failedUrl===image;
    return (
        <button
            type="button"
            onClick={() => onOpen(card)}
            className={`flex h-full flex-col overflow-hidden rounded-2xl border bg-white text-left shadow-[0_16px_40px_-32px_rgba(15,23,42,0.55)] transition hover:-translate-y-0.5 hover:shadow-[0_18px_36px_-24px_rgba(15,23,42,0.35)] ${
                bad ? 'border-rose-100' : 'border-emerald-100'
            }`}
        >
            <div className="flex items-start gap-3 px-3 pb-2 pt-3">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100 ring-1 ring-slate-200">
                    {image && !broken ? (
                        <img src={image} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" onError={() => setFailedUrl(image)} />
                    ) : (
                        <div className={`flex h-full w-full items-center justify-center text-lg font-bold ${bad ? 'text-rose-400' : 'text-emerald-500'}`}>
                            {card.title.slice(0, 1)}
                        </div>
                    )}
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-2 text-sm font-semibold leading-snug text-slate-900">{card.title}</p>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${bad ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-700'}`}>
                            {bad ? '异常差' : '异常好'}
                        </span>
                    </div>
                    <p className="mt-1 truncate text-[11px] text-slate-400">{card.subtitle}</p>
                </div>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-2 px-3 pb-3 text-[11px]">
                <Metric label="毛利额" value={money(card.profit)} delta={pct(card.profitRate)} bad={card.profitDelta < 0} />
                <Metric label="销售额" value={money(card.sales)} delta={pct(card.salesRate)} bad={(card.salesRate ?? 0) < 0} />
                <Metric label="毛利率" value={card.sales > 0 ? marginText(card.margin) : '—'} delta={pp(card.marginDelta)} bad={(card.marginDelta ?? 0) < 0} />
                <Metric label="销量" value={Math.round(card.units).toLocaleString('zh-CN')} delta={pct(card.unitsRate)} bad={(card.unitsRate ?? 0) < 0} />
            </div>
            <div className={`mt-auto border-t px-3 py-2 text-[11px] leading-relaxed ${bad ? 'border-rose-100 bg-rose-50/80 text-rose-700' : 'border-emerald-100 bg-emerald-50/80 text-emerald-800'}`}>
                {card.reason}
            </div>
        </button>
    );
};

const Metric: React.FC<{ label: string; value: string; delta: string; bad: boolean }> = ({ label, value, delta, bad }) => (
    <div>
        <div className="text-[10px] text-slate-400">{label}</div>
        <div className="font-semibold tabular-nums text-slate-800">{value}</div>
        <div className={`font-medium tabular-nums ${delta === '—' ? 'text-slate-300' : bad ? 'text-rose-600' : 'text-emerald-600'}`}>{delta}</div>
    </div>
);

export const AnomalyCardBoard: React.FC<{
    currentRows: DataRow[];
    lastRows: DataRow[];
    yearRows: DataRow[];
    imageLookup: ProductImageLookup | null;
    onOpen: (card: AnomalyCard) => void;
}> = ({ currentRows, lastRows, yearRows, imageLookup, onOpen }) => {
    const [dimension, setDimension] = useState<AnomalyDimension>('parent');
    const [polarity, setPolarity] = useState<'all' | AnomalyPolarity>('all');
    const [showAll, setShowAll] = useState(false);

    const board = useMemo(
        () => buildAnomalyCards({ dimension, currentRows, lastRows, yearRows }),
        [dimension, currentRows, lastRows, yearRows],
    );

    const counts = useMemo(() => ({
        bad: board.cards.filter(card => card.polarity === 'bad').length,
        good: board.cards.filter(card => card.polarity === 'good').length,
        badProfit: board.cards.filter(card => card.polarity === 'bad').reduce((sum, card) => sum + card.profitDelta, 0),
        goodProfit: board.cards.filter(card => card.polarity === 'good').reduce((sum, card) => sum + card.profitDelta, 0),
    }), [board.cards]);

    const visible = board.cards.filter(card => polarity === 'all' || card.polarity === polarity);
    const shown = showAll ? visible : visible.slice(0, 12);

    if(!lastRows.length && !yearRows.length)return (
        <section id="anomaly-cards" className="rounded-2xl border border-slate-200 bg-slate-50/60 p-5">
            <h3 className="text-base font-bold text-slate-900">毛利变化归因</h3>
            <p className="mt-2 text-sm text-slate-500">当前区间缺少完整的上期或同期对比，暂不生成异常卡片。可以改选已经结束的周期，或到商品分析查看当前商品。</p>
        </section>
    );
    return (
        <section id="anomaly-cards" className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3 sm:p-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h3 className="text-base font-bold text-slate-900">毛利变化归因</h3>
                    <p className="mt-1 text-[11px] text-slate-500">
                        {board.compareLabel || '对比期未就绪'} · 仅比较完整周期。{board.unmatched>0&&'另有 '+board.unmatched+' 项缺少一侧记录，未参与判断。'}
                    </p>
                </div>
                <div className="flex flex-wrap gap-1 rounded-xl bg-white p-1 ring-1 ring-slate-200">
                    {DIMENSIONS.map(item => (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => { setDimension(item.id); setShowAll(false); }}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${dimension === item.id ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-800'}`}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
                <FilterChip active={polarity === 'all'} onClick={() => setPolarity('all')} label={`全部 ${board.cards.length}`} />
                <FilterChip active={polarity === 'bad'} onClick={() => setPolarity('bad')} label={`异常差 ${counts.bad}`} tone="bad" />
                <FilterChip active={polarity === 'good'} onClick={() => setPolarity('good')} label={`异常好 ${counts.good}`} tone="good" />
                <span className="ml-auto text-[11px] text-slate-500">
                    异常差合计 {money(counts.badProfit)} · 异常好合计 {money(counts.goodProfit)}
                </span>
            </div>

            {board.emptyReason ? (
                <p className="mt-6 rounded-xl bg-white px-4 py-8 text-center text-sm text-slate-500">{board.emptyReason}</p>
            ) : shown.length === 0 ? (
                <p className="mt-6 rounded-xl bg-white px-4 py-8 text-center text-sm text-slate-500">这个维度下没有达到门槛的异常。可以换个维度，或把周期拉长再看。</p>
            ) : (
                <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {shown.map(card => (
                        <CardFace key={card.id} card={card} imageLookup={imageLookup} onOpen={onOpen} />
                    ))}
                </div>
            )}

            {visible.length > 12 && (
                <div className="mt-3 text-center">
                    <button type="button" onClick={() => setShowAll(value => !value)} className="text-xs font-semibold text-sky-700 hover:text-sky-900">
                        {showAll ? '收起' : `还有 ${visible.length - 12} 张，展开全部`}
                    </button>
                </div>
            )}

            <div className="mt-3 flex items-center gap-3 text-[10px] text-slate-400">
                <span className="inline-flex items-center gap-1"><TrendingDown className="h-3 w-3 text-rose-500" /> 红字是变差</span>
                <span className="inline-flex items-center gap-1"><TrendingUp className="h-3 w-3 text-emerald-500" /> 绿字是变好</span>
                <span>对比方式：{board.compareLabel || '—'}</span>
            </div>
        </section>
    );
};

const FilterChip: React.FC<{ active: boolean; onClick: () => void; label: string; tone?: 'bad' | 'good' }> = ({ active, onClick, label, tone }) => (
    <button
        type="button"
        onClick={onClick}
        className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${
            active
                ? tone === 'bad'
                    ? 'bg-rose-600 text-white ring-rose-600'
                    : tone === 'good'
                        ? 'bg-emerald-600 text-white ring-emerald-600'
                        : 'bg-slate-900 text-white ring-slate-900'
                : 'bg-white text-slate-600 ring-slate-200'
        }`}
    >
        {label}
    </button>
);
