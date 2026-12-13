import React, { Component, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
  detail: string | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  declare props: Readonly<Props>;
  state: State = { hasError: false, message: "", detail: null };

  static getDerivedStateFromError(error: Error): State {
    let message = error?.message || "Something went wrong.";
    let detail: string | null = null;
    try {
      const parsed = JSON.parse(message);
      if (parsed && typeof parsed === "object" && "operationType" in parsed && "path" in parsed) {
        message = `Firestore ${parsed.operationType} failed on "${parsed.path || "unknown"}".`;
        detail = parsed.error || null;
      }
    } catch {
      // Plain error string
    }
    return { hasError: true, message, detail };
  }

  componentDidCatch(error: Error) {
    console.error("Admin ErrorBoundary caught:", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F5F5F5] flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white rounded-3xl border border-black/5 shadow-xl p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle size={24} />
            </div>
            <h2 className="text-lg font-bold text-zinc-900">Unable to load workspace</h2>
            <p className="text-sm text-zinc-600">{this.state.message}</p>
            {this.state.detail && (
              <p className="text-xs text-rose-700 bg-rose-50 rounded-2xl p-3 text-left font-mono break-words">
                {this.state.detail}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 text-white text-sm font-bold hover:bg-red-700"
            >
              <RefreshCw size={15} />
              Reload Portal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
