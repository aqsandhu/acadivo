"use client";

import * as React from "react";
import { useDeferredImport } from "@/lib/lazy";

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}

const loadModal = () => import("./dialog-impl").then((m) => m.RadixModal);

/**
 * Accessible modal; on phones it slides up as a bottom sheet.
 * The Radix dialog (focus trap, scroll lock, ~15 kB) is not in the page's first-load bundle:
 * it loads when the browser is idle, or at once when a modal opens before that.
 */
export function Modal(props: ModalProps) {
  const [Impl, load] = useDeferredImport(loadModal);
  React.useEffect(() => {
    if (props.open) load();
  }, [props.open, load]);
  if (Impl) return <Impl {...props} />;
  if (!props.open) return null;
  // Opened before the dialog code arrived (slow connection): a light veil until it does.
  return <div className="fixed inset-0 z-50 animate-pulse bg-black/40" aria-busy="true" />;
}
