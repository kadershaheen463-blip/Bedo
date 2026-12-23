import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'حدث خطأ غير متوقع في الاتصال بقاعدة البيانات.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let friendlyMsg = 'حدث خطأ أثناء مزامنة البيانات مع السحابة. يرجى إعادة المحاولة.';
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string };
        if (parsed?.error?.toLowerCase().includes('permission')) {
          friendlyMsg =
            'ليس لديك صلاحية تنفيذ هذا الإجراء حالياً. تأكد من تفعيل عضويتك من حساب صاحب العمل.';
        }
      } catch {
        // non-JSON error message
      }

      return (
        <div
          dir="rtl"
          className="min-h-screen workspace-textured-dark text-white flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-zinc-900 border border-rose-500/40 p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-rose-400">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-lg font-bold">تعذر إتمام العملية السحابية</h2>
            </div>
            <p className="text-sm text-zinc-300 leading-relaxed">{friendlyMsg}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-[#17B34B] hover:bg-[#149e42] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              إعادة تحميل البرنامج
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
