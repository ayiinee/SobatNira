export type DialogStep = 'fields' | 'review';

// The success screen is not listed: it always comes last.
export function dialogSteps({ fields }: { fields: number; reasonRequired: boolean }): DialogStep[] {
  return fields > 0 ? ['fields', 'review'] : ['review'];
}
