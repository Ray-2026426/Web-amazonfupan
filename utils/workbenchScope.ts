import type {FilterState,TargetRow} from '../types';
import {queryMatches,type ScopedRow} from '../utils';
import {identity} from './contribution';
import type {Lens} from './cockpit';

export const filterNames={
    brands:'品牌',managers:'负责人',subCategories:'二级类目',countries:'站点',
    parentAsins:'父体',shops:'店铺',childAsins:'子体',productNames:'品名'
};
export type Field=keyof typeof filterNames;
export const fields=Object.keys(filterNames) as Field[];
type Entity=ScopedRow|TargetRow;
const columns={
    brands:'brand',managers:'manager',subCategories:'sub_category',countries:'country',
    parentAsins:'parent_asin',shops:'shop_name',childAsins:'child_asin',productNames:'product_name'
} as const;
export function member(row:Entity,key:Field){
    const field=columns[key];
    if(field==='product_name'||field==='child_asin')return row[field]?.trim()||'未分配';
    return identity(row,field);
}
const exactGroup='责任组 · ';
const people=(value:string)=>[...new Set(value.split(/[,，、;；/]/).map(k=>k.trim()).filter(Boolean))];
export const activeFields=(f:FilterState)=>fields.filter(k=>f[k]?.length);
export const hasScope=(f:FilterState)=>activeFields(f).length>0||Boolean(f.query?.trim());
export const scopeKey=(f:FilterState)=>JSON.stringify([fields.map(k=>f[k]||[]),f.query||'',f.queryField||'asin',f.queryFuzzy!==false]);
export const resetScope=(f:FilterState)=>({...f,...Object.fromEntries(fields.map(k=>[k,[]])),query:'',queryField:'asin' as const,queryFuzzy:true});

// Exactly the same keys are used in charts, the picker and every period, including rows without parents.
export function scopeMatcher(f:FilterState,except?:Field){
    const checks=activeFields(f).filter(k=>k!==except).map(k=>({k,values:new Set(f[k])}));
    return (row:Entity)=>checks.every(({k,values})=>{
        const value=member(row,k);
        if(k==='countries'){
            const parts=value.split(/[,，]/).map(s=>s.trim()).filter(Boolean);
            return values.has(value)||parts.some(p=>values.has(p));
        }
        return values.has(value)||(k==='managers'&&(values.has(exactGroup+value)||people(value).some(p=>values.has(p))));
    }) && queryMatches(row as ScopedRow,f);
}
export function candidates(rows:Entity[],f:FilterState,key:Field){
    const options=new Map<string,string>();
    const match=scopeMatcher(f,key);
    for(const r of rows){
        if(!match(r))continue;
        const name=member(r,key);
        if(key==='managers'){
            for(const part of people(name))options.set(part,'');
            if(f.managers.includes(exactGroup+name))options.set(exactGroup+name,'仅此责任组');
            if(f.managers.includes(name))options.set(name,'');
            continue;
        }
        if(key==='countries'){
            for(const part of name.split(/[,，]/).map(s=>s.trim()).filter(Boolean))if(!options.has(part))options.set(part,'');
            continue;
        }
        if(!options.has(name))options.set(name,['parentAsins','childAsins'].includes(key)?r.product_name||'':'');
    }
    for(const name of f[key]||[])if(name!=='__NONE__'&&!options.has(name))options.set(name,'当前范围无记录');
    const collator=new Intl.Collator('zh-CN',{numeric:true});
    return [...options].sort((a,b)=>collator.compare(a[0],b[0]));
}

const fixed=(f:FilterState,key:Field)=>f[key]?.length===1&&!f[key].includes('__NONE__');
export const atParent=(f:FilterState)=>fixed(f,'countries')&&fixed(f,'parentAsins');
export const byLens={
    brand:['brands'],overall:['countries'],category:['subCategories'],shop:['shops'],manager:['managers'],
    categorySite:['subCategories','countries'],siteParent:['countries','parentAsins']
} as const;
export function availableLenses(filters:FilterState):Lens[]{
    if(atParent(filters))return ['variant'];
    const available:Lens[]=(Object.keys(byLens) as (keyof typeof byLens)[]).filter(l=>byLens[l].some(k=>!fixed(filters,k)));
    return [...available,'variant'];
}
export function defaultLens(f:FilterState):Lens{
    if(atParent(f))return 'variant';
    if(fixed(f,'countries')||fixed(f,'subCategories')||fixed(f,'parentAsins'))return 'siteParent';
    return fixed(f,'brands')||fixed(f,'managers')?'categorySite':'brand';
}
export function descend(f:FilterState,lens:Exclude<Lens,'variant'>,parts:string[]){
    const next={...f};
    const names:string[]=[];
    byLens[lens].forEach((key,i)=>{
        if(fixed(f,key)&&f[key][0]===parts[i])return;
        names.push(filterNames[key]+' '+parts[i]);
        next[key]=[key==='managers'?exactGroup+parts[i]:parts[i]];
    });
    return {label:names.join(' · '),lens,before:f,after:next};
}
export type Step=ReturnType<typeof descend>;
export const retainDates=(scope:FilterState,f:FilterState)=>({...scope,startDate:f.startDate,endDate:f.endDate});
