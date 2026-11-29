import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Alert({ className, variant, ...props }: ComponentProps<'div'> & { variant?: 'destructive' }) {
  return <div role={variant === 'destructive' ? 'alert' : 'status'}
    className={cn('copy-body', variant === 'destructive' ? 'tone-error' : 'tone-supporting', className)} {...props} />;
}

export function AlertDescription(props: ComponentProps<'div'>) {
  return <div {...props} />;
}
