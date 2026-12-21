import {currentAssignments} from './utils/assignment';
import { WorkspaceNav, workspaces } from './components/WorkspaceNav';
import { DateRangePicker } from './components/DateRangePicker';

import React, { useState, useMemo, useEffect, useRef, useDeferredValue, useCallback, Suspense } from 'react';
import { DataRow, TargetRow, FilterState, InventoryRow, RefundRow, ReviewRow, SearchTermRow, ProductImageRow, FilterSnapshot, DataCoverage, AppMeta, PeriodMode } from './types';
import { 
  calculatePeriodDates, 
  filterData, 
  aggregateData, 
  analyzeDataCompleteness, 
  filterInventoryData, 
  aggregateInventoryData, 
  cloudInventoryToRows, assignInventory, alignedRange, applyStockSnapshot,
  enrichTargetData, 
  getPeriodProgress,
  targetMatchesFilters,
  rowWithinPeriod,
  hasPeriodCoverage,
  getDailyAllocatedTarget,
  applyFbaFeeCorrection,
  analyzeTargetCompleteness,
  formatDate, getBusinessWeekDateRange, collapseEuSharedInventory, attachSku,

  buildProductImageLookup,
  type ProductImageLookup,
} from './utils';
import { SidebarFilters } from './components/SidebarFilters';
import { DashboardOverview } from './components/DashboardOverview';
import { DashboardReports, PLTable, TrafficTable } from './components/TableRenderers';
import { lazyWithRetry } from './components/lazyWithRetry';
import { getImageUploadState, resetImageUpload, subscribeImageUpload } from './components/imageUploadTask';
import { LoadingSkeleton } from './components/LoadingSkeleton';
import { hasViewInUrl, readViewFromUrl, syncViewToUrl } from './components/viewUrl';
import { InventoryTable } from './components/InventoryTable';
import type { DataUploadResult } from './components/DataUploadModal';
const DataUploadModal = lazyWithRetry(() => import('./components/DataUploadModal').then(m => ({ default: m.DataUploadModal })));
import { resetTrendChartMetricsSelection } from './components/trendSelection';
import { UploadSlots, listMissingOptionalSlots } from './uploadFileClassifier';
const DetailAnalysisModal = lazyWithRetry(() => import('./components/DetailAnalysisModal').then(m => ({default: m.DetailAnalysisModal})));
const RefundAnalysisModal = lazyWithRetry(() => import('./components/RefundAnalysisModal').then(m => ({default: m.RefundAnalysisModal})));
const ProfitSimulatorModal = lazyWithRetry(() => import('./components/ProfitSimulatorModal').then(m => ({default: m.ProfitSimulatorModal})));
const ReviewAnalysisModal = lazyWithRetry(() => import('./components/ReviewAnalysisModal').then(m => ({default: m.ReviewAnalysisModal})));
const KeywordAnalysisModal = lazyWithRetry(() => import('./components/KeywordAnalysisModal').then(m => ({default: m.KeywordAnalysisModal})));
import { AppSettingsButton } from './components/AppSettingsButton';
const CloudAdminPanel = lazyWithRetry(() => import('./components/CloudAdminPanel').then(m => ({ default: m.CloudAdminPanel })));
import { AnomalyRadar } from './components/AnomalyRadar';
import { InventoryDecision } from './components/InventoryDecision';
import { DiagnoseWorkbench } from './components/DiagnoseWorkbench';
import { buildRadarReport } from './utils/diagnosticRadar';
import { FileSpreadsheet, Info, Menu, X } from 'lucide-react';
import { saveToDB, loadFromDB, replaceImportedData } from './db';
import { trafficIndex, enrichTraffic, type TrafficPack } from './utils/traffic';
const reportsOnly = import.meta.env.VITE_STANDARD_REPORTS_ONLY === 'true';
const OperatingDesk = lazyWithRetry(() => import('./components/OperatingDesk'));
import {WorkbenchScope,useWorkbenchScope} from './components/WorkbenchScope';
import {atParent,scopeMatcher,resetScope,retainDates,scopeKey,hasScope} from './utils/workbenchScope';
const StockDashboard = lazyWithRetry(() => import('./components/StockDashboard'));
import {inventoryScope} from './utils/stockDashboard';
import { CLOUD_API_URL, CLOUD_ENABLED, clearCloudToken, fetchCloudFreshness, fetchCloudInventory, fetchCloudRows, fetchCloudTargets, getCloudToken, saveCloudToken } from './cloudData';
import { ImageHoverPreview } from './components/ImageHoverPreview';

const DEFAULT_DATA_START = '2025-01-01';
/** 稳定的空数组：避免每次渲染都造新引用，导致下游 useMemo 全部失效重算 */
const EMPTY_TARGETS: TargetRow[] = [];
const EMPTY_ROWS: DataRow[] = [];
const EMPTY_STOCK: InventoryRow[] = [];
/** 记住上次的粒度，刷新后不用重新点一次；第一次进来默认日度（看最新一天） */
const PERIOD_MODE_KEY = 'amazon-dashboard-period-mode';
const readStoredPeriodMode = (): PeriodMode => {
  try {
    const value = localStorage.getItem(PERIOD_MODE_KEY);
    return value === 'day' || value === 'week' || value === 'month' ? value : 'day';
  } catch {
    return 'day';
  }
};
const SAMPLE_HEADERS = '日期,ASIN,国家,店铺,负责人,销售额,销量,毛利润,广告花费,广告销售额,Sessions';
const downloadImportTemplate = () => {
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const csv = `\uFEFF${SAMPLE_HEADERS}\n${monthStart},B0SAMPLE01,美国,示例店铺,张三,12000,80,2400,1800,6500,4200\n`;
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url; link.download = '月度业绩导入模板.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const initialFilters: FilterState = {
  startDate: '',
  endDate: '',
  countries: [],
  shops: [],
  brands: [],
  managers: [],
  subCategories: [],
  parentAsins: [],
  childAsins: [],
  productNames: [],
  query: '',
  queryField: 'asin',
  queryFuzzy: true
};

