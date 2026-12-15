import React from 'react';
import {compareAmount,formatDate,rangeDays,type PeriodRange} from '../utils';

type Totals={sales_amount:number;gross_profit:number};
type Comparison={label:string;period:PeriodRange;base:Totals|null;daily:boolean};
type Summary={current:Totals;comparison:Comparison[];hasCoverage:boolean;through:Date|null;dayCount:number};
export function ComparisonStrip({data,start}:{data:Summary;start:string}){
    const {current,through,dayCount,hasCoverage}=data;
    return <section className="tl-comparison" aria-label="经营同环比">
        {data.comparison.map(({label,period,base,daily})=>{
            const days=daily?dayCount:1,reference=daily?rangeDays(period):1;
            return <div key={label}>
                <span><strong>{daily?'日均':''}{label}</strong>
                <small>{!hasCoverage?'本期数据不完整':!base?'缺少基期数据 · ':daily?'基期整月 · ':'基期 · '}
                  {hasCoverage && (formatDate(period.start)+' 至 '+formatDate(period.end))}</small></span>
                {([['销售额','sales_amount'],['毛利额','gross_profit']] as const).map(([name,key])=>{
                    const change=compareAmount(current[key],base?.[key]??null,days,reference);
                    const title=base&&through?start+' 至 '+formatDate(through)+' · '+(daily?'日均':'合计')+' $'+
                       (current[key]/days).toFixed(2)+' / 基期 $'+(base[key]/reference).toFixed(2):'缺少可比数据';
                    return <span key={key} title={title}><small>{name}</small>
                        <b data-tone={change==null||change===0?'flat':change>0?'up':'down'}>
                            {change==null?base?.[key]===0?'基期为零':'—':(change>0?'+':'')+(change*100).toFixed(1)+'%'}
                        </b></span>;
                })}
            </div>;
        })}
    </section>;
}
