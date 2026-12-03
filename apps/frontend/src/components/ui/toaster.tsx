import { useEffect, type CSSProperties } from 'react';
import { Toaster } from 'sonner';
import { CircleAlert, CircleCheck, Info, Loader2, TriangleAlert } from 'lucide-react';
import { useTheme } from '@/contexts/theme';
import { notify } from '@/lib/notify';

/**
 * The single toast surface for the app: theme-aware, top-right, and paired with
 * the global handlers so no failure is ever swallowed or shown raw.
 */
export function AppToaster() {
  const { theme } = useTheme();

  useEffect(() => {
    // Async failures nobody awaited (failed prefetch, dropped stream, plugin error).
    const onRejection = (event: PromiseRejectionEvent) => {
      notify.error(event.reason);
    };
    // Uncaught runtime errors; resource load failures carry no error object.
    const onWindowError = (event: ErrorEvent) => {
      if (!event.error) return;
      notify.error(event.error);
    };
    const onOffline = () => {
      notify.warning("You're offline", {
        id: 'connection',
        description: 'Changes are paused until your connection returns.',
        duration: 8000,
      });
    };
    const onOnline = () => {
      notify.success('Back online', { id: 'connection', duration: 2500 });
    };

    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('error', onWindowError);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  return (
    <Toaster
      theme={theme}
      position="top-right"
      offset={16}
      mobileOffset={12}
      gap={10}
      visibleToasts={3}
      duration={4000}
      closeButton
      pauseWhenPageIsHidden
      style={{ '--width': '372px' } as CSSProperties}
      icons={{
        success: <CircleCheck className="size-4" strokeWidth={2.25} />,
        error: <CircleAlert className="size-4" strokeWidth={2.25} />,
        warning: <TriangleAlert className="size-4" strokeWidth={2.25} />,
        info: <Info className="size-4" strokeWidth={2.25} />,
        loading: <Loader2 className="size-4 animate-spin" />,
        close: null,
      }}
    />
  );
}
