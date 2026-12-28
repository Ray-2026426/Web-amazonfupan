// Only server-side and sync jobs may read the private bucket. Never expose a service key or a raw row to the client.
const bucket='telos-lingxing';
export function sourceStore({base=process.env.SUPABASE_URL,key=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_KEY,request=fetch}={}){
    if(!base||!key)throw Error('缺少服务端存储配置');
    const url=base.replace(/\/$/,'')+'/storage/v1/';
    const headers={apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})};
    async function send(path,method='GET',json){
        const res=await request(url+path,{method,headers:{...headers,'Content-Type':'application/json'},
            ...(json?{body:JSON.stringify(json)}:{})});
        if(!res.ok){
            const detail=await res.json().catch(()=>({}));
            const error=new Error('领星字段归档读取失败 HTTP '+res.status);
            error.notFound=res.status===404||Number(detail.statusCode)===404||detail.error==='not_found';
            error.bucketMissing=error.notFound||detail.code==='NoSuchBucket';
            throw error;
        }
        const text=await res.text();
        if(!text)return null;
        try{return JSON.parse(text)}catch{return text}
    }
    let ready;
    async function check(){
        const info=await send('bucket/'+bucket);
        if(info.public!==false||info.id!==bucket)throw Error('领星原始归档必须使用专用私有桶');
    }
    async function provision(){
        try{await check()}catch(error){
            if(!error.bucketMissing)throw error;
            // Only sync jobs provision storage. Never change an existing bucket's visibility.
            try{await send('bucket','POST',{id:bucket,name:bucket,public:false})}
            catch{ /* Another sync may have provisioned it. Re-read the effective policy. */ }
            await check();
        }
    }
    async function put(path,bytes,type='application/octet-stream'){
        await (ready??=provision());
        const res=await request(url+'object/'+bucket+'/'+path,{method:'POST',
            headers:{...headers,'Content-Type':type,'x-upsert':'true','cache-control':'no-store'},body:bytes});
        if(!res.ok)throw Error('领星原始归档写入失败 HTTP '+res.status);
    }
    async function listPage(prefix,offset=0){
        await (ready??=check());
        const rows=await send('object/list/'+bucket,'POST',{prefix,limit:1000,offset,sortBy:{column:'name',order:'asc'}});
        return Array.isArray(rows)?rows:[];
    }
    async function listAll(prefix=''){
        const rows=[];
        for(let offset=0;;offset+=1000){
            const page=await listPage(prefix,offset);
            rows.push(...page);
            if(page.length<1000)return rows;
        }
    }
    function isFolder(item){
        return item && item.name && item.id==null && item.metadata==null;
    }
    async function walk(prefix=''){
        const files=[];
        for(const item of await listAll(prefix)){
            const path=prefix+item.name;
            if(isFolder(item))files.push(...await walk(path.endsWith('/')?path:path+'/'));
            else files.push({path,bytes:Number(item.metadata?.size||0)});
        }
        return files;
    }
    async function readPath(path){
        await (ready??=check());
        return send('object/authenticated/'+bucket+'/'+path);
    }
    async function remove(paths){
        const unique=[...new Set((paths||[]).filter(Boolean))];
        if(!unique.length)return 0;
        await (ready??=check());
        for(let i=0;i<unique.length;i+=100){
            await send('object/'+bucket,'DELETE',{prefixes:unique.slice(i,i+100)});
        }
        return unique.length;
    }
    async function keepOnly(source,currency,date,id){
        const prefix='raw/'+source+'/'+currency+'/'+date+'/';
        const stale=(await walk(prefix)).filter(file=>!file.path.startsWith(prefix+id+'/')).map(file=>file.path);
        return remove(stale);
    }
    async function read(source,currency){
        await (ready??=check());
        const folder='index/'+source+'/'+currency+'/';
        const [latest]=await send('object/list/'+bucket,'POST',{prefix:folder,limit:1,offset:0,sortBy:{column:'name',order:'desc'}});
        if(!latest)return null;
        if(!/^\d{4}-\d\d-\d\d\.json$/.test(latest.name))throw Error('原始归档目录格式异常');
        const manifest=await send('object/authenticated/'+bucket+'/'+folder+latest.name);
        if(manifest.source!==source||manifest.date+'.json'!==latest.name||manifest.currency!==currency||!Array.isArray(manifest.fields))throw Error('字段目录批次不符');
        return {source,date:manifest.date,currency,rows:manifest.rows,
            fields:manifest.fields.map(({path,present,nonempty})=>({path,present,nonempty}))};
    }
    async function readPart(path){
        await (ready??=check());
        const res=await request(url+'object/authenticated/'+bucket+'/'+path,{headers});
        if(!res.ok)throw Error('库存归档分片不可读 HTTP '+res.status);
        return Buffer.from(await res.arrayBuffer());
    }
    return {read,put,listAll,walk,readPath,readPart,remove,keepOnly};
}
