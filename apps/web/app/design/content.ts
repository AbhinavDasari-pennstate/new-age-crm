// Content for the design gallery, in English and Hindi. One story throughout: Horizon University,
// counsellor Meera Nair, Friday 18 December 2026 at 10:40 am, and applicant Aarav Sharma.
// Every count matches its list (4 overdue, 5 of 11 due today shown plus 6 later, 2 without contact).

export type Lang = "en" | "hi";
export type Theme = "light" | "dark";

export const variants = ["light-en", "light-hi", "dark-en", "dark-hi"] as const;
export type Variant = (typeof variants)[number];

export function parseVariant(value: string): { theme: Theme; lang: Lang } | null {
  if (!(variants as readonly string[]).includes(value)) return null;
  const [theme, lang] = value.split("-") as [Theme, Lang];
  return { theme, lang };
}

type Pair = [en: string, hi: string];
const pick = (lang: Lang, pair: Pair) => (lang === "hi" ? pair[1] : pair[0]);

export type QueueItem = {
  id: string;
  group: 0 | 1 | 2;
  name: string;
  line: string;
  context: string;
  detail: string;
  time: string;
  timeShort?: string;
  late?: string;
  // WhatsApp is the first action for this person (their reply window is closing).
  whatsappFirst?: boolean;
};

