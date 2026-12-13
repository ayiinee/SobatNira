import { describe, expect, it } from 'vitest';
import { dialogSteps } from './dialog-steps';

describe('dialogSteps', () => {
  it('has a fields step when there are fields', () => {
    expect(dialogSteps({ fields: 2, reasonRequired: true })).toEqual(['fields', 'review']);
  });
  it('only reviews when there are no fields', () => {
    expect(dialogSteps({ fields: 0, reasonRequired: false })).toEqual(['review']);
  });
});
