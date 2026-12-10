import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, RefreshCw, Home, Phone } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error caught by Sri Sathya Sai Mess ErrorBoundary:', error, errorInfo);
    this.setState({ errorInfo });
  }

  private handleGoBack = () => {
    // Reset state and return to website root
    this.setState({ hasError: false, error: null, errorInfo: null });
    if (window.history.length > 1) {
      window.history.back();
    } else {
      window.location.href = '/';
    }
  };

  private handleReload = () => {
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-stone-950 text-stone-100 flex items-center justify-center p-4 font-sans selection:bg-amber-500 selection:text-stone-950">
          <div className="w-full max-w-lg bg-stone-900 border border-amber-500/40 rounded-2xl shadow-2xl p-6 sm:p-8 text-center space-y-6 relative overflow-hidden">
            {/* Top Amber Accent Bar */}
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-amber-600 via-amber-400 to-amber-600" />

            {/* Warning Crest */}
            <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shadow-inner">
              <AlertTriangle className="w-8 h-8 animate-bounce" />
            </div>

            {/* Brand Title & Headings */}
            <div className="space-y-1.5">
              <span className="text-[10px] sm:text-xs uppercase font-bold text-amber-400 tracking-widest block">
                Sri Sathya Sai Mess
              </span>
              <h1 className="text-xl sm:text-2xl font-serif font-bold text-white tracking-tight">
                An Issue Occurred in Website
              </h1>
              <p className="text-xs sm:text-sm text-stone-300 leading-relaxed max-w-md mx-auto">
                We encountered an unexpected problem while loading this page. Don&apos;t worry—your cart, active orders, and login credentials are preserved safely.
              </p>
            </div>

            {/* Error Message Details (collapsible / compact) */}
            {this.state.error && (
              <div className="p-3.5 bg-stone-950/90 border border-red-500/30 rounded-xl text-left text-xs font-mono text-red-300/90 break-words max-h-32 overflow-y-auto">
                <span className="text-[11px] font-bold text-red-400 block mb-1">Issue Details:</span>
                {this.state.error.message || 'Unknown runtime error'}
              </div>
            )}

            {/* Action Buttons: Prominent Back Button & Reload */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={this.handleGoBack}
                className="w-full sm:w-auto min-h-[46px] px-6 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-stone-950 font-bold rounded-xl shadow-lg shadow-amber-950/50 flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 text-xs sm:text-sm"
              >
                <ArrowLeft className="w-4 h-4 text-stone-950" />
                <span>Go Back to Website</span>
              </button>

              <button
                type="button"
                onClick={this.handleReload}
                className="w-full sm:w-auto min-h-[46px] px-5 py-3 bg-stone-800 hover:bg-stone-700 text-stone-200 border border-stone-700 font-semibold rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 text-xs sm:text-sm"
              >
                <RefreshCw className="w-4 h-4 text-stone-300" />
                <span>Reload Page</span>
              </button>
            </div>

            {/* Direct Mess Helpline & Back Link */}
            <div className="pt-4 border-t border-stone-800/80 flex flex-col sm:flex-row items-center justify-between gap-2.5 text-xs text-stone-400">
              <a
                href="/"
                className="inline-flex items-center gap-1.5 text-amber-400 hover:text-amber-300 underline font-medium"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Return to Home Menu</span>
              </a>

              <a
                href="https://api.whatsapp.com/send?phone=919848022338&text=Hello%20Sri%20Sathya%20Sai%20Mess,%20I%20faced%20an%20issue%20on%20the%20website"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-medium"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>WhatsApp Mess Support</span>
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
