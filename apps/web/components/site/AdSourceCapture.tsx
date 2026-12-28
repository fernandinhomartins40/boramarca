'use client';

import { useEffect } from 'react';
import { saveAdSource } from '@/lib/ad-source';

/** Remembers which ad brought the visitor, whatever the page they landed on. */
export function AdSourceCapture() {
  useEffect(() => saveAdSource(window.location.search), []);
  return null;
}
