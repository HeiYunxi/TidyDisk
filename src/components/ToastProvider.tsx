import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'info' | 'warning' | 'error';

interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

export interface ToastApi {
  success: (message: string) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
  error: (message: string) => void;
}

const NOOP_TOAST: ToastApi = {
  success: () => {},
  info: () => {},
  warning: () => {},
  error: () => {},
};

const ToastContext = createContext<ToastApi>(NOOP_TOAST);

const TOAST_DURATION_MS = 3200;
const MAX_TOASTS = 4;

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const trimmed = message.trim();
      if (!trimmed) return;
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      setItems((prev) => {
        const next = [...prev, { id, kind, message: trimmed }];
        if (next.length > MAX_TOASTS) {
          const evicted = next.slice(0, next.length - MAX_TOASTS);
          for (const ev of evicted) {
            const t = timersRef.current.get(ev.id);
            if (t) {
              clearTimeout(t);
              timersRef.current.delete(ev.id);
            }
          }
          return next.slice(-MAX_TOASTS);
        }
        return next;
      });

      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        setItems((prev) => prev.filter((item) => item.id !== id));
      }, TOAST_DURATION_MS);
      timersRef.current.set(id, timer);
    },
    []
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (msg) => push('success', msg),
      info: (msg) => push('info', msg),
      warning: (msg) => push('warning', msg),
      error: (msg) => push('error', msg),
    }),
    [push]
  );

  const renderIcon = (kind: ToastKind) => {
    if (kind === 'success') return <CheckCircle2 size={16} className="toast-icon" />;
    if (kind === 'warning') return <AlertTriangle size={16} className="toast-icon" />;
    if (kind === 'error') return <AlertCircle size={16} className="toast-icon" />;
    return <Info size={16} className="toast-icon" />;
  };

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {items.map((item) => (
          <div
            key={item.id}
            role={item.kind === 'error' ? 'alert' : 'status'}
            className={`toast-item toast-${item.kind}`}
          >
            {renderIcon(item.kind)}
            <span className="toast-message">{item.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="关闭通知"
              onClick={() => dismiss(item.id)}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
