/** 领星用 "-" / "—" 表示没有商品编号。空值和这类占位都不能当真实 ASIN。 */
export const UNASSIGNED_ASIN = '__UNASSIGNED__';

export function isPlaceholderAsin(value) {
    const text = String(value ?? '').trim();
    return !text || text === '-' || text === '—';
}

export function isUnlistedAsin(value) {
    const text = String(value ?? '').trim();
    return isPlaceholderAsin(text) || text === UNASSIGNED_ASIN;
}
