export type VerifiedTransaction = {
  status: string
  reference: string
  amount: number
  currency: string
}

export async function verifyPaystackTransaction(reference: string, secretKey: string): Promise<VerifiedTransaction> {
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  })
  if (!response.ok) throw new Error('Paystack transaction verification failed')

  const result = await response.json() as {
    status?: boolean
    data?: VerifiedTransaction
  }
  if (!result.status || !result.data) throw new Error('Paystack transaction verification failed')
  return result.data
}

export function isExpectedPayment(
  transaction: VerifiedTransaction,
  reference: string,
  amountKobo: number,
): boolean {
  return transaction.status === 'success'
    && transaction.reference === reference
    && transaction.amount === amountKobo
    && transaction.currency === 'NGN'
}
