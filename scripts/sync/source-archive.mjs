import {gzipSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sourceStore} from '../../serverless/source-store.js';
import {readFieldCatalogs} from '../../shared/source-fields.mjs';

const root=fileURLToPath(new URL('../../.lingxing-probe/archives/',import.meta.url));
const PART=4*1024*1024;

export function writeFieldBundle(sources,dir=root){
    const catalogs=readFieldCatalogs({sources});
    if(!catalogs.pp||!catalogs.op||!catalogs.inv||catalogs.pp.date!==catalogs.op.date)
        throw Error('三表目录不完整或业绩日期不一致');
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    const output=path.join(dir,'fields-'+catalogs.pp.date+'-'+randomUUID()+'.json');
    fs.writeFileSync(output,JSON.stringify({sources:[catalogs.pp,catalogs.op,catalogs.inv]}),{mode:0o600,flag:'wx'});
    return output;
}

// One occurrence per report row even for nested arrays; zero/false are meaningful values.
export function pathsIn(row){
    const found=new Map();
    function visit(value,key){
        const array=Array.isArray(value),obj=value!=null&&typeof value==='object';
        const present=obj?Object.keys(value).length>0:value!=null&&value!=='';
        if(key)found.set(key,!!(found.get(key)||present));
        if(array){for(const item of value)visit(item,key+'[]')}
        else if(obj)for(const [k,v] of Object.entries(value))visit(v,key?key+'.'+k:k);
    }
    visit(row,'');
    return found;
}

export function sourceArchive(source,date,currency,{dir=root,upload=false,store}={}){
    if(!['pp','op','inv'].includes(source)||!/^\d{4}-\d\d-\d\d$/.test(date)||!/^[A-Z]{3}$/.test(currency))
        throw Error('归档范围无效');
    const id=randomUUID(),folder=path.join(dir,source,currency,date,id);
    const stats=new Map();
    let rows=0,pages=0;
    function append(sid,data){
        if(!Array.isArray(data?.list))throw Error('领星明细缺失');
        fs.mkdirSync(folder,{recursive:true,mode:0o700});
        const body=gzipSync(JSON.stringify({source,date,currency,sid,payload:data})+'\n');
        fs.writeFileSync(path.join(folder,pages+'.json.gz'),body,{mode:0o600});
        pages++;
        for(const row of data.list){
            rows++;
            for(const [key,nonempty] of pathsIn(row)){
                if(!stats.has(key))stats.set(key,{path:key,present:0,nonempty:0});
                const f=stats.get(key);f.present++;if(nonempty)f.nonempty++;
            }
        }
    }
    async function publish(){
        if(!pages)throw Error('没有可归档的领星回包');
        const fields=[...stats.values()].sort((a,b)=>a.path.localeCompare(b.path));
        const meta={source,date,currency,id,pages,rows,fields,parts:[],created:new Date().toISOString()};
        const dest=store||(upload?sourceStore():undefined);
        const files=Array.from({length:pages},(_,i)=>path.join(folder,i+'.json.gz'));
        // Concatenated gzip members, JSONL after decompression. Split by compressed byte size for object storage.
        if(dest){
            let buf=Buffer.alloc(0);
            const flush=async bytes=>{
                const name='raw/'+source+'/'+currency+'/'+date+'/'+id+'/'+meta.parts.length+'.gzpart';
                await dest.put(name,bytes);meta.parts.push({name,bytes:bytes.length});
            };
            for(const file of files){
                buf=Buffer.concat([buf,fs.readFileSync(file)]);
                while(buf.length>=PART){await flush(buf.subarray(0,PART));buf=buf.subarray(PART)}
            }
            if(buf.length)await flush(buf);
        }
        const json=JSON.stringify(meta);
        fs.writeFileSync(path.join(folder,'manifest.json'),json,{mode:0o600});
        // Commit the pointer last. Partial writes never replace a valid index.
        if(dest)await dest.put('index/'+source+'/'+currency+'/'+date+'.json',json,'application/json');
        // Each run writes a new UUID folder. Drop older copies of the same day so retries cannot fill the bucket.
        if(dest&&typeof dest.keepOnly==='function')await dest.keepOnly(source,currency,date,id);
        return meta;
    }
    return {append,publish};
}
