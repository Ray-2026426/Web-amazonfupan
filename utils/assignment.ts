import type {DataRow} from '../types';
import {productKey} from './workbench';

const known=(s?:string)=>!!s?.trim()&&!['Unknown','未知','—','-','未分配','__UNASSIGNED__'].includes(s.trim());

/** Use only an unambiguous assignment observed during the current reporting period.
 * The historical fact and original target are never mutated. */
export function currentAssignments(current:DataRow[]) {
    type Assignment = Pick<DataRow,'parent_asin'|'manager'>;
    const mapping=new Map<string,Assignment>();
    const identifiable=(r:DataRow)=>known(r.child_asin)&&known(r.country)&&(r.sid&&r.currency||known(r.shop_name));
    for(const row of current){
        if(!identifiable(row)||row.sessions_status==='cost_only')continue;
        const id=productKey(row);
        const prev=mapping.get(id);
        const same=(k:keyof Assignment)=>known(row[k])&&(!prev||prev[k]===row[k])?row[k]:'';
        mapping.set(id,{manager:same('manager'),parent_asin:same('parent_asin')});
    }
    const originals=new WeakMap<DataRow,DataRow>();
    function apply(row:DataRow) {
        const found=identifiable(row)&&mapping.get(productKey(row));
        if(!found)return row;
        const manager=found.manager||row.manager;
        const parent_asin=found.parent_asin||row.parent_asin;
        if(manager===row.manager && parent_asin===row.parent_asin)return row;
        const copy={...row,manager,parent_asin};
        originals.set(copy,row);
        return copy;
    }
    function audit(rows:DataRow[]){
        const changed=new Set<string>(),ambiguous=new Set<string>(),unmatched=new Set<string>();
        for(const r of rows){
            const id=productKey(r);
            if(originals.has(r))changed.add(id);
            const current=mapping.get(id);
            if(!current)unmatched.add(id);
            else if(!current.manager||!current.parent_asin)ambiguous.add(id);
        }
        return {changed:changed.size,ambiguous:ambiguous.size,unmatched:unmatched.size};
    }
    return {apply,audit,original:(r:DataRow)=>originals.get(r)??r};
}
