import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNDO_MS, withUndo } from './toast';

describe('Undo instead of are-you-sure (S17)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shows the change at once and sends it only after the Undo time', async () => {
    const order: string[] = [];
    withUndo({ message: 'Done', apply: () => order.push('apply'), commit: async () => { order.push('commit'); }, revert: () => order.push('revert') });
    expect(order).toEqual(['apply']);
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
    expect(order).toEqual(['apply', 'commit']);
  });

  it('puts the change back when the server refuses', async () => {
    const order: string[] = [];
    withUndo({ message: 'Done', apply: () => order.push('apply'), commit: async () => { throw new Error('no'); }, revert: () => order.push('revert') });
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10);
    expect(order).toEqual(['apply', 'revert']);
  });
});
