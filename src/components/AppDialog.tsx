import { AlertTriangle, Info, X } from "lucide-react";
import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";

export type AppDialogTone = "normal" | "danger" | "warning";

export interface AppDialogRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: AppDialogTone;
  hideCancel?: boolean;
  requireChoice?: boolean;
  secondaryLabel?: string;
  onSecondary?: () => void | Promise<void>;
  input?: {
    label: string;
    initialValue?: string;
    placeholder?: string;
  };
  progress?: {
    label: string;
    percent: number;
    detail?: string;
  };
  onConfirm: (inputValue: string) => void | Promise<void>;
  onCancel?: () => void;
}

export function AppDialog({
  request,
  onClose,
  backEventName,
}: {
  request: AppDialogRequest | null;
  onClose: () => void;
  backEventName?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const requestRef = useRef(request);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  requestRef.current = request;
  onCloseRef.current = onClose;
  busyRef.current = busy;
  const requestKey = request
    ? `${request.title}\u0000${request.message ?? ""}\u0000${request.input?.label ?? ""}`
    : "";
  const dismiss = useCallback(() => {
    requestRef.current?.onCancel?.();
    onCloseRef.current();
  }, []);
  const locked = Boolean(request?.hideCancel || request?.requireChoice);
  useEffect(() => {
    if (!request) return undefined;
    setBusy(false);
    setError(null);
    setInputValue(request.input?.initialValue ?? "");
    window.setTimeout(() => confirmRef.current?.focus(), 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !request.hideCancel && !request.requireChoice && !busyRef.current) {
        dismiss();
      }
    };
    const onBack = (event: Event) => {
      if (request.hideCancel || request.requireChoice || busyRef.current) return;
      event.preventDefault();
      dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    if (backEventName) window.addEventListener(backEventName, onBack, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (backEventName) window.removeEventListener(backEventName, onBack, true);
    };
  }, [backEventName, dismiss, requestKey]);

  if (!request) return null;
  const hasFooterActions = !request.hideCancel || Boolean(request.secondaryLabel && request.onSecondary);
  const progressPercent = request.progress
    ? Math.max(0, Math.min(100, Number.isFinite(request.progress.percent) ? request.progress.percent : 0))
    : 0;
  const hasProgressPercent = Boolean(request.progress && request.progress.percent >= 0);

  return createPortal(
    <div className={`app-dialog-layer${locked ? " is-locked" : ""}`} role="presentation" onClick={() => {
      if (!request.hideCancel && !request.requireChoice && !busyRef.current) {
        dismiss();
      }
    }}>
      <section
        className={`app-dialog-card app-dialog-${request.tone ?? "normal"}`}
        role="dialog"
        aria-modal="true"
        aria-label={request.title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="app-dialog-icon">
          {request.tone === "danger" || request.tone === "warning"
            ? <AlertTriangle size={24} />
            : <Info size={24} />}
        </div>
        <h2>{request.title}</h2>
        {request.message && <p>{request.message}</p>}
        {request.input && (
          <label className="app-dialog-input">
            <span>{request.input.label}</span>
            <input
              value={inputValue}
              placeholder={request.input.placeholder}
              onChange={(event) => setInputValue(event.target.value)}
              autoFocus
            />
          </label>
        )}
        {request.progress && (
          <div className="app-dialog-progress" aria-live="polite">
            <div className="app-dialog-progress-head">
              <span>{request.progress.label}</span>
              <strong>{hasProgressPercent ? `${progressPercent}%` : "准备中"}</strong>
            </div>
            <progress max={100} value={hasProgressPercent ? progressPercent : undefined} />
            {request.progress.detail && <small>{request.progress.detail}</small>}
          </div>
        )}
        {error && <p className="app-dialog-error" role="alert">{error}</p>}
        {hasFooterActions && (
        <div className="app-dialog-actions">
          {request.secondaryLabel && request.onSecondary && (
            <button
              type="button"
              className="app-dialog-secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await request.onSecondary?.();
                  onClose();
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : "操作失败，请稍后重试");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {request.secondaryLabel}
            </button>
          )}
          {!request.hideCancel && (
            <button
              type="button"
              className="app-dialog-secondary"
              disabled={busy}
              onClick={() => {
                dismiss();
              }}
            >
              {request.cancelLabel ?? "取消"}
            </button>
          )}
          <button
            type="button"
            ref={confirmRef}
            disabled={busy}
            className={request.tone === "danger" ? "app-dialog-danger" : "app-dialog-primary"}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await request.onConfirm(inputValue);
                onClose();
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : "操作失败，请稍后重试");
              } finally {
                setBusy(false);
              }
            }}
          >
            {request.confirmLabel ?? "确定"}
          </button>
        </div>
        )}
        {!hasFooterActions && (
          <button
            type="button"
            ref={confirmRef}
            disabled={busy}
            className={request.tone === "danger" ? "app-dialog-danger app-dialog-single" : "app-dialog-primary app-dialog-single"}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await request.onConfirm(inputValue);
                onClose();
              } catch (reason) {
                setError(reason instanceof Error ? reason.message : "操作失败，请稍后重试");
              } finally {
                setBusy(false);
              }
            }}
          >
            {request.confirmLabel ?? "确定"}
          </button>
        )}
        {!request.hideCancel && !request.requireChoice && !busy && (
          <button
            type="button"
            className="app-dialog-close"
            aria-label="关闭"
            onClick={() => {
              dismiss();
            }}
          >
            <X size={18} />
          </button>
        )}
      </section>
    </div>,
    document.body,
  );
}
