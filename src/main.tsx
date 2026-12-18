import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./apple-theme.css";
import "./notes-assistant.css";

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("事件管家界面渲染异常", error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="auth-shell">
        <section className="auth-card glass" role="alert">
          <div className="auth-heading">
            <p className="eyebrow">界面恢复</p>
            <h1>当前界面加载失败</h1>
            <span>已保留本地数据，请重试进入。</span>
          </div>
          <button
            className="primary-button auth-submit"
            onClick={() => this.setState({ error: null })}
          >
            重新进入
          </button>
          <button
            className="secondary-button"
            onClick={() => window.location.reload()}
          >
            重新加载应用
          </button>
        </section>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);
