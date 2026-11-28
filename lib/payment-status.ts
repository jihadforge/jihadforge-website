export const settledPaymentStatuses = ["paid", "no_payment_required"] as const;

export function isSettledPayment(status: string | null | undefined) {
  return status === "paid" || status === "no_payment_required";
}

type CheckoutPayment = {
  status: string | null;
  mode: string;
  payment_status: string;
  amount_total: number | null;
};

export function isCompletedCheckout(session: CheckoutPayment) {
  return session.status === "complete" && session.mode === "payment" && (
    session.payment_status === "paid" ||
    (session.payment_status === "no_payment_required" && session.amount_total === 0)
  );
}

export function isNoPaymentRequiredCheckout(session: CheckoutPayment & { payment_intent: unknown }) {
  // Stripe can report a completed free Checkout as paid without a PaymentIntent.
  return isCompletedCheckout(session) && session.amount_total === 0 && (
    session.payment_status === "no_payment_required" || session.payment_intent === null
  );
}
