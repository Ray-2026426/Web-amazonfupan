#!/usr/bin/env node
/**
 * 清理领星原始归档桶：同一天只保留当前索引指向的那一份，并丢掉过期日期。
 * 失败重跑如果每次都另存一份，对象存储会把 480 MB 预算撑满，随后日数据和库存都写不进去。
 */
import {pathToFileURL} from 'node:url';
import {sourceStore} from '../../serverless/source-store.js';

const KEEP_DAYS=Number(process.env.SOURCE_ARCHIVE_KEEP_DAYS||14)||14;

function dateOf(path){
    const match=String(path).match(/\/(\d{4}-\d{2}-\d{2})(?:\/|\.json$)/);
    return match?match[1]:null;
}

export async function cleanupSourceArchives({store=sourceStore(),keepDays=KEEP_DAYS,now=new Date()}={}){
    const files=await store.walk('');
    const indexes=files.filter(file=>/^index\/(pp|op|inv)\/[A-Z]{3}\/\d{4}-\d{2}-\d{2}\.json$/.test(file.path));
    const keep=new Set(indexes.map(file=>file.path));
    const latest=new Map();
    const unread=new Set();

    for(const file of indexes){
        try{
            const manifest=await store.readPath(file.path);
            for(const part of manifest?.parts||[])if(part?.name)keep.add(part.name);
            const key=(manifest?.source||'')+'/'+(manifest?.currency||'');
            const date=manifest?.date||dateOf(file.path);
            if(date && (!latest.get(key)||date>latest.get(key)))latest.set(key,date);
        }catch{
            unread.add(file.path);
            const date=dateOf(file.path);
            if(date)keep.add(file.path);
        }
    }

    const cutoff=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()-Math.max(keepDays,1)));
    const cutoffDate=cutoff.toISOString().slice(0,10);
    const stale=[];
    let keptBytes=0,removedBytes=0;

    for(const file of files){
        const date=dateOf(file.path);
        const raw=file.path.startsWith('raw/');
        const indexed=file.path.startsWith('index/');
        if(unread.has(file.path)){keptBytes+=file.bytes;continue}
        if(raw && [...unread].some(index=>{
            const stamp=dateOf(index);
            return stamp && file.path.includes('/'+stamp+'/');
        })){keptBytes+=file.bytes;continue}

        const keyMatch=file.path.match(/^(?:raw|index)\/(pp|op|inv)\/([A-Z]{3})\//);
        const key=keyMatch?keyMatch[1]+'/'+keyMatch[2]:'';
        const newest=latest.get(key);
        const expired=Boolean(date && date<cutoffDate && date!==newest);
        const orphan=raw && !keep.has(file.path);
        const dropIndex=indexed && expired;
        if(orphan||expired||dropIndex){
            stale.push(file.path);
            removedBytes+=file.bytes;
        }else keptBytes+=file.bytes;
    }

    const removed=await store.remove(stale);
    return {files:files.length,kept:files.length-removed,removed,keptBytes,removedBytes,cutoffDate};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
    if(!process.env.SUPABASE_URL||!(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_KEY)){
        console.error('缺少 SUPABASE_URL / SUPABASE_SECRET_KEY');
        process.exit(1);
    }
    try{
        const result=await cleanupSourceArchives();
        console.log(`归档清理完成：扫描 ${result.files} 个文件，删除 ${result.removed} 个（约 ${(result.removedBytes/1e6).toFixed(1)} MB），保留约 ${(result.keptBytes/1e6).toFixed(1)} MB，过期线 ${result.cutoffDate}`);
    }catch(error){
        if(error?.bucketMissing){
            console.log('原始归档桶还不存在，跳过清理');
            process.exit(0);
        }
        console.error('归档清理失败：'+String(error.message||error));
        process.exit(1);
    }
}
