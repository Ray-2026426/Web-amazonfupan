import React, { Suspense } from 'react';
import type { AggregatedData, DataRow } from '../types';
import type { ProductImageLookup } from '../utils';
import type { AnomalyCard } from '../utils/anomalyCards';
import { AnomalyCardBoard } from './AnomalyCardBoard';
import { MetricMatrix } from './MetricMatrix';
import { lazyWithRetry } from './lazyWithRetry';

const ProfitWaterfall = lazyWithRetry(() => import('./ProfitWaterfall').then(m => ({ default: m.ProfitWaterfall })));
const StockHealth = lazyWithRetry(() => import('./StockHealth').then(m => ({ default: m.StockHealth })));

export type DiagnoseTabId = 'cards' | 'waterfall' | 'matrix' | 'stock';

export const DiagnoseWorkbench: React.FC<{
    current: AggregatedData;
    last: AggregatedData | null;
    currentRows: DataRow[];
    lastRows: DataRow[];
    yearRows: DataRow[];
    rows: DataRow[];
    dayCount:number; through:string; daily:boolean; tab:DiagnoseTabId;
    imageLookup: ProductImageLookup | null;
    onOpenCard: (card: AnomalyCard) => void;
    onFocusAsin: (asin: string,shop?:string,country?:string) => void;
    onPickDay: (asin: string, date: string) => void;
}> = ({ current, last, currentRows, lastRows, yearRows, rows, dayCount, through, daily, tab, imageLookup, onOpenCard, onFocusAsin, onPickDay }) => {
    return (
        <div className="space-y-4">
            {tab === 'cards' && (
                <AnomalyCardBoard
                    currentRows={currentRows}
                    lastRows={lastRows}
                    yearRows={yearRows}
                    imageLookup={imageLookup}
                    onOpen={onOpenCard}
                />
            )}
            {tab === 'waterfall' && !last && <p className="p-5 text-sm">本期或上期不完整，暂不分解毛利变化。可到商品分析查看当前商品。</p>}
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
