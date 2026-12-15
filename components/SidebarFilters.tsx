
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { FilterState, DataRow, InventoryRow, TargetRow, FilterSnapshot, PeriodMode } from '../types';
import { SlidersHorizontal, Filter, User, Tag, Layers, Box, Hash, Globe, ChevronDown, Check, Search, XCircle, Store, ShoppingBag, CalendarRange, AlertCircle, CalendarClock, Calendar, BookOpen, X, CalendarDays, History, Square, Save, Bookmark, Trash2, MoreHorizontal } from 'lucide-react';
import { getISOWeekDateRange, formatDate, periodModeName, periodModeShort } from '../utils';
import { useEscClose } from './useEscClose';

import { saveSnapshot, loadSnapshots, deleteSnapshot, renameSnapshot } from '../utils/filterSnapshots';

interface SidebarProps {
  data: DataRow[];
  inventoryData?: InventoryRow[]; 
  targetData?: TargetRow[]; 
  filters: FilterState;
  setFilters: React.Dispatch<React.SetStateAction<FilterState>>;
  warnings?: string[]; 
  periodMode?: PeriodMode;
  onClearFocus:()=>void;
  onLoadSnapshot?: (snapshot: FilterSnapshot) => void;
}

// --- User Guide Modal (Unchanged) ---
const UserGuideModal = ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => {
    useEscClose(isOpen, onClose);
    if (!isOpen) return null;
    const steps = [
        { title: "1. 数据接入", icon: <Layers className="w-5 h-5 text-blue-500" />, content: "点击右上角的数据源按钮。支持业绩报告、库存报告、退货及评论报告。" },
        { title: "2. 全局筛选", icon: <Filter className="w-5 h-5 text-indigo-500" />, content: "侧边栏筛选器采用 Excel 逻辑：默认全选（包含未分类数据）。取消勾选特定项可排除数据。" },
        { title: "3. 核心看板", icon: <CalendarRange className="w-5 h-5 text-purple-500" />, content: "P&L、流量、库存三大核心报表。自动计算同环比。" },
        { title: "4. 深度透视", icon: <Search className="w-5 h-5 text-green-500" />, content: "点击表格标题的 '详细数据' 按钮，进入多维透视与 AI 诊断模式。" },
        { title: "5. AI 顾问", icon: <BookOpen className="w-5 h-5 text-yellow-500" />, content: "点击顶部星形按钮，向 AI 顾问提问。" }
    ];
    return (
        <div role="dialog" aria-modal="true" aria-label="筛选帮助" tabIndex={-1} className="fixed inset-0 z-[200] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in zoom-in duration-200" onClick={onClose}>
            <div className="bg-white w-full max-h-[90dvh] overflow-y-auto max-w-2xl rounded-2xl shadow-2xl" onClick={e => e.stopPropagation()}>
                <div className="bg-slate-900 px-6 py-5 flex items-center justify-between text-white">
                    <h2 className="text-xl font-bold tracking-wide">平台使用指南</h2>
                    <button onClick={onClose}><X className="w-5 h-5" /></button>
                </div>
                <div className="p-8 space-y-6">
                    {steps.map((step, idx) => (
                        <div key={idx} className="flex gap-4"><div className="w-10 h-10 rounded-full bg-slate-50 flex items-center justify-center border">{step.icon}</div><div><h3 className="font-bold text-slate-800">{step.title}</h3><p className="text-sm text-slate-600">{step.content}</p></div></div>
                    ))}
                </div>
            </div>
        </div>
    );
};

