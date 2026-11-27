'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import React from 'react';
import { cachedGet } from '@/lib/read-cache';
import type { PublicConfig } from '@struct-pass/shared';

interface SystemConfigContextValue {
  config: PublicConfig;
  loaded: boolean;
  /** 取り直す。`force` は控えを捨てて取り直す（保存の直後に使う）。 */
  reload: (options?: { force?: boolean }) => Promise<void>;
}

export const SystemConfigContext = createContext<SystemConfigContextValue>({
  config: {},
  loaded: false,
  reload: async () => {},
});

/** 多セッション伝播用の polling 間隔。env 識別用途では 60s で十分 */
const POLL_INTERVAL_MS = 60_000;

/**
 * 公開設定の控えの寿命（d1434）。polling の間隔より短くして、多セッション伝播の速さを落とさない。
 */
const PUBLIC_CONFIG_CACHE_TTL_MS = 15_000;
const PUBLIC_CONFIG_CACHE_KEY = 'settings:public-config';

export function useSystemConfigLoader(): SystemConfigContextValue {
  const [config, setConfig] = useState<PublicConfig>({});
  const [loaded, setLoaded] = useState(false);
  const reloadRef = useRef<() => Promise<void>>(async () => {});

  const reload = useCallback(async (options: { force?: boolean } = {}) => {
    const force = options.force ?? false;
    try {
      const res = await cachedGet<{ data?: PublicConfig }>(
        PUBLIC_CONFIG_CACHE_KEY,
        '/system-settings/public/config',
        { ttlMs: PUBLIC_CONFIG_CACHE_TTL_MS, force },
      );
      setConfig(res.data ?? {});
    } catch {
      // fallback to empty config
    } finally {
      setLoaded(true);
    }
  }, []);

  reloadRef.current = reload;

  useEffect(() => {
    reload();
  }, [reload]);

  // 多セッション伝播: 60s polling + window focus 復帰時に refetch
  useEffect(() => {
    const handleFocus = () => {
      reloadRef.current();
    };
    const intervalId = window.setInterval(() => {
      reloadRef.current();
    }, POLL_INTERVAL_MS);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  return { config, loaded, reload };
}

export function SystemConfigProvider({ children }: { children: ReactNode }) {
  const value = useSystemConfigLoader();
  return React.createElement(SystemConfigContext.Provider, { value }, children);
}

export function useSystemConfig() {
  const ctx = useContext(SystemConfigContext);

  const get = (key: string, fallback = ''): string => {
    return ctx.config[key] ?? fallback;
  };

  const getNumber = (key: string, fallback = 0): number => {
    const val = ctx.config[key];
    if (val === undefined) return fallback;
    const num = Number(val);
    return isNaN(num) ? fallback : num;
  };

  return { ...ctx, get, getNumber };
}