const App: React.FC = () => {
  // Data States
  const [performanceData, setPerformanceData] = useState<DataRow[]>([]);
  const [weeklyData, setWeeklyData] = useState<DataRow[]>([]);
  const [targetData, setTargetData] = useState<TargetRow[]>([]);
  const [cloudTargetData, setCloudTargetData] = useState<TargetRow[]>([]);
  const [cloudTargetActive, setCloudTargetActive] = useState(false);
  const [inventoryData, setInventoryData] = useState<InventoryRow[]>([]);
  /** 云端库存快照原始行（fact_inventory） */
  const [cloudInventoryRaw, setCloudInventoryRaw] = useState<Record<string, unknown>[]>([]);
  /** 库存快照的业务日期（用于表格 3 的「数据时刻」提示） */
  const [localInventoryDate,setLocalInventoryDate]=useState('');
  const [cloudInventoryDate, setCloudInventoryDate] = useState('');
  const [refundData, setRefundData] = useState<RefundRow[]>([]);
  const [reviewData, setReviewData] = useState<ReviewRow[]>([]);
  const [searchTermData, setSearchTermData] = useState<SearchTermRow[]>([]); 
  const [productImageData, setProductImageData] = useState<ProductImageRow[]>([]);
  const [traffic, setTraffic] = useState<ReturnType<typeof trafficIndex> | null>(null);

  // UI States
  /**
   * 默认进站视图：日度 + 昨天 + 全选（不带任何维度筛选）。
   * 只有地址栏带了视图参数（分享链接）时才按链接还原——否则一律干净进入。
   */
  const [filters, setFilterState] = useState<FilterState>(() => {
      if (hasViewInUrl()) {
          const view = readViewFromUrl();
          return {
              ...initialFilters,
              ...view.filters,
              ...(view.from ? { startDate: view.from } : {}),
              ...(view.to ? { endDate: view.to } : {}),
          };
      }
      const yesterday = formatDate(new Date(Date.now() - 86400000));
      return { ...initialFilters, startDate: yesterday, endDate: yesterday };
  });
  const selectionEdited = useRef(false);
  const setFilters = useCallback<React.Dispatch<React.SetStateAction<FilterState>>>(value => {
      selectionEdited.current = true;
      setFilterState(value);
  }, []);
  const [dataStartDate, setDataStartDate] = useState(DEFAULT_DATA_START);
  const [dataEndDate, setDataEndDate] = useState('');
  const [lastImportedAt, setLastImportedAt] = useState<number | undefined>();
  /** 时间粒度：日 / 周 / 月。进站默认日度（分享链接带了粒度才用它） */
  const [currentOwners,setCurrentOwners]=useState(()=>!reportsOnly&&readViewFromUrl().currentOwners);
  const [periodMode, setPeriodModeState] = useState<PeriodMode>(() => readViewFromUrl().mode || 'day');
  const setPeriodMode = useCallback((mode: PeriodMode) => {
      selectionEdited.current = true;
      setPeriodModeState(mode);
  }, []);
  useEffect(() => {
      if (selectionEdited.current) syncViewToUrl(periodMode, filters,currentOwners);
  }, [periodMode, filters,currentOwners]);
  /** 聚焦路径：点 ASIN / 店铺等实体后，全站按它过滤，顶部面包屑逐级退出 */
  const [focusPath, setFocusPath] = useState<{ field: keyof FilterState; value: string; label: string }[]>([]);
  /** 维度筛选签名：用于判断「缓存/聚合结果」是否还对应当前筛选 */
  const dimensionSignature = useMemo(() => (
      ['countries', 'shops', 'brands', 'managers', 'subCategories', 'parentAsins', 'childAsins', 'productNames'] as (keyof FilterState)[]
  ).map(key => ((filters[key] as string[]) || []).join(',')).join('|')+'|'+(filters.query||'')+'|'+(filters.queryField||'asin')+'|'+(filters.queryFuzzy===false?'exact':'fuzzy'), [filters]);
  const hasActiveFilters = hasScope(filters);
  const isWeeklyMode = periodMode === 'week';
  const isDailyMode = periodMode === 'day';
  /** 毛利修正：FBA 国际运费已含在头程，领星算毛利时又扣了一次，勾选后加回来（默认开启） */
  const [addBackFbaFee, setAddBackFbaFee] = useState(() => {
    try {
      const stored = localStorage.getItem('amazon-dashboard-fba-fee-adjust');
      return stored === null ? true : stored === '1';
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try { localStorage.setItem('amazon-dashboard-fba-fee-adjust', addBackFbaFee ? '1' : '0'); } catch { /* 忽略 */ }
  }, [addBackFbaFee]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  /** 桌面端（≥1024px）独立记录是否折叠，和移动端抽屉互不影响 */
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
        const preference=localStorage.getItem('amazon-dashboard-sidebar-collapsed');
        return preference==null?window.matchMedia('(min-width:1024px) and (max-width:1279px)').matches:preference==='1';
    } catch {return false}
  });
  const [isDesktop, setIsDesktop] = useState(() => (typeof window === 'undefined' ? true : window.matchMedia('(min-width: 1024px)').matches));
  useEffect(() => {
    try { localStorage.setItem('amazon-dashboard-sidebar-collapsed', sidebarCollapsed ? '1' : '0'); } catch { /* 忽略 */ }
  }, [sidebarCollapsed]);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const onChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);


  const toggleSidebar = () => {
    if (isDesktop) setSidebarCollapsed(value => !value);
    else setSidebarOpen(value => !value);
  };
  const [showUploadModal, setShowUploadModal] = useState(false);
  const cloudFirst = (() => {
    try { return CLOUD_ENABLED && Boolean(getCloudToken()) && localStorage.getItem('amazon-dashboard-data-source') !== 'local'; }
    catch { return false; }
  })();
  const [isRestoringData, setIsRestoringData] = useState(() => !cloudFirst);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [persistenceError, setPersistenceError] = useState('');
  const [cloudToken, setCloudToken] = useState(() => CLOUD_ENABLED ? getCloudToken() : '');
  const [dataSource, setDataSource] = useState<'cloud' | 'local'>(() => {
    try { return localStorage.getItem('amazon-dashboard-data-source') === 'local' ? 'local' : 'cloud'; } catch { return 'cloud'; }
  });
  const useCloudData = CLOUD_ENABLED && Boolean(cloudToken) && dataSource === 'cloud';
  const [cloudTokenInput, setCloudTokenInput] = useState('');
  const [showCloudLogin, setShowCloudLogin] = useState(false);
  const [showCloudAdmin, setShowCloudAdmin] = useState(false);
  const [cloudRows, setCloudRows] = useState<DataRow[]>([]);
  /** 服务端聚合结果（KPI 首屏用）：{ key, current, last, year } */
  const [cloudRowsRange, setCloudRowsRange] = useState('');
  const [cloudTargetRange, setCloudTargetRange] = useState('');

  /**
   * 图片对照表。父体本身没有图，所以额外传入业绩明细，
   * 让「父 ASIN」能沿用其销量最高子体的图片。
   */
  const [cloudImages,setCloudImages] = useState<ProductImageRow[]>([]);
  const [inventoryMessage,setInventoryMessage] = useState('');
  const [cloudConnected, setCloudConnected] = useState(false);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudStatus, setCloudStatus] = useState('');
  const [cloudReadFailed, setCloudReadFailed] = useState(false);
  /** 云端数据截止日（正常状态不占用版面，显示在设置面板里） */
  const [cloudCutoff, setCloudCutoff] = useState('');
  /** 最近一次成功同步的时间，同样收在设置面板 */
  const [cloudLastSync, setCloudLastSync] = useState('');

  useEffect(() => {
    const view = readViewFromUrl();
    if (!useCloudData || selectionEdited.current || view.from || view.to || !cloudCutoff) return;
    if (!view.mode) setPeriodModeState('day');
    setFilterState(prev => prev.startDate !== cloudCutoff || prev.endDate !== cloudCutoff
      ? { ...prev, startDate: cloudCutoff, endDate: cloudCutoff }
      : prev);
  }, [useCloudData, cloudCutoff]);

  useEffect(() => {
    if (selectionEdited.current || useCloudData || hasViewInUrl()) return;
    setPeriodModeState('month');
    if (!performanceData.length) return;
    const lastDate = performanceData.reduce((latest, row) => row.date > latest ? row.date : latest, "");
    const last = new Date(lastDate + "T00:00:00");
    const end = formatDate(new Date(last.getFullYear(), last.getMonth() + 1, 0));
    setFilterState(prev => ({ ...prev, startDate: lastDate.slice(0, 7) + "-01", endDate: end }));
  }, [performanceData, useCloudData]);

  /** 浏览器前进/后退 → 还原当时视图 */
  useEffect(() => {
    const onPop = () => {
      const view = readViewFromUrl();
      selectionEdited.current = false;
      setCurrentOwners(!reportsOnly&&view.currentOwners);
      setPeriodModeState(view.mode || "day");
      const yesterday = formatDate(new Date(Date.now() - 86400000));
      setFilterState({
        ...initialFilters,
        startDate: yesterday,
        endDate: yesterday,
        ...view.filters,
        ...(view.from ? { startDate: view.from } : {}),
        ...(view.to ? { endDate: view.to } : {}),
      });
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /** 聚焦某个实体（ASIN / 店铺 / 负责人…）：写入对应筛选 + 记到面包屑 */
  const focusEntity = (field: keyof FilterState, value: string, label?: string) => {
    if (!value || value === '-' || value.startsWith('共 ')) return;
    setFocusPath(prev => [...prev.filter(item => item.field !== field), { field, value, label: label || value }]);
    setFilters(prev => ({ ...prev, [field]: [value] } as FilterState));
  };

  const blurEntity = (field: keyof FilterState) => {
    setFocusPath(prev => prev.filter(item => item.field !== field));
    setFilters(prev => ({ ...prev, [field]: [] } as FilterState));
  };

  const clearAllFocus = () => {
    const fields = focusPath.map(item => item.field);
    setFocusPath([]);
    if (!fields.length) return;
    setFilters(prev => {
      const next = { ...prev } as FilterState;
      for (const field of fields) (next as unknown as Record<string, string[]>)[field as string] = [];
      return next;
    });
  };

  /** 键盘：? 快捷键表 · g d/w/m 切粒度 · Esc 退出聚焦 */
  useEffect(() => {
    let pendingG = false;
    let timer = 0;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (!isDesktop && sidebarOpen) {
        if (event.key === 'Escape') setSidebarOpen(false);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === '?') {
        event.preventDefault();
        setShortcutsOpen(value => !value);
        return;
      }
      if (event.key === 'Escape') {
        clearAllFocus();
        return;
      }
      if (event.key === 'g') {
        pendingG = true;
        window.clearTimeout(timer);
        timer = window.setTimeout(() => { pendingG = false; }, 1200);
        return;
      }
      if (pendingG && (event.key === 'd' || event.key === 'w' || event.key === 'm')) {
        pendingG = false;
        setPeriodMode(event.key === 'd' ? 'day' : event.key === 'w' ? 'week' : 'month');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusPath, isDesktop, sidebarOpen]);
  const [cloudRefreshTick, setCloudRefreshTick] = useState(0);
  /** 区间 → 云端结果缓存：5 分钟内切回同一区间直接命中，不再等三次接口 */
  const cloudRangeCache = useRef(new Map<string, { at: number; rows: DataRow[]; targets: Awaited<ReturnType<typeof fetchCloudTargets>>; latestDate: string; status: string }>());
  type HomeView = 'manage' | 'operate' | 'overview' | 'diagnose';
  const [homeView, setHomeView] = useState<HomeView>(() => {
    if(reportsOnly)return 'overview';
    if(location.hash.startsWith('#item='))return 'operate';
    try {
      const v = localStorage.getItem('telos-desk-view') as HomeView;
      if (['manage','operate','overview','diagnose'].includes(v)) return v;
    } catch { /* 无本地存储 */ }
    return 'manage';
  });
  useEffect(() => {
    if (reportsOnly) return;
    try { localStorage.setItem('telos-desk-view', homeView); } catch { /* 忽略 */ }
  }, [homeView]);
  const [diagnoseTab, setDiagnoseTab] = useState<'cards' | 'waterfall' | 'matrix' | 'stock'>(() => {
    try {
      const value = sessionStorage.getItem('amazon-dashboard-diagnose-tab');
      return value === 'waterfall' || value === 'matrix' || value === 'stock' || value === 'cards' ? value : 'cards';
    } catch {
      return 'cards';
    }
  });
  // 各工作区及专题分别保留筛选。全站共用日期和时间粒度。
  const block=homeView==='diagnose'?diagnoseTab:homeView;
  const savedScopes=useRef(new Map<string,FilterState>());
  const switchBlock=(view:HomeView,tab=diagnoseTab)=>{
      const next=view==='diagnose'?tab:view;
      if(next!==block){
          savedScopes.current.set(block,filters);
          const restored=savedScopes.current.get(next);
          setFilters(restored?retainDates(restored,filters):resetScope(filters));
          setFocusPath([]);
      }
      setHomeView(view);
      setDiagnoseTab(tab);
  };
  const openDiagnoseTab = (tab: 'cards' | 'waterfall' | 'matrix' | 'stock') => {
    switchBlock('diagnose',tab);
    try { sessionStorage.setItem('amazon-dashboard-diagnose-tab', tab); } catch { /* 隐私模式忽略 */ }
  };
  /** 云端管理面板打开时定位到哪个 tab（图片上传浮层点进来时用） */
  const [adminInitialTab, setAdminInitialTab] = useState<'images' | undefined>(undefined);
  /** 图片上传是后台任务：面板关掉也要能看到进度 */
  const [uploadTask, setUploadTask] = useState(getImageUploadState());
  useEffect(() => subscribeImageUpload(setUploadTask), []);
  /** 数据源：云端 / 本地导入（记住选择） */
  useEffect(() => {
    try { localStorage.setItem('amazon-dashboard-data-source', dataSource); } catch { /* 忽略 */ }
  }, [dataSource]);

  /** 趋势用的长历史（服务端按日/周/月聚合）：点开趋势时不再只有当前区间 */
  const [trendHistory, setTrendHistory] = useState<{ day: DataRow[]; month: DataRow[]; week: DataRow[] }>({ day: [], month: [], week: [] });
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  // 驾驶台使用可分组的短期明细，长序列仅在报表和详情需要时加载。
  const hasCloudRows = Boolean(cloudRowsRange) && (homeView==='overview'||detailModalOpen);
  useEffect(() => {
    if (!CLOUD_ENABLED || !cloudToken || !cloudConnected || !hasCloudRows || dataSource !== "cloud") return;
    let cancelled = false;
    void (async () => {
      try {
        const headers = { Authorization: `Bearer ${cloudToken}` };
        const [dayResponse, monthResponse, weekResponse] = await Promise.all([
          fetch(CLOUD_API_URL + '/api/trend?mode=day&periods=31', { headers }),
          fetch(CLOUD_API_URL + '/api/trend?mode=month&periods=24', { headers }),
          fetch(CLOUD_API_URL + '/api/trend?mode=week&periods=12', { headers }),
        ]);
        const day = dayResponse.ok ? await dayResponse.json() : null;
        const month = monthResponse.ok ? await monthResponse.json() : null;
        const week = weekResponse.ok ? await weekResponse.json() : null;
        if (cancelled) return;
        setTrendHistory({
          day: Array.isArray(day?.rows) ? day.rows : [],
          month: Array.isArray(month?.rows) ? month.rows : [],
          week: Array.isArray(week?.rows) ? week.rows : [],
        });
      } catch { /* 失败就退回当前区间数据 */ }
    })();
    return () => { cancelled = true; };
  }, [cloudConnected, cloudToken, hasCloudRows, dataSource, cloudRefreshTick]);

  /**
   * 趋势长历史同样是领星原值（不含前端「毛利修正」开关），
   * 统一在这里补一次修正，保证趋势线、KPI、明细表是同一个毛利口径。
   */
  const trendHistoryCorrected = useMemo(() => ({
    day: applyFbaFeeCorrection(trendHistory.day, addBackFbaFee),
    month: applyFbaFeeCorrection(trendHistory.month, addBackFbaFee),
    week: applyFbaFeeCorrection(trendHistory.week, addBackFbaFee),
  }), [trendHistory, addBackFbaFee]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Modal States
  const [detailStock,setDetailStock]=useState<InventoryRow[]>();
  const [detailType, setDetailType] = useState<'PL' | 'Traffic' | 'Inventory'>('PL');
  const [detailReady, setDetailReady] = useState(false);
  
  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [refundOverrideFilters, setRefundOverrideFilters] = useState<Partial<FilterState> | null>(null);

  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [keywordModalOpen, setKeywordModalOpen] = useState(false); 
  const [calculatorModalOpen, setCalculatorModalOpen] = useState(false);
  
  const [calculatorParams, setCalculatorParams] = useState<{ product?: string, country?: string }>({});

  // --- 1. Load Data from DB on Startup ---
  useEffect(() => {
      const restoreData = async () => {
          if (!cloudFirst) setIsRestoringData(true);
          try {
              const [monthly, weekly, targets, inv, savedFilters] = await Promise.all([
                  loadFromDB('monthly'),
                  loadFromDB('weekly'),
                  loadFromDB('targets'),
                  loadFromDB('inventory'),
                  loadFromDB('meta'),
              ]);

              const pack = await loadFromDB('traffic').catch(()=>null);
              if (pack) {
                  try { setTraffic(trafficIndex(pack as TrafficPack)); }
                  catch { setPersistenceError('领星补数文件无效，已使用原表。'); }
              }
              if (monthly) setPerformanceData(monthly);
              if (weekly) setWeeklyData(weekly);
              if (targets) setTargetData(targets);
              if (inv) setInventoryData(inv);
              
              const meta = savedFilters as AppMeta | null;
              if (meta?.dataStartDate) setDataStartDate(meta.dataStartDate);
              if (meta?.dataEndDate) setDataEndDate(meta.dataEndDate);
              if (meta?.inventoryDate) setLocalInventoryDate(meta.inventoryDate);
              if (meta?.lastImportedAt) setLastImportedAt(meta.lastImportedAt);

          } catch (e) {
              console.error("Error restoring data from DB", e);
              setRestoreFailed(true);
              setPersistenceError(`本地数据读取失败：${String(e)}。请勿重新导入以免覆盖原有数据。`);
          } finally {
              setIsRestoringData(false);
          }
      };
      restoreData();
  }, []);

  /**
   * 退款 / 评价 / 商品图片三张表只服务弹窗和缩略图，体积却最大。
   * 放到首屏之后再读，避免它们把「云端数据请求」和第一屏一起拖住。
   */
  useEffect(() => {
      let cancelled = false;
      const loadAuxiliary = async () => {
          const [refunds, reviews, productImages] = await Promise.all([
              loadFromDB('refunds').catch(() => null),
              loadFromDB('reviews').catch(() => null),
              loadFromDB('product_images').catch(() => null),
          ]);
          if (cancelled) return;
          if (refunds) setRefundData(refunds);
          if (reviews) setReviewData(reviews);
          if (productImages?.length) setProductImageData(productImages);
      };
      const timer = window.setTimeout(loadAuxiliary, 0);
      return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
      if (!CLOUD_ENABLED) return;
      const timer = window.setInterval(() => setCloudRefreshTick(value => value + 1), 15 * 60 * 1000);
      return () => window.clearInterval(timer);
  }, []);

  // 记住上次的粒度；没有云端密码时回到月度，避免刷新后停在一个没有数据的日度视图
  useEffect(() => {
      try { localStorage.setItem(PERIOD_MODE_KEY, periodMode); } catch { /* 忽略隐私模式下的写入失败 */ }
  }, [periodMode]);

  useEffect(() => {
      if (!useCloudData) {
          setCloudLoading(false);
          setCloudConnected(false);
          setCloudStatus('');
          cloudRangeCache.current.clear();
          return;
      }
      const controller = new AbortController();
      const { signal } = controller;
      const { startDate, endDate } = filters;
      const key = startDate + "|" + endDate;
      const refresh = async () => {
          setCloudLoading(true);
          setCloudReadFailed(false);
          try {
              const now = Date.now();
              const cache = cloudRangeCache.current;
              for (const [previousKey, entry] of cache) {
                  if (now - entry.at >= 5 * 60 * 1000) cache.delete(previousKey);
              }
              const applyRows = (rows: DataRow[]) => {
                  setCloudRows(rows);
                  setCloudRowsRange(key);
              };
              const applyTargets = (targets: Awaited<ReturnType<typeof fetchCloudTargets>> | null) => {
                  setCloudTargetData(targets?.rows ?? EMPTY_TARGETS);
                  setCloudTargetActive(targets?.active ?? false);
                  setCloudTargetRange(key);
              };
              const cached = cache.get(key);
              if (cached) {
                  applyRows(cached.rows);
                  applyTargets(cached.targets);
                  setCloudConnected(true);
                  setCloudCutoff(cached.latestDate);
                  setCloudStatus(cached.status);
                  return;
              }
              const freshnessPromise = fetchCloudFreshness(cloudToken, signal);
              const targetsPromise = fetchCloudTargets(startDate, endDate, cloudToken, signal).catch(() => null).then(targets => {
                  if (!signal.aborted) applyTargets(targets);
                  return targets;
              });
              let comparisonFailed = false;
              const rowsPromise = fetchCloudRows(startDate, endDate, cloudToken, signal, rows => {
                  if (!signal.aborted) applyRows(rows);
              }, freshnessPromise, () => { comparisonFailed = true; }).then(rows => {
                  if (!signal.aborted) applyRows(rows);
                  return { rows, error: null };
              }, error => ({ rows: null, error }));
              const freshness = await freshnessPromise;
              if (signal.aborted) return;
              if (!freshness.latest_date) throw new Error("云端尚无数据");
              setCloudConnected(true);
              setCloudCutoff(freshness.latest_date);
              const syncStatus = freshness.latestRun?.status === "failed" ? "云端最近一次同步失败，数据截至 " + freshness.latest_date : "";
              setCloudStatus(syncStatus);
              setCloudLastSync(freshness.latestRun?.finished_at
                  ? new Date(freshness.latestRun.finished_at).toLocaleString("zh-CN", { hour12: false }) : "");
              const [result, targets] = await Promise.all([rowsPromise, targetsPromise]);
              if (signal.aborted) return;
              if (result.error) throw result.error;
              if (!result.rows) return;
              const status = [syncStatus, comparisonFailed ? "部分同环比数据读取失败" : "", targets === null ? "云端目标读取失败，请稍后重试" : ""].filter(Boolean).join(" · ");
              setCloudStatus(status);
              if (targets && !comparisonFailed && result.rows.length <= 50000) {
                  const oldest = cache.keys().next().value;
                  if (cache.size >= 2 && oldest !== undefined) cache.delete(oldest);
                  cache.set(key, { at: now, rows: result.rows, targets, latestDate: freshness.latest_date, status });
              }

          } catch (error) {
              if (signal.aborted) return;
              const message = error instanceof Error ? error.message : String(error);
              setCloudReadFailed(true);
              if (message.includes("密码不正确")) {
                  setCloudConnected(false);
                  setCloudRowsRange('');
                  setCloudTargetRange('');
                  setCloudCutoff('');
                  cloudRangeCache.current.clear();
              }
              setCloudStatus("云端读取失败：" + message);
          } finally {
              if (!signal.aborted) setCloudLoading(false);
          }
      };
      void refresh();
      return () => controller.abort();
  }, [cloudToken, filters.startDate, filters.endDate, useCloudData, cloudRefreshTick]);

  const refreshCloud = () => {
      cloudRangeCache.current.clear();
      setCloudRefreshTick(value => value + 1);
  };
  const connectCloud = () => {
      const token = cloudTokenInput.trim();
      if (!token) return;
      cloudRangeCache.current.clear();
      setCloudRowsRange("");
      setCloudTargetRange("");
      setCloudCutoff("");
      setCloudStatus('');
      setCloudLastSync('');
      setTrendHistory({ day: [], month: [], week: [] });
      setCloudConnected(false);
      saveCloudToken(token);
      setDataSource('cloud');
      setCloudToken(token);
      setCloudRefreshTick(value => value + 1);
      setShowCloudLogin(false);
      setCloudTokenInput('');
  };
  const disconnectCloud = () => {
      cloudRangeCache.current.clear();
      setCloudTargetRange('');
      clearCloudToken();
      setDataSource('local');
      setCloudToken('');
      setCloudConnected(false);
      setCloudRows([]);
      setCloudTargetData([]);
      setCloudTargetActive(false);
      setCloudRowsRange('');
      setCloudStatus('');
      setCloudCutoff('');
      loadFromDB('meta').then((meta: AppMeta | null) => {
          setDataEndDate(meta?.dataEndDate || '');
          setLastImportedAt(meta?.lastImportedAt);
      }).catch(error => setPersistenceError(`读取本地状态失败：${String(error)}`));
  };

  useEffect(()=>{
      if (!CLOUD_ENABLED || !cloudToken || !cloudConnected || dataSource!=='cloud') {
          setCloudInventoryRaw([]);setCloudInventoryDate('');setCloudImages([]);setInventoryMessage('');
          return;
      }
      const controller=new AbortController();
      const signal=controller.signal;
      setInventoryMessage('正在核对库存快照…');
      fetchCloudInventory(cloudToken,signal).then(({rows,date})=>{
          if(signal.aborted)return;
          setCloudInventoryRaw(rows);setCloudInventoryDate(date);setInventoryMessage('');
      }).catch(e=>{if(!signal.aborted)setInventoryMessage('库存读取失败 · '+e.message);});
      fetch(CLOUD_API_URL+'/api/product-images',{headers:{Authorization:'Bearer '+cloudToken},signal})
        .then(r=>r.ok?r.json():null).then(p=>{if(!signal.aborted && Array.isArray(p?.rows))setCloudImages(p.rows)})
        .catch(()=>{ /* 库存图片仍可用 */ });
      return ()=>controller.abort();
  },[cloudToken,cloudConnected,cloudRefreshTick,dataSource]);

  // 历史经营分析只查所选期末的快照。
  const stockAsOf=!reportsOnly&&useCloudData&&cloudCutoff&&filters.endDate<cloudCutoff?filters.endDate:'';
  const [pastStock,setPastStock]=useState<{date:string;rows:InventoryRow[];message:string}>();
  useEffect(()=>{
      setPastStock(undefined);
      if(!stockAsOf||!cloudToken)return;
      const controller=new AbortController();
      fetchCloudInventory(cloudToken,controller.signal,stockAsOf).then(({date,rows})=>{
          if(!controller.signal.aborted)setPastStock({date,rows:cloudInventoryToRows(rows),message:''});
      }).catch(e=>{
          if(!controller.signal.aborted)setPastStock({date:stockAsOf,rows:[],message:e.message});
      });
      return ()=>controller.abort();
  },[stockAsOf,cloudToken,cloudRefreshTick]);
  const past=stockAsOf&&pastStock?.date===stockAsOf?pastStock:undefined;
  const visibleCloudRows = cloudRowsRange === `${filters.startDate}|${filters.endDate}` ? cloudRows : EMPTY_ROWS;
  /** 云端库存读失败时不能混入本地库存 */
  const cloudInventoryRows = useMemo(() => cloudInventoryToRows(cloudInventoryRaw), [cloudInventoryRaw]);
  const rawInventory = stockAsOf ? past?.rows||EMPTY_STOCK : useCloudData ? cloudInventoryRows : inventoryData;
  const effectiveInventory = useMemo(()=>collapseEuSharedInventory(rawInventory),[rawInventory]);
  const baseDaily = useMemo(()=>useCloudData ? enrichTraffic(visibleCloudRows,traffic,'day',cloudCutoff) : EMPTY_ROWS,
      [visibleCloudRows,traffic,cloudCutoff,useCloudData]);
  const basePerformance = useMemo(()=>useCloudData ? baseDaily : enrichTraffic(performanceData,traffic,'month',dataEndDate),
      [baseDaily,useCloudData,performanceData,traffic,dataEndDate]);
  const baseWeekly = useMemo(()=>useCloudData ? baseDaily : enrichTraffic(weeklyData,traffic,'week',dataEndDate),
      [baseDaily,useCloudData,weeklyData,traffic,dataEndDate]);
  const importTraffic = async (file:File|null) => {
      if(file && file.size>80000000) throw Error('补数文件超过 80 MB');
      const pack = file ? JSON.parse(await file.text()) as TrafficPack : null;
      const index = file ? trafficIndex(pack) : null;
      if(index){
          const matches = useCloudData ? enrichTraffic(visibleCloudRows,index,'day',cloudCutoff)
            : [...enrichTraffic(performanceData,index,'month',dataEndDate),...enrichTraffic(weeklyData,index,'week',dataEndDate)];
          if(!matches.some(r=>r.traffic_source)) throw Error('当前数据无匹配项，请检查截止日期、站点、店铺及销量');
      }
      await saveToDB('traffic',pack);
      setTraffic(index);
      return pack ? '本机补数已更新，共 '+pack.rows.length+' 条日明细。' : '已恢复原始数据。';
  };
  // 「毛利修正」：勾选后把 FBA 国际运费加回毛利（该费用已含在头程，领星又扣了一次）
  const displayPerformanceData = useMemo(() => applyFbaFeeCorrection(basePerformance, addBackFbaFee), [basePerformance, addBackFbaFee]);
  const displayWeeklyData = useMemo(() => applyFbaFeeCorrection(baseWeekly, addBackFbaFee), [baseWeekly, addBackFbaFee]);
  /** 日粒度只在云端可用：云端 fact_daily 是真正的按天数据，本地导入的月报/周报没有日粒度 */
  const displayDailyData = useMemo(() => applyFbaFeeCorrection(baseDaily, addBackFbaFee), [baseDaily, addBackFbaFee]);
  const rangeKey = filters.startDate + "|" + filters.endDate;
  const displayTargetData = useCloudData && cloudTargetActive && cloudTargetRange === rangeKey ? cloudTargetData : useCloudData ? EMPTY_TARGETS : targetData;
  const managing=!reportsOnly;
  const inventoryDate=stockAsOf?(past?.rows.length?past.date:''):useCloudData?cloudInventoryDate:localInventoryDate;
  const effectiveCutoff = useCloudData ? cloudCutoff : dataEndDate;

  /** 库存行的负责人/品牌从业绩数据补全（库存快照本身不带这两个维度） */
  const inventoryWithMeta = useMemo(()=>assignInventory(effectiveInventory,displayPerformanceData),[effectiveInventory,displayPerformanceData]);
  const scopedDailyData = useMemo(()=>attachSku(displayDailyData,inventoryWithMeta),[displayDailyData,inventoryWithMeta]);
  const scopedPerformanceData = useMemo(()=>attachSku(displayPerformanceData,inventoryWithMeta),[displayPerformanceData,inventoryWithMeta]);
  const scopedWeeklyData = useMemo(()=>attachSku(displayWeeklyData,inventoryWithMeta),[displayWeeklyData,inventoryWithMeta]);
  const scopedTargetData = useMemo(()=>attachSku(displayTargetData,inventoryWithMeta),[displayTargetData,inventoryWithMeta]);
  const matchScope=useMemo(()=>managing?scopeMatcher(filters):undefined,[managing,filters]);
  const matchingTargets = useMemo(() => scopedTargetData.filter(matchScope||((row)=>targetMatchesFilters(row, filters))), [scopedTargetData, filters, matchScope]);
  const periodTargets=useMemo(()=>{
      const from=filters.startDate.slice(0,7),to=filters.endDate.slice(0,7);
      return matchingTargets.filter(row=>row.month>=from&&row.month<=to);
  },[matchingTargets,filters.startDate,filters.endDate]);
  const activeRawData = useCloudData ? scopedDailyData : scopedPerformanceData;
  const productImageLookup = useMemo<ProductImageLookup>(() => {
      const photos:ProductImageRow[]=[];
      if(useCloudData) for(const r of cloudInventoryRaw){
          if(typeof r.pic_url==='string' && /^https?:\/\//i.test(r.pic_url))
              photos.push({sku:String(r.msku||''),asin:String(r.asin||''),product_name:String(r.product_name||''),image_url:r.pic_url});
      }
      return buildProductImageLookup([...photos,...(useCloudData?cloudImages:productImageData)],displayPerformanceData);
  },[productImageData,cloudImages,cloudInventoryRaw,displayPerformanceData,useCloudData]);

  // --- 2. Save Filters + data coverage when they change ---
  useEffect(() => {
      if (!isRestoringData && !cloudConnected && performanceData.length > 0 && filters.startDate) {
          const meta: AppMeta = {
              filters,
              dataStartDate,
              inventoryDate:localInventoryDate,
              dataEndDate,
              lastImportedAt,
          };
          saveToDB('meta', meta).catch(e => setPersistenceError(`筛选设置保存失败：${String(e)}`));
      }
  }, [filters, dataStartDate, dataEndDate, localInventoryDate, lastImportedAt, isRestoringData, performanceData, cloudConnected]);


  // --- Handlers ---
  const handleDataUpload = async (slots: UploadSlots, coverage: DataCoverage): Promise<DataUploadResult | undefined> => {
    if (!slots.monthly) return undefined;
    const debugs: DataUploadResult['reports'] = [];
    const { parseMonthlyPerformance, parseWeeklyPerformance, parseTargetData, parseInventoryData, parseRefundData, parseReviewData, parseProductImageData } = await import('./dataLoader');
    const monthlyRes = await parseMonthlyPerformance(slots.monthly);
    if (!monthlyRes.data.length) throw new Error('月度业绩表没有有效数据，请检查表头和日期。');
    for (const field of ['sales_amount', 'sales_quantity', 'gross_profit', 'child_asin']) {
        if (!monthlyRes.debug.mappedColumns[field]) throw new Error(`月度业绩表缺少必需字段：${field}。请先下载模板核对表头。`);
    }
    debugs.push(monthlyRes.debug);
    const parseOptional = async <T,>(file: File | null, parser: (file: File) => Promise<{data: T[]; debug: DataUploadResult['reports'][number]}>) => {
        if (!file) return [] as T[];
        const result = await parser(file);
        if (!result.data.length) throw new Error(`${file.name} 没有有效数据，请检查表头。`);
        debugs.push(result.debug);
        return result.data;
    };
    const newWeekly = await parseOptional(slots.weekly, parseWeeklyPerformance);
    const parsedTargets = await parseOptional(slots.target, parseTargetData);
    const newTargets = slots.target ? enrichTargetData(parsedTargets, monthlyRes.data) : targetData;
    const newInventory = await parseOptional(slots.inventory, parseInventoryData);
    const newRefunds = await parseOptional(slots.refund, parseRefundData);
    const newReviews = await parseOptional(slots.review, parseReviewData);
    const newImages = await parseOptional(slots.productImages, parseProductImageData);

    let newFilters = filters;
    {
        const dates = monthlyRes.data.map(d => d.date).sort();
        const lastDate = dates[dates.length - 1];
        const [y, m] = lastDate.split('-').map(Number);
        const lastMonthStart = new Date(y, m - 1, 1);
        const lastMonthEnd = new Date(y, m, 0);

        const fmt = (d: Date) => `${d.getFullYear()}-${(d.getMonth()+1).toString().padStart(2,'0')}-${d.getDate().toString().padStart(2,'0')}`;

        newFilters = {
            ...initialFilters,
            startDate: fmt(lastMonthStart),
            endDate: fmt(lastMonthEnd)
        };
    }
    const nextMeta: AppMeta = {
        filters: newFilters,
        dataStartDate: coverage.dataStartDate || DEFAULT_DATA_START,
        dataEndDate: coverage.dataEndDate,
        inventoryDate:slots.inventory?.name.match(/(20\d{2})(\d{2})(\d{2})(?=-|\.)/)?.slice(1).join('-'),
        lastImportedAt: Date.now(),
    };
    return {
        reports: debugs,
        missingOptional: listMissingOptionalSlots(slots).filter(label => label !== '全年目标表' || (!targetData.length && !cloudTargetActive)),
        unrecognizedNames: [],
        commit: async () => {
            await replaceImportedData({ monthly: monthlyRes.data, weekly: newWeekly, targets: newTargets,
                inventory: newInventory, refunds: newRefunds, reviews: newReviews,
                product_images: newImages, meta: nextMeta });
            setPersistenceError('');
            resetTrendChartMetricsSelection();
            setSearchTermData([]);
            setPerformanceData(monthlyRes.data);
            setWeeklyData(newWeekly);
            setTargetData(newTargets);
            setInventoryData(newInventory);
            setLocalInventoryDate(nextMeta.inventoryDate||'');
            setRefundData(newRefunds);
            setReviewData(newReviews);
            setProductImageData(newImages);
            setPeriodMode('month');
            setFilters(newFilters);
            setDataStartDate(nextMeta.dataStartDate);
            setDataEndDate(nextMeta.dataEndDate);
            setLastImportedAt(nextMeta.lastImportedAt);
        },
    };
  };

  const handleLoadSample = async () => {
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const previousMonth = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}-01`;
      const csv = `\uFEFF${SAMPLE_HEADERS}\n${previousMonth},B0SAMPLE01,美国,示例店铺,张三,10500,70,2100,1600,5700,3800\n${currentMonth},B0SAMPLE01,美国,示例店铺,张三,12000,80,2400,1800,6500,4200\n`;
      const file = new File([csv], '月度业绩脱敏样例.csv', {type: 'text/csv'});
      const slots: UploadSlots = { monthly: file, weekly: null, target: null, inventory: null, refund: null, review: null, productImages: null };
      try {
          const prepared = await handleDataUpload(slots, {dataStartDate: previousMonth, dataEndDate: formatDate(now)});
          await prepared?.commit();
      } catch (e) { setPersistenceError(`样例加载失败：${String(e)}`); }
  };

  const handleOpenCalculator = (product?: string, country?: string) => {
      setCalculatorParams({ product, country });
      setCalculatorModalOpen(true);
  };

  const handleOpenRefundAnalysis = (overrides?: Partial<FilterState>) => {
      setRefundOverrideFilters(overrides || null);
      setRefundModalOpen(true);
  };


  const handleOpenDetailByType = (type: 'PL' | 'Traffic' | 'Inventory') => {
      setDetailType(type);
      setDetailReady(true);
      setDetailModalOpen(true);
  };

  const handleLoadSnapshot = (snapshot: FilterSnapshot) => {
      setPeriodMode(snapshot.periodMode || (snapshot.isWeeklyMode ? 'week' : 'month'));
      // 用 setTimeout 确保 mode 切换已生效再设 filters
      setFilters(snapshot.filters);
  };

  const handleSetPeriodMode = (mode:PeriodMode) => {
      if(mode===periodMode || (mode==='day' && !useCloudData))return;
      const anchor=effectiveCutoff && filters.endDate>effectiveCutoff ? effectiveCutoff : filters.endDate;
      if(!anchor)return;
      const d=new Date(anchor+'T00:00:00');
      const {start,end}=mode==='week'?getBusinessWeekDateRange(d):mode==='day'?{start:d,end:d}:
        {start:new Date(d.getFullYear(),d.getMonth(),1),end:new Date(d.getFullYear(),d.getMonth()+1,0)};
      setPeriodMode(mode);
      setFilters(prev=>({...prev,startDate:formatDate(start),endDate:formatDate(end)}));
  };

  // --- Processing Logic ---
  
  const reassign=currentOwners&&(homeView==='manage'||homeView==='operate');
  const processedData = useMemo(() => {
      if (!(activeRawData.length || !useCloudData && scopedWeeklyData.length) || !filters.startDate || !filters.endDate) return null;
      const periods = calculatePeriodDates(filters.startDate, filters.endDate);
      const defaultGranularity = useCloudData ? "day" : "month";
      const { start, end } = periods.current;
      const progress = getPeriodProgress(start, end, effectiveCutoff);
      let basis:ReturnType<typeof currentAssignments>|undefined;
      const select = (period: typeof periods.current, through=period.end) => {
          const from=formatDate(period.start),to=formatDate(through);
          const read = (source:DataRow[], grain:PeriodMode) => {
              const pool=source.filter(row=>row.date>=from && row.date<=to);
              const complete=hasPeriodCoverage(pool,period.start,through,effectiveCutoff,grain);
              const dates=new Map<string,boolean>();
              const within=(row:DataRow)=>{
                  const key=(row.granularity||grain)+row.date;
                  if(!dates.has(key))dates.set(key,rowWithinPeriod(row,period,effectiveCutoff,grain));
                  return dates.get(key);
              };
              // Group comparison rows before manager/parent filters, never rewrite source facts.
              const assigned=basis?pool.map(basis.apply):pool;
              const rows=(matchScope?assigned.filter(matchScope):filterData(assigned,period,filters)).filter(within);
              const assignments=reassign&&period===periods.current&&complete?currentAssignments(pool.filter(within)):undefined;
              return {rows,complete,grain,assignments};
          };
          const main=read(activeRawData,defaultGranularity);
          if(useCloudData || main.complete) return main;
          const weekly=read(scopedWeeklyData,'week');
          return weekly.complete || !main.rows.length ? weekly : main;
      };
      const selected=select(periods.current,progress.through||end);
      basis=selected.assignments;
      const throughDate=progress.through&&formatDate(progress.through);
      const useStock=inventoryDate && throughDate && ((managing&&inventoryDate===throughDate) ||
          (throughDate===effectiveCutoff && inventoryDate>=effectiveCutoff));
      const currentRows = useStock?applyStockSnapshot(selected.rows,effectiveInventory):selected.rows;
      const hasCoverage=!!progress.through && selected.complete;
      const compare=(period:typeof periods.current)=>{
          const empty={rows:[] as DataRow[],averageRows:[] as DataRow[],average:null,period};
          if(!hasCoverage)return empty;
          const same=alignedRange(periods.current,period,progress.through);
          if(same){
              const exact=select(same);
              if(exact.complete)return {...empty,rows:exact.rows,period:same};
          }
          if(progress.ratio===1 || start.getDate()!==1 || start.getMonth()!==end.getMonth() ||
             end.getDate()!==new Date(end.getFullYear(),end.getMonth()+1,0).getDate())return empty;
          // A full archived month can only serve as a daily average. Never feed it into anomaly totals.
          const whole=select(period);
          return {...empty,averageRows:whole.complete?whole.rows:[],average:whole.complete && whole.rows.length?aggregateData(whole.rows):null};
      };
      const prior=compare(periods.last), annual=compare(periods.year);
      const lastRows=prior.rows;
      const yearRows=annual.rows;
      if(!currentRows.length&&(homeView==='overview'||!lastRows.length&&!yearRows.length))return null;
      const current = aggregateData(currentRows);
      const last = lastRows.length ? aggregateData(lastRows) : null;
      const year = yearRows.length ? aggregateData(yearRows) : null;
      const target = getDailyAllocatedTarget(periodTargets, start, end, initialFilters, false);
      const elapsedTarget = hasCoverage && progress.through
          ? getDailyAllocatedTarget(periodTargets, start, progress.through, initialFilters, false)
          : null;

      // Inventory (Snapshot logic usually, here simplified filter)
      const invRows = managing?inventoryScope(inventoryWithMeta,currentRows,filters):filterInventoryData(inventoryWithMeta, filters);
      const inventory = aggregateInventoryData(invRows);

      const dataCompleteness = analyzeDataCompleteness(currentRows, lastRows, yearRows, periods);
      const targetWarnings = analyzeTargetCompleteness(matchingTargets, periods.current.start, periods.current.end);
      
      const warnings = [...(hasCoverage && progress.ratio===1 ? dataCompleteness.warnings : []), ...targetWarnings];
      if (progress.through && !hasCoverage) warnings.unshift("所选区间存在缺日或归档粒度不足，实际值仅含可用数据");

      return {
          current,
          last,
          year,
          target,
          inventory,
          periods,
          warnings,
          currentRows,
          lastRows,
          comparable:lastRows,
          stockDate:useStock?inventoryDate:null,
          comparison:[
            {label:'环比',period:prior.period,base:last??prior.average,daily:!!prior.average,rows:prior.average?prior.averageRows:lastRows},
            {label:'同比',period:annual.period,base:year??annual.average,daily:!!annual.average,rows:annual.average?annual.averageRows:yearRows},
          ],

          mode:periodMode,
          basis:basis?{...basis.audit([...prior.rows,...prior.averageRows,...annual.rows,...annual.averageRows]),original:basis.original}:undefined,
          grain:currentRows[0]?.granularity || selected.grain,
          dayCount:hasCoverage?Math.round((Date.parse(formatDate(progress.through))-Date.parse(filters.startDate))/86400000)+1:0,
          yearRows,
          invRows,
          pacingRatio: progress.ratio,
          through: progress.through,
          elapsedTarget,
          hasCoverage,
      };
  }, [activeRawData, periodTargets, matchingTargets, inventoryWithMeta, inventoryDate, effectiveInventory, filters, effectiveCutoff, scopedWeeklyData, useCloudData,homeView==='overview',periodMode,reassign,matchScope]);

  /** 经营异常雷达：核心指标毛利额 → 三维（销量/客单价/毛利率）→ 根因 → 动作 */
  const radar = useMemo(() => {
      if (!processedData || !(reportsOnly || (homeView==='diagnose' && diagnoseTab==='cards'))) return null;
      return buildRadarReport({
          current: processedData.current,
          last: processedData.last,
          year: processedData.year,
          target: processedData.elapsedTarget
              ? { gross_profit: processedData.elapsedTarget.gross_profit, sales_amount: processedData.elapsedTarget.sales_amount }
              : null,
          currentRows: processedData.currentRows,
          lastRows: processedData.lastRows,
          yearRows: processedData.yearRows,
          dayCount: processedData.dayCount,
      });
  }, [processedData,homeView,diagnoseTab]);
  const mainRef=useRef<HTMLElement>(null);
  useEffect(()=>{mainRef.current?.scrollTo({top:0})},[block]);
  const firstScreen = useRef(homeView === 'manage' && !document.hidden);
  useEffect(() => {
      // Exclude waiting for sign-in, file import and other manual actions.
      const cancel = () => { firstScreen.current = false; };
      window.addEventListener('pointerdown', cancel, {once:true, capture:true});
      window.addEventListener('keydown', cancel, {once:true, capture:true});
      document.addEventListener('visibilitychange', cancel, {once:true});
      return () => {
          window.removeEventListener('pointerdown', cancel, true);
          window.removeEventListener('keydown', cancel, true);
          document.removeEventListener('visibilitychange', cancel);
      };
  }, []);
  const changeRange=(startDate:string,endDate:string,mode:PeriodMode)=>{
      setPeriodMode(mode);
      setFilters(prev=>({...prev,startDate,endDate}));
  };
  const workbench=useWorkbenchScope(filters,f=>{
      setFocusPath([]);
      setFilters(f);
      mainRef.current?.scrollTo({top:0});
  },block);
  const topicStock=homeView==='overview'||block==='stock';
  const stockRows=useMemo(()=>processedData?.invRows??(managing?inventoryScope(inventoryWithMeta,[],filters)
      :filterInventoryData(inventoryWithMeta,filters)),[processedData,inventoryWithMeta,filters,managing]);
  const stockOnly=homeView==='manage'&&!processedData&&stockRows.length>0&&!!inventoryDate&&
      (inventoryDate===filters.endDate||filters.endDate>=effectiveCutoff&&inventoryDate>=effectiveCutoff);
  const scopeBar=<WorkbenchScope key={block} scope={workbench} mode={periodMode}
      startDate={filters.startDate} endDate={filters.endDate} canUseDay={cloudConnected&&useCloudData} cutoff={effectiveCutoff} onRange={changeRange}
      inventory={inventoryWithMeta}
      rows={!useCloudData&&(processedData?.grain==='week'||(!processedData&&isWeeklyMode))?scopedWeeklyData:activeRawData}
      targets={homeView==='diagnose'||homeView==='overview'?EMPTY_TARGETS:scopedTargetData}
      load={snap=>{setFocusPath([]);handleLoadSnapshot(snap)}}/>;
  const desk=(
                            <OperatingDesk firstScreen={firstScreen} imageLookup={productImageLookup} view={homeView==='operate'?'operate':'manage'} data={processedData} targets={periodTargets}
                                historySource={{monthly:displayPerformanceData,weekly:displayWeeklyData,token:useCloudData?cloudToken:undefined,refresh:cloudRefreshTick}}
                                source={useCloudData?'云端':'本地'} corrected={addBackFbaFee} inventory={processedData?.invRows||[]}
                                reviews={reviewData} refunds={refundData} terms={searchTermData}
                                importTraffic={importTraffic} hasTraffic={!!traffic} filters={filters} scope={workbench} scopeBar={scopeBar}
                                reports={homeView==='manage'&&processedData?<DashboardReports
                                    current={processedData.current} last={processedData.last} year={processedData.year}
                                    target={processedData.target} open={handleOpenDetailByType}
                                    onOpenCalculator={()=>handleOpenCalculator()} onOpenReviewAnalysis={()=>setReviewModalOpen(true)}
                                    onOpenRefundAnalysis={()=>handleOpenRefundAnalysis()} onOpenKeywordAnalysis={()=>setKeywordModalOpen(true)}/>:null}
                                restoreScope={scope=>setFilters(prev=>({...prev,...scope,startDate:prev.startDate,endDate:prev.endDate}))}
                                drill={(scope,detail)=>{
                                    for (const [field, values] of Object.entries(scope)) if (Array.isArray(values) && values[0]) focusEntity(field as keyof FilterState,values[0]);
                                    if(detail) handleOpenDetailByType('Traffic');
                                    else setHomeView('operate');
                                }}/>
  );
  const selectWorkspace=(key:HomeView)=>{
      switchBlock(reportsOnly?'overview':key);
      setSidebarOpen(false);
  };
  return (
    <div className="tl-shell">
      <ImageHoverPreview/>
      <WorkspaceNav reportsOnly={reportsOnly} active={homeView} select={selectWorkspace} toggle={toggleSidebar} open={sidebarOpen}
          collapsed={sidebarCollapsed} desktop={isDesktop}/>
      <div className="tl-body" inert={!isDesktop && sidebarOpen}>
        <header className="tl-topbar">
            {!isDesktop&&<button type="button" className="tl-icon" aria-label="打开菜单" onClick={toggleSidebar}><Menu size={19}/></button>}
            <img className="tl-wordmark tl-mobile-logo" width="80" height="24" src="/logo.svg?v=20261215" alt="TELOS"/>
            <div className="tl-range">
                {!managing&&<DateRangePicker startDate={filters.startDate} endDate={filters.endDate} periodMode={periodMode}
                    canUseDay={cloudConnected&&useCloudData} onChange={changeRange}/>}
                {!managing&&<div className="tl-segment" aria-label="周期粒度">
                    {([
                        { mode: 'month' as PeriodMode, label: '月度' },
                        { mode: 'week' as PeriodMode, label: '周度' },
                        { mode: 'day' as PeriodMode, label: '日度' },
                    ]).map(({ mode, label }) => {
                        const active = periodMode === mode;
                        const disabled = mode === 'day' && (!cloudConnected||!useCloudData);
                        return (
                            <button
                                key={mode}
                                type="button"
                                onClick={() => !disabled && handleSetPeriodMode(mode)}
                                disabled={disabled}
                                title={disabled ? '日度视图需要连接云端数据（云端按天同步）；本地导入的月报/周报没有日粒度' : undefined}
                                aria-pressed={active}
                            >
                                {label}
                            </button>
                        );
                    })}
                </div>}
            </div>
            
            <div className="tl-tools">

                <AppSettingsButton
                    cloudEnabled={CLOUD_ENABLED} fieldToken={cloudToken}
                    hasCloudToken={Boolean(cloudToken)}
                    onRefreshCloud={refreshCloud}
                    cloudConnected={cloudConnected && !cloudReadFailed}
                    cloudLoading={cloudLoading}
                    cloudCutoff={cloudCutoff}
                    cloudLastSync={cloudLastSync}
                    onOpenCloudLogin={() => setShowCloudLogin(true)}
                    onOpenCloudAdmin={() => setShowCloudAdmin(true)}
                    addBackFbaFee={addBackFbaFee}
                    onToggleFbaFee={setAddBackFbaFee}
                    dataSource={dataSource}
                    onChangeDataSource={setDataSource}
                />

                <button type="button" onClick={()=>setShowUploadModal(true)} disabled={restoreFailed}
                    title={restoreFailed?'本地数据读取失败，请刷新后再导入':undefined} aria-label={displayPerformanceData.length?'更新数据源':'导入数据源'} className="tl-primary tl-upload">
                    <FileSpreadsheet size={16}/><span>{displayPerformanceData.length?'更新数据源':'导入数据源'}</span>
                </button>
            </div>
        </header>
        {showCloudAdmin && <Suspense fallback={null}><CloudAdminPanel initialTab={adminInitialTab} onClose={() => { setShowCloudAdmin(false); setAdminInitialTab(undefined); }} onTargetsUpdated={refreshCloud} /></Suspense>}

        {shortcutsOpen && (
            <div className="fixed inset-0 z-[220] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm" onClick={() => setShortcutsOpen(false)} role="dialog" aria-modal="true">
                <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl" onClick={event => event.stopPropagation()}>
                    <h3 className="text-sm font-semibold text-slate-800">快捷键</h3>
                    <div className="mt-3 space-y-2 text-xs text-slate-600">
                        {[
                            ['g 然后 d / w / m', '切换日 / 周 / 月'],
                            ['Esc', '退出聚焦 / 关闭弹层'],
                        ].map(([key, desc]) => (
                            <div key={key} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-1.5">
                                <span className="font-mono text-[11px] text-slate-700">{key}</span>
                                <span className="text-slate-500">{desc}</span>
                            </div>
                        ))}
                    </div>
                    <p className="mt-3 text-[11px] text-slate-400">点表格里的 ASIN / 店铺会自动聚焦，顶部出现面包屑，Esc 退出。</p>
                    <button type="button" onClick={() => setShortcutsOpen(false)} className="mt-4 w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white">知道了</button>
                </div>
            </div>
        )}

        {/* 后台上传浮层：关掉数据管理面板也不会中断，随时能点回来 */}
        {uploadTask.status !== 'idle' && (
            <div className="fixed bottom-4 right-4 z-[215] flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 px-3 py-2 shadow-xl backdrop-blur">
                <span className={`h-2 w-2 rounded-full ${
                    uploadTask.status === 'error' ? 'bg-rose-500'
                        : uploadTask.status === 'done' ? 'bg-emerald-500'
                            : 'bg-sky-500 animate-pulse'
                }`} />
                <button
                    type="button"
                    onClick={() => { setAdminInitialTab('images'); setShowCloudAdmin(true); }}
                    className="text-left text-[11px] leading-tight text-slate-600 hover:text-sky-700"
                >
                    <span className="block font-semibold">
                        {uploadTask.status === 'parsing' && '图片表解析中…'}
                        {uploadTask.status === 'uploading' && `图片表上传 ${uploadTask.total ? Math.round((uploadTask.done / uploadTask.total) * 100) : 0}%`}
                        {uploadTask.status === 'activating' && '正在启用图片表…'}
                        {uploadTask.status === 'done' && `图片表已保存 ${uploadTask.message.replace('已保存 ', '')}`}
                        {uploadTask.status === 'error' && '图片表上传失败'}
                    </span>
                    <span className="block text-[10px] text-slate-400">
                        {uploadTask.status === 'uploading' ? `${uploadTask.done} / ${uploadTask.total} 行 · 可关闭窗口` : uploadTask.status === 'error' ? uploadTask.message : '后台进行中，可关闭窗口'}
                    </span>
                </button>
                <button
                    type="button"
                    onClick={() => resetImageUpload()}
                    aria-label="关闭提示"
                    className="ml-1 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                    <X className="h-3.5 w-3.5" />
                </button>
            </div>
        )}

        {/* Scrollable Content */}
        <main ref={mainRef} className="tl-main custom-scroll">
            {useCloudData && cloudStatus && <div role="status" className="mx-auto mb-3 max-w-[1680px] rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                {cloudStatus}
                <button type="button" disabled={cloudLoading} className="ml-3 font-semibold underline disabled:opacity-50"
                    onClick={cloudStatus.includes('密码不正确') ? () => setShowCloudLogin(true) : refreshCloud}>
                    {cloudStatus.includes('密码不正确') ? '重新连接' : '刷新云端数据'}
                </button>
            </div>}
            {persistenceError && <div role="alert" className="mx-auto mb-3 flex max-w-[1680px] items-center justify-between rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"><span>{persistenceError}</span><button type="button" onClick={() => setPersistenceError('')} className="ml-3 font-bold">关闭</button></div>}

            {/* 聚焦面包屑：点表格里的 ASIN / 店铺后出现，逐级退出 */}
            {!managing&&focusPath.length > 0 && (
                <div className="mx-auto mb-3 flex max-w-[1680px] flex-wrap items-center gap-1.5 rounded-xl border border-sky-100 bg-sky-50/70 px-3 py-1.5 text-[11px] text-sky-900">
                    <span className="font-semibold">聚焦</span>
                    {focusPath.map(item => (
                        <button
                            key={`${item.field}-${item.value}`}
                            type="button"
                            onClick={() => blurEntity(item.field)}
                            className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 ring-1 ring-sky-100 transition hover:ring-sky-300"
                        >
                            {item.label}
                            <X className="h-3 w-3" />
                        </button>
                    ))}
                    <button type="button" onClick={clearAllFocus} className="ml-1 text-sky-600 transition hover:text-sky-800">全部清除</button>
                    <span className="ml-auto hidden text-[10px] text-sky-400 sm:inline">Esc 退出聚焦</span>
                </div>
            )}
            {isRestoringData ? (
                <LoadingSkeleton label="正在加载数据…" />
            ) : (
                <div className="tl-page" data-view={homeView}>
                    <div className="tl-pagehead">
                        <div>
                        <h1>{reportsOnly?'标准报表':homeView==='manage'?'经营总览':workspaces[homeView].title}</h1>
                        </div>
                        <div className="tl-stamp">
                            {(homeView==='manage'||homeView==='operate')&&<select className="tl-review-week" aria-label="父体与负责人比较归属"
                                value={currentOwners?'current':'original'} onChange={e=>{selectionEdited.current=true;setCurrentOwners(e.target.value==='current')}}>
                                <option value="original">按当时归属</option><option value="current">按当前归属</option>
                            </select>}
                            <span className="tl-source">{useCloudData?'云端':'本地'} · {homeView==='overview'&&!reportsOnly?'库存原币':'业绩 USD'}</span>
                            {effectiveCutoff&&<span>数据截至 {effectiveCutoff}</span>}
                            <details>
                                <summary aria-label="查看数据口径" title="数据口径"><Info size={15}/></summary>
                                <div>
                                    <strong>数据口径</strong>
                                    <p>{addBackFbaFee?'毛利已加回 FBA 国际运费。':'毛利沿用领星原始值，未加回 FBA 国际运费。'}</p>
                                    {processedData?.pacingRatio!=null && processedData.pacingRatio<1 && <p>未结月优先比较同天数。若只有整月归档，单列本期日均与基期整月日均，明细表不混用。</p>}
                                    {processedData?.stockDate && <p>库存优先取 {processedData.stockDate} 同店铺同 ASIN 快照，未匹配的商品沿用业绩表。</p>}
                                    {(homeView==='manage'||homeView==='operate')&&<p>当前归属按所选本期同一店铺商品的唯一父体、负责人分别重排环比和同比记录。本期内有冲突或缺少映射的字段沿用原值。目标和本期记录不变。</p>}
                                    <p>业绩以美元计，库存成本沿用领星原币。序时目标按已过自然日分摊。</p>
                                    {useCloudData&&<p>销售额取产品表现，毛利取订单利润。跨表差异保留在数据管理的质量对账中。</p>}
                                </div>
                            </details>
                        </div>
                    </div>
                    {managing&&useCloudData&&(stockAsOf?!past||past.message:inventoryMessage)&&<small role="status">
                        {stockAsOf?(past?'期末库存 · '+past.message:'正在读取期末库存…'):inventoryMessage}</small>}
                    {(homeView==='overview'||homeView==='diagnose') && <div className="tl-diag-tabs" aria-label="专题选择">
                        {!reportsOnly&&([
                            ['cards','经营偏差'],
                            ['waterfall','毛利瀑布'],
                            ['matrix','指标矩阵'],
                            ['stock','可售天数'],
                        ] as const).map(([id,label])=>(
                            <button key={id} aria-pressed={homeView==='diagnose'&&diagnoseTab===id} onClick={()=>openDiagnoseTab(id)}>{label}</button>
                        ))}
                        <button aria-pressed={homeView==='overview'} onClick={()=>switchBlock('overview')}>{reportsOnly?'标准报表':'库存与补货'}</button>
                        <button onClick={()=>handleOpenRefundAnalysis()}>退货分析</button>
                        <button onClick={()=>setReviewModalOpen(true)}>评论分析</button>
                        <button onClick={()=>setKeywordModalOpen(true)}>搜索词</button>
                    </div>}
                    {(homeView==='overview'||homeView==='diagnose')&&(managing?scopeBar:
                        <details className="tl-report-fold tl-local-filters"><summary>报表筛选{hasActiveFilters?' · 已筛选':''}</summary>
                            <SidebarFilters data={!useCloudData&&isWeeklyMode?displayWeeklyData:activeRawData}
                                inventoryData={inventoryWithMeta} targetData={displayTargetData} filters={filters}
                                setFilters={setFilters} warnings={processedData?.warnings} periodMode={periodMode}
                                onClearFocus={()=>setFocusPath([])} onLoadSnapshot={handleLoadSnapshot}/>
                        </details>)}
                    {(homeView==='manage'||homeView==='operate') && (
                        <Suspense fallback={null}>
                            {desk}
                            {stockOnly&&<div className="od"><small>所选范围无业绩记录，仅显示库存快照。</small>
                                <StockDashboard key={scopeKey(filters)+rangeKey} initial={atParent(filters)?'asin':'brand'} inventory={stockRows} date={inventoryDate} sales={EMPTY_ROWS} days={0}/>
                            </div>}
                        </Suspense>
                    )}
                    {/* 1. Overview Cards */}
                    {reportsOnly && processedData && (
                        <section id="overview"><DashboardOverview 
                            current={processedData.current} 
                            target={processedData.target} 
                            periodMode={periodMode}
                            rawData={activeRawData}
                            filters={filters}
                            targetRows={matchingTargets}
                            pacingRatio={processedData.pacingRatio}
                            elapsedTarget={processedData.elapsedTarget}
                            showAchievement={processedData.hasCoverage}
                            historyData={useCloudData && !hasActiveFilters
                                ? (periodMode === 'month' ? trendHistoryCorrected.month : periodMode === 'week' ? trendHistoryCorrected.week : trendHistoryCorrected.day)
                                : performanceData}
                        /></section>
                    )}

                    {processedData && radar && (
                        <section id="issues">
                            <details className="tl-report-fold">
                                <summary>毛利额诊断</summary>
                                <AnomalyRadar
                                    report={radar}
                                    periodLabel={`${filters.startDate} ~ ${processedData.through?formatDate(processedData.through):filters.endDate}`}
                                    onDrillAsin={(asin,child) => {
                                        focusEntity(child?'childAsins':'parentAsins', asin);
                                        setDetailType('PL');
                                        setDetailReady(true);
                                        setDetailModalOpen(true);
                                    }}
                                />
                            </details>
                        </section>
                    )}

                    {homeView === 'overview' && <>
                    {/* Full report-only installations retain the two financial tables here. */}
                    {reportsOnly && processedData && (
                        <section id="pl"><PLTable
                            current={processedData.current}
                            last={processedData.last}
                            year={processedData.year}
                            target={processedData.target}
                            onOpenDetail={() => { setDetailType('PL'); setDetailReady(true); setDetailModalOpen(true); }}
                            onOpenCalculator={() => handleOpenCalculator()}
                            onOpenRefundAnalysis={() => handleOpenRefundAnalysis()}
                            onOpenReviewAnalysis={() => setReviewModalOpen(true)}
                        /></section>
                    )}

                    {/* 3. Traffic Table */}
                    {reportsOnly && processedData && (
                        <section id="traffic"><TrafficTable
                            current={processedData.current}
                            last={processedData.last}
                            year={processedData.year}
                            target={processedData.target}
                            onOpenDetail={() => { setDetailType('Traffic'); setDetailReady(true); setDetailModalOpen(true); }}
                            onOpenKeywordAnalysis={() => setKeywordModalOpen(true)}
                        /></section>
                    )}

                    {useCloudData && !managing && inventoryMessage && <p role="status">{inventoryMessage}</p>}
                    <div id="inventory" className="od">
                        <Suspense fallback={null}>
                            <StockDashboard key={scopeKey(filters)+rangeKey} initial={atParent(filters)?'asin':'brand'} inventory={stockRows} date={inventoryDate}
                                sales={processedData?.currentRows||EMPTY_ROWS} days={processedData?.dayCount||0}>
                                {(rows,sales)=><>
                                    <InventoryDecision rows={rows} salesRows={sales} dayCount={processedData?.dayCount||0}
                                        imageLookup={productImageLookup} onFocusParent={asin=>focusEntity('parentAsins',asin)}/>
                                    <details className="tl-report-fold"><summary>库存原表与库龄明细</summary>
                                        <InventoryTable data={aggregateInventoryData(rows)} inventoryRows={rows} snapshotDate={inventoryDate}
                                            onOpenDetail={processedData?()=>{setDetailStock(rows);handleOpenDetailByType('Inventory')}:undefined}/>
                                    </details>
                                </>}
                            </StockDashboard>
                        </Suspense>
                    </div>
                    </>}

                    {homeView === 'diagnose' && processedData && (
                        <DiagnoseWorkbench
                            current={processedData.current}
                            last={processedData.last}
                            currentRows={processedData.currentRows}
                            lastRows={processedData.lastRows}
                            yearRows={processedData.yearRows}
                            rows={processedData.currentRows}
                            dayCount={processedData.dayCount}
                            through={processedData.through?formatDate(processedData.through):filters.endDate}
                            daily={processedData.grain==='day'}
                            tab={diagnoseTab}
                            imageLookup={productImageLookup}
                            onOpenCard={(card) => {
                                if (card.focus.managers) focusEntity('managers', card.focus.managers);
                                if (card.focus.subCategories) focusEntity('subCategories', card.focus.subCategories);
                                if (card.focus.countries) focusEntity('countries', card.focus.countries);
                                if (card.focus.parentAsins) focusEntity('parentAsins', card.focus.parentAsins);
                            }}
                            onFocusAsin={(asin,shop,country) => {
                                if(country) focusEntity('countries',country);
                                if(shop) focusEntity('shops',shop);
                                focusEntity('childAsins',asin);
                            }}
                            onPickDay={(asin, date) => {
                                focusEntity('childAsins', asin);
                                setPeriodMode('day');
                                setFilters(prev => ({ ...prev, startDate: date, endDate: date }));
                            }}
                        />
                    )}

                    {!processedData && !stockOnly && !(homeView==='overview'&&stockRows.length&&!reportsOnly) && (
                        // 云端第一次拉数（或切换区间后还没拿到新数据）时只显示加载态，
                        // 不要甩「暂无数据 + 导入数据」，那会让人以为数据丢了
                        useCloudData && (cloudLoading || (!cloudConnected && !cloudStatus)) ? (
                            <div>
                                <LoadingSkeleton label={`正在加载 ${filters.startDate} ~ ${filters.endDate} 的业绩数据…`} />
                            </div>
                        ) : useCloudData && cloudReadFailed ? null : (
                            <div className="flex flex-col items-center justify-center rounded-3xl border border-white/80 bg-white/85 py-24 text-slate-400 shadow-[0_24px_70px_-42px_rgba(15,23,42,0.45)] backdrop-blur-xl">
                                <div className="mb-5 rounded-2xl bg-sky-50 p-6 text-sky-300 ring-1 ring-sky-100">
                                    <FileSpreadsheet className="w-12 h-12" />
                                </div>
                                <p className="text-lg font-semibold text-slate-700">{restoreFailed ? '本地数据暂时无法读取' : activeRawData.length ? '当前选择无数据' : cloudConnected ? '当前区间云端暂无数据' : '暂无数据'}</p>
                                <p className="mt-1 text-sm text-slate-500">{restoreFailed ? '请检查浏览器存储权限后刷新页面' : hasActiveFilters ? '请放宽筛选或清空经营范围' : activeRawData.length ? '请调整分析周期，或切换到有数据的粒度（月度/周度/日度）' : isDailyMode && !cloudConnected ? '日度视图需要连接云端数据；本地导入的月报/周报没有日粒度' : cloudConnected ? '可调整分析周期，或到「数据管理 → 数据质量」看哪些日期缺数据并补数' : '可先加载样例，也可导入自己的数据'}</p>
                                {hasActiveFilters&&<button className="tl-primary mt-4" onClick={()=>workbench.backTo(-1)}>清空经营范围</button>}
                                {!restoreFailed && !activeRawData.length && !cloudConnected && <div className="mt-5 flex flex-wrap justify-center gap-2">
                                    {CLOUD_ENABLED && !useCloudData && <button type="button" onClick={() => cloudToken ? setDataSource('cloud') : setShowCloudLogin(true)} className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white">连接云端</button>}
                                    <button type="button" onClick={downloadImportTemplate} className="rounded-xl border border-sky-200 bg-white px-4 py-2 text-sm font-semibold text-sky-700">下载模板</button>
                                    <button type="button" onClick={handleLoadSample} className="rounded-xl border border-sky-200 bg-white px-4 py-2 text-sm font-semibold text-sky-700">加载脱敏样例</button>
                                    <button type="button" onClick={() => setShowUploadModal(true)} className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white">导入自己的数据</button>
                                </div>}
                            </div>
                        )
                    )}
                </div>
            )}
        </main>

        {/* Modals */}
        {showUploadModal && <Suspense fallback={null}><DataUploadModal
            isOpen={showUploadModal} 
            onClose={() => setShowUploadModal(false)}
            onUpload={handleDataUpload}
            initialCoverage={{
                dataStartDate: dataStartDate || DEFAULT_DATA_START,
                dataEndDate,
            }}
        /></Suspense>}

        {processedData && (detailModalOpen || detailReady) && (
            <Suspense fallback={detailModalOpen?<div role="status" className="fixed inset-0 z-[140] grid place-items-center bg-slate-950/40 text-white">正在加载详细数据…</div>:null}><DetailAnalysisModal 
                isOpen={detailModalOpen}
                onClose={() => {setDetailModalOpen(false);setDetailStock(undefined)}}
                type={detailType}
                onTypeChange={next => setDetailType(next)}
                currentRows={processedData.currentRows}
                lastRows={processedData.lastRows}
                yearRows={processedData.yearRows}
                targetRows={matchingTargets}
                intervalTarget={processedData.target}
                intervalActuals={processedData}
                elapsedTarget={processedData.elapsedTarget}
                showAchievement={processedData.hasCoverage}
                through={processedData.hasCoverage ? processedData.through : null}
                inventoryRows={detailType==='Inventory'&&detailStock?detailStock:processedData.invRows}
                period={processedData.periods.current}
                onOpenRefundAnalysis={handleOpenRefundAnalysis}
                onOpenCalculator={handleOpenCalculator}
                onOpenReviewAnalysis={() => setReviewModalOpen(true)}
                periodMode={periodMode}
                rawPerformance={activeRawData}
                performanceMonthly={useCloudData && trendHistoryCorrected.month.length ? trendHistoryCorrected.month : displayPerformanceData}
                performanceWeekly={useCloudData && trendHistoryCorrected.week.length ? trendHistoryCorrected.week : displayWeeklyData}
                performanceDaily={useCloudData && trendHistoryCorrected.day.length ? trendHistoryCorrected.day : displayDailyData}
                productImageLookup={productImageLookup}
            /></Suspense>
        )}

        {refundModalOpen && <Suspense fallback={null}><RefundAnalysisModal 
            isOpen={refundModalOpen}
            onClose={() => { setRefundModalOpen(false); setRefundOverrideFilters(null); }}
            refundData={refundData}
            rawPerformance={displayPerformanceData}
            onDataChange={setRefundData}
            initialFilters={refundOverrideFilters ? { ...filters, ...refundOverrideFilters } : filters}
        /></Suspense>}

        {reviewModalOpen && <Suspense fallback={null}><ReviewAnalysisModal 
            isOpen={reviewModalOpen}
            onClose={() => setReviewModalOpen(false)}
            reviewData={reviewData}
            rawPerformance={displayPerformanceData}
            onDataChange={setReviewData}
            initialFilters={filters}
        /></Suspense>}

        {keywordModalOpen && <Suspense fallback={null}><KeywordAnalysisModal 
            isOpen={keywordModalOpen}
            onClose={() => setKeywordModalOpen(false)}
            data={searchTermData}
            onDataChange={setSearchTermData}
        /></Suspense>}

        {calculatorModalOpen && <Suspense fallback={null}><ProfitSimulatorModal 
            isOpen={calculatorModalOpen}
            onClose={() => setCalculatorModalOpen(false)}
            rawData={displayPerformanceData}
            filters={filters}
            initialProduct={calculatorParams.product}
            initialCountry={calculatorParams.country}
        /></Suspense>}

        {showCloudLogin && <div role="dialog" aria-modal="true" aria-label="连接云端数据" className="fixed inset-0 z-[190] flex items-center justify-center bg-slate-950/60 p-4" onClick={() => setShowCloudLogin(false)}>
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onClick={event => event.stopPropagation()}>
                <h2 className="text-lg font-bold text-slate-900">连接云端数据</h2>
                <p className="mt-2 text-sm text-slate-600">首次连接输入看板只读密码。领星 MCP 密钥不会放在这里。</p>
                <form onSubmit={event => { event.preventDefault(); connectCloud(); }}>
                    <label htmlFor="cloud-read-token" className="mt-5 block text-sm font-semibold text-slate-700">看板只读密码</label>
                    <input id="cloud-read-token" type="password" value={cloudTokenInput} onChange={event => setCloudTokenInput(event.target.value)} autoComplete="off" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" autoFocus />
                    <div className="mt-5 flex justify-end gap-2">
                        {cloudToken && <button type="button" onClick={() => { disconnectCloud(); setShowCloudLogin(false); }} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">切换到本地数据</button>}
                        <button type="button" onClick={() => setShowCloudLogin(false)} className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">取消</button>
                        <button type="submit" disabled={!cloudTokenInput.trim()} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">连接</button>
                    </div>
                </form>
            </div>
        </div>}


      </div>
    </div>
  );
};

export default App;
