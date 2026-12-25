import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'info' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  durationMs?: number;
  actions?: ToastAction[];
}

interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  actions?: ToastAction[];
}

export interface ToastApi {
  success: (message: string, options?: ToastOptions) => void;
  info: (message: string, options?: ToastOptions) => void;
  warning: (message: string, options?: ToastOptions) => void;
  error: (message: string, options?: ToastOptions) => void;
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

  const push = useCallback((kind: ToastKind, message: string, options?: ToastOptions) => {
    const trimmed = message.trim();
    if (!trimmed) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const duration =
      options?.durationMs ?? (options?.actions && options.actions.length > 0 ? 5500 : TOAST_DURATION_MS);

    setItems((prev) => {
      const next = [...prev, { id, kind, message: trimmed, actions: options?.actions }];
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
    }, duration);
    timersRef.current.set(id, timer);
  }, []);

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
      success: (msg, opts) => push('success', msg, opts),
      info: (msg, opts) => push('info', msg, opts),
      warning: (msg, opts) => push('warning', msg, opts),
      error: (msg, opts) => push('error', msg, opts),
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
            {item.actions && item.actions.length > 0 && (
              <span className="toast-actions">
                {item.actions.map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    className="toast-action-btn"
                    onClick={() => {
                      act.onClick();
                      dismiss(item.id);
                    }}
                  >
                    {act.label}
                  </button>
                ))}
              </span>
            )}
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
