import { DIGILOCKER_TYPES, type DocumentType } from "@newage/core/documents-client";
import type { StatusTone } from "../components/ui/status-text";
import type { Asked, FetchOutcome, ReasonCode, RowStatus } from "./documents";
import type { Lang } from "./messages";

// Every word of the Documents page, in both languages. Used by the page on the server and by the upload control in the
// browser, so it imports nothing that runs only on one of them.

/** What happened, and what to do about it. Only the first is said where nothing can be sent. */
type Two = { why: string; then: string };

export type DocumentsCopy = {
  title: string; link: string; back: string; lede: string; aadhaar: string; none: string; loadFailed: string; noList: string; closed: string; consentNeeded: string; agree: string; off: string; openFailed: string;
  application: (n: string | null) => string;
  childApplication: (child: string, n: string | null) => string;
  group: { if_applies: string; nri_foreign: string };
  names: Record<DocumentType, string>;
  status: {
    none: string; checking: string; late: string; unfinished: Two; infected: Two; error: Two; received: string; verified: string; earlier: string;
    rejected: (reason: string | null) => string;
    /** The same, where nothing can be sent. */
    sentBack: (reason: string | null) => string;
    digilocker: (issuer: string | null) => string;
  };
  refused: { aadhaar: Two; locked: Two; unreadable: Two; incomplete: Two };
  send: {
    choose: string; again: string; open: string; retry: string; signIn: string; preparing: string; sending: string;
    sent: (percent: number) => string; paused: (percent: number) => string; retrying: (percent: number) => string;
  };
  /** Fetching from DigiLocker: the button, and what is said on the way back. */
  fetch: { button: string; sendInstead: string; said: Record<FetchOutcome, string> };
  /** What the college asked for: the line at the top, the reason's own sentence and the officer's words after it. */
  asked: { count: (n: number) => string; link: (n: number) => string; linkFor: (child: string, n: number) => string; one: string; wrote: string; /** `other` has no sentence: the officer's words are the reason. */ reason: Record<Exclude<ReasonCode, "other">, string> };
  /** Taking a file back, and how it ended. */
  remove: { button: string; question: string; yes: string; done: string; too_late: string; closed: string; denied: string; failed: string };
  problem: { tooBig: string; cannotRead: string; failed: string; signed_out: string; closed: string; consent_needed: string; verified: string; too_many: string; denied: string; off: string };
};

