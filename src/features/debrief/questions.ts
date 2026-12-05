/**
 * The visit debrief's question sheet ("Proposed points to be mentioned in voice note reporting on visit to respective
 * point of purpose"): one column of questions per kind of visit, asked by the AI after every visit and answered by the
 * rep in English, Hindi or Bengali. Pure (no server, no browser), so the page, the API routes and the tests share it.
 *
 * Every answer is kept as a small typed value (AnswerValue), never as free prose, so head office and the ML read the
 * same facts. `describe()` turns a value back into words in any of the three languages: that is what the rep confirms
 * and what head office reads, so nothing shown is invented by the AI.
 *
 * Hindi and Bengali wording: first draft, to be checked by a native speaker before reps use it.
 */

export const LANGS = ["en", "hi", "bn"] as const;
export type Lang = (typeof LANGS)[number];
export type Text = Record<Lang, string>;

export const LANG_NAME: Record<Lang, string> = { en: "English", hi: "हिन्दी", bn: "বাংলা" };

export const KINDS = ["ihb", "influencer", "prospect", "dealer"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_NAME: Record<Kind, Text> = {
  ihb: { en: "IHB (house builder)", hi: "IHB (घर बनाने वाले)", bn: "IHB (বাড়ি নির্মাতা)" },
  influencer: { en: "Influencer (mason, contractor, engineer)", hi: "इन्फ्लुएंसर (मिस्त्री, ठेकेदार, इंजीनियर)", bn: "ইনফ্লুয়েন্সার (রাজমিস্ত্রি, ঠিকাদার, ইঞ্জিনিয়ার)" },
  prospect: { en: "Prospective counter (new dealer / retailer)", hi: "संभावित काउंटर (नया डीलर / रिटेलर)", bn: "সম্ভাব্য কাউন্টার (নতুন ডিলার / রিটেলার)" },
  dealer: { en: "Existing dealer / retailer", hi: "मौजूदा डीलर / रिटेलर", bn: "বর্তমান ডিলার / রিটেলার" },
};

/**
 * Frontier's visit type (get-visit-remarks `type`) to the question column. Existing visits: Dealer, Retailer, Engineer,
 * Mason, Contractor, IHB; prospective ones carry "New " in front. Unknown types return null and the rep picks.
 */
export function kindFromFrontierType(type: string | null | undefined): Kind | null {
  const t = (type ?? "").trim().toLowerCase();
  if (!t) return null;
  const isNew = t.startsWith("new ");
  const base = isNew ? t.slice(4).trim() : t;
  if (base === "ihb" || base.includes("house")) return "ihb";
  if (["engineer", "mason", "contractor", "influencer"].includes(base)) return "influencer";
  if (base === "dealer" || base === "retailer" || base === "distributor") return isNew ? "prospect" : "dealer";
  return null;
}

export interface Option {
  id: string;
  label: Text;
  /** Other words a rep may say for it (lower case, any script), used by the offline matcher. */
  aka?: string[];
  /** The rep must add a few words (the reason, or what "Others" was). */
  detail?: boolean;
  /** Picking it clears every other choice (None, No complaint). */
  exclusive?: boolean;
}

/** What happens after Yes or No: ask for tonnes, for rupees, or for the reason. */
export type Follow = "mt" | "inr" | "reason";

export type Shape =
  | { type: "person" }
  | { type: "choice"; options: Option[] }
  | { type: "multi"; options: Option[] }
  | { type: "quantity" }
  | { type: "count" }
  | { type: "yesno"; ifYes?: Follow; ifNo?: Follow }
  | { type: "date" }
  | { type: "text" };

export interface Question {
  id: string;
  ask: Text;
  /** The hint under the question on screen (the sheet's grey line). */
  hint: Text;
  shape: Shape;
  /** Asked only when an earlier answer's choice is one of these. */
  when?: { q: string; in: string[] };
}

/**
 * One answer, the same shape for every question; each question type uses only its own fields.
 *   person    name, location        choice    choice, detail       multi   choices, detail
 *   quantity  number, unit (MT|Kg)  count     number               yesno   yes, number, unit, detail
 *   date      date (YYYY-MM-DD)     text      text
 */
export interface AnswerValue {
  name?: string;
  location?: string;
  choice?: string;
  choices?: string[];
  detail?: string;
  number?: number;
  unit?: "MT" | "Kg" | "INR";
  yes?: boolean;
  date?: string;
  text?: string;
}

export interface Answer {
  q: string;
  value: AnswerValue;
  /** The rep's own words, in the script spoken (voice or typed); absent when the answer was tapped. */
  heard?: string;
  /** Those words in English (the AI's translation). */
  english?: string;
  via: "voice" | "typed" | "tap" | "frontier";
  at: string;
}

const t = (en: string, hi: string, bn: string): Text => ({ en, hi, bn });

const BRANDS: Option[] = [
  { id: "shyam", label: t("Shyam", "श्याम", "শ্যাম"), aka: ["shyam", "श्याम", "শ্যাম"] },
  { id: "captain", label: t("Captain", "कैप्टन", "ক্যাপ্টেন"), aka: ["captain", "कैप्टन", "ক্যাপ্টেন"] },
  { id: "srmb", label: t("SRMB", "SRMB", "SRMB"), aka: ["srmb", "एसआरएमबी", "এসআরএমবি"] },
  { id: "others", label: t("Others", "अन्य", "অন্যান্য"), aka: ["other", "others", "अन्य", "অন্য"], detail: true },
];

const PERSON_HINT = {
  ihb: t("Name and location of the IHB", "IHB का नाम और जगह", "IHB-র নাম ও জায়গা"),
  influencer: t("Name and location of the influencer", "इन्फ्लुएंसर का नाम और जगह", "ইনফ্লুয়েন্সারের নাম ও জায়গা"),
  counter: t("Name and location of the counter", "काउंटर का नाम और जगह", "কাউন্টারের নাম ও জায়গা"),
};

const met = (hint: Text): Question => ({
  id: "met",
  ask: t("Whom did you meet?", "आप किससे मिले?", "আপনি কার সাথে দেখা করলেন?"),
  hint,
  shape: { type: "person" },
});

const nextDate: Question = {
  id: "next_date",
  ask: t("What is the next date of follow-up or action?", "अगला फॉलो-अप या काम किस तारीख को है?", "পরের ফলো-আপ বা কাজের তারিখ কবে?"),
  hint: t("A specific date", "एक पक्की तारीख", "একটি নির্দিষ্ট তারিখ"),
  shape: { type: "date" },
};

export const QUESTIONS: Record<Kind, Question[]> = {
  ihb: [
    met(PERSON_HINT.ihb),
    {
      id: "stage",
      ask: t("What did you see at the site?", "साइट पर आपने क्या देखा?", "সাইটে আপনি কী দেখলেন?"),
      hint: t("Yet to start / Foundation / Pillar / Beam / Roof", "अभी शुरू नहीं / नींव / पिलर / बीम / छत", "এখনও শুরু হয়নি / ভিত / পিলার / বিম / ছাদ"),
      shape: {
        type: "choice",
        options: [
          { id: "not_started", label: t("Yet to start", "अभी शुरू नहीं", "এখনও শুরু হয়নি"), aka: ["not started", "yet to start", "शुरू नहीं", "শুরু হয়নি"] },
          { id: "foundation", label: t("Foundation", "नींव", "ভিত"), aka: ["foundation", "नींव", "फाउंडेशन", "ভিত", "ফাউন্ডেশন"] },
          { id: "pillar", label: t("Pillar", "पिलर", "পিলার"), aka: ["pillar", "column", "पिलर", "পিলার"] },
          { id: "beam", label: t("Beam", "बीम", "বিম"), aka: ["beam", "बीम", "বিম"] },
          { id: "roof", label: t("Roof", "छत", "ছাদ"), aka: ["roof", "slab", "ढलाई", "छत", "ছাদ", "ঢালাই"] },
        ],
      },
    },
    {
      id: "brand",
      ask: t("Which brand is in use, if any?", "कौन सा ब्रांड इस्तेमाल हो रहा है, अगर कोई है?", "কোন ব্র্যান্ড ব্যবহার হচ্ছে, যদি থাকে?"),
      hint: t("Shyam / Captain / SRMB / Others / None", "श्याम / कैप्टन / SRMB / अन्य / कोई नहीं", "শ্যাম / ক্যাপ্টেন / SRMB / অন্যান্য / কোনোটাই না"),
      shape: { type: "multi", options: [...BRANDS, { id: "none", label: t("None", "कोई नहीं", "কোনোটাই না"), aka: ["none", "no brand", "कोई नहीं", "কোনোটাই না"], exclusive: true }] },
    },
    {
      id: "purpose",
      ask: t("What was the purpose of your visit?", "आपकी विज़िट का मकसद क्या था?", "আপনার ভিজিটের উদ্দেশ্য কী ছিল?"),
      hint: t("Conversion / Repeat sales / After-sales service", "कन्वर्ज़न / दोबारा बिक्री / बिक्री के बाद सेवा", "কনভার্সন / আবার বিক্রি / বিক্রির পরের সেবা"),
      shape: {
        type: "choice",
        options: [
          { id: "conversion", label: t("Conversion", "कन्वर्ज़न", "কনভার্সন"), aka: ["conversion", "convert", "कन्वर्ज़न", "কনভার্সন"] },
          { id: "repeat", label: t("Repeat sales", "दोबारा बिक्री", "আবার বিক্রি"), aka: ["repeat", "दोबारा", "আবার"] },
          { id: "service", label: t("After-sales service", "बिक्री के बाद सेवा", "বিক্রির পরের সেবা"), aka: ["after sales", "service", "सर्विस", "সার্ভিস"] },
        ],
      },
    },
    {
      id: "volume",
      ask: t("How much more steel is required?", "और कितना स्टील चाहिए?", "আর কত স্টিল লাগবে?"),
      hint: t("In MT or kg", "MT या किलो में", "MT বা কেজিতে"),
      shape: { type: "quantity" },
    },
    {
      id: "features",
      ask: t("Which features and benefits did you highlight?", "आपने कौन से फीचर और फायदे बताए?", "আপনি কোন বৈশিষ্ট্য ও সুবিধাগুলো বললেন?"),
      hint: t(
        "Pure steel / ISP / Primary steel / QST rebar / Uniform ribs / Exact weight / Exact length / Free delivery / Free engineering support / After-sales service / Uphaar Utsav",
        "प्योर स्टील / ISP / प्राइमरी स्टील / QST रीबार / एक जैसी रिब / सही वज़न / सही लंबाई / मुफ्त डिलीवरी / मुफ्त इंजीनियरिंग सपोर्ट / बिक्री के बाद सेवा / उपहार उत्सव",
        "পিওর স্টিল / ISP / প্রাইমারি স্টিল / QST রিবার / সমান রিব / সঠিক ওজন / সঠিক দৈর্ঘ্য / ফ্রি ডেলিভারি / ফ্রি ইঞ্জিনিয়ারিং সাপোর্ট / বিক্রির পরের সেবা / উপহার উৎসব",
      ),
      shape: {
        type: "multi",
        options: [
          { id: "pure_steel", label: t("Pure steel", "प्योर स्टील", "পিওর স্টিল"), aka: ["pure"] },
          { id: "isp", label: t("ISP", "ISP", "ISP"), aka: ["isp", "integrated"] },
          { id: "primary_steel", label: t("Primary steel", "प्राइमरी स्टील", "প্রাইমারি স্টিল"), aka: ["primary"] },
          { id: "qst", label: t("QST rebar", "QST रीबार", "QST রিবার"), aka: ["qst", "rebar"] },
          { id: "uniform_ribs", label: t("Uniform ribs", "एक जैसी रिब", "সমান রিব"), aka: ["rib"] },
          { id: "exact_weight", label: t("Exact weight", "सही वज़न", "সঠিক ওজন"), aka: ["weight", "वज़न", "वजन", "ওজন"] },
          { id: "exact_length", label: t("Exact length", "सही लंबाई", "সঠিক দৈর্ঘ্য"), aka: ["length", "लंबाई", "দৈর্ঘ্য"] },
          { id: "free_delivery", label: t("Free delivery", "मुफ्त डिलीवरी", "ফ্রি ডেলিভারি"), aka: ["delivery", "डिलीवरी", "ডেলিভারি"] },
          { id: "free_engineering", label: t("Free engineering support", "मुफ्त इंजीनियरिंग सपोर्ट", "ফ্রি ইঞ্জিনিয়ারিং সাপোর্ট"), aka: ["engineering", "इंजीनियरिंग", "ইঞ্জিনিয়ারিং"] },
          { id: "after_sales", label: t("After-sales service", "बिक्री के बाद सेवा", "বিক্রির পরের সেবা"), aka: ["after sales", "service", "सर्विस", "সার্ভিস"] },
          { id: "uphaar_utsav", label: t("Uphaar Utsav", "उपहार उत्सव", "উপহার উৎসব"), aka: ["uphaar", "upahar", "उपहार", "উপহার", "gift"] },
        ],
      },
    },
    {
      id: "response",
      ask: t("How did the IHB respond?", "IHB ने क्या जवाब दिया?", "IHB কী সাড়া দিলেন?"),
      hint: t("Enquired more / Agreed to buy / Will confirm / Neutral / Rejected (reason)", "और पूछताछ की / खरीदने को राज़ी / बाद में बताएंगे / तटस्थ / मना किया (कारण)", "আরও জানতে চাইলেন / কিনতে রাজি / পরে জানাবেন / নিরপেক্ষ / না বললেন (কারণ)"),
      shape: {
        type: "choice",
        options: [
          { id: "enquired", label: t("Enquired more", "और पूछताछ की", "আরও জানতে চাইলেন"), aka: ["enquir", "inquir", "पूछ", "জানতে"] },
          { id: "agreed", label: t("Agreed to buy", "खरीदने को राज़ी", "কিনতে রাজি"), aka: ["agreed", "will buy", "राज़ी", "राजी", "রাজি"] },
          { id: "will_confirm", label: t("Will confirm", "बाद में बताएंगे", "পরে জানাবেন"), aka: ["confirm", "बताएंगे", "জানাবেন"] },
          { id: "neutral", label: t("Neutral", "तटस्थ", "নিরপেক্ষ"), aka: ["neutral", "तटस्थ", "নিরপেক্ষ"] },
          { id: "rejected", label: t("Rejected", "मना किया", "না বললেন"), aka: ["reject", "मना", "না বলেছে"], detail: true },
        ],
      },
    },
    nextDate,
  ],

  influencer: [
    met(PERSON_HINT.influencer),
    {
      id: "status",
      ask: t("Is he an active, inactive or prospective influencer?", "वह सक्रिय, निष्क्रिय या संभावित इन्फ्लुएंसर है?", "উনি সক্রিয়, নিষ্ক্রিয় না সম্ভাব্য ইনফ্লুয়েন্সার?"),
      hint: t("Active / Inactive / Prospective", "सक्रिय / निष्क्रिय / संभावित", "সক্রিয় / নিষ্ক্রিয় / সম্ভাব্য"),
      shape: {
        type: "choice",
        options: [
          { id: "active", label: t("Active", "सक्रिय", "সক্রিয়"), aka: ["active", "सक्रिय", "এক্টিভ", "সক্রিয়"] },
          { id: "inactive", label: t("Inactive", "निष्क्रिय", "নিষ্ক্রিয়"), aka: ["inactive", "निष्क्रिय", "নিষ্ক্রিয়"] },
          { id: "prospective", label: t("Prospective", "संभावित", "সম্ভাব্য"), aka: ["prospect", "new", "संभावित", "নতুন", "সম্ভাব্য"] },
        ],
      },
    },
    {
      id: "sites",
      ask: t("How many sites is he working on now?", "वह अभी कितनी साइटों पर काम कर रहा है?", "উনি এখন কতগুলো সাইটে কাজ করছেন?"),
      hint: t("Number of sites", "साइटों की संख्या", "সাইটের সংখ্যা"),
      shape: { type: "count" },
    },
    {
      id: "sites_elegant",
      ask: t("On how many of those sites is he using Elegant?", "उनमें से कितनी साइटों पर Elegant इस्तेमाल हो रहा है?", "তার মধ্যে কতগুলো সাইটে Elegant ব্যবহার হচ্ছে?"),
      hint: t("Number of sites", "साइटों की संख्या", "সাইটের সংখ্যা"),
      shape: { type: "count" },
    },
    {
      id: "leads",
      ask: t("How many leads did you collect?", "आपने कितनी लीड इकट्ठा कीं?", "আপনি কতগুলো লিড পেলেন?"),
      hint: t("Number of leads", "लीड की संख्या", "লিডের সংখ্যা"),
      shape: { type: "count" },
    },
    {
      id: "agreed",
      ask: t("Did he agree to work with Elegant?", "क्या वह Elegant के साथ काम करने को राज़ी हुआ?", "উনি কি Elegant-এর সাথে কাজ করতে রাজি হলেন?"),
      hint: t("Yes / No", "हाँ / नहीं", "হ্যাঁ / না"),
      shape: { type: "yesno" },
      when: { q: "status", in: ["inactive", "prospective"] },
    },
  ],

  prospect: [
    met(PERSON_HINT.counter),
    {
      id: "is_prospective",
      ask: t("Is this a prospective counter?", "क्या यह एक संभावित काउंटर है?", "এটা কি একটা সম্ভাব্য কাউন্টার?"),
      hint: t("Yes / No", "हाँ / नहीं", "হ্যাঁ / না"),
      shape: { type: "yesno" },
    },
    {
      id: "brands",
      ask: t("What are the major brands at the counter?", "काउंटर पर मुख्य ब्रांड कौन से हैं?", "কাউন্টারে প্রধান ব্র্যান্ড কোনগুলো?"),
      hint: t("Shyam / Captain / SRMB / Others", "श्याम / कैप्टन / SRMB / अन्य", "শ্যাম / ক্যাপ্টেন / SRMB / অন্যান্য"),
      shape: { type: "multi", options: BRANDS },
    },
    {
      id: "monthly",
      ask: t("How much steel does he sell per month?", "वह हर महीने कितना स्टील बेचता है?", "উনি মাসে কত স্টিল বিক্রি করেন?"),
      hint: t("In MT or kg", "MT या किलो में", "MT বা কেজিতে"),
      shape: { type: "quantity" },
    },
    {
      id: "interest",
      ask: t("Was he interested in an Elegant dealership or retailership?", "क्या वह Elegant डीलरशिप या रिटेलरशिप में रुचि रखता है?", "উনি কি Elegant ডিলারশিপ বা রিটেলারশিপে আগ্রহী?"),
      hint: t("Interested / Neutral / Not interested", "रुचि है / तटस्थ / रुचि नहीं", "আগ্রহী / নিরপেক্ষ / আগ্রহী নন"),
      shape: {
        type: "choice",
        options: [
          { id: "interested", label: t("Interested", "रुचि है", "আগ্রহী"), aka: ["interested", "रुचि", "আগ্রহী"] },
          { id: "neutral", label: t("Neutral", "तटस्थ", "নিরপেক্ষ"), aka: ["neutral", "तटस्थ", "নিরপেক্ষ"] },
          { id: "not_interested", label: t("Not interested", "रुचि नहीं", "আগ্রহী নন"), aka: ["not interested", "रुचि नहीं", "আগ্রহী নন", "আগ্রহ নেই"] },
        ],
      },
    },
    nextDate,
  ],

  dealer: [
    met(PERSON_HINT.counter),
    {
      id: "order",
      ask: t("Did you receive an order?", "क्या आपको ऑर्डर मिला?", "আপনি কি অর্ডার পেলেন?"),
      hint: t("If yes, the volume; if no, the reason", "हाँ तो कितना, नहीं तो कारण", "হ্যাঁ হলে কত, না হলে কারণ"),
      shape: { type: "yesno", ifYes: "mt", ifNo: "reason" },
    },
    {
      id: "payment",
      ask: t("Did you collect payment?", "क्या आपने पेमेंट लिया?", "আপনি কি পেমেন্ট নিলেন?"),
      hint: t("If yes, the amount; if no, the reason", "हाँ तो कितनी रकम, नहीं तो कारण", "হ্যাঁ হলে কত টাকা, না হলে কারণ"),
      shape: { type: "yesno", ifYes: "inr", ifNo: "reason" },
    },
    {
      id: "complaint",
      ask: t("Did you hear any complaint?", "क्या कोई शिकायत सुनी?", "কোনো অভিযোগ শুনলেন?"),
      hint: t("Delivery / Quality / High stock / Market / Support / Others / No complaint", "डिलीवरी / क्वालिटी / ज़्यादा स्टॉक / मार्केट / सपोर्ट / अन्य / कोई शिकायत नहीं", "ডেলিভারি / কোয়ালিটি / বেশি স্টক / মার্কেট / সাপোর্ট / অন্যান্য / কোনো অভিযোগ নেই"),
      shape: {
        type: "choice",
        options: [
          { id: "none", label: t("No complaint", "कोई शिकायत नहीं", "কোনো অভিযোগ নেই"), aka: ["no complaint", "none", "nothing", "कोई नहीं", "শিকায়ত নেই", "অভিযোগ নেই"] },
          { id: "delivery", label: t("Delivery", "डिलीवरी", "ডেলিভারি"), aka: ["delivery", "डिलीवरी", "ডেলিভারি"] },
          { id: "quality", label: t("Quality", "क्वालिटी", "কোয়ালিটি"), aka: ["quality", "क्वालिटी", "কোয়ালিটি", "মান"] },
          { id: "high_stock", label: t("High stock", "ज़्यादा स्टॉक", "বেশি স্টক"), aka: ["stock", "स्टॉक", "স্টক"] },
          { id: "market", label: t("Market", "मार्केट", "মার্কেট"), aka: ["market", "मार्केट", "বাজার", "মার্কেট"] },
          { id: "support", label: t("Support", "सपोर्ट", "সাপোর্ট"), aka: ["support", "सपोर्ट", "সাপোর্ট"] },
          { id: "others", label: t("Others", "अन्य", "অন্যান্য"), aka: ["other", "अन्य", "অন্য"] },
        ],
      },
    },
    {
      id: "complaint_detail",
      ask: t("What was the specific complaint?", "शिकायत असल में क्या थी?", "অভিযোগটা ঠিক কী ছিল?"),
      hint: t("In one line", "एक लाइन में", "এক লাইনে"),
      shape: { type: "text" },
      when: { q: "complaint", in: ["delivery", "quality", "high_stock", "market", "support", "others"] },
    },
    {
      id: "follow_what",
      ask: t("What should you follow up on next?", "अगली बार किस बात का फॉलो-अप करना है?", "পরের বার কী নিয়ে ফলো-আপ করবেন?"),
      hint: t("Payment / Order", "पेमेंट / ऑर्डर", "পেমেন্ট / অর্ডার"),
      shape: {
        type: "multi",
        options: [
          { id: "payment", label: t("Payment", "पेमेंट", "পেমেন্ট"), aka: ["payment", "पेमेंट", "पैसा", "পেমেন্ট", "টাকা"] },
          { id: "order", label: t("Order", "ऑर्डर", "অর্ডার"), aka: ["order", "ऑर्डर", "অর্ডার"] },
        ],
      },
    },
    nextDate,
  ],
};

// ------------------------------------------------------------------ the flow --

/** The questions this rep will be asked, given the answers so far (skip rules applied). */
export function applicable(kind: Kind, answers: Record<string, AnswerValue | undefined>): Question[] {
  return QUESTIONS[kind].filter((q) => !q.when || (answers[q.when.q]?.choice !== undefined && q.when.in.includes(answers[q.when.q]!.choice!)));
}

export function questionById(kind: Kind, id: string): Question | undefined {
  return QUESTIONS[kind].find((q) => q.id === id);
}

export const isKind = (v: unknown): v is Kind => typeof v === "string" && (KINDS as readonly string[]).includes(v);
export const isLang = (v: unknown): v is Lang => typeof v === "string" && (LANGS as readonly string[]).includes(v);

// ---------------------------------------------------------------- validation --

const MAX_TEXT = 300;
const clean = (s: unknown, max = MAX_TEXT): string | undefined => {
  if (typeof s !== "string") return undefined;
  const v = s.replace(/\s+/g, " ").trim();
  return v ? v.slice(0, max) : undefined;
};
const num = (n: unknown): number | undefined => (typeof n === "number" && Number.isFinite(n) ? n : typeof n === "string" && n.trim() !== "" && Number.isFinite(Number(n)) ? Number(n) : undefined);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function realDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export type Checked = { ok: true; value: AnswerValue } | { ok: false; value: AnswerValue; missing: Missing };
/** What is still needed, so the page can ask for exactly that. */
export type Missing = "name" | "choice" | "choices" | "detail" | "number" | "unit" | "yes" | "date" | "date_range" | "text";

/**
 * Keeps only the fields this question uses, tidied (trimmed, numbers as numbers, ids that exist), and says what is
 * still missing. Run on the AI's reading, on taps, and again on the server before anything is saved.
 */
export function check(q: Question, raw: AnswerValue | null | undefined, today: string): Checked {
  const r = raw ?? {};
  const s = q.shape;
  const fail = (value: AnswerValue, missing: Missing): Checked => ({ ok: false, value, missing });
  switch (s.type) {
    case "person": {
      const value: AnswerValue = { name: clean(r.name, 120), location: clean(r.location, 120) };
      return value.name ? { ok: true, value } : fail(value, "name");
    }
    case "choice": {
      const opt = s.options.find((o) => o.id === r.choice);
      const value: AnswerValue = { choice: opt?.id, detail: opt?.detail ? clean(r.detail) : undefined };
      if (!opt) return fail(value, "choice");
      return opt.detail && !value.detail ? fail(value, "detail") : { ok: true, value };
    }
    case "multi": {
      const ids = [...new Set(Array.isArray(r.choices) ? r.choices : [])].filter((id) => s.options.some((o) => o.id === id));
      const exclusive = ids.find((id) => s.options.find((o) => o.id === id)?.exclusive);
      const choices = exclusive ? [exclusive] : ids;
      const needsDetail = choices.some((id) => s.options.find((o) => o.id === id)?.detail);
      const value: AnswerValue = { choices, detail: needsDetail ? clean(r.detail) : undefined };
      if (!choices.length) return fail(value, "choices");
      return needsDetail && !value.detail ? fail(value, "detail") : { ok: true, value };
    }
    case "quantity": {
      const n = num(r.number);
      const unit = r.unit === "Kg" ? "Kg" : r.unit === "MT" ? "MT" : undefined;
      const value: AnswerValue = { number: n, unit };
      if (n === undefined || n < 0 || n > 100_000) return fail(value, "number");
      return unit ? { ok: true, value } : fail(value, "unit");
    }
    case "count": {
      const n = num(r.number);
      const value: AnswerValue = { number: n };
      return n !== undefined && Number.isInteger(n) && n >= 0 && n <= 10_000 ? { ok: true, value } : fail(value, "number");
    }
    case "yesno": {
      if (typeof r.yes !== "boolean") return fail({}, "yes");
      const follow = r.yes ? s.ifYes : s.ifNo;
      const value: AnswerValue = { yes: r.yes };
      if (follow === "reason") {
        value.detail = clean(r.detail);
        return value.detail ? { ok: true, value } : fail(value, "detail");
      }
      if (follow === "mt" || follow === "inr") {
        const n = num(r.number);
        value.number = n;
        value.unit = follow === "inr" ? "INR" : r.unit === "Kg" ? "Kg" : "MT";
        const max = follow === "inr" ? 100_000_000 : 100_000;
        return n !== undefined && n > 0 && n <= max ? { ok: true, value } : fail(value, "number");
      }
      return { ok: true, value };
    }
    case "date": {
      const date = typeof r.date === "string" && realDate(r.date) ? r.date : undefined;
      const value: AnswerValue = { date };
      if (!date) return fail(value, "date");
      // A follow-up date: from a week ago (a late report) to a year ahead.
      const days = (Date.parse(date) - Date.parse(today)) / 86_400_000;
      return days >= -7 && days <= 366 ? { ok: true, value } : fail(value, "date_range");
    }
    case "text": {
      const value: AnswerValue = { text: clean(r.text) };
      return value.text ? { ok: true, value } : fail(value, "text");
    }
  }
}

// ------------------------------------------------------------ words for values --

const YES: Text = t("Yes", "हाँ", "হ্যাঁ");
const NO: Text = t("No", "नहीं", "না");
const UNIT_WORD: Record<"MT" | "Kg", Text> = { MT: t("MT", "MT", "MT"), Kg: t("kg", "किलो", "কেজি") };
const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN", bn: "bn-IN" };

export function formatNumber(n: number, lang: Lang): string {
  return new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 3 }).format(n);
}
export function formatDate(iso: string, lang: Lang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}
const rupees = (n: number, lang: Lang) => `₹${new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 0 }).format(n)}`;

