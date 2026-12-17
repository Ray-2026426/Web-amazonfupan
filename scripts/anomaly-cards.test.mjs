import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../utils/anomalyCards.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { buildAnomalyCards } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const row = (patch) => ({
    date: '2026-12-01',
    country: '美国',
    shop_name: '店',
    brand: 'OG',
    manager: '张三',
    sub_category: '行李箱套',
    parent_asin: 'B0PARENT01',
    child_asin: 'B0CHILD001',
    product_name: '示例行李箱套',
    sales_quantity: 20,
    sales_amount: 2000,
    gross_profit: 400,
    ad_spend: 100,
    sessions: 200,
    impressions: 1000,
    clicks: 50,
    ...patch,
});

test('父体毛利大幅下滑记为异常差，放量且利润上升记为异常好', () => {
    const board = buildAnomalyCards({
        dimension: 'parent',
        currentRows: [
            row({ parent_asin: 'B0BADPARENT', product_name: '变差款', sales_amount: 1600, gross_profit: 80, sales_quantity: 12 }),
            row({ parent_asin: 'B0GOODPARE', child_asin: 'B0CHILD002', product_name: '变好款', sales_amount: 4000, gross_profit: 1200, sales_quantity: 40 }),
        ],
        lastRows: [
            row({ parent_asin: 'B0BADPARENT', product_name: '变差款', sales_amount: 2000, gross_profit: 500, sales_quantity: 20 }),
            row({ parent_asin: 'B0GOODPARE', child_asin: 'B0CHILD002', product_name: '变好款', sales_amount: 2000, gross_profit: 400, sales_quantity: 20 }),
        ],
    });
    const bad = board.cards.find(card => card.focus.parentAsins === 'B0BADPARENT');
    const good = board.cards.find(card => card.focus.parentAsins === 'B0GOODPARE');
    assert.equal(board.compareLabel, '环比');
    assert.equal(bad.polarity, 'bad');
    assert.match(bad.reason, /毛利/);
    assert.equal(good.polarity, 'good');
    assert.equal(good.title, '变好款');
});

test('同父体不同站点的毛利变化方向不能互相抵消',()=>{
  const board=buildAnomalyCards({dimension:'parent',
    currentRows:[row({gross_profit:0}),row({country:'英国',gross_profit:800})],
    lastRows:[row({}),row({country:'英国'})]});
  assert.equal(board.cards.length,2);
  assert.equal(board.cards.find(r=>r.focus.countries==='美国').polarity,'bad');
});

test('负责人维度按人汇总，不把同一个人拆开', () => {
    const board = buildAnomalyCards({
        dimension: 'manager',
        currentRows: [
            row({ manager: '李四', parent_asin: 'B0A', sales_amount: 3000, gross_profit: 200 }),
            row({ manager: '李四', parent_asin: 'B0B', child_asin: 'B0CHILD003', sales_amount: 2000, gross_profit: 100 }),
        ],
        lastRows: [
            row({ manager: '李四', parent_asin: 'B0A', sales_amount: 3000, gross_profit: 900 }),
            row({ manager: '李四', parent_asin: 'B0B', child_asin: 'B0CHILD003', sales_amount: 2000, gross_profit: 700 }),
        ],
    });
    assert.equal(board.cards.length, 1);
    assert.equal(board.cards[0].focus.managers, '李四');
    assert.equal(board.cards[0].polarity, 'bad');
    assert.equal(board.cards[0].profit, 300);
});

test('二级类目×站点把同一类目的不同站点拆开', () => {
    const board = buildAnomalyCards({
        dimension: 'categorySite',
        currentRows: [
            row({ country: '美国', sales_amount: 1000, gross_profit: 50 }),
            row({ country: '德国', parent_asin: 'B0DE', child_asin: 'B0CHILD0DE', sales_amount: 3000, gross_profit: 900 }),
        ],
        lastRows: [
            row({ country: '美国', sales_amount: 2000, gross_profit: 500 }),
            row({ country: '德国', parent_asin: 'B0DE', child_asin: 'B0CHILD0DE', sales_amount: 1500, gross_profit: 200 }),
        ],
    });
    const us = board.cards.find(card => card.focus.countries === '美国');
    const de = board.cards.find(card => card.focus.countries === '德国');
    assert.equal(us.polarity, 'bad');
    assert.equal(us.focus.subCategories, '行李箱套');
    assert.equal(de.polarity, 'good');
    assert.equal(us.title, '行李箱套 × 美国');
});

test('金额很小的波动不上墙', () => {
    const board = buildAnomalyCards({
        dimension: 'parent',
        currentRows: [row({ sales_amount: 30, gross_profit: 8, sales_quantity: 1 })],
        lastRows: [row({ sales_amount: 40, gross_profit: 12, sales_quantity: 1 })],
    });
    assert.equal(board.cards.length, 0);
});

test('没有对比期时说明原因，不假装正常', () => {
    const board = buildAnomalyCards({
        dimension: 'manager',
        currentRows: [row()],
        lastRows: [],
        yearRows: [],
    });
    assert.equal(board.cards.length, 0);
    assert.match(board.emptyReason, /上一期|去年同期/);
});

test('没有上期时改用去年同期', () => {
    const board = buildAnomalyCards({
        dimension: 'manager',
        currentRows: [row({ sales_amount: 4000, gross_profit: 1200 })],
        lastRows: [],
        yearRows: [row({ sales_amount: 2000, gross_profit: 400 })],
    });
    assert.equal(board.compareLabel, '同比');
    assert.equal(board.cards[0].polarity, 'good');
});

test('缺失与真实归零分开处理，不把单边记录计为增长或下滑',()=>{
    const board=buildAnomalyCards({dimension:'parent',currentRows:[row({parent_asin:'新'}),row({sales_amount:0,sales_quantity:0,gross_profit:0})],
      lastRows:[row({parent_asin:'旧'}),row({})]});
    assert.equal(board.unmatched,2);
    assert.ok(board.cards.every(card=>card.focus.parentAsins==='B0PARENT01'));
    assert.equal(board.cards[0].profitDelta,-400);
    assert.equal(board.cards[0].marginDelta,null);
});
