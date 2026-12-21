import React,{useEffect,useRef,useState} from 'react';

const skip=(img:HTMLImageElement)=>{
    if(img.closest('[data-no-zoom],.tl-wordmark,.tl-initial,.tl-mobile-logo,.tl-hover-preview'))return true;
    const src=img.currentSrc||img.src||'';
    if(!src||src.startsWith('data:image/svg')||/\.svg(\?|$)/i.test(src)||/logo\.svg/i.test(src))return true;
    if(img.naturalWidth>0&&img.naturalWidth<=24&&img.naturalHeight<=24)return true;
    return false;
};

export function ImageHoverPreview(){
    const box=useRef<HTMLDivElement>(null);
    const [preview,setPreview]=useState<{src:string;left:number;top:number}|null>(null);
    useEffect(()=>{
        const place=(img:HTMLImageElement)=>{
            const rect=img.getBoundingClientRect();
            const width=Math.min(280,window.innerWidth-24);
            const height=Math.min(296,window.innerHeight-24);
            const left=Math.min(window.innerWidth-width-12,Math.max(12,rect.right+12));
            const top=Math.min(window.innerHeight-height-12,Math.max(12,rect.top));
            setPreview({src:img.currentSrc||img.src,left,top});
        };
        const over=(event:Event)=>{
            const img=(event.target as HTMLElement|null)?.closest?.('img');
            if(!(img instanceof HTMLImageElement)||skip(img))return;
            place(img);
        };
        const move=(event:MouseEvent)=>{
            const img=(event.target as HTMLElement|null)?.closest?.('img');
            if(!(img instanceof HTMLImageElement)||skip(img))return;
            place(img);
        };
        const out=(event:Event)=>{
            const next=(event as MouseEvent).relatedTarget as HTMLElement|null;
            if(next?.closest?.('img,.tl-hover-preview'))return;
            const img=(event.target as HTMLElement|null)?.closest?.('img');
            if(img instanceof HTMLImageElement)setPreview(null);
        };
        const hide=()=>setPreview(null);
        document.addEventListener('mouseover',over);
        document.addEventListener('mousemove',move);
        document.addEventListener('mouseout',out);
        window.addEventListener('scroll',hide,true);
        return()=>{
            document.removeEventListener('mouseover',over);
            document.removeEventListener('mousemove',move);
            document.removeEventListener('mouseout',out);
            window.removeEventListener('scroll',hide,true);
        };
    },[]);
    useEffect(()=>{
        const el=box.current;
        if(!el)return;
        const open=()=>el.matches(':popover-open');
        try{
            if(preview&&!open())el.showPopover();
            if(!preview&&open())el.hidePopover();
        }catch{/* 旧浏览器仍走普通浮层 */}
    },[preview]);
    return <div ref={box} className="tl-hover-preview" popover="manual" hidden={!preview}
        style={preview?{left:preview.left,top:preview.top}:undefined} aria-hidden="true">
        {preview&&<img src={preview.src} alt="" referrerPolicy="no-referrer"/>}
    </div>;
}