const COPY: Record<Lang, DocumentsCopy> = {
  en: {
    title: "Your documents",
    link: "Documents",
    back: "Back to your account",
    lede: "Send a PDF or a clear photo of each document, up to 10 MB.",
    aadhaar: "Do not send your Aadhaar. The college does not ask for it here, and a file with an Aadhaar number in it is turned away.",
    none: "You have no application yet. Your documents will show here once you have one.",
    loadFailed: "Your documents could not be loaded. Try again in a few minutes.",
    noList: "The college has not listed the documents it needs yet.",
    closed: "Documents can no longer be changed for this application. Ask the admissions office.",
    consentNeeded: "We need your agreement before you can send documents for this application.",
    agree: "Read and agree",
    off: "Documents cannot be sent here yet. Ask the admissions office.",
    openFailed: "That file could not be opened. Try again.",
    application: (n) => (n ? `Application ${n}` : "Your application"),
    childApplication: (child, n) => (n ? `${child}: application ${n}` : `${child}: application`),
    group: { if_applies: "Only if it applies to you", nri_foreign: "Only for NRI and foreign applicants" },
    names: {
      class_10: "Class 10 marksheet", class_12: "Class 12 marksheet", cuet_scorecard: "CUET score card", category_certificate: "Category certificate",
      income_certificate: "Income certificate", pwd_certificate: "Disability certificate", transfer_certificate: "Transfer certificate",
      migration: "Migration certificate", photo: "Passport size photograph", signature: "Signature", passport: "Passport", oci_card: "OCI card",
    },
    status: {
      none: "Not sent yet.",
      checking: "Checking the file. This usually takes a minute.",
      late: "Checking the file is taking longer than usual. You can close this page and come back.",
      unfinished: { why: "Not finished.", then: "Choose the same file again and we carry on where it stopped." },
      infected: { why: "We found a virus in this file, so we did not keep it.", then: "Send a clean copy, from another device if you can." },
      error: { why: "We could not check this file.", then: "Send it again, or send a photo of it." },
      received: "Received. The college will look at it.",
      verified: "Checked by the college.",
      earlier: "The college has the earlier file.",
      rejected: (reason) => (reason ? `Please send this again: ${reason}` : "Please send this again."),
      sentBack: (reason) => (reason ? `The college sent this back: ${reason}` : "The college sent this back."),
      digilocker: (issuer) => (issuer ? `Issuer verified: ${issuer} (from DigiLocker).` : "Issuer verified (from DigiLocker)."),
    },
    refused: {
      aadhaar: { why: "We found a number that looks like an Aadhaar number, so we did not keep the file.", then: "Cover or remove the number and send it again. If there is no Aadhaar number in it, send a photo of the page instead." },
      locked: { why: "This PDF has a password, so we did not keep it.", then: "Save it without a password and send it again, or send a photo." },
      unreadable: { why: "This file could not be read as a PDF or a photo.", then: "Send a different PDF, or a clear photo." },
      incomplete: { why: "The file did not arrive whole.", then: "Send it again." },
    },
    send: {
      choose: "Choose a file",
      again: "Send a new file",
      open: "Open",
      retry: "Try again",
      signIn: "Sign in",
      preparing: "Getting the file ready.",
      sending: "Sending. You can keep using this page, but do not close it.",
      sent: (p) => `${p}% sent`,
      paused: (p) => `Paused at ${p}%. It carries on by itself when you are back online.`,
      retrying: (p) => `Paused at ${p}%. The connection is weak, so we are trying again.`,
    },
    fetch: {
      button: "Fetch from DigiLocker",
      sendInstead: "Send a file instead.",
      said: {
        ok: "fetched from DigiLocker. We are checking the file.",
        none: "it is not in your DigiLocker.",
        name_mismatch: "the name on it in DigiLocker is not the name on this application, so we did not take it.",
        dob_mismatch: "the date of birth on it in DigiLocker is not the one on this application, so we did not take it.",
        declined: "you did not approve it in DigiLocker, so nothing was fetched.",
        too_many: "too many files were sent today. Try again tomorrow.",
        closed: "documents can no longer be changed for this application. Ask the admissions office.",
        consent_needed: "we need your agreement before documents can be sent.",
        verified: "the college has already checked it, so it cannot be changed.",
        unavailable: "DigiLocker could not be reached.",
        failed: "it did not work.",
      },
    },
    asked: {
      count: (n) => (n === 1 ? "The college asks you for 1 document." : `The college asks you for ${n} documents.`),
      link: (n) => `Documents: the college asks you for ${n}`,
      linkFor: (child, n) => `Documents for ${child}: the college asks you for ${n}`,
      one: "The college asks for this.",
      wrote: "The college wrote:",
      reason: {
        cut_off: "Part of it is cut off.", unclear: "It is not clear enough to read.", wrong_document: "It is a different document.", wrong_person: "It belongs to someone else.",
        pages_missing: "Some pages are missing.", out_of_date: "It is out of date.", missing: "It does not have it yet.",
      },
    },
    remove: {
      button: "Remove",
      question: "Remove this file? The college will no longer have it. You can send another.",
      yes: "Yes, remove it",
      done: "The file was removed.",
      too_late: "The college has started checking your documents, so a file can no longer be removed. Where the page offers \"Send a new file\", you can replace it. Otherwise ask the admissions office.",
      closed: "Documents can no longer be changed for this application. Ask the admissions office.",
      denied: "You cannot remove that file.",
      failed: "The file was not removed. Try again.",
    },
    problem: {
      tooBig: "This file is larger than 10 MB. Choose a smaller PDF, or send a photo.",
      cannotRead: "This file cannot be sent. Take the photo again as a JPEG, or send a PDF.",
      failed: "Could not send. Try again.",
      signed_out: "You have been signed out. Sign in again and choose the same file.",
      closed: "Documents can no longer be changed for this application. Ask the admissions office.",
      consent_needed: "We need your agreement before you can send documents. Load this page again to give it.",
      verified: "The college has already checked this document, so it cannot be changed.",
      too_many: "Too many files were sent today. Try again tomorrow.",
      denied: "You cannot send this document.",
      off: "Documents cannot be sent here yet. Ask the admissions office.",
    },
  },
  hi: {
    title: "आपके दस्तावेज़",
    link: "दस्तावेज़",
    back: "अपने खाते पर वापस जाएँ",
    lede: "हर दस्तावेज़ की PDF या साफ़ फ़ोटो भेजें, 10 MB तक।",
    aadhaar: "अपना आधार न भेजें। कॉलेज यहाँ आधार नहीं माँगता, और जिस फ़ाइल में आधार नंबर हो वह लौटा दी जाती है।",
    none: "आपका अभी कोई आवेदन नहीं है। आवेदन होने पर आपके दस्तावेज़ यहाँ दिखेंगे।",
    loadFailed: "आपके दस्तावेज़ लोड नहीं हो सके। कुछ मिनट बाद दोबारा कोशिश करें।",
    noList: "कॉलेज ने अभी तक नहीं बताया कि कौन से दस्तावेज़ चाहिए।",
    closed: "इस आवेदन के दस्तावेज़ अब बदले नहीं जा सकते। प्रवेश कार्यालय से पूछें।",
    consentNeeded: "इस आवेदन के दस्तावेज़ भेजने से पहले हमें आपकी सहमति चाहिए।",
    agree: "पढ़ें और सहमति दें",
    off: "यहाँ से अभी दस्तावेज़ नहीं भेजे जा सकते। प्रवेश कार्यालय से पूछें।",
    openFailed: "वह फ़ाइल नहीं खुल सकी। दोबारा कोशिश करें।",
    application: (n) => (n ? `आवेदन ${n}` : "आपका आवेदन"),
    childApplication: (child, n) => (n ? `${child}: आवेदन ${n}` : `${child}: आवेदन`),
    group: { if_applies: "केवल तब, जब आप पर लागू हो", nri_foreign: "केवल NRI और विदेशी आवेदकों के लिए" },
    names: {
      class_10: "कक्षा 10 की अंकतालिका", class_12: "कक्षा 12 की अंकतालिका", cuet_scorecard: "CUET स्कोर कार्ड", category_certificate: "जाति या श्रेणी प्रमाणपत्र",
      income_certificate: "आय प्रमाणपत्र", pwd_certificate: "दिव्यांगता प्रमाणपत्र", transfer_certificate: "स्थानांतरण प्रमाणपत्र",
      migration: "प्रवासन प्रमाणपत्र", photo: "पासपोर्ट आकार का फ़ोटो", signature: "हस्ताक्षर", passport: "पासपोर्ट", oci_card: "OCI कार्ड",
    },
    status: {
      none: "अभी नहीं भेजा गया।",
      checking: "फ़ाइल जाँची जा रही है। इसमें आम तौर पर एक मिनट लगता है।",
      late: "फ़ाइल की जाँच में सामान्य से ज़्यादा समय लग रहा है। आप यह पेज बंद करके बाद में आ सकते हैं।",
      unfinished: { why: "भेजना पूरा नहीं हुआ।", then: "वही फ़ाइल दोबारा चुनें, हम वहीं से आगे बढ़ेंगे जहाँ रुके थे।" },
      infected: { why: "इस फ़ाइल में वायरस मिला, इसलिए हमने इसे नहीं रखा।", then: "साफ़ कॉपी भेजें, हो सके तो किसी दूसरे फ़ोन या कंप्यूटर से।" },
      error: { why: "हम इस फ़ाइल को जाँच नहीं सके।", then: "इसे दोबारा भेजें, या इसकी फ़ोटो भेजें।" },
      received: "मिल गई। कॉलेज इसे देखेगा।",
      verified: "कॉलेज ने जाँच लिया है।",
      earlier: "कॉलेज के पास पहले वाली फ़ाइल है।",
      rejected: (reason) => (reason ? `इसे दोबारा भेजें: ${reason}` : "इसे दोबारा भेजें।"),
      sentBack: (reason) => (reason ? `कॉलेज ने इसे लौटा दिया: ${reason}` : "कॉलेज ने इसे लौटा दिया।"),
      digilocker: (issuer) => (issuer ? `जारी करने वाले से सत्यापित: ${issuer} (DigiLocker से)।` : "जारी करने वाले से सत्यापित (DigiLocker से)।"),
    },
    refused: {
      aadhaar: { why: "इसमें आधार नंबर जैसा एक नंबर मिला, इसलिए हमने फ़ाइल नहीं रखी।", then: "वह नंबर ढककर या हटाकर दोबारा भेजें। अगर इसमें आधार नंबर नहीं है, तो पन्ने की फ़ोटो भेजें।" },
      locked: { why: "इस PDF पर पासवर्ड है, इसलिए हमने इसे नहीं रखा।", then: "बिना पासवर्ड के सहेजकर दोबारा भेजें, या फ़ोटो भेजें।" },
      unreadable: { why: "यह फ़ाइल PDF या फ़ोटो की तरह पढ़ी नहीं जा सकी।", then: "कोई दूसरी PDF या साफ़ फ़ोटो भेजें।" },
      incomplete: { why: "फ़ाइल पूरी नहीं पहुँची।", then: "इसे दोबारा भेजें।" },
    },
    send: {
      choose: "फ़ाइल चुनें",
      again: "नई फ़ाइल भेजें",
      open: "खोलें",
      retry: "दोबारा कोशिश करें",
      signIn: "साइन इन करें",
      preparing: "फ़ाइल तैयार की जा रही है।",
      sending: "भेजी जा रही है। आप यह पेज इस्तेमाल करते रहें, पर इसे बंद न करें।",
      sent: (p) => `${p}% भेजा गया`,
      paused: (p) => `${p}% पर रुका है। इंटरनेट लौटते ही अपने आप आगे बढ़ेगा।`,
      retrying: (p) => `${p}% पर रुका है। इंटरनेट कमज़ोर है, इसलिए दोबारा कोशिश हो रही है।`,
    },
    fetch: {
      button: "DigiLocker से लाएँ",
      sendInstead: "इसकी जगह फ़ाइल भेजें।",
      said: {
        ok: "DigiLocker से मिल गया। हम फ़ाइल जाँच रहे हैं।",
        none: "यह आपके DigiLocker में नहीं है।",
        name_mismatch: "DigiLocker में इस पर लिखा नाम इस आवेदन वाला नाम नहीं है, इसलिए हमने इसे नहीं लिया।",
        dob_mismatch: "DigiLocker में इस पर लिखी जन्म तारीख़ इस आवेदन वाली नहीं है, इसलिए हमने इसे नहीं लिया।",
        declined: "आपने DigiLocker में अनुमति नहीं दी, इसलिए कुछ नहीं लाया गया।",
        too_many: "आज बहुत सारी फ़ाइलें भेजी जा चुकी हैं। कल दोबारा कोशिश करें।",
        closed: "इस आवेदन के दस्तावेज़ अब बदले नहीं जा सकते। प्रवेश कार्यालय से पूछें।",
        consent_needed: "दस्तावेज़ लेने से पहले हमें आपकी सहमति चाहिए।",
        verified: "कॉलेज इसे जाँच चुका है, इसलिए इसे बदला नहीं जा सकता।",
        unavailable: "DigiLocker से संपर्क नहीं हो सका।",
        failed: "यह नहीं हो पाया।",
      },
    },
    asked: {
      count: (n) => `कॉलेज आपसे ${n} दस्तावेज़ माँगता है।`,
      link: (n) => `दस्तावेज़: कॉलेज आपसे ${n} माँगता है`,
      linkFor: (child, n) => `${child} के दस्तावेज़: कॉलेज आपसे ${n} माँगता है`,
      one: "कॉलेज यह माँगता है।",
      wrote: "कॉलेज ने लिखा:",
      reason: {
        cut_off: "इसका कुछ हिस्सा कटा हुआ है।", unclear: "यह पढ़ने लायक साफ़ नहीं है।", wrong_document: "यह कोई और दस्तावेज़ है।", wrong_person: "यह किसी और का है।",
        pages_missing: "कुछ पन्ने नहीं हैं।", out_of_date: "यह पुराना हो चुका है।", missing: "यह अभी उसके पास नहीं है।",
      },
    },
    remove: {
      button: "हटाएँ",
      question: "यह फ़ाइल हटाएँ? फिर यह कॉलेज के पास नहीं रहेगी। आप दूसरी भेज सकते हैं।",
      yes: "हाँ, हटाएँ",
      done: "फ़ाइल हटा दी गई।",
      too_late: "कॉलेज ने आपके दस्तावेज़ जाँचने शुरू कर दिए हैं, इसलिए अब कोई फ़ाइल हटाई नहीं जा सकती। जहाँ पेज पर \"नई फ़ाइल भेजें\" दिखे, वहाँ आप फ़ाइल बदल सकते हैं। नहीं तो प्रवेश कार्यालय से पूछें।",
      closed: "इस आवेदन के दस्तावेज़ अब बदले नहीं जा सकते। प्रवेश कार्यालय से पूछें।",
      denied: "आप वह फ़ाइल नहीं हटा सकते।",
      failed: "फ़ाइल नहीं हटी। दोबारा कोशिश करें।",
    },
    problem: {
      tooBig: "यह फ़ाइल 10 MB से बड़ी है। छोटी PDF चुनें, या फ़ोटो भेजें।",
      cannotRead: "यह फ़ाइल नहीं भेजी जा सकती। फ़ोटो को JPEG में दोबारा लें, या PDF भेजें।",
      failed: "भेज नहीं सके। दोबारा कोशिश करें।",
      signed_out: "आप साइन आउट हो गए हैं। दोबारा साइन इन करें और वही फ़ाइल चुनें।",
      closed: "इस आवेदन के दस्तावेज़ अब बदले नहीं जा सकते। प्रवेश कार्यालय से पूछें।",
      consent_needed: "दस्तावेज़ भेजने से पहले हमें आपकी सहमति चाहिए। सहमति देने के लिए यह पेज दोबारा खोलें।",
      verified: "कॉलेज यह दस्तावेज़ जाँच चुका है, इसलिए इसे बदला नहीं जा सकता।",
      too_many: "आज बहुत सारी फ़ाइलें भेजी जा चुकी हैं। कल दोबारा कोशिश करें।",
      denied: "आप यह दस्तावेज़ नहीं भेज सकते।",
      off: "यहाँ से अभी दस्तावेज़ नहीं भेजे जा सकते। प्रवेश कार्यालय से पूछें।",
    },
  },
};

