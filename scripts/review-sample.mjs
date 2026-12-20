import { createServer } from 'vite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export async function withReviewModules(run) {
  // Node SSR only. Do not start an HTTP listener, open a browser, or load user credentials.
  const server = await createServer({configFile:false, envFile:false, appType:'custom',
    server:{middlewareMode:true,hmr:false,ws:false,watch:null}, esbuild:{jsx:'automatic'},
    optimizeDeps:{noDiscovery:true,include:[]}});
  try {
    const load = file => server.ssrLoadModule('/'+file);
    return await run(load);
  } finally { await server.close(); }
}

export async function loadReview(includeCharts=false) {
  return withReviewModules(async load=>({
      ds:await load('utils/deskAnalysis.ts'), team:await load('utils/teamAnalysis.ts'), loader:await load('dataLoader.ts'),
      management:await load('components/ManagementCockpit.tsx'),
      scope:await load('utils/workbenchScope.ts'), stock:await load('utils/stockDashboard.ts'), scopeUI:await load('components/WorkbenchScope.tsx'),
      cockpit:await load('utils/cockpit.ts'), cloud:await load('cloudData.ts'),
      assignment:await load('utils/assignment.ts'), viewUrl:await load('components/viewUrl.ts'),
      audit:await load('utils/analysisExport.ts'), facts:await load('utils/productFacts.ts'),
      timings:await load('utils/timings.ts'), nav:await load('components/WorkspaceNav.tsx'),
      advisor:await load('utils/reviewContext.ts'),traffic:await load('utils/traffic.ts'),signals:await load('utils/signals.ts'), workbench:await load('utils/workbench.ts'),
      contribution:await load('utils/contribution.ts'), evidence:await load('utils/evidence.ts'),
      waterfall:includeCharts?await load('components/ProfitWaterfall.tsx'):null,board:await load('components/ContributionBoard.tsx'), utils:await load('utils.ts'),
      desk:await load('components/OperatingDesk.tsx'), detail:await load('components/ProductEvidence.tsx')
  }));
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const {signals,workbench,contribution}=await loadReview();
  const pack=JSON.parse(await readFile(process.argv[2]||'reports/TELOS-领星MCP过程数据-20261201-12.json','utf8'));
  const rows=pack.rows.map(r=>({...r,granularity:'day',stock_missing:true}));
  const entries=signals.queue(workbench.productList(rows,[]),12,'2026-12-12');
  const count={};
  for(const p of entries) {
    const group=count[p.eligibility]??={products:0,units:0,adSpend:0};
    group.products++;group.units+=p.now.units;
    group.adSpend+=Math.round(p.now.spend*100);
  }
  for(const g of Object.values(count))g.adSpend/=100;
  const sample=entries.find(p=>p.row.country==='美国'&&p.trend?.a.orders===297&&p.trend?.b.orders===240);
  const hit=name=>entries.filter(p=>p.signals.some(s=>s.title===name));
  const audit={records:rows.length,products:entries.length,count,original:hit('订单转化下降').length,
    added:hit('订单减少待查').length,example:sample&&contribution.orderBridge(sample.trend.a,sample.trend.b)};
  console.log(JSON.stringify(audit,null,2));
  if(entries.length!==1608||audit.original!==16||audit.example?.delta!==-57||
    ['数据待核','访问样本不足','订单基数小','可比较'].some((k,i)=>count[k]?.products!==[95,1298,60,155][i]||count[k]?.units!==[2652,3095,401,23683][i])) process.exitCode=1;
}
