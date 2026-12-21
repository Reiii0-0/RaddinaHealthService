import { useEffect, useState, type ComponentProps } from 'react';
import { apiAssetUrl, apiRequest } from '@/lib/api-client';

export function MedicinePhoto({ src, alt, ...props }: ComponentProps<'img'>) {
  const protectedPhoto = typeof src === 'string' && src.startsWith('/api/v1/medicines/');
  const [photo, setPhoto] = useState<{ path: string; url: string }>();

  useEffect(() => {
    if (!src || !protectedPhoto) return;
    const controller = new AbortController();
    let url = '';
    apiRequest<Blob>(src, { responseType: 'blob', signal: controller.signal }).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setPhoto({ path: src, url });
    }).catch(() => {
      if (!controller.signal.aborted) setPhoto(undefined);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src, protectedPhoto]);

  const resolved = protectedPhoto ? (photo?.path === src ? photo.url : undefined) : typeof src === 'string' && src.startsWith('/uploads/') ? apiAssetUrl(src) : src;
  return resolved ? <img {...props} src={resolved} alt={alt} /> : null;
}
