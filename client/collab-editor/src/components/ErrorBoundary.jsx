import { Component } from "react";
import Button from "./ui/Button";
import { ErrorState } from "./ui/States";

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    console.error("[ErrorBoundary] Caught error:", error);
    console.error("[ErrorBoundary] Component stack:", errorInfo.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback({
          error: this.state.error,
          reset: this.handleReset,
        });
      }

      return (
        <div className={`cv-boundary${this.props.fullPage ? " cv-boundary-full" : ""}`}>
          <ErrorState
            actions={
              <>
                <Button onClick={this.handleReset}>Try again</Button>
                <Button variant="secondary" onClick={() => (window.location.href = "/dashboard")}>
                  Go to dashboard
                </Button>
              </>
            }
          >
            An unexpected error occurred in this part of the app. Edits the server had already
            received are saved. Try again, or reload the page.
          </ErrorState>
          {import.meta.env.DEV && this.state.error && (
            <details>
              <summary>Error details (dev only)</summary>
              <pre>
                {this.state.error.toString()}
                {"\n\n"}
                {this.state.errorInfo?.componentStack}
              </pre>
            </details>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
