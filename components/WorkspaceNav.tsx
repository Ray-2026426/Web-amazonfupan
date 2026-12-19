import React from 'react';
import {ChartNoAxesCombined, ClipboardCheck, LayoutGrid, PanelsTopLeft, PanelLeftClose, PanelLeftOpen, ScanSearch, SlidersHorizontal, X} from 'lucide-react';

export const workspaces = {
    manage: { title:'经营总览', icon:LayoutGrid },
    operate: { title:'商品分析', icon:PanelsTopLeft },
    tasks: { title:'行动复盘', icon:ClipboardCheck },
    overview: { title:'专题分析', icon:ChartNoAxesCombined },
    diagnose: { title:'专题分析', icon:ScanSearch },
};
type View=keyof typeof workspaces;

export function WorkspaceNav({reportsOnly,active,select,toggle,desktop,collapsed,open,tasks,children}:{
    reportsOnly?:boolean; active:View; select:(key:View)=>void; toggle:()=>void; desktop:boolean;
    collapsed:boolean; open:boolean; tasks:number; children:React.ReactNode;
}){
    const compact=desktop&&collapsed;
    const label=desktop?(compact?'展开菜单':'收起菜单'):'关闭菜单';
    const Toggle=desktop?(compact?PanelLeftOpen:PanelLeftClose):X;
    return <>
        {!desktop&&open&&<button aria-label="关闭侧栏" className="tl-mask" onClick={toggle}/>}
        <aside className="tl-rail" data-compact={compact} hidden={!desktop&&!open} aria-label="工作区导航">
            <div className="tl-brand">
                <button onClick={()=>select(reportsOnly?'overview':'manage')} aria-label={reportsOnly?'TELOS 标准报表':'TELOS 经营总览'}>
                    <img alt="" className={compact?'tl-initial':'tl-wordmark'} width={compact?32:112} height={32}
                        src={compact?'/favicon.svg?v=20261215':'/logo.svg?v=20261215'}/>
                </button>
                <button className="tl-icon" onClick={toggle} aria-label={label} title={label} aria-expanded={!compact}><Toggle size={17}/></button>
            </div>
            <nav aria-label="经营视图">
                {((reportsOnly?['overview']:['manage','operate','diagnose','tasks']) as View[]).map(k=>{
                    const {icon:Icon}=workspaces[k];
                    const title=reportsOnly?'标准报表':workspaces[k].title;
                    return <button key={k} title={title} aria-label={title} aria-current={active===k||(active==='overview'&&k==='diagnose')?'page':undefined}
                        onClick={()=>select(k)}><Icon size={18}/>{!compact&&title}
                        {!compact&&k==='tasks'&&tasks>0&&<span>{tasks}</span>}
                    </button>;
                })}
                {compact&&active!=='manage'&&<button title="展开筛选" aria-label="展开筛选" onClick={toggle}><SlidersHorizontal size={18}/></button>}
            </nav>
            <div className="tl-filter-slot" hidden={compact}>{children}</div>
        </aside>
    </>;
}