/** An answer in words, in the rep's language (what they confirm) or in English (what head office reads). */
export function describe(q: Question, v: AnswerValue, lang: Lang): string {
  const s = q.shape;
  const label = (opts: Option[], id: string) => opts.find((o) => o.id === id)?.label[lang] ?? id;
  switch (s.type) {
    case "person":
      return [v.name, v.location].filter(Boolean).join(", ");
    case "choice":
      return v.choice ? `${label(s.options, v.choice)}${v.detail ? ` (${v.detail})` : ""}` : "";
    case "multi":
      return (v.choices ?? []).map((id) => label(s.options, id)).join(", ") + (v.detail ? ` (${v.detail})` : "");
    case "quantity":
      return v.number !== undefined && v.unit && v.unit !== "INR" ? `${formatNumber(v.number, lang)} ${UNIT_WORD[v.unit][lang]}` : "";
    case "count":
      return v.number !== undefined ? formatNumber(v.number, lang) : "";
    case "yesno": {
      if (v.yes === undefined) return "";
      const head = (v.yes ? YES : NO)[lang];
      if (v.detail) return `${head}: ${v.detail}`;
      if (v.number !== undefined) return `${head}: ${v.unit === "INR" ? rupees(v.number, lang) : `${formatNumber(v.number, lang)} ${UNIT_WORD[v.unit === "Kg" ? "Kg" : "MT"][lang]}`}`;
      return head;
    }
    case "date":
      return v.date ? formatDate(v.date, lang) : "";
    case "text":
      return v.text ?? "";
  }
}

