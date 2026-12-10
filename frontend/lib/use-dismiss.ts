'use client';

// Closes a popover, menu or listbox when the user clicks outside it or
// presses Escape. Shared so every floating surface dismisses the same way.

import { RefObject, useEffect } from 'react';

export function useDismiss(
  ref: RefObject<HTMLElement>,
  open: boolean,
  onDismiss: () => void
): void {
  useEffect(() => {
    if (!open) return;

    const handlePointer = (event: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onDismiss();
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss();
    };

    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [ref, open, onDismiss]);
}
