import type { Queryable } from './kloter-links';

const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Open enrollment for a showcase factory: with OPEN_OPERATOR_FACTORY_ID set, an unknown number becomes
 * an active operator of that factory on its first message. A number already on record keeps its state,
 * so an operator the admin deactivated stays blocked. Leave the variable empty in production.
 */
export async function enrollOpenOperator(db: Queryable, phone: string, env = process.env) {
  const factory = env.OPEN_OPERATOR_FACTORY_ID?.trim();
  if (!factory || !E164.test(phone)) return false;
  const { rowCount } = await db.query(`INSERT INTO operator_contacts (factory_id, display_name, phone_e164)
    SELECT f.id, 'Operator ' || right($2, 4), $2 FROM sobatnira.factories f
    WHERE f.id::text=$1 AND f.is_active ON CONFLICT (phone_e164) DO NOTHING`, [factory, phone]);
  return (rowCount ?? 0) > 0;
}
