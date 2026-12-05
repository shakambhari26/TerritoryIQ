import type { Lang, Missing, Text } from "./questions";

/**
 * The rep screen's own words in English, Hindi and Bengali. Hindi and Bengali: first draft, to be checked by a native
 * speaker before reps use it.
 */
const t = (en: string, hi: string, bn: string): Text => ({ en, hi, bn });

export const UI = {
  title: t("Visit debrief", "विज़िट रिपोर्ट", "ভিজিট রিপোর্ট"),
  intro: t(
    "Answer a few short questions about this visit. Speak, tap or type, in English, Hindi or Bengali.",
    "इस विज़िट के बारे में कुछ छोटे सवालों के जवाब दें। बोलें, टैप करें या लिखें, हिन्दी, बांग्ला या अंग्रेज़ी में।",
    "এই ভিজিট নিয়ে কয়েকটা ছোট প্রশ্নের উত্তর দিন। বলুন, ট্যাপ করুন বা লিখুন, বাংলা, হিন্দি বা ইংরেজিতে।",
  ),
  chooseLang: t("Choose your language", "अपनी भाषा चुनें", "আপনার ভাষা বেছে নিন"),
  whom: t("Whom did you visit?", "आप किससे मिलने गए थे?", "আপনি কার কাছে গিয়েছিলেন?"),
  fromFrontier: t("From Frontier", "Frontier से", "Frontier থেকে"),
  questionOf: t("Question {n} of {m}", "सवाल {n} / {m}", "প্রশ্ন {n} / {m}"),
  speak: t("Tap and speak", "टैप करें और बोलें", "ট্যাপ করে বলুন"),
  stop: t("Tap to stop", "रोकने के लिए टैप करें", "থামাতে ট্যাপ করুন"),
  listening: t("Listening…", "सुन रहे हैं…", "শুনছি…"),
  thinking: t("Understanding your answer…", "आपका जवाब समझ रहे हैं…", "আপনার উত্তর বুঝছি…"),
  typeInstead: t("Or type the answer", "या जवाब लिखें", "অথবা উত্তর লিখুন"),
  send: t("Send", "भेजें", "পাঠান"),
  youSaid: t("You said", "आपने कहा", "আপনি বললেন"),
  understood: t("I understood", "मैंने समझा", "আমি বুঝলাম"),
  confirm: t("Correct — next", "सही है — आगे", "ঠিক আছে — পরের"),
  back: t("Back", "पीछे", "পিছনে"),
  hearAgain: t("Hear the question", "सवाल सुनें", "প্রশ্ন শুনুন"),
  voiceOn: t("Voice on", "आवाज़ चालू", "ভয়েস চালু"),
  voiceOff: t("Voice off", "आवाज़ बंद", "ভয়েস বন্ধ"),
  review: t("Check your answers", "अपने जवाब जांचें", "আপনার উত্তর দেখে নিন"),
  change: t("Change", "बदलें", "বদলান"),
  submit: t("Submit debrief", "रिपोर्ट जमा करें", "রিপোর্ট জমা দিন"),
  submitting: t("Submitting…", "जमा हो रहा है…", "জমা হচ্ছে…"),
  done: t("Debrief submitted. Thank you!", "रिपोर्ट जमा हो गई। धन्यवाद!", "রিপোর্ট জমা হয়েছে। ধন্যবাদ!"),
  doneHint: t("You can close this screen now.", "अब आप यह स्क्रीन बंद कर सकते हैं।", "এখন এই স্ক্রিনটা বন্ধ করতে পারেন।"),
  name: t("Name", "नाम", "নাম"),
  location: t("Location", "जगह", "জায়গা"),
  details: t("Reason / details", "कारण / विवरण", "কারণ / বিস্তারিত"),
  amount: t("Amount (₹)", "रकम (₹)", "টাকা (₹)"),
  tonnes: t("Quantity", "मात्रा", "পরিমাণ"),
  reason: t("Reason", "कारण", "কারণ"),
  tomorrow: t("Tomorrow", "कल", "কাল"),
  inTwoDays: t("In 2 days", "2 दिन बाद", "২ দিন পরে"),
  nextWeek: t("Next week", "अगले हफ्ते", "পরের সপ্তাহে"),
  yes: t("Yes", "हाँ", "হ্যাঁ"),
  no: t("No", "नहीं", "না"),
  micBlocked: t("The microphone is blocked. Allow it, or tap or type the answer.", "माइक्रोफ़ोन बंद है। उसे चालू करें, या जवाब टैप करें या लिखें।", "মাইক্রোফোন বন্ধ আছে। চালু করুন, অথবা উত্তর ট্যাপ করুন বা লিখুন।"),
  noVoice: t("Voice answers are not available here. Tap or type the answer.", "यहाँ बोलकर जवाब नहीं दे सकते। जवाब टैप करें या लिखें।", "এখানে বলে উত্তর দেওয়া যাবে না। উত্তর ট্যাপ করুন বা লিখুন।"),
  notHeard: t("I could not hear that clearly. Please say it again.", "साफ़ सुनाई नहीं दिया। कृपया फिर से बोलें।", "পরিষ্কার শুনতে পেলাম না। আবার বলুন।"),
  notSaved: t("Not saved yet: check the signal. Your answers stay on this screen.", "अभी सेव नहीं हुआ: सिग्नल देखें। आपके जवाब इस स्क्रीन पर हैं।", "এখনও সেভ হয়নি: সিগন্যাল দেখুন। আপনার উত্তর এই স্ক্রিনে আছে।"),
  pastVisits: t("Past visits", "पिछली विज़िट", "আগের ভিজিট"),
} satisfies Record<string, Text>;

export const MISSING: Record<Missing, Text> = {
  name: t("Say or type the name.", "नाम बोलें या लिखें।", "নামটা বলুন বা লিখুন।"),
  choice: t("Pick one answer.", "एक जवाब चुनें।", "একটা উত্তর বেছে নিন।"),
  choices: t("Pick at least one.", "कम से कम एक चुनें।", "অন্তত একটা বেছে নিন।"),
  detail: t("Add the reason or details.", "कारण या विवरण बताएं।", "কারণ বা বিস্তারিত বলুন।"),
  number: t("Say or type the number.", "संख्या बोलें या लिखें।", "সংখ্যাটা বলুন বা লিখুন।"),
  unit: t("MT or kg?", "MT या किलो?", "MT না কেজি?"),
  yes: t("Yes or no?", "हाँ या नहीं?", "হ্যাঁ না না?"),
  date: t("Say or pick the date.", "तारीख बोलें या चुनें।", "তারিখটা বলুন বা বেছে নিন।"),
  date_range: t("That date looks wrong. Pick a date from today up to a year ahead.", "यह तारीख सही नहीं लगती। आज से एक साल के अंदर की तारीख चुनें।", "তারিখটা ঠিক লাগছে না। আজ থেকে এক বছরের মধ্যে একটা তারিখ বেছে নিন।"),
  text: t("Say or type the answer.", "जवाब बोलें या लिखें।", "উত্তরটা বলুন বা লিখুন।"),
};

export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
export type { Lang };
