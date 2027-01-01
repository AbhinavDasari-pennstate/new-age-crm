import type { Lang } from "./messages";

// The words of the payer's pages (R2-M6): what is due, the checkout page, the page after coming back and the receipt. English and Hindi side by side.

type Pair = readonly [string, string];

const T = {
  title: ["Payments", "भुगतान"],
  toPay: ["To pay", "भरनी है"],
  beingConfirmed: ["Being confirmed", "पुष्टि हो रही है"],
  made: ["Payments made", "किए गए भुगतान"],
  nothing: ["Nothing to pay, and no payments yet.", "अभी कुछ भरना नहीं है, और कोई भुगतान नहीं हुआ है।"],
  cannotShow: ["Payments cannot be shown here. Ask the admissions office.", "भुगतान यहाँ नहीं दिखाए जा सकते। प्रवेश कार्यालय से पूछें।"],
  applicationNo: ["Application {number}", "आवेदन {number}"],
  pay: ["Pay {amount}", "{amount} भरें"],
  confirmingDue: ["A payment is being confirmed. You do not need to pay again.", "भुगतान की पुष्टि हो रही है। दोबारा भरने की ज़रूरत नहीं है।"],
  officeDue: ["The office is checking a payment it recorded. You do not need to pay again.", "कार्यालय अपने दर्ज किए भुगतान की जाँच कर रहा है। दोबारा भरने की ज़रूरत नहीं है।"],
  answerFirst: ["Accept the offer before paying this. To accept it, tell the admissions office.", "इसे भरने से पहले प्रस्ताव स्वीकार करें। स्वीकार करने के लिए प्रवेश कार्यालय को बताएँ।"],
  expired: ["The time to pay this has passed. Ask the admissions office what you can do.", "इसे भरने का समय निकल गया है। प्रवेश कार्यालय से पूछें कि आप क्या कर सकते हैं।"],

  state_paid: ["Paid", "भर दी गई"],
  state_waived: ["Not charged", "नहीं ली गई"],
  state_office: ["Being checked by the office", "कार्यालय जाँच रहा है"],
  state_confirming: ["Being confirmed", "पुष्टि हो रही है"],
  state_refunding: ["Being returned to you. It was paid twice.", "आपको लौटाई जा रही है। यह दो बार भरी गई थी।"],
  state_refunded: ["Returned to you", "आपको लौटा दी गई"],
  method_upi: ["UPI", "यूपीआई"],
  method_card: ["Card", "कार्ड"],
  method_netbanking: ["Net banking", "नेट बैंकिंग"],
  method_wallet: ["Wallet", "वॉलेट"],
  method_emi: ["EMI", "ईएमआई"],
  method_paylater: ["Pay later", "बाद में भुगतान"],
  method_other: ["Other", "अन्य"],
  method_dd: ["Demand draft", "डिमांड ड्राफ़्ट"],
  method_bank_transfer: ["Bank transfer", "बैंक ट्रांसफ़र"],
  method_waiver: ["Not charged", "नहीं ली गई"],
  how: ["How it was paid: {method}", "भुगतान का तरीका: {method}"],
  receiptLink: ["Receipt {number}", "रसीद {number}"],

  err_off: ["Online payment is not open. Ask the admissions office how to pay.", "ऑनलाइन भुगतान चालू नहीं है। भरने का तरीका प्रवेश कार्यालय से पूछें।"],
  err_not_due: ["This fee is not due now.", "यह फ़ीस अभी बाकी नहीं है।"],
  err_consent_needed: ["To pay, we need your agreement first. Open the application, read and agree.", "भरने से पहले हमें आपकी सहमति चाहिए। आवेदन खोलें, पढ़ें और सहमति दें।"],
  err_no_access: ["You cannot pay this fee.", "आप यह फ़ीस नहीं भर सकते।"],
  err_gateway: ["The payment page could not be reached. Nothing was taken. Try again in a few minutes.", "भुगतान पेज तक नहीं पहुँचा जा सका। कोई पैसा नहीं कटा। कुछ मिनट बाद दोबारा कोशिश करें।"],
  err_not_done: ["The payment was not completed. If money left your account, wait a few minutes and look here again before you pay.", "भुगतान पूरा नहीं हुआ। अगर आपके खाते से पैसा कटा है, तो दोबारा भरने से पहले कुछ मिनट रुकें और यहाँ फिर देखें।"],
  err_failed: ["That did not work. Try again in a few minutes.", "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।"],

  checkoutTitle: ["Pay the fee", "फ़ीस भरें"],
  checkoutNote: ["You pay on the bank's and the payment gateway's own page. The college never sees your card number.", "भुगतान बैंक और पेमेंट गेटवे के अपने पेज पर होता है। कॉलेज को आपका कार्ड नंबर कभी नहीं दिखता।"],
  goToPaymentPage: ["Go to the payment page", "भुगतान पेज पर जाएँ"],
  back: ["Back", "वापस"],
  notOpen: ["This payment is not open. Go back to Payments to see what to pay now.", "यह भुगतान खुला नहीं है। अभी क्या भरना है, यह देखने के लिए भुगतान पेज पर लौटें।"],
  backToPayments: ["Back to Payments", "भुगतान पर लौटें"],

  yourPayment: ["Your payment", "आपका भुगतान"],
  confirming: ["We are confirming your payment. This can take a few minutes. You do not need to pay again.", "हम आपके भुगतान की पुष्टि कर रहे हैं। इसमें कुछ मिनट लग सकते हैं। आपको दोबारा भरने की ज़रूरत नहीं है।"],
  lookAgain: ["Look again", "फिर देखें"],
  failed: ["The payment did not go through. Either nothing was taken, or your bank will give it back.", "भुगतान नहीं हो सका। या तो कोई पैसा नहीं कटा, या आपका बैंक उसे लौटा देगा।"],
  payAgain: ["Pay again", "फिर से भरें"],
  returning: ["This amount was paid twice. It is being returned to you.", "यह रकम दो बार भरी गई। इसे आपको लौटाया जा रहा है।"],
  returned: ["This amount was returned to you.", "यह रकम आपको लौटा दी गई है।"],
  officeChecking: ["The office is checking this payment.", "कार्यालय इस भुगतान की जाँच कर रहा है।"],
  waived: ["This fee was not charged.", "यह फ़ीस नहीं ली गई।"],
  already: ["This fee is already paid.", "यह फ़ीस पहले ही भरी जा चुकी है।"],

  receiptTitle: ["Fee receipt", "फ़ीस की रसीद"],
  rCollege: ["College", "कॉलेज"],
  rNumber: ["Receipt number", "रसीद संख्या"],
  rDate: ["Date", "तारीख"],
  rFrom: ["Received from", "किससे मिली"],
  rPaidBy: ["Paid by", "किसने भरी"],
  payer_applicant: ["The applicant", "आवेदक"],
  payer_guardian: ["A parent or guardian", "माता-पिता या अभिभावक"],
  rFor: ["For", "किसके लिए"],
  rApplication: ["Application number", "आवेदन संख्या"],
  rMethod: ["How it was paid", "भुगतान का तरीका"],
  rAmount: ["Amount", "रकम"],
  rGstin: ["GST number", "जीएसटी नंबर"],
  rBeforeTax: ["Before tax", "कर से पहले"],
  rTax: ["GST {percent}%", "जीएसटी {percent}%"],
  rReturned: ["Returned on", "लौटाने की तारीख"],
  print: ["Print or save", "प्रिंट करें या सहेजें"],

  stepPay_application_fee: ["The application is sent. The application fee is due. You can pay it here.", "आवेदन भेज दिया गया है। आवेदन फ़ीस बाकी है। आप इसे यहाँ भर सकते हैं।"],
  stepPay_admission_fee: ["The admission fee is due. You can pay it here.", "प्रवेश फ़ीस बाकी है। आप इसे यहाँ भर सकते हैं।"],
  stepPayLink: ["Pay the fee", "फ़ीस भरें"],
  stepConfirming: ["A payment of this fee is being confirmed. You do not need to pay again.", "इस फ़ीस के भुगतान की पुष्टि हो रही है। दोबारा भरने की ज़रूरत नहीं है।"],
  stepPaid: ["There is nothing to pay for this fee.", "इस फ़ीस में अब कुछ भरना बाकी नहीं है।"],
  stepNext: ["The admissions office will tell you what happens next.", "आगे क्या होगा, यह प्रवेश कार्यालय आपको बताएगा।"],
} satisfies Record<string, Pair>;

export type PayKey = keyof typeof T;
export function pay(lang: Lang, key: PayKey, vars: Record<string, string> = {}): string {
  const text: string = T[key][lang === "hi" ? 1 : 0];
  return Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
}

/** Money on a page: whole rupees with Indian grouping and the sign, paise only when there are any. */
export function money(paise: number, lang: Lang): string {
  const digits = paise % 100 ? 2 : 0;
  return `₹${(paise / 100).toLocaleString(lang === "hi" ? "hi-IN" : "en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** The sentence for the code a payment form came back with. A code with no words of its own says that it did not work. */
export function errorText(lang: Lang, code: string): string {
  const same: Record<string, PayKey> = { answer_first: "answerFirst", expired: "expired", waiting: "confirmingDue", forbidden: "err_no_access" };
  return pay(lang, Object.hasOwn(same, code) ? same[code]! : Object.hasOwn(T, `err_${code}`) ? (`err_${code}` as PayKey) : "err_failed");
}
