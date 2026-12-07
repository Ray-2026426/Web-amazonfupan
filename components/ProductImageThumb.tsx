import React, { createContext, memo, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ImageOff, X } from 'lucide-react';
import { useEscClose } from './useEscClose';
import { amazonImageUrl } from '../utils';
import { createProductImageLoader, httpsImageUrl, normalizeImageAsin } from './productImageLoader';

export const ImageLightbox = ({
    url,
    onClose,
}: {
    url: string | null;
    onClose: () => void;
}) => {
    useEscClose(!!url, onClose);
    if (!url) return null;
    return (
        <div
            className="fixed inset-0 z-[300] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
        >
            <button
                type="button"
                className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
                onClick={onClose}
            >
                <X className="h-5 w-5" />
            </button>
            <img
                src={url}
                alt=""
                className="max-h-[85vh] max-w-[min(920px,92vw)] rounded-lg object-contain shadow-2xl"
                onClick={(e) => e.stopPropagation()}
                referrerPolicy="no-referrer"
            />
        </div>
    );
};

const ImageLookup = createContext<ReturnType<typeof createProductImageLoader> | null>(null);

export function ProductImageProvider({ apiUrl, token, children }: { apiUrl: string; token?: string; children: React.ReactNode }) {
    const load = useMemo(() => token ? createProductImageLoader(apiUrl, token) : null, [apiUrl, token]);
    return <ImageLookup.Provider value={load}>{children}</ImageLookup.Provider>;
}

type ThumbProps = {
    url?: string | null;
    asin?: string;
    label?: string;
    onEnlarge?: (url: string) => void;
};

const Thumbnail: React.FC<ThumbProps> = ({ url, asin, label, onEnlarge }) => {
    const load = useContext(ImageLookup);
    const host = useRef<HTMLSpanElement>(null);
    const [visible, setVisible] = useState(false);
    const [failed, setFailed] = useState<string[]>([]);
    const [remote, setRemote] = useState<{ load: typeof load; url: string | null }>();
    const key = normalizeImageAsin(asin);
    const fallback = amazonImageUrl(key);
    const primary = httpsImageUrl(url);
    const preferred = primary && primary !== fallback && !failed.includes(primary) ? primary : null;
    const needsLookup = visible && key && load && !preferred;

    useEffect(() => {
        const el = host.current;
        if (!el) return;
        if (typeof IntersectionObserver === "undefined") {
            setVisible(true);
            return;
        }
        const observer = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
        }, { rootMargin: "160px" });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (!needsLookup || !key || !load) return;
        let current = true;
        void load(key).then(value => { if (current) setRemote({ load, url: value }); });
        return () => { current = false; };
    }, [needsLookup, key, load]);

    const waiting = Boolean(needsLookup && remote?.load !== load);
    const remoteUrl = remote?.load === load ? remote?.url : null;
    const candidate = visible && (preferred || (!waiting && [remoteUrl, fallback].find(src => src && !failed.includes(src))));
    const description = label || asin || "商品";
    const image = candidate && (
        <img key={candidate} src={candidate} alt={description + "主图"} loading="lazy" decoding="async"
            referrerPolicy="no-referrer" className="h-full w-full object-contain"
            onError={() => setFailed(values => [...values, candidate])}
            onLoad={event => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth <= 2 || naturalHeight <= 2) setFailed(values => [...values, candidate]);
            }}
        />
    );
    const empty = visible && !waiting && !candidate;
    return (
        <span ref={host} className="inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-50"
            title={empty ? description + "暂无可用主图" : undefined}>
            {candidate && onEnlarge ? (
                <button type="button" className="h-full w-full" aria-label={"放大" + description + "主图"}
                    onClick={event => { event.stopPropagation(); onEnlarge(candidate); }}>{image}</button>
            ) : image}
            {empty && <ImageOff role="img" aria-label="暂无可用主图" className="h-3.5 w-3.5 text-slate-400" />}
        </span>
    );
};

export const ProductImageThumb = memo(function ProductImageThumb(props: ThumbProps) {
    return <Thumbnail key={(props.asin || "") + "|" + (props.url || "")} {...props} />;
});
