import type { Lang } from "./messages";

// Every sentence on the privacy screens (the DPO's desk, the director's approvals, the person's own Privacy and Consent page and the
// withdrawal page), in English and Hindi. A code in the address picks a sentence; nothing a crafted link carries is ever shown.
type Pair = readonly [string, string];

const C = {
  // navigation and page names
  navRequests: ["Consent and Requests", "सहमति और अनुरोध"],
  navRequestsShort: ["Privacy", "गोपनीयता"],
  navApprovalsShort: ["Erasures", "मिटाव"],
  navRetention: ["Retention Periods", "प्रतिधारण अवधि"],
  navApprovals: ["Erasure Approvals", "मिटाने की मंज़ूरी"],
  groupPrivacy: ["Privacy", "गोपनीयता"],
  privTitle: ["Consent and requests", "सहमति और अनुरोध"],
  privSub: ["Requests under the data rights, and the figures that show they are being met.", "डेटा अधिकारों के अनुरोध, और वे आँकड़े जो दिखाते हैं कि उनका पालन हो रहा है।"],
  takeRequest: ["Take a request", "अनुरोध दर्ज करें"],
  retentionLink: ["Retention periods", "प्रतिधारण अवधि"],

  // the figures
  kpiTitle: ["Where we stand", "अभी की स्थिति"],
  kpiOpen: ["Open requests", "खुले अनुरोध"],
  kpiDue: ["Due in 14 days", "14 दिन में देय"],
  kpiOverdue: ["Overdue", "समय सीमा पार"],
  kpiMedian: ["Median days to close", "बंद करने में औसत दिन"],
  kpiWithdrawals: ["Withdrawals in the last 30 days", "पिछले 30 दिन में वापसी"],
  kpiAwaiting: ["Erasures awaiting a second person", "दूसरे व्यक्ति की मंज़ूरी का इंतज़ार करते मिटाव"],
  kpiNotApplied: ["Withdrawals not yet applied", "वापसी जो अभी लागू नहीं हुई"],
  kpiNotAppliedHint: ["Target 0. A withdrawal older than one job cycle with a message still scheduled.", "लक्ष्य 0। एक जॉब-चक्र से पुरानी वापसी, जिसका संदेश अब भी निर्धारित है।"],
  kpiParent: ["Parent starts not completed", "माता-पिता की शुरुआत जो पूरी नहीं हुई"],
  kpiFrozen: ["Profiles frozen by verified date of birth", "सत्यापित जन्मतिथि से रोकी गई प्रोफ़ाइलें"],
  kpiNotYet: ["Not yet available", "अभी उपलब्ध नहीं"],
  kpiByPurpose: ["Withdrawals by purpose", "उद्देश्य के अनुसार वापसी"],
  kpiNone: ["None", "कोई नहीं"],

  // the queue
  queueTitle: ["Requests", "अनुरोध"],
  queueNone: ["No requests yet.", "अभी कोई अनुरोध नहीं।"],
  colRef: ["Reference", "संदर्भ"],
  colKind: ["Kind", "प्रकार"],
  colStatus: ["Status", "स्थिति"],
  colDue: ["Due", "देय"],
  overdueWord: ["overdue", "समय सीमा पार"],
  open: ["Open", "खोलें"],
  kAccess: ["Access", "पहुँच"],
  kCorrection: ["Correction", "सुधार"],
  kErasure: ["Erasure", "मिटाना"],
  kGrievance: ["Grievance", "शिकायत"],
  kNomination: ["Nomination", "नामांकन"],
  sOpen: ["Open", "खुला"],
  sAwaiting: ["Waiting for a second approval", "दूसरी मंज़ूरी का इंतज़ार"],
  sApproved: ["Approved, restricted", "मंज़ूर, प्रतिबंधित"],
  sCompleted: ["Completed", "पूरा हुआ"],
  sRejected: ["Refused", "अस्वीकृत"],
  oFulfilled: ["Fulfilled", "पूरा किया गया"],
  oCorrected: ["Corrected", "सुधारा गया"],
  oNotCorrected: ["Not corrected", "सुधारा नहीं गया"],
  oRecorded: ["Recorded", "दर्ज किया गया"],
  oResolved: ["Resolved", "सुलझाया गया"],
  oRefused: ["Refused", "अस्वीकृत"],
  oErased: ["Erased", "मिटा दिया गया"],

  // identifying a person
  newTitle: ["Take a request", "अनुरोध दर्ज करें"],
  newSub: ["Identify the person first. They give you their enquiry reference, and we send a code to the contact already on their profile.", "पहले व्यक्ति की पहचान करें। वे अपना पूछताछ संदर्भ बताते हैं, और हम उनकी प्रोफ़ाइल में पहले से दर्ज संपर्क पर कोड भेजते हैं।"],
  stepOne: ["1. Enquiry reference", "1. पूछताछ संदर्भ"],
  stepTwo: ["2. The code", "2. कोड"],
  stepThree: ["3. The request", "3. अनुरोध"],
  refLabel: ["Enquiry reference", "पूछताछ संदर्भ"],
  refHint: ["Looks like NA-27-000123. It is on the confirmation the person was given.", "NA-27-000123 जैसा दिखता है। यह उस पुष्टि पर होता है जो व्यक्ति को दी गई थी।"],
  sendCode: ["Send the code", "कोड भेजें"],
  codeSentTo: ["A code was sent to the contact on the profile:", "प्रोफ़ाइल में दर्ज संपर्क पर कोड भेजा गया:"],
  codeLabel: ["Code the person read out", "व्यक्ति द्वारा बताया गया कोड"],
  checkCode: ["Check the code", "कोड जाँचें"],
  verifiedLine: ["Identified: reference {ref}.", "पहचान हो गई: संदर्भ {ref}।"],
  kindLabel: ["What the person asks for", "व्यक्ति क्या माँग रहा है"],
  detailsLabel: ["What they said", "उन्होंने क्या कहा"],
  detailsHint: ["In their words. It is kept encrypted.", "उन्हीं के शब्दों में। यह एन्क्रिप्ट करके रखा जाता है।"],
  createRequest: ["Record the request", "अनुरोध दर्ज करें"],
  startOver: ["Start again", "फिर से शुरू करें"],

  // one request
  reqTitle: ["Request", "अनुरोध"],
  backToRequests: ["Back to requests", "अनुरोधों पर वापस"],
  received: ["Received", "प्राप्त"],
  dueBy: ["Answer by", "उत्तर की अंतिम तिथि"],
  raisedBy: ["Raised through", "कहाँ से आया"],
  viaPortal: ["the person's own page", "व्यक्ति का अपना पेज"],
  viaDpo: ["the DPO's desk", "DPO की मेज़"],
  whatTheySaid: ["What they said", "उन्होंने क्या कहा"],
  noText: ["No text was given.", "कोई पाठ नहीं दिया गया।"],
  yourReply: ["The reply", "उत्तर"],
  replyLabel: ["Reply to the person", "व्यक्ति को उत्तर"],
  replyHint: ["The college's Data Protection Officer's contact is added to every reply.", "हर उत्तर में कॉलेज के डेटा संरक्षण अधिकारी का संपर्क जोड़ा जाता है।"],
  outcomeLabel: ["Outcome", "परिणाम"],
  sendReply: ["Close with this reply", "इस उत्तर के साथ बंद करें"],
  exportTitle: ["Access: what we hold", "पहुँच: हमारे पास क्या है"],
  exportLede: ["Prepares the file of everything held about this person, and nothing about anyone else. Each file is recorded in the audit log.", "इस व्यक्ति के बारे में रखी हर जानकारी की फ़ाइल बनाता है, किसी और की नहीं। हर फ़ाइल ऑडिट लॉग में दर्ज होती है।"],
  exportButton: ["Download the file", "फ़ाइल डाउनलोड करें"],
  correctTitle: ["Correction", "सुधार"],
  correctLede: ["Change only what the person says is wrong. Leave a field empty to keep it as it is.", "केवल वही बदलें जो व्यक्ति के अनुसार गलत है। किसी फ़ील्ड को जैसा है वैसा रखने के लिए खाली छोड़ें।"],
  fFirst: ["First name", "पहला नाम"],
  fLast: ["Last name", "उपनाम"],
  fState: ["State", "राज्य"],
  fCity: ["City", "शहर"],
  applyCorrection: ["Apply the correction and close", "सुधार लागू करें और बंद करें"],
  erasureTitle: ["Erasure", "मिटाना"],
  erasureLede: ["Erasure needs two people. You submit it, and the director approves it. When it is approved the profile is restricted at once: it disappears from every list and search. It is deleted for good only after the one-year floor, and never while a legal hold stands.", "मिटाने के लिए दो लोग चाहिए। आप इसे भेजते हैं, निदेशक मंज़ूर करते हैं। मंज़ूरी के तुरंत बाद प्रोफ़ाइल प्रतिबंधित हो जाती है: यह हर सूची और खोज से गायब हो जाती है। यह एक वर्ष की न्यूनतम अवधि के बाद ही हमेशा के लिए मिटती है, और कानूनी रोक रहते कभी नहीं।"],
  submitErasure: ["Send for the director's approval", "निदेशक की मंज़ूरी के लिए भेजें"],
  refuseErasure: ["Refuse this request", "यह अनुरोध अस्वीकार करें"],
  erasureWaiting: ["Waiting for the director. It has not been done yet.", "निदेशक का इंतज़ार है। अभी यह हुआ नहीं है।"],
  erasureRestricted: ["Approved. The profile is restricted and will be deleted after the one-year floor.", "मंज़ूर। प्रोफ़ाइल प्रतिबंधित है और एक वर्ष की न्यूनतम अवधि के बाद मिटाई जाएगी।"],
  holdTitle: ["Legal hold", "कानूनी रोक"],
  holdOn: ["While a legal hold stands on a person, nothing about them is deleted, and an erasure cannot go forward.", "किसी व्यक्ति पर कानूनी रोक रहते उनके बारे में कुछ नहीं मिटाया जाता, और मिटाना आगे नहीं बढ़ सकता।"],
  holdSet: ["Place a legal hold", "कानूनी रोक लगाएँ"],
  holdLift: ["Lift the legal hold", "कानूनी रोक हटाएँ"],
  actionsTaken: ["What was done", "क्या किया गया"],
  closedWith: ["Closed", "बंद"],
  response: ["Reply sent", "भेजा गया उत्तर"],

  // retention
  retTitle: ["Retention periods", "प्रतिधारण अवधि"],
  retSub: ["How long the college keeps a record after the last time it was used. Each period starts blank: nothing is deleted by a rule until the college sets one.", "आखिरी उपयोग के बाद कॉलेज कितने समय रिकॉर्ड रखता है। हर अवधि खाली से शुरू होती है: जब तक कॉलेज एक तय न करे, किसी नियम से कुछ नहीं मिटता।"],
  retFloor: ["A period cannot be under {days} days (one year).", "कोई अवधि {days} दिन (एक वर्ष) से कम नहीं हो सकती।"],
  retRuleNonConverted: ["Leads that did not become applicants", "वे लीड जो आवेदक नहीं बनीं"],
  retRuleRejected: ["Applications that were rejected", "अस्वीकृत आवेदन"],
  retRuleAdmitted: ["Records of admitted students", "प्रवेश पा चुके छात्रों के रिकॉर्ड"],
  retDays: ["Days", "दिन"],
  retBlankHint: ["Leave blank to keep records until a period is set. The college's lawyer decides the real periods.", "अवधि तय होने तक रिकॉर्ड रखने के लिए खाली छोड़ें। असली अवधि कॉलेज का वकील तय करता है।"],
  retSave: ["Save", "सहेजें"],
  retNotice: ["Before a lead is deleted for age, the person is sent a notice and the deletion waits 48 hours.", "आयु के कारण कोई लीड मिटाने से पहले व्यक्ति को सूचना भेजी जाती है और मिटाना 48 घंटे रुकता है।"],

  // the director's approvals
  appTitle: ["Erasure approvals", "मिटाने की मंज़ूरी"],
  appSub: ["Requests to erase a person that the DPO has sent for a second approval. You see the reference, not the person.", "DPO द्वारा दूसरी मंज़ूरी के लिए भेजे गए, किसी व्यक्ति को मिटाने के अनुरोध। आपको संदर्भ दिखता है, व्यक्ति नहीं।"],
  appNone: ["Nothing is waiting for you.", "आपके पास कुछ लंबित नहीं है।"],
  appFirst: ["Sent by", "भेजने वाला"],
  appProfiles: ["profiles in this person's record", "इस व्यक्ति के रिकॉर्ड में प्रोफ़ाइलें"],
  appHold: ["A legal hold stands: approving will be refused until it is lifted.", "कानूनी रोक है: जब तक हटती नहीं, मंज़ूरी अस्वीकार होगी।"],
  appApprove: ["Approve and restrict now", "मंज़ूर करें और अभी प्रतिबंधित करें"],
  appRefuse: ["Refuse", "अस्वीकार करें"],
  appNote: ["You cannot approve a request you sent yourself. Approving restricts the profile at once; it is deleted after the one-year floor.", "आप अपना भेजा अनुरोध मंज़ूर नहीं कर सकते। मंज़ूरी से प्रोफ़ाइल तुरंत प्रतिबंधित होती है; एक वर्ष की न्यूनतम अवधि के बाद यह मिटती है।"],

  // the person's page
  myTitle: ["Privacy and consent", "गोपनीयता और सहमति"],
  mySub: ["What the college holds about you, what you agreed to, and what you can ask for.", "कॉलेज के पास आपके बारे में क्या है, आपने किस पर सहमति दी, और आप क्या माँग सकते हैं।"],
  myBack: ["Back to your enquiry", "अपनी पूछताछ पर वापस"],
  myLink: ["Privacy and consent", "गोपनीयता और सहमति"],
  myNone: ["There is nothing to show yet.", "अभी दिखाने को कुछ नहीं है।"],
  myHold: ["What we hold", "हमारे पास क्या है"],
  myHoldLede: ["Your name, where you live, the programmes you asked about, a masked copy of your contact, and the notes the college made when it spoke to you. Your phone or email is kept encrypted.", "आपका नाम, आप कहाँ रहते हैं, आपने किन कार्यक्रमों के बारे में पूछा, आपके संपर्क की छिपी हुई प्रति, और बातचीत के समय कॉलेज के नोट। आपका फ़ोन या ईमेल एन्क्रिप्ट करके रखा जाता है।"],
  myRef: ["Ref. no.", "संदर्भ सं."],
  myContact: ["Contact", "संपर्क"],
  myConsents: ["What you agreed to", "आपने किस पर सहमति दी"],
  myConsentsLede: ["Take back any of these in one tap. We stop, and keep a record that you did.", "इनमें से कोई भी एक टैप में वापस लें। हम रुक जाते हैं, और इसका रिकॉर्ड रखते हैं।"],
  given: ["Agreed", "सहमत"],
  withdrawn: ["Withdrawn", "वापस ली गई"],
  since: ["since {date}", "{date} से"],
  withdraw: ["Withdraw", "वापस लें"],
  withdrawFor: ["Withdraw consent for", "सहमति वापस लें:"],
  myDownloadTitle: ["Download what we hold", "जो हमारे पास है उसे डाउनलोड करें"],
  myDownloadLede: ["One file, in plain text, with your own information and nothing about anyone else.", "एक फ़ाइल, सादे पाठ में, केवल आपकी अपनी जानकारी, किसी और की नहीं।"],
  myDownload: ["Download my data", "मेरा डेटा डाउनलोड करें"],
  myAskTitle: ["Ask the college", "कॉलेज से कहें"],
  myAskLede: ["Each request goes to the college's Data Protection Officer, who answers within 90 days.", "हर अनुरोध कॉलेज के डेटा संरक्षण अधिकारी के पास जाता है, जो 90 दिन में उत्तर देते हैं।"],
  myKind: ["I want to", "मैं चाहता/चाहती हूँ"],
  myKindCorrection: ["Correct something that is wrong", "कुछ गलत सुधारना"],
  myKindErasure: ["Have my data erased", "मेरा डेटा मिटाया जाए"],
  myKindGrievance: ["Make a complaint", "शिकायत दर्ज करना"],
  myKindNomination: ["Name someone to act for me", "मेरी ओर से किसी को नामित करना"],
  myText: ["Tell us more", "और बताएँ"],
  myTextHint: ["For a correction, say what is wrong and what it should be. For a nomination, give the person's name and how to reach them.", "सुधार के लिए बताएँ कि क्या गलत है और क्या होना चाहिए। नामांकन के लिए व्यक्ति का नाम और उनसे संपर्क का तरीका दें।"],
  mySend: ["Send to the college", "कॉलेज को भेजें"],
  myErasureNote: ["Erasure needs two people at the college to approve it. Once they do, your profile disappears at once and is deleted for good after a year. Some records the law requires us to keep stay.", "मिटाने के लिए कॉलेज के दो लोगों की मंज़ूरी चाहिए। मंज़ूरी मिलते ही आपकी प्रोफ़ाइल तुरंत गायब हो जाती है और एक वर्ष बाद हमेशा के लिए मिटती है। कानून जो रिकॉर्ड रखना ज़रूरी बताता है, वे बने रहते हैं।"],
  myRequests: ["Your requests", "आपके अनुरोध"],
  myNoRequests: ["You have not made any request.", "आपने कोई अनुरोध नहीं किया है।"],
  myDpo: ["The college's Data Protection Officer", "कॉलेज के डेटा संरक्षण अधिकारी"],
  myDpoLede: ["Write to them for anything about your data, or if you are not happy with an answer.", "अपने डेटा के बारे में कुछ भी पूछने के लिए, या किसी उत्तर से संतुष्ट न होने पर, उन्हें लिखें।"],
  myBoard: ["You may also complain to the Data Protection Board of India.", "आप भारत के डेटा संरक्षण बोर्ड से भी शिकायत कर सकते हैं।"],
  myOnlyHolder: ["Only the person who gave consent can withdraw it.", "सहमति केवल वही व्यक्ति वापस ले सकता है जिसने दी थी।"],

  // the withdrawal page (public)
  wTitle: ["Stop these messages", "ये संदेश बंद करें"],
  wLede: ["You are about to withdraw your consent to {purpose}. We will stop sending them, and keep a record that you asked.", "आप {purpose} की सहमति वापस लेने वाले हैं। हम उन्हें भेजना बंद कर देंगे, और इसका रिकॉर्ड रखेंगे कि आपने कहा।"],
  wButton: ["Yes, stop them", "हाँ, बंद करें"],
  wDoneTitle: ["Done", "हो गया"],
  wDone: ["We have stopped {purpose}. This applies from now.", "हमने {purpose} बंद कर दिए हैं। यह अभी से लागू है।"],
  wAlready: ["That consent was not active: you never agreed to it, or you have already withdrawn it.", "वह सहमति चालू नहीं थी: आपने उस पर सहमति नहीं दी थी, या आप उसे पहले ही वापस ले चुके हैं।"],
  wNotGiven: ["There is nothing to stop: you never agreed to this, or you have already stopped it.", "रोकने को कुछ नहीं है: आपने इस पर कभी सहमति नहीं दी, या आप इसे पहले ही रोक चुके हैं।"],
  wBad: ["This link does not work. It may have been cut short when it was copied.", "यह लिंक काम नहीं करता। नकल करते समय यह कट गया हो सकता है।"],
  wFailed: ["That did not work. Try again in a few minutes, or write to the Data Protection Officer.", "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें, या डेटा संरक्षण अधिकारी को लिखें।"],
  wChange: ["You can change your mind from your page at any time.", "आप कभी भी अपने पेज से अपना मन बदल सकते हैं।"],
  wYourPage: ["Your privacy and consent page", "आपका गोपनीयता और सहमति पेज"],
  pWhatsapp: ["WhatsApp messages from the college", "कॉलेज के WhatsApp संदेश"],
  pEmail: ["marketing emails from the college", "कॉलेज के प्रचार ईमेल"],
  pSms: ["marketing text messages from the college", "कॉलेज के प्रचार टेक्स्ट संदेश"],

  // what a form leaves behind
  doneIdentified: ["The person is identified.", "व्यक्ति की पहचान हो गई।"],
  doneCodeSent: ["The code has been sent.", "कोड भेज दिया गया है।"],
  doneCreated: ["The request is recorded.", "अनुरोध दर्ज हो गया।"],
  doneReplied: ["The request is closed.", "अनुरोध बंद हो गया।"],
  doneCorrected: ["The correction is made and the request is closed.", "सुधार हो गया और अनुरोध बंद हो गया।"],
  doneSubmitted: ["Sent for the director's approval.", "निदेशक की मंज़ूरी के लिए भेज दिया।"],
  doneApproved: ["Approved. The profile is restricted.", "मंज़ूर। प्रोफ़ाइल प्रतिबंधित हो गई।"],
  doneRefused: ["The request is refused and closed.", "अनुरोध अस्वीकृत होकर बंद हो गया।"],
  doneHold: ["The legal hold is recorded.", "कानूनी रोक दर्ज हो गई।"],
  doneHoldLifted: ["The legal hold is lifted.", "कानूनी रोक हट गई।"],
  doneRetention: ["The period is saved.", "अवधि सहेज ली गई।"],
  doneSent: ["Your request has gone to the college. You can follow it below.", "आपका अनुरोध कॉलेज को चला गया है। आप इसे नीचे देख सकते हैं।"],
  doneWithdrawn: ["Done. That consent is withdrawn.", "हो गया। वह सहमति वापस ले ली गई।"],
  errBadInput: ["Something in the form is not right. Check it and try again.", "फ़ॉर्म में कुछ ठीक नहीं है। जाँचकर फिर कोशिश करें।"],
  errNotPermitted: ["You are not allowed to do that.", "आपको यह करने की अनुमति नहीं है।"],
  errMfa: ["This needs your authenticator code. Sign in again with the second step.", "इसके लिए आपका ऑथेंटिकेटर कोड चाहिए। दूसरे चरण के साथ फिर साइन इन करें।"],
  errUnknown: ["No live profile matches that reference.", "इस संदर्भ से कोई सक्रिय प्रोफ़ाइल नहीं मिलती।"],
  errWrongCode: ["That code does not match. Check it with the person and try again.", "यह कोड मेल नहीं खाता। व्यक्ति से जाँचकर फिर कोशिश करें।"],
  errNoContact: ["There is no contact on this profile to send a code to.", "इस प्रोफ़ाइल में कोड भेजने के लिए कोई संपर्क नहीं है।"],
  errLimit: ["Too many codes were asked for. Wait a little and try again.", "बहुत ज़्यादा कोड माँगे गए। थोड़ा रुककर फिर कोशिश करें।"],
  errLocked: ["Too many wrong codes. This reference is locked for a while.", "बहुत ज़्यादा गलत कोड। यह संदर्भ कुछ देर के लिए बंद है।"],
  errExpired: ["The identification has run out. Identify the person again.", "पहचान की अवधि समाप्त हो गई। व्यक्ति की पहचान फिर से करें।"],
  errBelowFloor: ["A period cannot be under one year.", "कोई अवधि एक वर्ष से कम नहीं हो सकती।"],
  errNotOpen: ["That request is not open any more.", "वह अनुरोध अब खुला नहीं है।"],
  errSamePerson: ["You cannot approve a request you sent yourself. Another person must.", "आप अपना भेजा अनुरोध मंज़ूर नहीं कर सकते। किसी और को करना होगा।"],
  errHold: ["A legal hold stands on this person, so this cannot go ahead.", "इस व्यक्ति पर कानूनी रोक है, इसलिए यह आगे नहीं बढ़ सकता।"],
  errNeedsTwo: ["An erasure is closed by two people. Use the approval steps.", "मिटाना दो लोगों द्वारा बंद होता है। मंज़ूरी के चरणों का उपयोग करें।"],
  errNoAccess: ["That is not yours to change.", "यह आपके बदलने के लिए नहीं है।"],
  errAlreadyOpen: ["You already have a request of this kind waiting.", "इस प्रकार का आपका एक अनुरोध पहले से लंबित है।"],
  errTooLong: ["That is too long. Shorten it and try again.", "यह बहुत लंबा है। छोटा करके फिर कोशिश करें।"],
  errFailed: ["That did not work. Try again in a few minutes.", "यह नहीं हो सका। कुछ मिनट बाद दोबारा कोशिश करें।"],
} as const satisfies Record<string, Pair>;

