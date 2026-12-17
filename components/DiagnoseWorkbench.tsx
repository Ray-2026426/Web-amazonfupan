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
    { id: 'cards', label: '异常卡片', hint: '过程预警与结果变化' },
    { id: 'waterfall', label: '毛利瀑布', hint: '钱是在哪一层漏掉的' },
    { id: 'matrix', label: '指标矩阵', hint: '所选周期的商品表现' },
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
    dayCount:number; through:string; daily:boolean; processBoard:React.ReactNode;
    imageLookup: ProductImageLookup | null;
    onOpenCard: (card: AnomalyCard) => void;
    onFocusAsin: (asin: string,shop?:string,country?:string) => void;
    onPickDay: (asin: string, date: string) => void;
}> = ({ current, last, currentRows, lastRows, yearRows, rows, dayCount, through, daily, processBoard, imageLookup, onOpenCard, onFocusAsin, onPickDay }) => {
    const [tab, setTab] = useState<TabId>(readTab);
    const select = (next: TabId) => {
        setTab(next);
        try { sessionStorage.setItem(TAB_KEY, next); } catch { /* 隐私模式忽略 */ }
    };

    return (
        <div className="space-y-4">
            <div className="tl-diag-tabs">
                {TABS.map(item => (
                    <button
                        key={item.id}
                        type="button"
                        onClick={() => select(item.id)}
                        aria-pressed={tab===item.id} title={item.hint}
                    >
                        {item.label}
                    </button>
                ))}
            </div>

            {tab === 'cards' && (
                <>{processBoard}
                <AnomalyCardBoard
                    currentRows={currentRows}
                    lastRows={lastRows}
                    yearRows={yearRows}
                    imageLookup={imageLookup}
                    onOpen={onOpenCard}
                /></>
            )}
            {tab === 'waterfall' && !last && <p className="p-5 text-sm">本期或上期不完整，暂不分解毛利变化。可查看异常卡片中的过程预警。</p>}
            {tab === 'waterfall' && last && (
                <Suspense fallback={null}>
                    <ProfitWaterfall current={current} last={last} currentRows={currentRows} lastRows={lastRows} onFocusAsin={onFocusAsin} />
                </Suspense>
            )}
            {tab === 'matrix' && <MetricMatrix rows={rows} onPick={daily?onPickDay:undefined} />}
            {tab === 'stock' && (
                <Suspense fallback={null}>
                    <StockHealth rows={rows} dayCount={dayCount} through={through} imageLookup={imageLookup || undefined} onFocusAsin={onFocusAsin} />
                </Suspense>
            )}
        </div>
    );
};