export const copy = (lang: Lang): DocumentsCopy => COPY[lang];

/** A failure that sending a file from the phone would get around. */
const SEND_INSTEAD: readonly FetchOutcome[] = ["none", "name_mismatch", "dob_mismatch", "declined", "unavailable", "failed"];

/** The line said on the way back from DigiLocker. Both words come from the address, so only ones on the lists are used. */
export function fetchLine(outcome: string | undefined, type: string | undefined, canSend: boolean, lang: Lang): { ok: boolean; text: string } | null {
  const c = copy(lang);
  const doc = DIGILOCKER_TYPES.find((t) => t === type);
  if (!doc || !outcome || !Object.hasOwn(c.fetch.said, outcome)) return null;
  const o = outcome as FetchOutcome;
  const instead = canSend && SEND_INSTEAD.includes(o) ? ` ${c.fetch.sendInstead}` : "";
  return { ok: o === "ok", text: `${c.names[doc]}: ${c.fetch.said[o]}${instead}` };
}

/** The one sentence a row says, and the colour that goes with it. */
export function statusLine(s: RowStatus, canSend: boolean, lang: Lang): { tone: StatusTone; text: string } {
  const c = copy(lang);
  const two = ({ why, then }: Two): string => (canSend ? `${why} ${then}` : why);
  switch (s.kind) {
    case "none":
      return { tone: "muted", text: c.status.none };
    case "checking":
      return { tone: s.late ? "warn" : "plain", text: s.late ? c.status.late : c.status.checking };
    case "unfinished":
      return { tone: "warn", text: two(c.status.unfinished) };
    case "refused": {
      const by = { aadhaar: c.refused.aadhaar, locked: c.refused.locked, wrong_type: c.refused.unreadable, unreadable: c.refused.unreadable, changed: c.refused.incomplete, missing: c.refused.incomplete, unscannable: c.status.error };
      return { tone: "hot", text: two(s.note ? by[s.note] : c.status.error) };
    }
    case "infected":
      return { tone: "hot", text: two(c.status.infected) };
    case "error":
      return { tone: "hot", text: two(c.status.error) };
    case "received":
      return { tone: "ok", text: c.status.received };
    case "verified":
      return { tone: "ok", text: c.status.verified };
    case "rejected":
      // The reason's own sentence is in the reader's language; the officer's words are theirs, and shown as text.
      return { tone: "hot", text: (canSend ? c.status.rejected : c.status.sentBack)(s.code ? why(s.code, s.reason, lang) : s.reason) };
    case "digilocker":
      return { tone: "ok", text: c.status.digilocker(s.issuer) };
  }
}

const why = (code: ReasonCode, note: string | null, lang: Lang): string => {
  const a = copy(lang).asked;
  return [code === "other" ? "" : a.reason[code], note ? `${a.wrote} ${note}` : ""].filter(Boolean).join(" ");
};

/** The line under a document the college asked for. */
export const askLine = (ask: Asked, lang: Lang): string => `${copy(lang).asked.one} ${why(ask.reason, ask.note, lang)}`.trim();