const queue: {
  id: string;
  group: 0 | 1 | 2;
  name: Pair;
  line: Pair;
  context: Pair;
  detail: Pair;
  time: Pair;
  timeShort?: Pair;
  late?: Pair;
  whatsappFirst?: boolean;
}[] = [
  {
    id: "aarav",
    group: 0,
    name: ["Aarav Sharma", "आरव शर्मा"],
    line: ["Explain the fee breakdown to his father.", "पिता को फ़ीस का हिसाब समझाएँ।"],
    context: ["B.Tech Computer Science · Jaipur", "बी.टेक कंप्यूटर साइंस · जयपुर"],
    detail: [
      "Fee sheet sent on Wednesday at 4:44 pm. Tuition ₹1,85,000 and hostel ₹95,000 a year.",
      "बुधवार 4:44 pm पर फ़ीस सूची भेजी। सालाना ट्यूशन ₹1,85,000 और हॉस्टल ₹95,000।",
    ],
    time: ["Thu 5:00 pm", "गुरु 5:00 pm"],
    timeShort: ["5:00 pm", "5:00 pm"],
    late: ["17 h late", "17 घंटे देर"],
  },
  {
    id: "sneha",
    group: 0,
    name: ["Sneha Reddy", "स्नेहा रेड्डी"],
    line: ["Reply on WhatsApp within 40 minutes.", "40 मिनट में WhatsApp पर जवाब दें।"],
    context: ["MBA · Hyderabad", "MBA · हैदराबाद"],
    detail: ["The WhatsApp reply window closes at 11:20 am.", "WhatsApp पर जवाब देने का समय 11:20 am तक है।"],
    time: ["8:30 am", "8:30 am"],
    late: ["2 h late", "2 घंटे देर"],
    whatsappFirst: true,
  },
  {
    id: "faizan",
    group: 0,
    name: ["Mohammed Faizan", "मोहम्मद फ़ैज़ान"],
    line: ["Remind him about tomorrow’s ₹1,200 fee.", "कल तक ₹1,200 भरने की याद दिलाएँ।"],
    context: ["B.Tech Mechanical · Lucknow", "बी.टेक मैकेनिकल · लखनऊ"],
    detail: ["The application fee is due on 19 December.", "आवेदन शुल्क की अंतिम तारीख 19 दिसंबर है।"],
    time: ["9:30 am", "9:30 am"],
    late: ["1 h late", "1 घंटा देर"],
  },
  {
    id: "kavya",
    group: 0,
    name: ["Kavya Iyer", "काव्या अय्यर"],
    line: ["Call her mother about the draft.", "माँ से अधूरे आवेदन पर बात करें।"],
    context: ["B.Sc Nursing · Chennai", "B.Sc नर्सिंग · चेन्नई"],
    detail: [
      "Lakshmi Iyer requested a call. The draft has been idle for three days.",
      "लक्ष्मी अय्यर ने कॉल करने को कहा था। तीन दिन से आवेदन अधूरा है।",
    ],
    time: ["10:00 am", "10:00 am"],
    late: ["40 min late", "40 मिनट देर"],
  },
  {
    id: "priya",
    group: 1,
    name: ["Priya Verma", "प्रिया वर्मा"],
    line: ["Make the first call.", "पहली कॉल करें।"],
    context: ["BBA · Indore", "BBA · इंदौर"],
    detail: ["Phone verified two hours ago. No calls yet.", "दो घंटे पहले नंबर सत्यापित हुआ। अभी तक कॉल नहीं हुआ।"],
    time: ["11:00 am", "11:00 am"],
  },
  {
    id: "rohan",
    group: 1,
    name: ["Rohan Deshmukh", "रोहन देशमुख"],
    line: ["Share last year’s JEE Main cut-off.", "पिछले साल का JEE Main कटऑफ़ बताएँ।"],
    context: ["B.Tech Computer Science · Nagpur", "बी.टेक कंप्यूटर साइंस · नागपुर"],
    detail: ["He asked about the Computer Science intake.", "कंप्यूटर साइंस में दाखिले की जानकारी चाहिए।"],
    time: ["11:30 am", "11:30 am"],
  },
  {
    id: "ananya",
    group: 1,
    name: ["Ananya Banerjee", "अनन्या बनर्जी"],
    line: ["Confirm the hostel fees.", "हॉस्टल की फ़ीस बताएँ।"],
    context: ["BA LLB · Kolkata", "BA LLB · कोलकाता"],
    detail: ["She wants to know the cost before applying.", "आवेदन से पहले खर्च जानना चाहती हैं।"],
    time: ["12:15 pm", "12:15 pm"],
  },
  {
    id: "harpreet",
    group: 1,
    name: ["Harpreet Singh", "हरप्रीत सिंह"],
    line: ["Ask for a photo ID.", "फ़ोटो पहचान पत्र माँगें।"],
    context: ["B.Pharm · Ludhiana", "B.Pharm · लुधियाना"],
    detail: ["The photo ID is missing from his documents.", "दस्तावेज़ों में फ़ोटो पहचान पत्र नहीं है।"],
    time: ["2:00 pm", "2:00 pm"],
  },
  {
    id: "tanvi",
    group: 1,
    name: ["Tanvi Patel", "तन्वी पटेल"],
    line: ["Confirm Saturday’s campus visit.", "शनिवार के कैंपस दौरे की पुष्टि करें।"],
    context: ["B.Des · Ahmedabad", "B.Des · अहमदाबाद"],
    detail: ["The visit is tomorrow, 19 December.", "दौरा कल 19 दिसंबर को है।"],
    time: ["3:30 pm", "3:30 pm"],
  },
  {
    id: "nikhil",
    group: 2,
    name: ["Nikhil Joseph", "निखिल जोसेफ़"],
    line: ["Follow up after four days.", "चार दिन बाद फिर बात करें।"],
    context: ["B.Tech Electronics · Kochi", "बी.टेक इलेक्ट्रॉनिक्स · कोच्चि"],
    detail: ["Last contact on 14 December.", "अंतिम संपर्क 14 दिसंबर को हुआ।"],
    time: ["14 Dec", "14 दिसं"],
    late: ["last contact", "अंतिम संपर्क"],
  },
  {
    id: "ishita",
    group: 2,
    name: ["Ishita Gupta", "इशिता गुप्ता"],
    line: ["Follow up after three days.", "तीन दिन बाद फिर बात करें।"],
    context: ["MBA · New Delhi", "MBA · नई दिल्ली"],
    detail: ["Last contact on 15 December.", "अंतिम संपर्क 15 दिसंबर को हुआ।"],
    time: ["15 Dec", "15 दिसं"],
    late: ["last contact", "अंतिम संपर्क"],
  },
];

const categories = ["Gen", "EWS", "OBC-NCL", "SC", "ST"] as const;

