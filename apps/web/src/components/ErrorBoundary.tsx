import { Component, type ErrorInfo, type ReactNode } from "react";
import { logger } from "../logger";
import { t } from "../i18n";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Catches render-time errors anywhere below it and shows a recoverable
 * fallback instead of a blank screen. The error is logged (it would otherwise
 * be invisible in production), and the user can reload or go back to the
 * project list.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error(`UI crashed: ${error.message}`, error);
    logger.debug("Component stack", new Error(info.componentStack ?? "no component stack"));
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="pane-empty app-crash">
          <p>{t("Something went wrong.")}</p>
          <p className="muted">
            {t("Reload the page to keep working — your documents are saved on the server.")}
          </p>
          <div className="toolbar-group">
            <button className="btn btn-primary" onClick={() => window.location.reload()}>
              {t("Reload")}
            </button>
            <button className="btn" onClick={this.reset}>
              {t("Try again")}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
