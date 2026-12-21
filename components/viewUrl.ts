import { isCalendarDate } from '../utils';
import type { FilterState, PeriodMode } from '../types';

/**
 * 视图状态 ⇄ URL。
 * 目标：复制链接就能把「同样的粒度 + 区间 + 筛选」发给同事；浏览器前进/后退可用。
 */

const LIST_KEYS: Record<string, keyof FilterState> = {
    country: 'countries',
    shop: 'shops',
    brand: 'brands',
    manager: 'managers',
    sub: 'subCategories',
    pasin: 'parentAsins',
    casin: 'childAsins',
    pname: 'productNames',
};

export type UrlView = {
    currentOwners: boolean;
    mode: PeriodMode | null;
    from: string;
    to: string;
    filters: Partial<FilterState>;
};

const params = () => new URLSearchParams(window.location.search);

export const readViewFromUrl = (): UrlView => {
    const query = params();
    const mode = query.get('mode');
    const filters: Partial<FilterState> = {};
    for (const [key, field] of Object.entries(LIST_KEYS)) {
        const raw = query.get(key);
        if (!raw) continue;
        const values = query.get(key+'List')==='1' ? query.getAll(key) : raw.split(',').map(item => item.trim()).filter(Boolean);
        if (values.length) (filters as Record<string, string[]>)[field] = values;
    }
    const search = (query.get('q') || '').trim();
    if (search) {
        filters.query = search;
        const field = query.get('qf');
        filters.queryField = field === 'parent' || field === 'name' || field === 'sku' ? field : 'asin';
        filters.queryFuzzy = query.get('exact') !== '1';
    }
    const requestedStart = query.get('from') || '';
    const requestedEnd = query.get('to') || '';
    const start = isCalendarDate(requestedStart) ? requestedStart : '';
    const end = isCalendarDate(requestedEnd) ? requestedEnd : '';
    const from = start && end && start > end ? end : start || end;
    const to = start && end && start > end ? start : end || start;
    return {
        currentOwners: query.get('basis')==='current',
        mode: mode === 'day' || mode === 'week' || mode === 'month' ? mode : null,
        from,
        to,
        filters,
    };
};

export const hasViewInUrl = (): boolean => {
    const query = params();
    return ['mode', 'from', 'to', 'q', ...Object.keys(LIST_KEYS)].some(key => query.has(key));
};

export const toQuery = (mode: PeriodMode, filters: FilterState, currentOwners=false): string => {
    const query = new URLSearchParams();
    query.set('mode', mode);
    if(currentOwners)query.set('basis','current');
    if (filters.startDate) query.set('from', filters.startDate);
    if (filters.endDate) query.set('to', filters.endDate);
    for (const [key, field] of Object.entries(LIST_KEYS)) {
        const values = (filters as unknown as Record<string, string[]>)[field];
        if (!Array.isArray(values) || !values.length) continue;
        if (values.some(value=>value.includes(','))) {
            query.set(key+'List','1');
            for(const value of values)query.append(key,value);
        } else query.set(key, values.join(','));
    }
    if (filters.query?.trim()) {
        query.set('q', filters.query.trim());
        if (filters.queryField && filters.queryField !== 'asin') query.set('qf', filters.queryField);
        if (filters.queryFuzzy === false) query.set('exact', '1');
    }
    return query.toString();
};

/** 同步到地址栏：内容没变就跳过；变了压一条历史，浏览器前进/后退可以回退视图 */
export const syncViewToUrl = (mode: PeriodMode, filters: FilterState,currentOwners=false) => {
    const query = toQuery(mode, filters,currentOwners);
    const current = window.location.search.replace(/^\?/, '');
    if (current === query || window.location.protocol === 'file:') return;
    window.history.pushState({ ...window.history.state, dshView: true }, '', `${window.location.pathname}?${query}`);
};

/** 生成可分享链接（基于当前地址，去掉 hash） */
export const buildViewLink = (mode: PeriodMode, filters: FilterState): string =>
    `${window.location.origin}${window.location.pathname}?${toQuery(mode, filters)}`;