// [sanctioned, held, allocated] for each category, in the order above.
const seats: { programme: string; cells: [number, number, number][]; note?: Pair }[] = [
  {
    programme: "B.Tech Computer Science",
    cells: [[49, 3, 46], [12, 2, 7], [32, 4, 22], [18, 1, 9], [9, 0, 3]],
    note: ["Gen is full. 3 holds lapse today, 6:00 pm.", "Gen पूरा। 3 सीटों पर रोक शाम 6 बजे हटेगी।"],
  },
  { programme: "B.Tech Electronics", cells: [[24, 2, 14], [6, 0, 3], [16, 1, 8], [9, 0, 4], [5, 0, 1]] },
  {
    programme: "B.Tech Mechanical",
    cells: [[24, 1, 9], [6, 0, 1], [16, 1, 5], [9, 0, 2], [5, 0, 0]],
    note: ["Slowest to fill. 17 of 60 allocated.", "सबसे धीमा। 60 में से 17 आवंटित।"],
  },
  { programme: "BBA", cells: [[49, 4, 31], [12, 1, 5], [32, 2, 17], [18, 1, 8], [9, 0, 2]] },
  {
    programme: "MBA",
    cells: [[24, 3, 19], [6, 1, 4], [16, 2, 11], [9, 1, 5], [5, 0, 2]],
    note: ["12 fewer offers accepted than last round.", "पिछले दौर से 12 कम प्रस्ताव स्वीकार हुए।"],
  },
  {
    programme: "B.Sc Nursing",
    cells: [[24, 2, 20], [6, 1, 5], [16, 3, 13], [9, 1, 6], [5, 1, 3]],
    note: ["EWS and OBC-NCL are full. 5 seats open.", "EWS और OBC-NCL पूरे। 5 सीटें खाली।"],
  },
  { programme: "B.Pharm", cells: [[24, 1, 12], [6, 0, 2], [16, 1, 7], [9, 0, 3], [5, 0, 1]] },
  { programme: "BA LLB", cells: [[24, 2, 15], [6, 0, 3], [16, 1, 9], [9, 1, 4], [5, 0, 1]] },
  { programme: "B.Des", cells: [[24, 1, 10], [6, 0, 2], [16, 0, 6], [9, 0, 2], [5, 0, 0]] },
];

type Triple = [number, number, number];
const sum = (rows: Triple[]): Triple => rows.reduce<Triple>((t, v) => [t[0] + v[0], t[1] + v[1], t[2] + v[2]], [0, 0, 0]);
const open = (t: Triple) => t[0] - t[1] - t[2];

export function seatMatrix(lang: Lang) {
  const columnLabels = lang === "hi" ? ["कुल", "रोक", "आवंटित"] : ["Sanc", "Held", "Alloc"];
  const groups = [
    ...categories.map((c) => ({ label: c, columns: columnLabels })),
    { label: pick(lang, ["All seats", "कुल सीटें"]), columns: columnLabels, total: true },
  ];
  const openMark = (n: number) => (lang === "hi" ? `${n} खाली` : `${n} open`);
  const rows = seats.map((s) => {
    const all = sum(s.cells);
    return {
      id: s.programme,
      label: s.programme,
      note: s.note ? pick(lang, s.note) : undefined,
      mark: openMark(open(all)),
      groups: [...s.cells.map((v) => ({ values: v, shaded: open(v) === 0 })), { values: all }],
    };
  });
  const columns = categories.map((_, i) => sum(seats.map((s) => s.cells[i] as Triple)));
  const all = sum(columns);
  rows.push({
    id: "all",
    label: pick(lang, ["All programmes", "सभी कोर्स"]),
    note: undefined,
    mark: lang === "hi" ? `${all[0]} में से ${open(all)} खाली` : `${open(all)} open of ${all[0]}`,
    groups: [...columns.map((v) => ({ values: v, shaded: false })), { values: all }],
  });
  return { groups, rows: rows.map((r, i) => ({ ...r, total: i === rows.length - 1 })) };
}

