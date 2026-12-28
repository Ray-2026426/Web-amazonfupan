import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {sourceArchive} from './source-archive.mjs';
import {sourceStore} from '../../serverless/source-store.js';
import {sourceNames,fieldRows,readFieldCatalogs} from '../../shared/source-fields.mjs';
import handler from '../../api/fields.js';
import {createClient} from '../lingxing-client.mjs';

test('鉴权或字段定义已失败时停在目录阶段，不继续向领星请求业务数据',async t=>{
    const original=globalThis.fetch;
    t.after(()=>{globalThis.fetch=original});
    for(const stage of ['help','search']){
        const calls=[];
        globalThis.fetch=async (url,{body})=>{
            assert.equal(url,'https://mock.local/mcp');
            const {params}=JSON.parse(body);
            if(params?.name)calls.push(params.name);
            const result=params?.name===stage?{code:102,msg:'invalid key'}:{code:1,data:{}};
            return Response.json({result:{content:[{type:'text',text:JSON.stringify(result)}]}});
        };
        const client=createClient({key:'fake',url:'https://mock.local/mcp',intervalMs:0});
        await assert.rejects(client.call('get_my_sids',null),/code=102/);
        assert.deepEqual(calls,stage==='help'?['help']:['help','search']);
    }
});

test('合并字段目录与独立清单都可读取，拒绝来源重复、错误统计与异常日期，过滤私有内容',()=>{
    const sources=['pp','op','inv'].map(source=>({source,date:'2026-12-19',rows:2,parts:['private'],
        fields:[{path:'metric',present:2,nonempty:1,value:'private'}]}));
    const combined=readFieldCatalogs({sources});
    assert.deepEqual(Object.keys(combined),['pp','op','inv']);
    assert.equal(combined.pp.fields[0].nonempty,1);
    assert.deepEqual(combined.inv,readFieldCatalogs(sources[2]).inv);
    assert.doesNotMatch(JSON.stringify(combined),/private/);
    for(const bad of [{sources:[]},{sources:[sources[1],sources[1]]},{...sources[0],rows:1},
        {...sources[0],fromDate:'2026-12-20'},{...sources[0],date:'2026-02-30'},{...sources[0],source:'other'}])
        assert.throws(()=>readFieldCatalogs(bad));
});

test('字段覆盖区分未出现、未返回值、部分缺失、有效零值及无记录批次',()=>{
    const rows=fieldRows('pp',[],{rows:3,fields:[
        {path:'amount',present:3,nonempty:3},{path:'avg_star',present:2,nonempty:1},
        {path:'example',present:3,nonempty:0},{path:'buy_box_percentage',present:3,nonempty:3}
    ]});
    const find=path=>rows.find(r=>r.path===path);
    assert.equal(find('amount').status,'覆盖完整');
    assert.equal(find('avg_star').status,'部分缺失');
    assert.equal(find('avg_star').detail,'未返回 1 行，返回空值 1 行');
    assert.equal(find('example').status,'全部为空');
    assert.match(find('buy_box_percentage').label,/购物车/);
    assert.equal(find('buy_box_percentage').kind,'已归档');
    assert.equal(find('buy_box_percentage').field,'—');
    assert.equal(find('sessions_total').coverage,'未返回');
    assert.equal(fieldRows('pp',[],{rows:0,fields:[]}).find(r=>r.path==='amount').coverage,'—');
});

test('共享仓可选明细区分无归档、未返回及部分返回，不重复显示或补零',()=>{
    const path='fba_storage_quantity_list';
    const lookup=catalog=>fieldRows('inv',[],catalog).filter(r=>r.path===path);
    assert.equal(lookup()[0].coverage,'—');
    assert.equal(lookup({rows:10,fields:[]})[0].coverage,'未返回');
    const some=lookup({rows:10,fields:[{path,present:6,nonempty:3}]});
    assert.equal(some.length,1);
    assert.equal(some[0].coverage,'3 / 10');
    assert.equal(some[0].label,'欧洲共享仓明细');
    assert.equal(some[0].kind,'已归档');
});

