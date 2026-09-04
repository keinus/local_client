import React, { useContext, useEffect, useRef, useState } from 'react';

export const KnowledgeAssetOwner = React.createContext<any>(null);
const queue: Array<() => void> = [];
let running = 0;
let residentBytes = 0;
const MAX_BYTES = 32 * 1024 * 1024;

function loadPreview(owner, blobId) {
  return new Promise<any>((resolve, reject) => {
    const run = () => {
      running++;
      Promise.resolve((window as any).appApi.knowledgePreviewAsset({owner, blobId}))
        .then(resolve, reject).finally(() => { running--; queue.shift()?.(); });
    };
    if (running < 4) run(); else queue.push(run);
  });
}
export function KnowledgeAssetImage({blobId, alt}) {
  const owner = useContext(KnowledgeAssetOwner);
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const ownerKey = owner?.docId ? 'doc:' + owner.docId : owner?.sessionId ? 'session:' + owner.sessionId : '';
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {rootMargin: '200px'});
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || !ownerKey) return;
    let disposed = false;
    let objectUrl = '';
    let bytes = 0;
    setError('');
    loadPreview(owner, blobId).then((result) => {
      if (disposed) return;
      if (result.unsupported) { setError('원본 파일로 확인할 수 있는 이미지'); return; }
      const data = new Uint8Array(result.bytes);
      if (result.mime !== 'image/webp' || data.byteLength > 2 * 1024 * 1024 || residentBytes + data.byteLength > MAX_BYTES) {
        setError('미리보기 용량 한도'); return;
      }
      bytes = data.byteLength; residentBytes += bytes;
      objectUrl = URL.createObjectURL(new Blob([data], {type: 'image/webp'}));
      setUrl(objectUrl);
    }).catch(() => { if (!disposed) setError('이미지를 불러올 수 없습니다.'); });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      residentBytes -= bytes; setUrl('');
    };
  }, [blobId, ownerKey, visible]);
  return <span ref={host} className="knowledge-managed-image">
    {url ? <img src={url} alt={alt || ''} loading="lazy" className="markdown-image" /> :
      <span role="note">{error || (ownerKey ? '이미지 불러오는 중…' : '이미지 원문을 열어 확인하세요.')}</span>}
  </span>;
}
