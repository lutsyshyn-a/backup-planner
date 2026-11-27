import { useCallback, useSyncExternalStore } from 'react';

export function useMediaQuery(query: string) {
  const matches = useCallback(() => window.matchMedia(query).matches, [query]);
  const subscribe = useCallback((listener: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, [query]);
  return useSyncExternalStore(subscribe, matches);
}
