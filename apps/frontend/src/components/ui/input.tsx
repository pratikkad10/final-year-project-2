import * as React from 'react';
import * as LabelPrimitive from '@radix-ui/react-label';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        'flex h-9 w-full rounded-lg border border-input bg-card px-3 py-1 text-[13px] text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors placeholder:text-muted-foreground/80 hover:border-muted-foreground/40 focus-visible:border-primary disabled:cursor-not-allowed disabled:bg-muted/40 disabled:opacity-60',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'flex min-h-[88px] w-full rounded-lg border border-input bg-card px-3 py-2 text-[13px] leading-relaxed text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.03)] transition-colors placeholder:text-muted-foreground/80 hover:border-muted-foreground/40 focus-visible:border-primary disabled:cursor-not-allowed disabled:bg-muted/40 disabled:opacity-60',
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = 'Textarea';

export const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>
>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root ref={ref} className={cn('text-[12.5px] font-medium text-foreground', className)} {...props} />
));
Label.displayName = 'Label';

export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p className="text-[11.5px] text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-[11.5px] leading-snug text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

interface SearchFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  shortcutHint?: string;
  containerClassName?: string;
}

/** Standardized search field with leading icon, clear action, and optional shortcut hint. */
export const SearchField = React.forwardRef<HTMLInputElement, SearchFieldProps>(
  ({ value, onChange, onClear, shortcutHint, containerClassName, className, ...props }, ref) => {
    const handleClear = () => {
      onChange('');
      onClear?.();
    };
    return (
      <div className={cn('relative flex items-center', containerClassName)}>
        <Search className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" aria-hidden />
        <Input
          ref={ref}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={cn('pl-9', value || shortcutHint ? 'pr-9' : 'pr-3', className)}
          {...props}
        />
        {value ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear search"
            className="absolute right-2 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        ) : shortcutHint ? (
          <kbd className="pointer-events-none absolute right-2.5 hidden rounded border border-border bg-muted/70 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline-block">
            {shortcutHint}
          </kbd>
        ) : null}
      </div>
    );
  },
);
SearchField.displayName = 'SearchField';
