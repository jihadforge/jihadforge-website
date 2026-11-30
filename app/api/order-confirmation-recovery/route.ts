import { createClient } from "@supabase/supabase-js";
import { recoverShippingConfirmations } from "@/lib/shipping-confirmation";
import { recoverOrderConfirmations } from "@/lib/order-confirmation";
import { recoverMerchantNotices } from "@/lib/merchant-order-notice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "Recovery is not configured." }, { status: 503 });
  }
  if (request.headers.get("authorization") !== "Bearer " + secret) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const [order, shipping, merchant] = await Promise.all([
      recoverOrderConfirmations(supabase),
      recoverShippingConfirmations(supabase),
      recoverMerchantNotices(supabase),
    ]);
    return Response.json({ order, shipping, merchant }, { status: order.failures || shipping.failures ? 500 : 200 });
  } catch (error) {
    console.error("Order confirmation recovery failed:", error);
    return Response.json({ error: "Confirmation recovery failed." }, { status: 500 });
  }
}
