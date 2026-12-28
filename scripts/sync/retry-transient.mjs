const TRANSIENT_SHOP_ERROR=/分页不完整|超时|timeout|429|500|504|fetch failed|ECONN/i;
export async function retryTransient(task,{attempts=3,wait=n=>new Promise(resolve=>setTimeout(resolve,n*2000)),retryIf=message=>TRANSIENT_SHOP_ERROR.test(message)}={}) {
    let last;
    for(let attempt=1;attempt<=attempts;attempt++){
        try{return await task(attempt)}
        catch(error){
            last=error;
            if(attempt===attempts||!retryIf(String(error?.message||error)))throw error;
            await wait(attempt);
        }
    }
    throw last;
}
