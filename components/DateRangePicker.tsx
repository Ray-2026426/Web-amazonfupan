import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, ChevronLeft, ChevronRight } from 'lucide-react';
import type { PeriodMode } from '../types';
import { formatDate, getISOWeekDateRange } from '../utils';
import { useEscClose } from './useEscClose';

interface DateRangePickerProps {
    startDate: string;
    endDate: string;
    periodMode: PeriodMode;
    canUseDay?:boolean;
    cutoff?:string;
    bar?:boolean;
    onChange: (start: string, end: string, mode: PeriodMode) => void;
}

const toDate = (text: string) => {
    const [y, m, d] = text.split('-').map(Number);
    return new Date(y || 1970, (m || 1) - 1, d || 1);
};

const startOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);

const presetRanges = (mode: PeriodMode, cutoff?:string): { label: string; start: Date; end: Date }[] => {
    const today = cutoff?toDate(cutoff):new Date();
    const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const shift = (base: Date, days: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
    const weekRange = (anchor: Date) => getISOWeekDateRange(anchor);

    if (mode === 'day' && cutoff) return [1,7,14,30].map(n=>({label:n===1?'最新一天':'近 '+n+' 天',start:shift(t,1-n),end:t}));
    if (mode === 'day') {
        return [
            { label: '今天', start: t, end: t },
            { label: '昨天', start: shift(t, -1), end: shift(t, -1) },
            { label: '前 7 天', start: shift(t, -7), end: shift(t, -1) },
            { label: '前 30 天', start: shift(t, -30), end: shift(t, -1) },
            { label: '近 7 天', start: shift(t, -6), end: t },
            { label: '近 30 天', start: shift(t, -29), end: t },
        ];
    }
    if (mode === 'week') {
        const current = weekRange(t);
        const last = weekRange(shift(t, -7));
        if(cutoff){
            const end=current.end<=t?current.end:last.end;
            return [1,4,8].map(n=>({label:n===1?'最近完整周':'近 '+n+' 个完整周',start:shift(end,1-7*n),end}));
        }
        const four = weekRange(shift(t, -7 * 3));
        const eight = weekRange(shift(t, -7 * 7));
        return [
            { label: '本周', start: current.start, end: current.end },
            { label: '上周', start: last.start, end: last.end },
            { label: '近 4 周', start: four.start, end: current.end },
            { label: '近 8 周', start: eight.start, end: current.end },
        ];
    }
    const monthStart = startOfMonth(t);
    const lastMonthStart = new Date(t.getFullYear(), t.getMonth() - 1, 1);
    const lastMonthEnd = new Date(t.getFullYear(), t.getMonth(), 0);
    const minus = (n: number) => new Date(t.getFullYear(), t.getMonth() - n, 1);
    const thisMonthEnd = new Date(t.getFullYear(), t.getMonth() + 1, 0);
    return [
        { label: cutoff?'数据截止月':'本月', start: monthStart, end: thisMonthEnd },
        { label: cutoff?'前一月':'上月', start: lastMonthStart, end: lastMonthEnd },
        { label: '近 3 个月', start: minus(2), end: thisMonthEnd },
        { label: '近 6 个月', start: minus(5), end: thisMonthEnd },
    ];
};

export const DateRangePicker: React.FC<DateRangePickerProps> = ({ startDate, endDate, periodMode, onChange, canUseDay=true, cutoff, bar }) => {
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<PeriodMode>(periodMode);
    const [pendingStart, setPendingStart] = useState<Date | null>(null);
    const [viewMonth, setViewMonth] = useState<Date>(() => startOfMonth(toDate(startDate)));
    const rootRef = useRef<HTMLDivElement>(null);

    useEscClose(open, () => setOpen(false));

    useEffect(() => {
        if (!open) return;
        setMode(periodMode);
        setPendingStart(null);
        setViewMonth(startOfMonth(toDate(startDate)));
    }, [open, periodMode, startDate]);

    // 点击外部关闭
    useEffect(() => {
        if (!open) return;
        const handler = (event: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [open]);

    const apply = (start: Date, end: Date, nextMode: PeriodMode = mode) => {
        const [a, b] = start.getTime() <= end.getTime() ? [start, end] : [end, start];
        onChange(formatDate(a), formatDate(b), nextMode);
        setPendingStart(null);
        setOpen(false);
    };

    const handleDayClick = (day: Date) => {
        if (!pendingStart) {
            setPendingStart(day);
            return;
        }
        apply(pendingStart, day);
    };

    const months = useMemo(() => {
        const first = startOfMonth(viewMonth);
        const second = new Date(first.getFullYear(), first.getMonth() + 1, 1);
        return [first, second];
    }, [viewMonth]);

    const rangeStart = toDate(startDate);
    const rangeEnd = toDate(endDate);
    const startIso = formatDate(rangeStart);
    const endIso = formatDate(rangeEnd);

    const pendingIso = pendingStart ? formatDate(pendingStart) : '';

    /** 粒度文案统一用「已生效」的 periodMode，避免弹层里切了粒度但没应用时标签跟着变 */
    const modeLabel = (value: PeriodMode) => (value === 'day' ? '按天' : value === 'week' ? '按周' : '按月');

    const triggerText = `${startIso} - ${endIso}`;

    return (
        <div className={`tl-calendar relative${bar?' tl-calendar-bar':''}`} ref={rootRef}>
            <button
                type="button"
                aria-label={'选择时间范围，'+triggerText+'，'+modeLabel(periodMode)}
                aria-expanded={open} onClick={() => setOpen(value => !value)}
                className="flex w-full items-center justify-between gap-2 rounded-2xl border border-slate-700 bg-slate-900/70 px-3 py-2.5 text-left transition hover:border-sky-500/60"
            >
                <span className="flex min-w-0 items-center gap-2">
                    <CalendarRange className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                    <span className="truncate">{triggerText}</span>
                </span>
                <span className="shrink-0 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    {modeLabel(periodMode)}
                </span>
            </button>

            {open && (
                <div className="tl-picker absolute top-full left-0 z-[60] mt-2 flex w-[280px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 shadow-2xl sm:w-[616px] sm:flex-row">
                    {/* 左栏：粒度 + 快捷区间 */}
                    <div className="flex shrink-0 gap-1 border-b border-slate-100 p-2 sm:w-32 sm:flex-col sm:border-b-0 sm:border-r">
                        <div className="flex gap-1 sm:flex-col sm:gap-0.5">
                            {([['day', '按天'], ['week', '按周'], ['month', '按月']] as const).map(([value, label]) => (
                                <button
                                    key={value}
                                    type="button"
                                    disabled={value==='day'&&!canUseDay} onClick={() => { setMode(value); setPendingStart(null); }}
                                    className={`flex-1 rounded-lg px-2 py-1.5 text-left text-xs font-medium transition sm:flex-none ${mode === value ? 'bg-sky-50 text-sky-700' : 'text-slate-600 hover:bg-slate-50'}`}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                        <div className="flex flex-1 flex-wrap gap-1 sm:mt-2 sm:flex-col sm:flex-nowrap">
                            {presetRanges(mode,cutoff).map(preset => (
                                <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => apply(preset.start, preset.end)}
                                    className="rounded-lg px-2 py-1 text-left text-[11px] text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* 右栏：双月日历 */}
                    <div className="min-w-0 flex-1 p-3">
                        <div className="mb-2 flex items-center justify-between">
                            <button type="button" onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 2, 1))} className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="往前两个月">
                                <ChevronLeft className="h-4 w-4" />
                            </button>
                            <div className="grid flex-1 grid-cols-2 text-center text-xs font-semibold text-slate-700">
                                {months.map(m => <span key={`${m.getFullYear()}-${m.getMonth()}`}>{m.getFullYear()} 年 {m.getMonth() + 1} 月</span>)}
                            </div>
                            <button type="button" onClick={() => setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 2, 1))} className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="往后两个月">
                                <ChevronRight className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            {months.map(month => {
                                const lead = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;
                                const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
                                const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
                                for (let day = 1; day <= daysInMonth; day += 1) {
                                    cells.push(new Date(month.getFullYear(), month.getMonth(), day));
                                }
                                return (
                                    <div key={`${month.getFullYear()}-${month.getMonth()}`}>
                                        <div className="mb-1 grid grid-cols-7 text-center text-[10px] text-slate-400">
                                            {['一', '二', '三', '四', '五', '六', '日'].map(label => <span key={label}>{label}</span>)}
                                        </div>
                                        <div className="grid grid-cols-7 gap-0.5 text-center">
                                            {cells.map((date, index) => {
                                                if (!date) return <span key={`blank-${index}`} />;
                                                const iso = formatDate(date);
                                                const inRange = iso >= startIso && iso <= endIso;
                                                const isEdge = iso === startIso || iso === endIso;
                                                const isPending = iso === pendingIso;
                                                return (
                                                    <button
                                                        key={iso}
                                                        type="button"
                                                        onClick={() => handleDayClick(date)}
                                                        aria-label={iso}
                                                        className={`h-7 rounded-md text-[11px] transition ${
                                                            isEdge
                                                                ? 'bg-sky-600 font-semibold text-white'
                                                                : isPending
                                                                    ? 'bg-sky-100 text-sky-800'
                                                                    : inRange
                                                                        ? 'bg-sky-50 text-sky-800'
                                                                        : 'text-slate-700 hover:bg-slate-100'
                                                        }`}
                                                    >
                                                        {date.getDate()}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
                            {pendingStart ? '再点一天作为区间结束' : '选择起止日期，或使用快捷区间'}
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
};
