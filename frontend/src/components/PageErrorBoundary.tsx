import React from 'react';

interface PageErrorBoundaryProps {
  children: React.ReactNode;
}

interface PageErrorBoundaryState {
  hasError: boolean;
}

export default class PageErrorBoundary extends React.Component<
  PageErrorBoundaryProps,
  PageErrorBoundaryState
> {
  state: PageErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): PageErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error('IntelliCross page failed to render:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="p-4 rounded-xl border border-red-300 dark:border-red-800 text-red-800 dark:text-red-200">
          <p className="font-semibold">This page could not be displayed.</p>
          <button type="button" className="underline mt-2" onClick={() => window.location.reload()}>
            Reload IntelliCross
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}