const fixture={pp:{amount:60,prev_new:0,hidden:false},op:{gross_profit:-10,unknown_fee:{USD:0}},
    inv:{afn_fulfillable_quantity:150,inv_age_91_to_180_days:7,new_qty:9}};
test('三表原始回包可无损读回，嵌套数组按行计数，零与缺失分开，原始值不进字段目录',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'telos-report-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    for(const source of Object.keys(sourceNames)){
        const writes=[];
        const data={total:2,extra:{note:'sample-private'},list:[{...fixture[source],sku:'sample-private',nested:[{x:0},{x:32}]},{nested:[],sku:null}]};
        const archive=sourceArchive(source,'2026-12-12','USD',{dir,store:{put:async(name,bytes)=>writes.push({name,bytes})}});
        archive.append('1',data);archive.append('2',{total:1,list:[{late_only:0}]});
        const catalog=await archive.publish();
        const chunks=writes.slice(0,-1).map(x=>x.bytes);
        const pages=gunzipSync(Buffer.concat(chunks)).toString().trim().split('\n').map(s=>JSON.parse(s));
        assert.equal(pages.length,2);assert.deepEqual(pages[0].payload,data);
        assert.match(writes.at(-1).name,/index\/.*2026-12-12.json/);
        assert.equal(catalog.rows,3);
        assert.doesNotMatch(writes.at(-1).bytes,/sample-private/);
        const fields=fieldRows(source,[],catalog);
        assert.equal(fields.find(f=>f.path==='nested[].x').coverage,'1 / 3');
        assert.equal(fields.find(f=>f.path==='late_only').coverage,'1 / 3');
        assert.ok(fields.some(f=>f.field!=='—'&&f.coverage==='1 / 3'));
        const stock=fieldRows('inv');
        assert.equal(stock.filter(r=>r.path.startsWith('inv_age_')&&r.path.endsWith('_days')).length,8);
        assert.equal(stock.filter(r=>r.path.startsWith('inv_age_')&&r.path.endsWith('_price')).length,8);
        assert.equal(fieldRows('pp',[{web_field:'product_name',lingxing_field:'item_name'}]).find(r=>r.field==='product_name').path,'item_name');
        const custom=fieldRows('pp',[{web_field:'sessions',lingxing_field:'pp.overridden'}]);
        assert.equal(custom.find(r=>r.field==='CVR').path,'order_items / pp.overridden');
        assert.equal(custom.filter(r=>r.field==='sessions').length,1);
        assert.ok(fieldRows('op').some(r=>r.field==='adjusted_gross_profit'&&r.path.includes('shared_fba_international_inbound_fee')));
    }
});
test('归档拒绝公共存储，部分失败时不发布索引，读取接口不创建存储或返回原始数据',async()=>{
    const cfg={base:'https://local.test',key:'fake'},seen=[];
    const service=sourceStore({...cfg,request:async(url,opts)=>{
        seen.push(opts.method);
        return Response.json({id:'telos-lingxing',public:true})
    }});
    await assert.rejects(service.put('raw/x','secret'),/私有/);
    assert.deepEqual(seen,['GET']);
    const test=sourceStore({...cfg,request:async(url,opts)=>{
        if(url.includes('bucket/'))return Response.json({id:'telos-lingxing',public:false});
        if(url.includes('/list/'))return Response.json([{name:'2026-12-12.json'}]);
        return Response.json({date:'2026-12-12',source:'pp',currency:'USD',secret:'hidden',rows:1,fields:[{path:'foo',nonempty:1,value:'hidden'}]});
    }});
    assert.doesNotMatch(JSON.stringify(await test.read('pp','USD')),/hidden/);
    const res={setHeader(){},status(n){this.code=n;return this},json(v){return v}};
    await handler({method:'GET',headers:{}},res);assert.equal(res.code,401);
});
test('私有桶首次建立需复查权限；传输失败不得发布成功目录',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'telos-source-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    let created=false;const paths=[];
    const store=sourceStore({base:'https://local.test',key:'fake',request:async(url,opts)=>{
        paths.push(url);
        if(url.endsWith('/bucket')){
            created=true;assert.equal(JSON.parse(opts.body).public,false);return Response.json({});
        }
        if(url.includes('/bucket/'))return created?Response.json({id:'telos-lingxing',public:false}):Response.json({statusCode:404},{status:400});
        return new Response(null,{status:503});
    }});
    const archive=sourceArchive('op','2026-12-12','USD',{dir,store});
    archive.append('1',{list:[fixture.op]});
    await assert.rejects(archive.publish(),/503/);
    assert.ok(created);assert.equal(paths.length,4);assert.ok(!paths.some(url=>url.includes('/index/')));
});

