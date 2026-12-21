import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocateCampaignUsd, parseShopSpend } from './campaign-report.mjs';

test('活动花费按店铺美元广告费拆分，当地货币只用来算比例', () => {
    const spendBySid = parseShopSpend('1:100,2:50');
    const lines = allocateCampaignUsd({
        to: '2026-12-19',
        spendBySid,
        shops: [
            { profile_id: 'p1', sid: 1, country: 'US', alias: '美店' },
            { profile_id: 'p2', sid: 2, country: 'DE', alias: '德店' },
        ],
        campaigns: [
            { name: null, campaign_id: null, spends: 999, profile_id: 'p1' },
            { name: '手', campaign_id: 'a', targeting_type: 'manual', spends: 30, sales: 60, orders: 3, profile_id: 'p1', store_name: '美店', store_country: 'US' },
            { name: '自', campaign_id: 'b', targeting_type: 'auto', spends: 70, sales: 70, orders: 1, profile_id: 'p1', store_name: '美店', store_country: 'US' },
            { name: '欧', campaign_id: 'c', targeting_type: 'manual', spends: 20, sales: 40, orders: 2, profile_id: 'p2', store_name: '德店', store_country: 'DE' },
        ],
    });
    const manual = lines.find(line => line.campaign === '手');
    const auto = lines.find(line => line.campaign === '自');
    const eu = lines.find(line => line.campaign === '欧');
    assert.equal(manual.spend, 30);
    assert.equal(manual.output, 60);
    assert.equal(manual.mode, '手动');
    assert.equal(manual.country, '美国');
    assert.equal(auto.spend, 70);
    assert.equal(auto.mode, '自动');
    assert.equal(eu.spend, 50);
    assert.equal(eu.output, 100);
    assert.equal(eu.currency, 'USD');
    assert.equal(eu.country, '德国');
    assert.equal(lines.reduce((sum, line) => sum + line.spend, 0), 150);
});

test('店铺没有活动时记为未标注，汇总行不参与拆分', () => {
    const lines = allocateCampaignUsd({
        to: '2026-12-19',
        spendBySid: parseShopSpend('9:12'),
        shops: [{ profile_id: 'p9', sid: 9, country: 'US', alias: '空店' }],
        campaigns: [{ name: null, campaign_id: null, spends: 80, profile_id: 'p9' }],
    });
    assert.equal(lines.length, 1);
    assert.equal(lines[0].mode, '未标注');
    assert.equal(lines[0].spend, 12);
    assert.equal(lines[0].output, null);
});