/** Tonnes, whatever unit was said (for totals and the ML). */
export function toTonnes(v: AnswerValue): number | null {
  if (v.number === undefined || v.unit === "INR") return null;
  return v.unit === "Kg" ? v.number / 1000 : v.number;
}

/**
 * The whole debrief as plain English lines ("Question: answer"), for head office, the export and the ML. Built only
 * from the confirmed values, so it says nothing the rep did not confirm.
 */
export function summaryLines(kind: Kind, answers: Answer[]): string[] {
  const byQ = Object.fromEntries(answers.map((a) => [a.q, a.value]));
  return applicable(kind, byQ).flatMap((q) => {
    const v = byQ[q.id];
    return v ? [`${q.ask.en} ${describe(q, v, "en")}`] : [];
  });
}

// --------------------------------------------------------- offline understanding --

const DIGITS: Record<string, string> = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9", "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4", "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9" };
const latinDigits = (s: string) => s.replace(/[०-९০-৯]/g, (d) => DIGITS[d] ?? d);
const YES_WORDS = ["yes", "yeah", "haan", "han", "ha", "ji", "हाँ", "हां", "हा", "जी", "হ্যাঁ", "হাঁ", "হ্যা", "হা"];
const NO_WORDS = ["no", "nahi", "nahin", "na", "नहीं", "नही", "ना", "না", "নাহ"];

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * A typed answer read without the AI (when no AI key is set): option words, yes/no words in all three languages,
 * the first number with "kg" or "MT", and dates as 2026-12-09, 9/12/2026, today or tomorrow. Anything it cannot read
 * is left out, and `check` then says what is missing.
 */