test('实际日同步和库存脚本对接模拟 MCP，过滤前归档三类返回及未来列，库存归档先于替换',t=>{
    const dir=mkdtempSync(join(tmpdir(),'telos-sync-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    for(const f of ['shared/field-mapping.mjs','shared/source-fields.mjs','shared/asin.mjs','serverless/source-store.js','serverless/supabase.js','serverless/inventory-archive.js',
        'scripts/lingxing-client.mjs',...['run','report-pages','retry-transient','report-params','sales-checks','mapper','source-archive','inventory','inventory-retention','stock-identity','cleanup-archives'].map(n=>'scripts/sync/'+n+'.mjs')]){
        mkdirSync(dirname(join(dir,f)),{recursive:true});copyFileSync(new URL('../../'+f,import.meta.url),join(dir,f));
    }
    writeFileSync(join(dir,'package.json'),'{"type":"module"}');
    writeFileSync(join(dir,'mock.mjs'),`
        import {writeFileSync} from 'node:fs';
        const asin='B000000001', sid='1', stock={sid,asin,seller_sku:'product',fnsku:'F1',afn_fulfillable_quantity:7,unknown_inv:[{v:0}]};
        const data={
            get_my_sids:{total:1,list:[{id:sid,country:'美国',name:'演示'}]},
            query_product_performance_asin_lists:{total:2,total_sum:{amount:100,volume:10},
                list:[{sid,asin,amount:100,volume:10,order_items:9,unknown_pp:77},{sid,asin:'B000000002',amount:0,volume:0,zero_only:88}]},
            query_order_profit_list:{total:1,total_sum:{amount:100,gross_profit:12},
                list:[{sids:[sid],msku:'product',price_list:[{sid,asin}],amount:100,gross_profit:12,unknown_op:{a:2}}]},
            get_fba_stock_list:{total:1,list:[stock]}
        };
        let published=false,initializations=0;
        Date.now=()=>Date.parse('2026-12-13T10:00:00Z');
        globalThis.setTimeout=fn=>queueMicrotask(fn);
        globalThis.fetch=async (url,opts={})=>{
            if(url==='https://mock.local/mcp'){
                const req=JSON.parse(opts.body),d=data[req.params?.arguments?.toolId]||{};
                const mode=process.env.MOCK_DAY_MODE;
                if(req.method==='initialize'&&++initializations>(mode?2:1))throw Error('重复鉴权');
                if(mode && req.params?.name==='action' && req.params.arguments.toolId==='query_order_profit_list'
                    && req.params.arguments.params.start_date==='2026-12-14' && (initializations===1||mode==='permanent')){
                    return Response.json({result:{content:[{type:'text',text:JSON.stringify({code:1,data:{list:[]}})}]}});
                }
                if(req.params?.name==='action'&&req.params.arguments.toolId==='query_product_performance_asin_lists'
                   && req.params.arguments.params?.query_order_profit!==true)throw Error('遗漏订单利润可选列');
                if(req.params?.name==='action'&&req.params.arguments.toolId==='get_fba_stock_list'
                   && req.params.arguments.params?.query_fba_storage_quantity_list!==true)throw Error('遗漏欧洲共享仓可选列');
                return Response.json({result:{content:[{type:'text',text:JSON.stringify({code:1,data:d})}]}});
            }
            if(process.argv.includes('--fields-only'))throw Error('本地字段采集不得访问云数据库或存储');
            if(url.startsWith('https://mock.local/storage/v1/bucket/'))return Response.json({id:'telos-lingxing',public:false});
            if(url.includes('/storage/v1/object/list/'))return Response.json([]);
            if(url.includes('/storage/v1/object/telos-lingxing')&&opts.method==='DELETE')return Response.json([]);
            if(url.includes('/object/telos-lingxing/index/inv/')){
                published=true;writeFileSync('inventory-manifest.json',opts.body);return Response.json({});
            }
            if(url.includes('/object/telos-lingxing/raw/')||url.includes('/object/telos-lingxing/index/'))return Response.json({});
            if(url.startsWith('https://mock.local/rest/v1/fact_inventory')){
                if(opts.method==='DELETE'&&!published)throw Error('先写后归档');
                if(url.includes('date=eq.'))return Response.json([{date:'2026-12-12'}],{headers:{'content-range':'0-0/1'}});
                return Response.json([]);
            }
            throw Error('非预期接口');
        };
    `);
    for(const local of [true,false])for(const kind of ['run','inventory']){
        const env={...process.env,SUPABASE_URL:local||kind==='inventory'?'https://mock.local':'',SUPABASE_SECRET_KEY:'fake',
            LINGXING_MCP_URL:'https://mock.local/mcp',LINGXING_MCP_KEY:'fake',LINGXING_CURRENCY:'USD'};
        const proc=spawnSync(process.execPath,['--import','./mock.mjs','scripts/sync/'+kind+'.mjs',
            kind==='run'?'--dates':'--date','2026-12-12',...(local?['--fields-only']:[])],{cwd:dir,env,encoding:'utf8',timeout:20000,windowsHide:true});
        assert.equal(proc.status,0,proc.stderr+' '+proc.stdout);
        if(local){
            assert.equal(readdirSync(dir).includes('data'),false);
            assert.equal(readdirSync(dir).includes('inventory-manifest.json'),false);
            assert.equal(proc.stdout.split('manifest.json').length-1,kind==='run'?2:1);
        }
    }
    for(const source of ['pp','op','inv']){
        const base=join(dir,'.lingxing-probe','archives',source,'USD','2026-12-12');
        assert.equal(readdirSync(base).length,2);
        const folder=join(base,readdirSync(base)[0]);
        const meta=JSON.parse(readFileSync(join(folder,'manifest.json')));
        assert.ok(meta.fields.some(f=>f.path==='unknown_'+source));
        if(source==='pp')assert.ok(meta.fields.some(f=>f.path==='zero_only'));
        if(source==='inv')assert.equal(JSON.parse(readFileSync(join(dir,'inventory-manifest.json'))).rows,1);
    }
    const snapshot=JSON.parse(readFileSync(join(dir,'data','snapshot','latest.json')));
    assert.equal(snapshot.daily.length,1);assert.equal(snapshot.daily[0].gross_profit,12);
    assert.ok(!JSON.stringify(snapshot).includes('unknown_pp'));
    const proc=spawnSync(process.execPath,['--import','./mock.mjs','scripts/sync/run.mjs','--fields-only',
        '--with-inventory','--dates','2026-12-12'],{cwd:dir,env:{...process.env,SUPABASE_URL:'https://mock.local',
            SUPABASE_SECRET_KEY:'fake',LINGXING_MCP_URL:'https://mock.local/mcp',LINGXING_MCP_KEY:'fake',LINGXING_CURRENCY:'USD'},
        encoding:'utf8',timeout:20000,windowsHide:true});
    assert.equal(proc.status,0,proc.stderr+' '+proc.stdout);
    const root=join(dir,'.lingxing-probe','archives');
    const files=readdirSync(root).filter(n=>n.startsWith('fields-'));
    assert.equal(files.length,1);
    const bytes=readFileSync(join(root,files[0]),'utf8');
    assert.doesNotMatch(bytes,/B000000001|\.gzpart|demo-secret|payload/);
    const fields=readFieldCatalogs(JSON.parse(bytes));
    assert.deepEqual(Object.keys(fields),['pp','op','inv']);
    assert.equal(fields.pp.rows,2);
    assert.ok(fields.inv.fields.some(f=>f.path==='unknown_inv[].v'&&f.nonempty===1));
    assert.deepEqual(JSON.parse(readFileSync(join(dir,'data','snapshot','latest.json'))),snapshot);
    // 第二天旧会话持续返回缺少总数的利润页。新会话可恢复时不漏日，否则不得发布半份。
    for(const mode of ['recover','permanent']){
        const out=join(dir,mode);
        const env={...process.env,SUPABASE_URL:'',SUPABASE_SECRET_KEY:'',LINGXING_MCP_URL:'https://mock.local/mcp',
            LINGXING_MCP_KEY:'fake',LINGXING_CURRENCY:'USD',MOCK_DAY_MODE:mode};
        const p=spawnSync(process.execPath,['--import','./mock.mjs','scripts/sync/run.mjs','--dates',
            '2026-12-13,2026-12-14','--out',out],{cwd:dir,env,encoding:'utf8',timeout:20000,windowsHide:true});
        if(mode==='recover'){
            assert.equal(p.status,0,p.stderr+' '+p.stdout);
            assert.deepEqual(JSON.parse(readFileSync(join(out,'manifest.json'))).dates,['2026-12-13','2026-12-14']);
        }else{
            assert.notEqual(p.status,0);
            assert.match(p.stderr,/分页不完整/);
            assert.throws(()=>readFileSync(join(out,'manifest.json')),{code:'ENOENT'});
        }
    }
});

