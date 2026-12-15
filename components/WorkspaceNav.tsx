import React from 'react';
import {ChartNoAxesCombined, ClipboardCheck, LayoutGrid, PanelsTopLeft, PanelLeftClose, PanelLeftOpen, ScanSearch, SlidersHorizontal, X} from 'lucide-react';

export const workspaces = {
    manage: { title:'管理总览', icon:LayoutGrid },
    operate: { title:'运营工作台', icon:PanelsTopLeft },
    tasks: { title:'行动复盘', icon:ClipboardCheck },
    overview: { title:'经营报表', icon:ChartNoAxesCombined },
    diagnose: { title:'深度诊断', icon:ScanSearch },
};
type View=keyof typeof workspaces;

export function WorkspaceNav({active,select,toggle,desktop,collapsed,open,tasks,children}:{
    active:View; select:(key:View)=>void; toggle:()=>void; desktop:boolean;
    collapsed:boolean; open:boolean; tasks:number; children:React.ReactNode;
}){
    const compact=desktop&&collapsed;
    const label=desktop?(compact?'展开菜单':'收起菜单'):'关闭菜单';
    const Toggle=desktop?(compact?PanelLeftOpen:PanelLeftClose):X;
    return <>
        {!desktop&&open&&<button aria-label="关闭侧栏" className="tl-mask" onClick={toggle}/>}
        <aside className="tl-rail" data-compact={compact} hidden={!desktop&&!open} aria-label="工作区导航">
            <div className="tl-brand">
                <button onClick={()=>select('manage')} aria-label="TELOS 管理总览">
                    <img alt="" className={compact?'tl-initial':'tl-wordmark'} width={compact?32:112} height={32}
                        src={compact?'/favicon.svg?v=20261215':'/logo.svg?v=20261215'}/>
                </button>
                <button className="tl-icon" onClick={toggle} aria-label={label} title={label} aria-expanded={!compact}><Toggle size={17}/></button>
            </div>
            <nav aria-label="经营视图">
                {(Object.keys(workspaces) as View[]).map(k=>{
                    const {title,icon:Icon}=workspaces[k];
                    return <button key={k} title={title} aria-label={title} aria-current={active===k?'page':undefined}
                        onClick={()=>select(k)}><Icon size={18}/>{!compact&&title}
                        {!compact&&k==='tasks'&&tasks>0&&<span>{tasks}</span>}
                    </button>;
                })}
                {compact&&<button title="展开筛选" aria-label="展开筛选" onClick={toggle}><SlidersHorizontal size={18}/></button>}
            </nav>
            <div className="tl-filter-slot" hidden={compact}>{children}</div>
        </aside>
    </>;
}
