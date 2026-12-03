import { cn } from '@/lib/utils';

export function BrandMark({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <div className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <span className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-400/40 bg-gradient-to-br from-emerald-500/25 to-sky-500/20 shadow-soft">
        <svg viewBox="0 0 40 40" className="h-5 w-5" aria-hidden="true">
          <circle cx="20" cy="20" r="12" fill="none" className="stroke-emerald-600 dark:stroke-emerald-400" strokeWidth="2" strokeOpacity="0.55" />
          <path d="M22 8L13 21h6l-1.5 11L27 19h-6l1-11z" className="fill-emerald-600 dark:fill-emerald-400" />
        </svg>
        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-ink-surface bg-emerald-500" />
      </span>
      {!compact && (
        <div className="flex flex-col leading-none">
          <div className="flex items-center gap-1.5">
            <span className="font-heading text-base font-extrabold tracking-[0.06em] text-ink-text">
              SOLARIQ
            </span>
            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-emerald-700 dark:text-emerald-300">
              AI
            </span>
          </div>
          <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.2em] text-ink-faint">
            by Virya Tech
          </span>
        </div>
      )}
    </div>
  );
}
