import React, { Suspense, useState } from 'react';
import type { AggregatedData, DataRow } from '../types';
import type { ProductImageLookup } from '../utils';
import type { AnomalyCard } from '../utils/anomalyCards';
import { AnomalyCardBoard } from './AnomalyCardBoard';
import { MetricMatrix } from './MetricMatrix';
import { lazyWithRetry } from './lazyWithRetry';

const ProfitWaterfall = lazyWithRetry(() => import('./ProfitWaterfall').then(m => ({ default: m.ProfitWaterfall })));
const StockHealth = lazyWithRetry(() => import('./StockHealth').then(m => ({ default: m.StockHealth })));

type TabId = 'cards' | 'waterfall' | 'matrix' | 'stock';

const TABS: { id: TabId; label: string; hint: string }[] = [
    { id: 'cards', label: '异常卡片', hint: '谁在变好、谁在变差' },
    { id: 'waterfall', label: '毛利瀑布', hint: '钱是在哪一层漏掉的' },
    { id: 'matrix', label: '指标矩阵', hint: '单品按天的冷热' },
    { id: 'stock', label: '库存健康', hint: '可售天数够不够' },
];

const TAB_KEY = 'amazon-dashboard-diagnose-tab';

const readTab = (): TabId => {
    try {
        const value = sessionStorage.getItem(TAB_KEY);
        return value === 'waterfall' || value === 'matrix' || value === 'stock' || value === 'cards' ? value : 'cards';
    } catch {
        return 'cards';
    }
};

export const DiagnoseWorkbench: React.FC<{
    current: AggregatedData;
    last: AggregatedData | null;
    currentRows: DataRow[];
    lastRows: DataRow[];
    yearRows: DataRow[];
    rows: DataRow[];
    imageLookup: ProductImageLookup | null;
    onOpenCard: (card: AnomalyCard) => void;
    onFocusAsin: (asin: string) => void;
    onPickDay: (asin: string, date: string) => void;
}> = ({ current, last, currentRows, lastRows, yearRows, rows, imageLookup, onOpenCard, onFocusAsin, onPickDay }) => {
    const [tab, setTab] = useState<TabId>(readTab);
    const select = (next: TabId) => {
        setTab(next);
        try { sessionStorage.setItem(TAB_KEY, next); } catch { /* 隐私模式忽略 */ }
    };

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
                {TABS.map(item => (
                    <button
                        key={item.id}
                        type="button"
                        onClick={() => select(item.id)}
                        className={`rounded-xl border px-3 py-2 text-left transition ${tab === item.id ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}
                    >
                        <span className="block text-xs font-bold">{item.label}</span>
                        <span className={`block text-[10px] ${tab === item.id ? 'text-slate-300' : 'text-slate-400'}`}>{item.hint}</span>
                    </button>
                ))}
            </div>

            {tab === 'cards' && (
                <AnomalyCardBoard
                    currentRows={currentRows}
                    lastRows={lastRows}
                    yearRows={yearRows}
                    imageLookup={imageLookup}
                    onOpen={onOpenCard}
                />
            )}
            {tab === 'waterfall' && (
                <Suspense fallback={null}>
                    <ProfitWaterfall current={current} last={last} currentRows={currentRows} lastRows={lastRows} onFocusAsin={onFocusAsin} />
                </Suspense>
            )}
            {tab === 'matrix' && <MetricMatrix rows={rows} onPick={onPickDay} />}
            {tab === 'stock' && (
                <Suspense fallback={null}>
                    <StockHealth rows={rows} imageLookup={imageLookup || undefined} onFocusAsin={onFocusAsin} />
                </Suspense>
            )}
        </div>
    );
};
