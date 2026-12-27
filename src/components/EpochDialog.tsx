import { useLayoutEffect, useRef, type ReactNode } from "react";

interface Props {
  label: string;
  className: string;
  onCancel: () => void;
  children: ReactNode;
  busy?: boolean;
}

export function EpochDialog({ label, className, onCancel, children, busy }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog ref={dialog} className={className} aria-label={label} aria-busy={busy}
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    {children}
  </dialog>;
}