export function content(lang: Lang) {
  const t = (en: string, hi: string) => pick(lang, [en, hi]);
  return {
    lang,
    college: t("Horizon University", "होराइज़न यूनिवर्सिटी"),
    seal: "HU",
    stamp: { strong: t("Fri 18 Dec", "शुक्र 18 दिसं"), rest: "10:40 am" },
    user: { name: t("Meera Nair", "मीरा नायर"), initials: "MN", role: t("Counsellor, Horizon University, Pune", "काउंसलर, होराइज़न यूनिवर्सिटी, पुणे") },
    shell: {
      brand: "New Age",
      skip: t("Skip to content", "सीधे मुख्य हिस्से पर जाएँ"),
      mainNav: t("Main", "मुख्य मेन्यू"),
      bottomNav: t("Sections", "अनुभाग"),
      search: t("Search", "खोजें"),
      searchPlaceholder: t("Search leads, phones, applications", "लीड, फ़ोन या आवेदन खोजें"),
      ask: t("Ask New Age", "New Age से पूछें"),
    },
    nav: {
      home: t("Home", "होम"),
      myDay: t("My Day", "मेरा दिन"),
      leads: t("Leads", "लीड्स"),
      followUps: t("Follow-ups", "फ़ॉलो-अप"),
      applications: t("Applications", "आवेदन"),
      seatMatrix: t("Seat matrix", "सीट तालिका"),
      engage: t("Engage", "संपर्क"),
      inbox: t("Inbox", "इनबॉक्स"),
      events: t("Events", "कार्यक्रम"),
      ask: t("Ask", "पूछें"),
    },
    actions: {
      addLead: t("Add lead", "लीड जोड़ें"),
      notifications: t("Notifications", "सूचनाएँ"),
      callNow: t("Call now", "कॉल करें"),
      whatsapp: "WhatsApp",
      logOutcome: t("Log outcome", "नतीजा लिखें"),
      snooze: t("Snooze", "टालें"),
      reveal: t("Reveal", "दिखाएँ"),
      reschedule: t("Reschedule", "समय बदलें"),
      compare: t("Compare with last round", "पिछले दौर से तुलना"),
      export: t("Export", "निर्यात"),
    },
    myDay: {
      title: t("My Day", "मेरा दिन"),
      lede: t("Start with Aarav’s fee breakdown.", "पहले आरव की फ़ीस समझाएँ।"),
      groups: [
        { label: t("Overdue", "लंबित"), count: 4 },
        { label: t("Due today", "आज के काम"), count: 11, aside: t("6 more due today, from 4:00 pm", "शाम 4 बजे से 6 और काम") },
        { label: t("No contact in 3 days", "3 दिन से संपर्क नहीं"), count: 2 },
      ],
      queue: queue.map(
        (q): QueueItem => ({
          id: q.id,
          group: q.group,
          name: pick(lang, q.name),
          line: pick(lang, q.line),
          context: pick(lang, q.context),
          detail: pick(lang, q.detail),
          time: pick(lang, q.time),
          timeShort: q.timeShort ? pick(lang, q.timeShort) : undefined,
          late: q.late ? pick(lang, q.late) : undefined,
          whatsappFirst: q.whatsappFirst,
        }),
      ),
      briefTitle: t("In brief", "एक नज़र में"),
      brief: [
        { value: "4", label: t("Overdue follow-ups", "लंबित फ़ॉलो-अप"), compare: t("2 fewer than yesterday", "कल से 2 कम"), urgent: true },
        { value: "11", label: t("Due today", "आज के काम"), compare: t("3 by 12:15 pm", "दोपहर 12:15 तक 3") },
        { value: t("9 min", "9 मिनट"), label: t("First response today", "आज का पहला जवाब"), compare: t("median, 3 min faster than Thursday", "मध्य समय, कल से 3 मिनट कम") },
        { value: "23", label: t("Applications in progress", "अधूरे आवेदन"), compare: t("4 started this week", "इस हफ़्ते 4 नए") },
      ],
      askTitle: t("Ask New Age", "New Age से पूछें"),
      asks: [
        t("Summarise Aarav Sharma", "आरव शर्मा का सारांश दें"),
        t("Draft a follow-up for Aarav in Hindi", "आरव के लिए हिन्दी में संदेश लिखें"),
        t("Who is waiting longest today?", "सबसे लंबा इंतज़ार किसका है?"),
      ],
    },
    seats: {
      title: t("Seat matrix", "सीट तालिका"),
      sub: t("2027 intake, round 1. As of Friday 18 December, 10:40 am.", "प्रवेश 2027, पहला दौर। शुक्रवार 18 दिसंबर, सुबह 10:40 तक।"),
      caption: t("Seat matrix by programme and category", "कोर्स और श्रेणी के अनुसार सीट तालिका"),
      programme: t("Programme", "कोर्स"),
      changed: t("What changed", "क्या बदला"),
      key: t(
        "Sanc is the sanctioned intake. Held seats have an offer out and lapse at the offer deadline. Alloc is allocated. A shaded cell has no seat left to offer.",
        "कुल स्वीकृत सीटों में से कुछ पर प्रस्ताव की समय सीमा तक रोक है। रंगीन खाने में कोई सीट खाली नहीं है।",
      ),
    },
    portal: {
      skip: t("Skip to content", "सीधे मुख्य हिस्से पर जाएँ"),
      languageLabel: t("Language", "भाषा"),
      navLabel: t("Sections", "अनुभाग"),
      nav: [
        { label: t("Home", "होम"), icon: "home" as const },
        { label: t("Documents", "दस्तावेज़"), icon: "doc" as const },
        { label: t("Pay", "भुगतान"), icon: "rupee" as const },
        { label: t("Messages", "संदेश"), icon: "chat" as const },
        { label: t("Help", "मदद"), icon: "help" as const },
      ],
      date: { strong: t("18 Dec", "18 दिसं"), rest: "2026" },
      title: t("Aarav’s application", "आरव का आवेदन"),
      sub: t("B.Tech CSE · 2027 · NA27 004182", "बी.टेक CSE · 2027 · NA27 004182"),
      greeting: t("Dear Aarav,", "प्रिय आरव,"),
      received: {
        heading: t("Received", "हमें क्या मिला"),
        lines: [
          { date: t("14 Dec", "14 दिसं"), text: t("We verified your mobile number.", "आपकी पूछताछ मिली और फ़ोन नंबर की पुष्टि हो गई।") },
          { date: t("16 Dec", "16 दिसं"), text: t("You completed your personal details.", "आपने आवेदन शुरू किया। व्यक्तिगत विवरण पूरे हैं।") },
        ],
      },
      remains: {
        heading: t("What remains", "क्या बाकी है"),
        lines: [
          { date: t("Today", "आज"), strong: t("Academic details", "आवेदन के तीन भाग।"), text: t(" are next. You have three sections left.", " आप शैक्षणिक विवरण पर रुके थे।") },
          { date: t("31 Dec", "31 दिसं"), strong: t("Pay ₹1,200", "आवेदन शुल्क, ₹1,200।"), text: t(" by UPI or card.", " UPI या कार्ड से।") },
          { date: t("Any day", "कभी भी"), strong: t("Upload a photo ID", "एक फ़ोटो पहचान पत्र।"), text: t(" or get it from DigiLocker.", " अपलोड करें या DigiLocker से लाएँ।") },
        ],
      },
      after: {
        heading: t("After you submit", "जवाब कब मिलेगा"),
        lines: [
          {
            date: t("+2 days", "+2 दिन"),
            text: t(
              "I’ll review your documents and message you on WhatsApp within two working days.",
              "दस्तावेज़ मिलने के दो कार्य दिवसों के भीतर मैं आपको WhatsApp पर लिखूँगी।",
            ),
          },
        ],
      },
      signName: t("Meera Nair", "मीरा नायर"),
      signRole: t("Your counsellor, Horizon University", "आपकी काउंसलर, होराइज़न यूनिवर्सिटी"),
      action: t("Continue: Academic details", "जारी रखें: शैक्षणिक विवरण"),
    },
    start: {
      title: t("Start as a parent or guardian", "शुरुआत माता-पिता या अभिभावक करेंगे"),
      lede: t(
        "For anyone under 18, we need you first. We keep nothing about your child until you say yes.",
        "यदि बच्चा 18 साल से छोटा है, तो आपके सत्यापन और सहमति के बाद ही हम उसकी जानकारी सहेजेंगे।",
      ),
      step: t("Step", "चरण"),
      steps: [
        t("Your mobile number", "आपका मोबाइल नंबर"),
        t("Confirm you are an adult with DigiLocker", "DigiLocker से पुष्टि करें कि आप वयस्क हैं"),
        t("Read and give consent", "पढ़कर सहमति दें"),
        t("Add your child’s details", "अपने बच्चे का विवरण जोड़ें"),
      ],
      mobileLabel: t("Your mobile number", "आपका मोबाइल नंबर"),
      mobilePlaceholder: t("10 digit number", "10 अंकों का नंबर"),
      mobileHint: t("We use it only to send you a one-time code.", "इसका इस्तेमाल सिर्फ़ एक बार का कोड भेजने के लिए होगा।"),
      mobileError: t("Enter a 10 digit mobile number.", "10 अंकों का मोबाइल नंबर लिखें।"),
      send: t("Send code", "कोड भेजें"),
      lock: t(
        "Step 2 opens DigiLocker. We never see or store your Aadhaar number.",
        "चरण 2 में DigiLocker खुलेगा। हम आपका आधार नंबर न देखते हैं, न रखते हैं।",
      ),
    },
    parts: {
      nameLabel: t("Full name, as on the Class 10 marksheet", "पूरा नाम, कक्षा 10 की अंकतालिका के अनुसार"),
      nameValue: t("Aarav Sharma", "आरव शर्मा"),
      statuses: [
        { label: t("Class 10 marksheet, CBSE", "कक्षा 10 अंकतालिका, CBSE"), status: t("Verified, DigiLocker", "DigiLocker से सत्यापित"), tone: "ok" as const },
        { label: t("Passport photo", "पासपोर्ट फ़ोटो"), status: t("Uploaded", "अपलोड हुआ"), tone: "plain" as const },
        { label: t("Photo ID", "फ़ोटो पहचान पत्र"), status: t("To upload", "अपलोड बाकी"), tone: "warn" as const },
        { label: t("Follow-up call", "फ़ॉलो-अप कॉल"), status: t("17 hours late", "17 घंटे देर"), tone: "hot" as const },
        { label: t("JEE Main scorecard", "JEE Main स्कोरकार्ड"), status: t("After session 1", "सत्र 1 के बाद"), tone: "muted" as const },
      ],
    },
  };
}

export type Content = ReturnType<typeof content>;