// --- Enhanced Dropdown with Excel-like Logic ---
const EnhancedDropdown = ({ title, icon, options, selected, onToggle, onBulkSet }: { 
    title: string, 
    icon: React.ReactNode, 
    options: string[], 
    selected: string[], // Empty array means ALL selected. ['__NONE__'] means NONE selected.
    onToggle: (val: string, allOptions: string[]) => void,
    onBulkSet: (vals: string[]) => void
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [shown,setShown]=useState(60);
    const selectedSet=useMemo(()=>new Set(selected),[selected]);
    const containerRef = useRef<HTMLDivElement>(null);

    // Filter displayed options based on search
    const displayedOptions = useMemo(() => {
        if (!searchTerm) return options;
        return options.filter(opt => opt.toLowerCase().includes(searchTerm.toLowerCase()));
    }, [options, searchTerm]);

    // Check if an option is effectively selected
    // Note: If selected is ['__NONE__'], then nothing is selected.
    const isSelected = (opt: string) => {
        if (selectedSet.has('__NONE__')) return false;
        return selected.length === 0 || selectedSet.has(opt);
    };

    const handleSelectAllVisible = () => {
        onBulkSet([]); // Reset to ALL (Empty)
    };

    const handleDeselectAll = () => {
        onBulkSet(['__NONE__']); // Special token for "Select None"
    };

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Visual label
    const isAllSelected = selected.length === 0;
    const isNoneSelected = selected.includes('__NONE__');
    
    let label = title;
    if (isNoneSelected) label = `${title} (0)`;
    else if (!isAllSelected) label = `${title} (${selected.length})`;
    
    return (
        <div className="tl-dimension" ref={containerRef}>
            <button 
                onClick={()=>setIsOpen(!isOpen)} aria-expanded={isOpen} data-active={!isAllSelected}
            >
                <div className="flex min-w-0 items-center gap-2.5">
                    <div className="tl-filter-icon">
                        {icon}
                    </div>
                    <span className="truncate text-left">{label}</span>
                </div>
                <ChevronDown className={`w-3.5 h-3.5 flex-shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>

            {isOpen && (
                <div className="tl-options">
                    <div className="p-2">
                        <div className="relative mb-2">
                            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                            <input 
                                type="text"
                                placeholder="搜索..."
                                value={searchTerm}
                                onChange={(e) => {setShown(60);setSearchTerm(e.target.value)}}
                                className="w-full rounded-xl border border-slate-600 bg-slate-900 py-2 pl-8 pr-2.5 text-xs text-white outline-none transition-colors focus:border-sky-400"
                                autoFocus
                            />
                        </div>
                        <div className="flex justify-between items-center px-1">
                             <button 
                                onClick={handleSelectAllVisible}
                                className="text-[10px] text-sky-300 hover:text-white transition-colors"
                             >
                                全选
                             </button>
                             <button 
                                onClick={handleDeselectAll}
                                className="text-[10px] text-slate-400 hover:text-rose-300 transition-colors flex items-center gap-1"
                             >
                                <Square className="w-3 h-3" />
                                取消全选
                             </button>
                        </div>
                    </div>

                    <div key={searchTerm} className="max-h-60 overflow-y-auto custom-scroll p-1.5"
                        onScroll={e=>{const el=e.currentTarget;if(shown<displayedOptions.length && el.scrollHeight-el.scrollTop-el.clientHeight<50)setShown(shown+60)}}>
                        {displayedOptions.length > 0 ? (
                            displayedOptions.slice(0,shown).map(opt => {
                                const checked = isSelected(opt);
                                return (
                                    <div 
                                        key={opt} 
                                        onClick={() => onToggle(opt, options)}
                                        className="tl-option" role="checkbox" aria-checked={checked} tabIndex={0} onKeyDown={e=>{if(e.key===" "||e.key==="Enter"){e.preventDefault();onToggle(opt,options)}}}
                                    >
                                        <div className={`w-3.5 h-3.5 rounded border flex-shrink-0 flex items-center justify-center transition-colors
                                            ${checked ? 'bg-sky-500 border-sky-400' : 'border-slate-500 bg-slate-900'}
                                        `}>
                                            {checked && <Check className="w-2.5 h-2.5 text-white" />}
                                        </div>
                                        <span className="truncate" title={opt}>{opt}</span>
                                    </div>
                                );
                            })
                        ) : (
                            <div className="px-3 py-5 text-center text-xs text-slate-500">
                                无匹配结果
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export const SidebarFilters: React.FC<SidebarProps> = ({ data, inventoryData = [], targetData = [], filters, setFilters, warnings = [], periodMode = 'month', onClearFocus, onLoadSnapshot }: SidebarProps) => {
    const isWeeklyMode = periodMode === 'week';
    const isDailyMode = periodMode === 'day';
    
    const [isGuideOpen, setIsGuideOpen] = useState(false);
    
    // --- Snapshot State ---
    const [snapshots, setSnapshots] = useState<FilterSnapshot[]>([]);
    const [showSaveInput, setShowSaveInput] = useState(false);
    const [snapshotName, setSnapshotName] = useState('');
    const [snapshotMenuOpen, setSnapshotMenuOpen] = useState<string | null>(null); // id of open menu
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renameText, setRenameText] = useState('');

    // 初始化加载快照列表
    useEffect(() => {
        setSnapshots(loadSnapshots());
    }, []);
    
    // --- Snapshot Handlers ---
    const handleSaveSnapshot = () => {
        const name = snapshotName.trim();
        if (!name || name.length > 12) return;
        const updated = saveSnapshot(name, filters, periodMode);
        setSnapshots(updated);
        setSnapshotName('');
        setShowSaveInput(false);
    };

    const handleLoadSnapshot = (snap: FilterSnapshot) => {
        if (onLoadSnapshot) {
            onClearFocus();
            onLoadSnapshot(snap);
        }
    };

    const handleDeleteSnapshot = (id: string) => {
        const updated = deleteSnapshot(id);
        setSnapshots(updated);
        setSnapshotMenuOpen(null);
    };

    const handleRenameSnapshot = (id: string) => {
        const newName = renameText.trim();
        if (!newName || newName.length > 12) return;
        const updated = renameSnapshot(id, newName);
        setSnapshots(updated);
        setRenamingId(null);
        setRenameText('');
        setSnapshotMenuOpen(null);
    };


    /** 快照粒度：新快照存 periodMode，旧快照回退到 isWeeklyMode */
    const snapshotMode = (snap: FilterSnapshot): PeriodMode => snap.periodMode || (snap.isWeeklyMode ? 'week' : 'month');

    // --- Option Collection Logic ---
    const scope=useMemo(()=>{
        const from=filters.startDate?.slice(0,7),to=filters.endDate?.slice(0,7);
        return {
            performance:data.filter(row=>(!filters.startDate||row.date>=filters.startDate)&&(!filters.endDate||row.date<=filters.endDate)),
            targets:targetData.filter(row=>(!from||row.month>=from)&&(!to||row.month<=to)),
        };
    },[data,targetData,filters.startDate,filters.endDate]);

    const availableOptions = useMemo(() => {
        const active=new Map<string,Set<string>>();
        for(const [k,values] of Object.entries(filters))if(Array.isArray(values)&&values.length)active.set(k,new Set(values));
        const collator=new Intl.Collator('zh-CN');
        const multi=new Set(['managers','shops','brands']);
        const passesFilters = (row: any, targetFilterKey: keyof FilterState) => {
             const check = (key: keyof FilterState, val: string) => {
                 if (key === targetFilterKey) return true; 
                 // Handle __NONE__ case in options collection too? 
                 // If a filter is set to __NONE__, nothing matches, so exclude rows.
                 const selected=active.get(key);
                 if (!selected) return true;
                 return selected.has(val) || (multi.has(key) && !!val && val.split(/[,，/]/).some(v=>selected.has(v.trim())));
             };
             
             if (!check('countries', row.country)) return false;
             if (!check('brands', row.brand)) return false;
             if (!check('managers', row.manager)) return false;
             if (!check('shops', row.shop_name)) return false;
             
             const subCat = row.sub_category || row.category_2;
             if (!check('subCategories', subCat)) return false;
             
             if (!check('parentAsins', row.parent_asin)) return false;
             
             const child = row.child_asin || row.asin;
             if (!check('childAsins', child)) return false;
             
             if (!check('productNames', row.product_name)) return false;

             return true;
        };

        const collectOptions = (
            targetFilterKey: keyof FilterState, 
            dataField: keyof DataRow, 
            invField: keyof InventoryRow,
            targetField: keyof TargetRow
        ) => {
            const uniqueValues = new Set<string>();
            
            const processValue = (val: any) => {
                if (val === undefined || val === null) return;
                const strVal = String(val);
                const parts = multi.has(targetFilterKey)?strVal.split(/[,，/]/):[strVal];
                parts.forEach(p => {
                    const clean = p.trim();
                    if (!clean) return; 
                    const lower = clean.toLowerCase();
                    if (lower === 'all') return;
                    if (lower === 'kidpolis') return; 
                    uniqueValues.add(clean);
                });
            };

            // 1. Performance Data
            scope.performance.forEach(row => {
                if (!passesFilters(row, targetFilterKey)) return;
                processValue(row[dataField]);
            });

            // 2. Inventory Data
            if (!isWeeklyMode) {
                inventoryData.forEach(row => {
                    if (!passesFilters(row, targetFilterKey)) return;
                    processValue(row[invField]);
                });
            }

            // 3. Target Data
            scope.targets.forEach(row => {
                if (!passesFilters(row, targetFilterKey)) return;
                processValue(row[targetField]);
            });

            const sorted = Array.from(uniqueValues).sort((a, b) => {
                // 1. Check for specific "Unplanned" items
                const unplannedPrefixes = ["25年孙逸雄新品-未规划", "25年江立新品-未规划"];
                const isUnplannedA = unplannedPrefixes.some(p => a.includes(p));
                const isUnplannedB = unplannedPrefixes.some(p => b.includes(p));

                if (isUnplannedA && !isUnplannedB) return 1; // A to bottom
                if (!isUnplannedA && isUnplannedB) return -1; // B to bottom

                // 2. Check for Unknown
                const isUnknownA = a === 'Unknown';
                const isUnknownB = b === 'Unknown';
                if (isUnknownA && !isUnknownB) return 1; // Unknown to bottom
                if (!isUnknownA && isUnknownB) return -1;

                return collator.compare(a,b);
            });

            return sorted;
        };

        return {
            countries: collectOptions('countries', 'country', 'country', 'country'),
            brands: collectOptions('brands', 'brand', 'brand', 'brand'),
            managers: collectOptions('managers', 'manager', 'manager', 'manager'),
            shops: collectOptions('shops', 'shop_name', 'shop_name', 'shop_name'),
            subCategories: collectOptions('subCategories', 'sub_category', 'category_2', 'sub_category'), 
            parentAsins: collectOptions('parentAsins', 'parent_asin', 'parent_asin', 'parent_asin'),
            childAsins: collectOptions('childAsins', 'child_asin', 'asin', 'child_asin'), 
            productNames: collectOptions('productNames', 'product_name', 'product_name', 'product_name'),
        };
    }, [scope, inventoryData, filters, isWeeklyMode]);

    // --- Toggle Logic with Excel Behavior ---
    type FilterArrayKey = 'countries' | 'brands' | 'managers' | 'shops' | 'subCategories' | 'parentAsins' | 'childAsins' | 'productNames';

    const toggleFilter = (key: FilterArrayKey, value: string, allOptions: string[]) => {
        setFilters(prev => {
            const currentList = prev[key];
            
            // 1. Handle __NONE__ State (If currently None, any click starts a selection)
            if (currentList.includes('__NONE__')) {
                return { ...prev, [key]: [value] };
            }

            // 2. Handle All State (Empty List)
            if (currentList.length === 0) {
                // If currently "All", switch to "All EXCEPT this one"
                return { ...prev, [key]: allOptions.length===1 ? ['__NONE__'] : allOptions.filter(o => o !== value) };
            }

            // 3. Standard Toggle
            if (currentList.includes(value)) {
                // Unchecking
                const newList = currentList.filter(item => item !== value);
                // If we uncheck the last item, what should happen?
                // In Excel, unchecking the last visible item makes filter empty (None selected).
                // Here, let's set it to __NONE__ to avoid accidental "Select All".
                if (newList.length === 0) {
                    return { ...prev, [key]: ['__NONE__'] };
                }
                return { ...prev, [key]: newList }; 
            } else {
                // Checking
                const newList = [...currentList, value];
                // If we've now selected everything possible, revert to "All" (empty list) for efficiency
                // Note: comparing against allOptions length is approximate but usually sufficient
                if (newList.length >= allOptions.length) {
                    return { ...prev, [key]: [] };
                }
                return { ...prev, [key]: newList };
            }
        });
    };

    const setBulkFilter = (key: FilterArrayKey, values: string[]) => {
        setFilters(prev => ({ ...prev, [key]: values }));
    };

    const clearAllFilters = () => {
        onClearFocus();
        setFilters(prev => ({
            ...prev,
            countries: [], brands: [], managers: [], shops: [],
            subCategories: [], parentAsins: [], childAsins: [], productNames: []
        }));
    };

    const toLocalISO = (d: Date) => {
        const y = d.getFullYear();
        const m = (d.getMonth() + 1).toString().padStart(2, '0');
        const day = d.getDate().toString().padStart(2, '0');
        return `${y}-${m}-${day}`;
    };

    const handleLastMonth = () => {
        const now = new Date();
        const currentMonthFirst = new Date(now.getFullYear(), now.getMonth(), 1);
        const prevMonthLast = new Date(currentMonthFirst.getTime() - 86400000);
        const prevMonthFirst = new Date(prevMonthLast.getFullYear(), prevMonthLast.getMonth(), 1);
        setFilters(prev => ({...prev, startDate: toLocalISO(prevMonthFirst), endDate: toLocalISO(prevMonthLast) }));
    };

    const handleThisMonth = () => {
        const now = new Date();
        const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
        const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
        setFilters(prev => ({...prev, startDate: toLocalISO(firstDay), endDate: toLocalISO(lastDay) }));
    };

    const handleThisWeek = () => {
        const now = new Date();
        const { start, end } = getISOWeekDateRange(now);
        setFilters(prev => ({...prev, startDate: formatDate(start), endDate: formatDate(end) }));
    };

    const handleLastWeek = () => {
        const now = new Date();
        const lastWeekDay = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const { start, end } = getISOWeekDateRange(lastWeekDay);
        setFilters(prev => ({...prev, startDate: formatDate(start), endDate: formatDate(end) }));
    };

    /** 日度：最近一个有完整数据的日子（昨天） */
    const handleYesterday = () => {
        const now = new Date();
        const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        const iso = toLocalISO(y);
        setFilters(prev => ({...prev, startDate: iso, endDate: iso}));
    };

    /** 日度：最近 7 天（含今天） */
    const handleLast7Days = () => {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
        setFilters(prev => ({...prev, startDate: toLocalISO(start), endDate: toLocalISO(now)}));
    };

    const hasActiveFilters = filters.countries.length > 0 || filters.brands.length > 0 || 
                             filters.managers.length > 0 || filters.shops.length > 0 ||
                             filters.subCategories.length > 0 ||
                             filters.parentAsins.length > 0 || filters.childAsins.length > 0 || 
                             filters.productNames.length > 0;

    return (
        <div className="tl-filters">
            <UserGuideModal isOpen={isGuideOpen} onClose={()=>setIsGuideOpen(false)}/>
            <div className="tl-filters-head">
                <span><SlidersHorizontal size={14}/>全局筛选</span>
                {hasActiveFilters&&<button onClick={clearAllFilters}>重置</button>}
            </div>
            <div className="tl-filter-scroll">
                <div className="space-y-1">
                    <EnhancedDropdown title="国家" icon={<Globe className="w-3 h-3"/>} options={availableOptions.countries} selected={filters.countries} onToggle={(v, all) => toggleFilter('countries', v, all)} onBulkSet={(vs) => setBulkFilter('countries', vs)} />
                    <EnhancedDropdown title="品牌" icon={<Tag className="w-3 h-3"/>} options={availableOptions.brands} selected={filters.brands} onToggle={(v, all) => toggleFilter('brands', v, all)} onBulkSet={(vs) => setBulkFilter('brands', vs)} />
                    <EnhancedDropdown title="负责人" icon={<User className="w-3 h-3"/>} options={availableOptions.managers} selected={filters.managers} onToggle={(v, all) => toggleFilter('managers', v, all)} onBulkSet={(vs) => setBulkFilter('managers', vs)} />
                    <EnhancedDropdown title="店铺" icon={<Store className="w-3 h-3"/>} options={availableOptions.shops} selected={filters.shops} onToggle={(v, all) => toggleFilter('shops', v, all)} onBulkSet={(vs) => setBulkFilter('shops', vs)} />
                    <EnhancedDropdown title="二级分类" icon={<Layers className="w-3 h-3"/>} options={availableOptions.subCategories} selected={filters.subCategories} onToggle={(v, all) => toggleFilter('subCategories', v, all)} onBulkSet={(vs) => setBulkFilter('subCategories', vs)} />
                    <EnhancedDropdown title="父ASIN" icon={<Box className="w-3 h-3"/>} options={availableOptions.parentAsins} selected={filters.parentAsins} onToggle={(v, all) => toggleFilter('parentAsins', v, all)} onBulkSet={(vs) => setBulkFilter('parentAsins', vs)} />
                    <EnhancedDropdown title="子ASIN" icon={<Hash className="w-3 h-3"/>} options={availableOptions.childAsins} selected={filters.childAsins} onToggle={(v, all) => toggleFilter('childAsins', v, all)} onBulkSet={(vs) => setBulkFilter('childAsins', vs)} />
                    <EnhancedDropdown title="品名" icon={<ShoppingBag className="w-3 h-3"/>} options={availableOptions.productNames} selected={filters.productNames} onToggle={(v, all) => toggleFilter('productNames', v, all)} onBulkSet={(vs) => setBulkFilter('productNames', vs)} />
                </div>
                <div className="tl-bookmarks">
                <div className="mb-4 space-y-1.5">
                    {/* 已保存的快照列表 */}
                    {snapshots.length > 0 && (
                        <div className="space-y-1 mb-2">
                            {snapshots.map(snap => (
                                <div key={snap.id} className="relative group">
                                    {renamingId === snap.id ? (
                                        <div className="flex items-center gap-1 rounded-xl border border-sky-400/50 bg-sky-500/10 px-2 py-1.5">
                                            <input
                                                type="text"
                                                value={renameText}
                                                onChange={e => setRenameText(e.target.value)}
                                                onKeyDown={e => {
                                                    if (e.key === 'Enter') handleRenameSnapshot(snap.id);
                                                    if (e.key === 'Escape') { setRenamingId(null); setRenameText(''); }
                                                }}
                                                className="flex-1 bg-transparent text-xs text-slate-200 outline-none"
                                                maxLength={12}
                                                autoFocus
                                                placeholder={snap.name}
                                            />
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-1.5 rounded-xl border border-slate-700/60 bg-slate-800/40 px-2.5 py-1.5 text-xs text-slate-300 transition-colors hover:border-slate-500 hover:bg-slate-800/80 cursor-pointer group/snap">
                                            <Bookmark className="w-3 h-3 flex-shrink-0 text-sky-400/70" />
                                            <span
                                                className="flex-1 truncate font-medium"
                                                onClick={() => handleLoadSnapshot(snap)}
                                                title={`${snap.name}（${periodModeName(snapshotMode(snap))}）`}
                                            >
                                                {snap.name}
                                            </span>
                                            <span className="text-[9px] text-slate-500 flex-shrink-0 bg-slate-700/50 rounded px-1">{periodModeShort(snapshotMode(snap))}</span>
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setSnapshotMenuOpen(snapshotMenuOpen === snap.id ? null : snap.id); }}
                                                className="p-0.5 rounded opacity-0 group-hover/snap:opacity-100 transition-opacity text-slate-500 hover:text-slate-300"
                                            >
                                                <MoreHorizontal className="w-3 h-3" />
                                            </button>

                                            {/* 右键菜单 */}
                                            {snapshotMenuOpen === snap.id && (
                                                <div className="absolute right-0 top-full mt-1 z-[60] w-28 rounded-xl border border-slate-600/80 bg-slate-800/95 py-1 shadow-xl backdrop-blur-lg">
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); setRenamingId(snap.id); setRenameText(snap.name); setSnapshotMenuOpen(null); }}
                                                        className="w-full flex items-center gap-1.5 px-3 py-1.5 text-[10px] text-slate-300 hover:bg-slate-700/80 hover:text-white transition-colors"
                                                    >
                                                        重命名
                                                    </button>
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); handleDeleteSnapshot(snap.id); }}
                                                        className="w-full flex items-center gap-1.5 px-3 py-1.5 text-[10px] text-rose-400 hover:bg-slate-700/80 hover:text-rose-300 transition-colors"
                                                    >
                                                        <Trash2 className="w-3 h-3" /> 删除
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}

                    {/* 保存快照按钮 */}
                    {showSaveInput ? (
                        <div className="flex items-center gap-1 rounded-xl border border-sky-400/50 bg-sky-500/10 px-2.5 py-1.5">
                            <Save className="w-3 h-3 text-sky-400 flex-shrink-0" />
                            <input
                                type="text"
                                value={snapshotName}
                                onChange={e => setSnapshotName(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') handleSaveSnapshot();
                                    if (e.key === 'Escape') { setShowSaveInput(false); setSnapshotName(''); }
                                }}
                                placeholder={snapshots.length >= 6 ? '已达上限(6个)' : '快照名称...'}
                                className="flex-1 bg-transparent text-xs text-slate-200 outline-none placeholder:text-slate-500"
                                maxLength={12}
                                autoFocus
                                disabled={snapshots.length >= 6}
                            />
                            <button onClick={() => { setShowSaveInput(false); setSnapshotName(''); }} className="text-slate-500 hover:text-slate-300">
                                <X className="w-3 h-3" />
                            </button>
                        </div>
                    ) : (
                        <button
                            onClick={() => { setShowSaveInput(true); setSnapshotName(''); }}
                            disabled={snapshots.length >= 6}
                            className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-600/60 bg-slate-800/30 px-2.5 py-1.5 text-[11px] text-slate-400 transition-colors hover:border-sky-500/40 hover:text-sky-300 hover:bg-sky-500/5 disabled:opacity-40 disabled:cursor-not-allowed"
                            title={snapshots.length >= 6 ? '最多保存 6 个快照' : '保存当前筛选条件为快照'}
                        >
                            <Save className="w-3 h-3" />
                            <span>保存当前筛选</span>
                        </button>
                    )}
                </div>

                </div>
            </div>
            {warnings.length>0&&<details className="tl-warnings"><summary><AlertCircle size={14}/> 数据提醒 · {warnings.length}</summary>
                {warnings.map(w=><p key={w}>{w}</p>)}</details>}
            <button onClick={()=>setIsGuideOpen(true)} className="tl-guide"><BookOpen size={16}/>使用指南</button>
        </div>
    );
};
