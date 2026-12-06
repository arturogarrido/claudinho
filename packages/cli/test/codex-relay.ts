import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { vi } from 'vitest';
import { createFooter } from '../src/codex/footer';

/**
 * The Codex footer fed `stdout` through its spawn seam, as if `claudinho ambient --json` had printed it:
 * the arguments the footer ran the CLI with, and the line it then serves.
 */
export function relayThroughFooter(stdout: string): { args: string[]; line: string } {
  const wasFake = vi.isFakeTimers();
  if (!wasFake) vi.useFakeTimers();
  try {
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn(() => true) });
    let args: string[] = [];
    const footer = createFooter({ spawn: (_command, a) => { args = a; return proc; } });
    footer.read();
    vi.advanceTimersByTime(0);
    proc.stdout.write(stdout);
    proc.emit('close', 0);
    const line = footer.read();
    footer.close();
    return { args, line };
  } finally {
    if (!wasFake) vi.useRealTimers();
  }
}