export type PrivacyKey = keyof typeof C;

export const ptext = (lang: Lang, key: PrivacyKey): string => C[key][lang === "hi" ? 1 : 0];
export const pcopy = (lang: Lang) => (key: PrivacyKey): string => ptext(lang, key);
export const pfill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

const DONE: Record<string, PrivacyKey> = {
  identified: "doneIdentified", code_sent: "doneCodeSent", created: "doneCreated", replied: "doneReplied", corrected: "doneCorrected", submitted: "doneSubmitted",
  approved: "doneApproved", refused: "doneRefused", hold: "doneHold", hold_lifted: "doneHoldLifted", retention: "doneRetention", sent: "doneSent", withdrawn: "doneWithdrawn",
};
const ERRORS: Record<string, PrivacyKey> = {
  bad_input: "errBadInput", bad_kind: "errBadInput", bad_outcome: "errBadInput", bad_fields: "errBadInput", unknown_rule: "errBadInput", not_permitted: "errNotPermitted", forbidden: "errNotPermitted",
  mfa_required: "errMfa", unknown: "errUnknown", wrong_code: "errWrongCode", no_contact: "errNoContact", rate_limited: "errLimit", locked: "errLocked", expired: "errExpired",
  below_floor: "errBelowFloor", not_open: "errNotOpen", not_awaiting: "errNotOpen", same_person: "errSamePerson", legal_hold: "errHold", erasure_needs_two: "errNeedsTwo",
  no_access: "errNoAccess", already_open: "errAlreadyOpen", too_long: "errTooLong", unknown_request: "errNotOpen", unknown_profile: "errUnknown", check: "errBelowFloor", failed: "errFailed",
};
/** The sentence for a ?done= code, or null for one we do not know. */
export const privacyDone = (code: string | undefined, lang: Lang): string | null => (code && DONE[code] ? ptext(lang, DONE[code]) : null);
/** The sentence for an ?error= code. A code we do not know reads as a plain failure. */
export const privacyError = (code: string | undefined, lang: Lang): string | null => (code ? ptext(lang, ERRORS[code] ?? "errFailed") : null);