export function readTyped(q: Question, text: string, today: string): AnswerValue {
  const raw = latinDigits(text).trim();
  const low = raw.toLowerCase();
  const words = low.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const hasWord = (list: string[]) => list.some((w) => words.includes(w));
  const n = /(\d+(?:[.,]\d+)?)/.exec(raw.replace(/(?<=\d),(?=\d{2,3}(?!\d))/g, ""));
  const number = n ? Number(n[1].replace(",", ".")) : undefined;
  const matches = (o: Option) => [o.id.replace(/_/g, " "), ...Object.values(o.label).map((l) => l.toLowerCase()), ...(o.aka ?? [])].some((w) => w && low.includes(w.toLowerCase()));
  const s = q.shape;
  switch (s.type) {
    case "person": {
      const [name, ...rest] = raw.split(/[,،]/);
      return { name: name?.trim(), location: rest.join(",").trim() || undefined };
    }
    case "choice": {
      const byNumber = number !== undefined && Number.isInteger(number) && number >= 1 && number <= s.options.length ? s.options[number - 1] : undefined;
      const opt = [...s.options].sort((a, b) => Number(Boolean(b.exclusive)) - Number(Boolean(a.exclusive))).find(matches) ?? byNumber;
      return { choice: opt?.id, detail: opt?.detail ? raw : undefined };
    }
    case "multi": {
      const choices = s.options.filter(matches).map((o) => o.id);
      return { choices, detail: choices.some((id) => s.options.find((o) => o.id === id)?.detail) ? raw : undefined };
    }
    case "quantity":
      return { number, unit: /\bkg\b|kilo|किलो|কেজি/.test(low) ? "Kg" : number !== undefined ? "MT" : undefined };
    case "count":
      return { number };
    case "yesno": {
      const yes = hasWord(YES_WORDS) ? true : hasWord(NO_WORDS) ? false : undefined;
      const follow = yes === undefined ? undefined : yes ? s.ifYes : s.ifNo;
      const detail = follow === "reason" ? raw.replace(/^\s*(\S+)[\s,:.-]+/, "").trim() || undefined : undefined;
      return { yes, number: follow === "mt" || follow === "inr" ? number : undefined, unit: follow === "inr" ? "INR" : follow === "mt" ? (/\bkg\b|kilo|किलो|কেজি/.test(low) ? "Kg" : "MT") : undefined, detail };
    }
    case "date": {
      if (/today|aaj|आज|আজ/.test(low)) return { date: today };
      if (/day after tomorrow|parso|परसों|পরশু/.test(low)) return { date: addDays(today, 2) };
      if (/tomorrow|kal|कल|কাল/.test(low)) return { date: addDays(today, 1) };
      const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(raw);
      if (iso) return { date: `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}` };
      const dmy = /(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?/.exec(raw);
      if (dmy) {
        const year = dmy[3] ? (dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]) : today.slice(0, 4);
        return { date: `${year}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` };
      }
      return {};
    }
    case "text":
      return { text: raw };
  }
}

/** Today's date in India (YYYY-MM-DD), for follow-up dates. */
export function todayInIndia(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}