test('同一天只保留当前归档，过期日期和失败重跑留下的副本会被清掉',async()=>{
    const files=new Map([
        ['index/pp/USD/2026-12-10.json',{source:'pp',currency:'USD',date:'2026-12-10',parts:[{name:'raw/pp/USD/2026-12-10/oldkeep/0.gzpart'}]}],
        ['index/pp/USD/2026-12-24.json',{source:'pp',currency:'USD',date:'2026-12-24',parts:[{name:'raw/pp/USD/2026-12-24/keep/0.gzpart'}]}],
        ['raw/pp/USD/2026-12-24/keep/0.gzpart',null],
        ['raw/pp/USD/2026-12-24/orphan/0.gzpart',null],
        ['raw/pp/USD/2026-12-10/oldkeep/0.gzpart',null],
    ]);
    const store={
        walk:async()=>[...files.keys()].map(path=>({path,bytes:10})),
        readPath:async path=>files.get(path),
        remove:async paths=>{for(const path of paths)files.delete(path);return paths.length},
    };
    const {cleanupSourceArchives}=await import('./cleanup-archives.mjs');
    const result=await cleanupSourceArchives({store,keepDays:7,now:new Date('2026-12-25T00:00:00Z')});
    assert.equal(result.removed,3);
    assert.deepEqual([...files.keys()].sort(),[
        'index/pp/USD/2026-12-24.json',
        'raw/pp/USD/2026-12-24/keep/0.gzpart',
    ]);
});