export const KINDS = ["access", "correction", "erasure", "grievance", "nomination"] as const;
const KIND: Record<string, PrivacyKey> = { access: "kAccess", correction: "kCorrection", erasure: "kErasure", grievance: "kGrievance", nomination: "kNomination" };
export const kindName = (k: string, lang: Lang): string => (KIND[k] ? ptext(lang, KIND[k] as PrivacyKey) : k);
const STATUS: Record<string, PrivacyKey> = { open: "sOpen", awaiting_second: "sAwaiting", approved: "sApproved", completed: "sCompleted", rejected: "sRejected" };
export const statusName = (s: string, lang: Lang): string => (STATUS[s] ? ptext(lang, STATUS[s] as PrivacyKey) : s);
const OUTCOME: Record<string, PrivacyKey> = { fulfilled: "oFulfilled", corrected: "oCorrected", not_corrected: "oNotCorrected", recorded: "oRecorded", resolved: "oResolved", refused: "oRefused", erased: "oErased" };
export const outcomeName = (o: string | null, lang: Lang): string | null => (o ? (OUTCOME[o] ? ptext(lang, OUTCOME[o] as PrivacyKey) : o) : null);
export const OUTCOMES_BY_KIND: Record<string, string[]> = {
  access: ["fulfilled", "refused"], correction: ["corrected", "not_corrected", "refused"], grievance: ["resolved", "refused"], nomination: ["recorded", "refused"], erasure: ["refused"],
};

const RULES: Record<string, PrivacyKey> = { non_converted_lead: "retRuleNonConverted", rejected_application: "retRuleRejected", admitted_record: "retRuleAdmitted" };
export const ruleName = (r: string, lang: Lang): string => (RULES[r] ? ptext(lang, RULES[r] as PrivacyKey) : r);
const PURPOSE: Record<string, PrivacyKey> = { marketing_whatsapp: "pWhatsapp", marketing_email: "pEmail", marketing_sms: "pSms" };
export const purposePhrase = (p: string, lang: Lang): string => (PURPOSE[p] ? ptext(lang, PURPOSE[p] as PrivacyKey) : p);
