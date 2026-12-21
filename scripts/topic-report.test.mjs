import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReturns, analyzeReviews, analyzeTerms, mapAfterSales, parseTopicQuery } from './topic-report.mjs';

test('专题查询拦住超长搜索词和空商品', () => {
    assert.throws(() => parseTopicQuery({ kind: 'terms', field: 'asin', value: 'B0TEST0001', from: '2026-11-01', to: '2026-12-10', sid: '203' }), /31 天/);
    assert.throws(() => parseTopicQuery({ kind: 'returns', field: 'parent_asin', value: '', from: '2026-12-01', to: '2026-12-10' }), /请填写/);
    const ok = parseTopicQuery({ kind: 'returns', field: 'asin', value: 'b0test0001', from: '2026-12-01', to: '2026-12-10' });
    assert.equal(ok.value, 'B0TEST0001');
});

test('售后单按子体拆开，销量下降时不把退货率升高直接当成变差', () => {
    const records = mapAfterSales([
        { amazonOrderId: '1', purchaseTime: '2026-11-20', intervalDays: 10, itemList: [{ asin: 'B0TEST0001', afterTime: '2026-12-02', afterType: '退货', afterQuantity: 2, afterReason: 'UNWANTED_ITEM', buyersNote: 'too small' }] },
        { amazonOrderId: '2', purchaseTime: '2026-11-22', intervalDays: 12, itemList: [{ asin: 'B0TEST0002', afterTime: '2026-12-08', afterType: '退货', afterQuantity: 2, afterReason: 'DEFECTIVE', buyersNote: 'broken' }] },
    ], new Set(['B0TEST0001', 'B0TEST0002']));
    assert.equal(records.length, 2);
    const dailySales = [];
    for (let i = 0; i < 40; i += 1) {
        const date = new Date(Date.parse('2026-11-10T00:00:00Z') + i * 86400000).toISOString().slice(0, 10);
        dailySales.push({ date, asin: 'B0TEST0001', units: date < '2026-12-06' ? 20 : 4 });
    }
    const report = analyzeReturns({
        records,
        dailySales,
        children: [
            { asin: 'B0TEST0001', name: '小号', imageUrl: '', salesUnits: null },
            { asin: 'B0TEST0002', name: '大号', imageUrl: '', salesUnits: null },
        ],
        from: '2026-12-01',
        to: '2026-12-10',
    });
    assert.equal(report.totals.returnUnits, 4);
    assert.ok(report.reasons.some(item => item.reason === '产品存在缺陷'));
    assert.ok(report.notes.some(item => item.theme === '尺寸偏小'));
    assert.equal(report.verdict.code, 'illusion');
    assert.ok(report.children[0].imageUrl === '');
});

test('评论分开好坏评，搜索词标出只花钱不出单', () => {
    const reviews = analyzeReviews([
        { id: '1', star: 5, title: 'Good', content: 'works well', date: '2026-12-02', asin: 'B0TEST0001' },
        { id: '2', star: 1, title: 'Too small', content: 'runs small', date: '2026-12-03', asin: 'B0TEST0001' },
        { id: '3', star: 2, title: 'Broken', content: 'cracked on arrival', date: '2026-12-04', asin: 'B0TEST0001' },
    ]);
    assert.equal(reviews.totals.good, 1);
    assert.equal(reviews.totals.bad, 2);
    assert.ok(reviews.problems.some(item => item.theme === '尺寸偏小'));
    const terms = analyzeTerms([
        { query: 'cheap hook', type: 'SP', spend: 12, orders: 0, sales: 0, clicks: 8 },
        { query: 'wall hook', type: 'SP', spend: 9, orders: 2, sales: 30, clicks: 10 },
        { query: 'cheap hook', type: 'SB', spend: 3, orders: 0, sales: 0, clicks: 2 },
    ]);
    assert.equal(terms.waste.length, 1);
    assert.equal(terms.waste[0].query, 'cheap hook');
    assert.equal(terms.waste[0].spend, 15);
    assert.equal(terms.totals.orders, 2);
});
