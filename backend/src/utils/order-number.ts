/**
 * Allocate a sequential, collision-free lab order number using a PostgreSQL sequence.
 */
export async function nextOrderNumber(tx: any): Promise<string> {
  const year = new Date().getFullYear();
  if (typeof tx.$queryRawUnsafe === 'function') {
    const rows: Array<{ val: bigint | number | string }> = await tx.$queryRawUnsafe(
      `SELECT nextval('lab_order_number_seq') AS val`
    );
    const seq = String(rows[0].val).padStart(6, '0');
    return `ORD-${year}-${seq}`;
  }
  throw new Error('Database sequence lab_order_number_seq is required to generate order numbers.');
}