test('发布新归档后会删掉同一天的旧副本',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'telos-keep-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const kept=[];
    const archive=sourceArchive('pp','2026-12-12','USD',{dir,store:{
        put:async()=>{},
        keepOnly:async(source,currency,date,id)=>kept.push([source,currency,date,id]),
    }});
    archive.append('1',{list:[{amount:1}]});
    const meta=await archive.publish();
    assert.deepEqual(kept,[['pp','USD','2026-12-12',meta.id]]);
});
test('库存按原日期从私有归档读取，校验分片、店铺总数、日期，未鉴权不访问存储',async t=>{
    const {restoreInventory} = await import('../../serverless/inventory-archive.js');
    const {default:inventory} = await import('../../api/inventory.js');
    const dir=mkdtempSync(join(tmpdir(),'telos-restore-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const date='2026-12-22',files=new Map();
    const a=sourceArchive('inv',date,'USD',{dir,store:{put:async(k,v)=>files.set(k,v)}});
    const items=Array.from({length:1001},(_,i)=>({seller_sku:'M'+i,asin:'A'+i,fnsku:'F'+i,
        seller_name:'店铺',afn_fulfillable_quantity:3,private_comment:'not-for-client'}));
    for(let i=0;i<items.length;i+=200)a.append('5',{total:items.length,list:items.slice(i,i+200)});
    const manifest=await a.publish();
    const part=files.get(manifest.parts[0].name);
    const half=Math.floor(part.length/2);
    manifest.parts=[part.subarray(0,half),part.subarray(half)].map((bytes,i)=>{
        const name=manifest.parts[0].name.replace('0.gzpart',i+'.gzpart');
        files.set(name,bytes);
        return {name,bytes:bytes.length};
    });
    const store={readPath:async()=>manifest,readPart:async name=>files.get(name)};
    const rows=await restoreInventory(date,'USD',store);
    assert.equal(rows.length,1001);
    assert.equal(rows[0].fulfillable,3);
    assert.equal(rows[0].date,date);
    assert.doesNotMatch(JSON.stringify(rows),/not-for-client/);
    await assert.rejects(restoreInventory('2026-12-23','USD',store));
    await assert.rejects(restoreInventory(date,'USD',{...store,readPart:async()=>Buffer.alloc(0)}));
    for(const patch of [{pages:1},{rows:1},{parts:[{name:'../other',bytes:8}]}]){
        await assert.rejects(restoreInventory(date,'USD',{...store,readPath:async()=>({...manifest,...patch})}));
    }
    const old=globalThis.fetch,env={...process.env};
    t.after(()=>{globalThis.fetch=old;process.env=env});
    process.env={...env,DASHBOARD_READ_TOKEN:'test-only-read-secret-123456789',SUPABASE_URL:'https://mock.local',SUPABASE_SECRET_KEY:'test-only'};
    let calls=0,reads=0;
    globalThis.fetch=async url=>{
        calls++;
        if(url.includes('/rest/v1/fact_inventory'))return Response.json([],{headers:{'content-range':'*/0'}});
        if(url.endsWith('/bucket/telos-lingxing'))return Response.json({id:'telos-lingxing',public:false});
        const name=url.split('/authenticated/telos-lingxing/')[1];
        if(name==='index/inv/USD/'+date+'.json')return Response.json(manifest);
        if(files.has(name)){reads++;return new Response(files.get(name))}
        return Response.json({statusCode:'404',error:'not_found'},{status:400});
    };
    const query=async (day,offset=0,auth=true)=>{
        const res={setHeader(){},status(n){this.code=n;return this},json(b){this.body=b}};
        await inventory({method:'GET',url:'/api/inventory?date='+day+'&offset='+offset,
            headers:auth?{authorization:'Bearer '+process.env.DASHBOARD_READ_TOKEN}:{}},res);
        return res;
    };
    assert.equal((await query(date,0,false)).code,401);assert.equal(calls,0);
    const first=await query(date),last=await query(date,1000);
    assert.equal(first.code,200);assert.equal(first.body.nextOffset,1000);assert.equal(last.body.rows.length,1);
    assert.equal(last.body.nextOffset,null);assert.equal(last.body.total,1001);assert.equal(reads,2);
    assert.equal((await query('2026-12-26')).body.rows.length,0);
});
test('库存精简仅移除验证过的旧日，拒绝缺少归档、数量差异和当天未写齐',async()=>{
    const {verifySnapshot,compactPrevious} = await import('./inventory-retention.mjs');
    const row={date:'2026-12-22',sid:'3',msku:'m',asin:'A',fnsku:'F',fulfillable:5};
    assert.equal(verifySnapshot([row],[row]),1);
    for(const archive of [null,[],[{...row,msku:'x'}],[{...row,fulfillable:6}],[{...row,date:'2026-12-23'}]]){
        assert.throws(()=>verifySnapshot([row],archive));
    }
    const removed=[];
    const opts={latest:'2026-12-23',expected:5,count:async()=>4,previous:async()=>row.date,
        check:async()=>1,remove:async d=>removed.push(d)};
    await assert.rejects(compactPrevious(opts));
    await assert.rejects(compactPrevious({...opts,count:async()=>5,check:async()=>{throw Error('缺页')}}));
    await assert.rejects(compactPrevious({...opts,count:async()=>5,previous:async()=>opts.latest}));
    assert.deepEqual(removed,[]);
    await compactPrevious({...opts,count:async()=>5});
    assert.deepEqual(removed,['2026-12-22']);
});
