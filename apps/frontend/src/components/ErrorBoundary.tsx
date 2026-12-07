import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Last line of defence for render failures. The underlying exception is logged
 * for diagnosis but never displayed: people see a recoverable state with copy
 * they can act on.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unexpected UI error', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-border/80 bg-card p-7 text-center shadow-[0_12px_32px_-16px_rgba(15,23,42,0.12)] dark:shadow-none">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-red-500/10 text-red-600 dark:text-red-400">
            <AlertTriangle className="size-5" />
          </div>
          <h1 className="mt-4 text-[16px] font-semibold text-foreground">This screen didn&apos;t load</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            We hit an unexpected problem while drawing this page. Your saved research is safe and nothing was lost.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <Button variant="outline" size="pill" onClick={() => this.setState({ hasError: false })}>
              Try again
            </Button>
            <Button size="pill" onClick={() => window.location.reload()}>Reload page</Button>
          </div>
        </div>
      </div>
    );
  }
}
