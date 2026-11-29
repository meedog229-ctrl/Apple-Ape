import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  variant = 'secondary', size = 'md', icon, children, className = '', ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: ReactNode }) {
  const v: Record<Variant, string> = {
    primary: 'bg-accent text-white hover:brightness-110 shadow-glow',
    secondary: 'bg-panel3 text-ink border border-line hover:border-[#323a4d] hover:bg-[#212736]',
    ghost: 'text-mute hover:text-ink hover:bg-panel3',
    danger: 'bg-bad/15 text-bad border border-bad/30 hover:bg-bad/25',
  };
  const s = { sm: 'h-7 px-2 text-xs gap-1.5', md: 'h-8 px-3 gap-2', lg: 'h-10 px-4 text-sm gap-2' }[size];
  return (
    <button
      {...rest}
      className={`inline-flex items-center justify-center rounded-lg font-medium transition active:scale-[.98] disabled:opacity-40 disabled:pointer-events-none ${v[variant]} ${s} ${className}`}
    >
      {icon}
      {children}
    </button>
  );
}

export function IconButton({ title, children, className = '', active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      title={title}
      aria-label={title}
      {...rest}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition disabled:opacity-30 disabled:pointer-events-none ${active ? 'bg-accent/20 text-accent' : 'text-mute hover:bg-panel3 hover:text-ink'} ${className}`}
    >
      {children}
    </button>
  );
}

export function Card({ title, actions, children, className = '', padded = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={`card animate-in ${className}`}>
      {(title || actions) && (
        <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
          <div className="flex items-center gap-1.5">{actions}</div>
        </header>
      )}
      <div className={padded ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

export function Field({ label, hint, children, className = '' }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-dim">{hint}</span>}
    </label>
  );
}

export function NumberInput({ value, onChange, min, max, step = 1, suffix, className = '' }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string; className?: string;
}) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(String(value)); }, [value]);
  const commit = (t: string) => {
    let n = Number(t);
    if (!Number.isFinite(n)) { setText(String(value)); return; }
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    setText(String(n));
    if (n !== value) onChange(n);
  };
  return (
    <div className={`relative ${className}`}>
      <input
        className={`input font-mono ${suffix ? 'pr-9' : ''}`}
        value={text}
        inputMode="decimal"
        onFocus={() => { focused.current = true; }}
        onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) onChange(n); }}
        onBlur={(e) => { focused.current = false; commit(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const d = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            commit(String(Math.round((Number(text) + d) * 1000) / 1000));
          }
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      {suffix && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-dim">{suffix}</span>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; description?: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="group flex w-full items-center justify-between gap-4 text-left">
      {(label || description) && (
        <span className="flex flex-col">
          <span className="text-[13px] text-ink">{label}</span>
          {description && <span className="text-[11.5px] text-mute">{description}</span>}
        </span>
      )}
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${checked ? 'bg-accent' : 'bg-panel3 border border-line'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

export function Select<T extends string>({ value, onChange, options, className = '' }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; className?: string;
}) {
  return (
    <select className={`input appearance-none bg-[length:12px] bg-[right_10px_center] bg-no-repeat pr-7 ${className}`}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238a92a6' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}
      value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => <option key={o.value} value={o.value} className="bg-panel2">{o.label}</option>)}
    </select>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[] }) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-panel2 p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={`h-7 rounded-md px-3 text-xs font-medium transition ${o.value === value ? 'bg-panel3 text-ink shadow' : 'text-mute hover:text-ink'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'accent' | 'ok' | 'warn' | 'bad' }) {
  const t = {
    default: 'bg-panel3 text-mute border-line', accent: 'bg-accent/15 text-accent border-accent/30',
    ok: 'bg-ok/10 text-ok border-ok/25', warn: 'bg-warn/10 text-warn border-warn/25', bad: 'bg-bad/10 text-bad border-bad/25',
  }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${t}`}>{children}</span>;
}

export function Modal({ open, title, onClose, children, footer, width = 'max-w-lg' }: {
  open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in" onMouseDown={onClose}>
      <div className={`card w-full ${width} shadow-2xl`} onMouseDown={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h3 className="text-sm font-semibold">{title}</h3>
          <IconButton title="Close" onClick={onClose}><X size={15} /></IconButton>
        </header>
        <div className="max-h-[70vh] overflow-auto p-5">{children}</div>
        {footer && <footer className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-panel3 text-mute">{icon}</div>
      <div className="text-sm font-medium">{title}</div>
      {children && <div className="max-w-sm text-[12.5px] text-mute">{children}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-[12.5px] text-mute">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">{actions}</div>
    </div>
  );
}

export function useConfirm() {
  const [state, setState] = useState<{ text: string; resolve: (v: boolean) => void; danger?: boolean; confirmLabel?: string } | null>(null);
  const confirm = (text: string, opts: { danger?: boolean; confirmLabel?: string } = {}) =>
    new Promise<boolean>((resolve) => setState({ text, resolve, ...opts }));
  const node = (
    <Modal open={!!state} title="Please confirm" onClose={() => { state?.resolve(false); setState(null); }}
      footer={<>
        <Button variant="ghost" onClick={() => { state?.resolve(false); setState(null); }}>Cancel</Button>
        <Button variant={state?.danger ? 'danger' : 'primary'} onClick={() => { state?.resolve(true); setState(null); }}>{state?.confirmLabel ?? 'Confirm'}</Button>
      </>}>
      <p className="text-[13px] text-mute">{state?.text}</p>
    </Modal>
  );
  return { confirm, node };
}
