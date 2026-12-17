'use client';

import { useEffect, useState } from 'react';
import { Check } from '@bloxwap/icons/react/check';
import { Copy } from '@bloxwap/icons/react/copy';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
      previousFocus?.focus({ preventScroll: true });
    }
  }
}

/** HIG ghost icon button that copies `text`, with a check confirmation and screen-reader status. */
export function CopyIconButton({
  text,
  label = 'Copy',
  ariaLabel,
}: {
  text: string | (() => string);
  label?: string;
  ariaLabel?: string;
}) {
  const [state, setState] = useState<'idle' | 'ok' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = window.setTimeout(() => setState('idle'), state === 'ok' ? 2000 : 5000);
    return () => window.clearTimeout(timer);
  }, [state]);
  const name = ariaLabel ?? label;
  return <>
    <button
      type="button"
      className="hig-button hig-icon-button copy-btn"
      data-intent="ghost"
      data-shape="icon"
      data-state={state}
      aria-label={name}
      title={state === 'ok' ? 'Copied!' : state === 'failed' ? 'Copy failed. Select the code and copy it manually.' : name}
      onClick={async () => setState((await copyText(typeof text === 'function' ? text() : text)) ? 'ok' : 'failed')}
    >
      {state === 'ok' ? <Check size={16} /> : <Copy size={16} />}
    </button>
    <span role="status" className="hig-sr-only">
      {state === 'ok' ? 'Copied to clipboard.' : state === 'failed' ? 'Could not copy. Select the code to copy it manually.' : ''}
    </span>
  </>;
}
