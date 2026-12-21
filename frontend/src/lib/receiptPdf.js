/**
 * receiptPdf.js — a payment receipt for one confirmed payment, built on the
 * same layout as every other Posmoz PDF (pdfKit.js).
 *
 * It is a receipt, not a tax invoice: Posmoz has no commercial registration
 * yet, so the document says what was paid, for what and when, and nothing a
 * tax invoice would have to carry.
 */
import { createReport, fileName, fmtDateLong, C } from "./pdfKit.js";

const PLAN_NAME = { basic: "Basic", professional: "Pro", elite: "Elite" };

export function planName(tier) {
  return PLAN_NAME[tier] || (tier ? String(tier) : "-");
}

/** Builds and downloads the receipt. Returns the file name. */
export async function downloadReceipt(payment, { isAr = false, email = "", name = "" } = {}) {
  const ar = !!isAr;
  const R = await createReport({ lang: ar ? "ar" : "en", title: ar ? "إيصال دفع" : "Payment receipt", short: ar ? "إيصال" : "Receipt" });
  const ref = payment?.ref_code || payment?.id || "-";
  const yearly = payment?.billing_cycle === "yearly";
  const amount = Number(payment?.amount);
  const money = Number.isFinite(amount) ? `${amount.toLocaleString("en-US")} ${ar ? "جنيه" : "EGP"}` : "-";

  R.heading(ar ? "دفعة اشتراك في Posmoz" : "Posmoz subscription payment", { id: ref });
  R.kv([
    [ar ? "الاسم" : "Name", name || "-"],
    [ar ? "البريد الإلكتروني" : "Email", email || "-"],
    [ar ? "تاريخ الدفع" : "Paid on", fmtDateLong(payment?.confirmed_at || payment?.paid_at || payment?.created_at, ar)],
    [ar ? "رقم المرجع" : "Reference", ref],
  ]);
  R.table(
    [
      { label: ar ? "البند" : "Item", w: 3 },
      { label: ar ? "المدة" : "Period", w: 1.4 },
      { label: ar ? "المبلغ" : "Amount", w: 1.4, align: "end" },
    ],
    [
      [
        ar ? `باقة ${planName(payment?.tier)}` : `${planName(payment?.tier)} plan`,
        yearly ? (ar ? "سنة" : "1 year") : (ar ? "شهر" : "1 month"),
        { text: money, bold: true, color: C.ink },
      ],
    ],
  );
  R.kv([
    [ar ? "طريقة الدفع" : "Payment method", payment?.payment_method_name || "-"],
    [ar ? "الحالة" : "Status", ar ? "مدفوع" : "Paid"],
  ]);
  return R.finish(fileName(ar ? "Receipt" : "Receipt", ref), {
    footerNote: ar ? "Posmoz · إيصال دفع" : "Posmoz · Payment receipt",
  });
}
