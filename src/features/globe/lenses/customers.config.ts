/**
 * How each row of `CUSTOMER LIST.xlsx` (the all-India dealer and distributor list) lands on the globe. Read by
 * scripts/globe/fetch-india-osm.mts and scripts/globe/build-customers.mts. This file only says WHERE a row belongs;
 * it never adds, drops, merges or changes a customer. Every one of the sheet's rows is kept, repeats included.
 */

export interface CustomerStateRule {
  /** The state's name as the map shows it. */
  name: string;
  /** ISO 3166-2 codes the state's OpenStreetMap relation may carry (OSM still uses some older codes). */
  iso: string[];
}

export type CustomerDistrictKind =
  /** The sheet's district name is the map's district name. */
  | "same"
  /** The same district, written differently. */
  | "spelling"
  /** A sales area, not a district: its rows are placed in the district that contains it. */
  | "sales-area"
  /** A West Bengal district: the same name; its outline is in the West Bengal download, data/raw/osm. */
  | "west-bengal";

export interface CustomerDistrictRule {
  /** The district's name on the map. */
  district: string;
  /** The OpenStreetMap relation drawn for it. */
  osmRelation: number;
  kind: CustomerDistrictKind;
  note: string | null;
}

export interface CustomersConfig {
  sheet: {
    file: string;
    columns: {
      serial: string;
      parentId: string;
      erpId: string;
      owner: string;
      phone: string;
      block: string;
      district: string;
      state: string;
      type: string;
      firm: string;
      stateHead: string;
      rsmAsm: string;
      soAso: string;
      meSe: string;
    };
  };
  /** Keyed by the sheet's state name, exactly as written (trimmed, upper-cased). */
  states: Record<string, CustomerStateRule>;
  /** Keyed by "STATE|DISTRICT", the sheet's names trimmed and upper-cased. */
  districts: Record<string, CustomerDistrictRule>;
}

const same = (district: string, osmRelation: number): CustomerDistrictRule => ({ district, osmRelation, kind: "same", note: null });
/** A West Bengal district: its outline is already in the West Bengal download, data/raw/osm, so it is not downloaded again. */
const westBengal = (district: string, osmRelation: number): CustomerDistrictRule => ({ district, osmRelation, kind: "west-bengal", note: null });

export const CUSTOMERS_CONFIG: CustomersConfig = {
  sheet: {
    file: "CUSTOMER LIST.xlsx",
    columns: {
      serial: "SL.NO",
      parentId: "PARENT ID",
      erpId: "CUSTOMER ERP ID",
      owner: "CUSTOMER NAME",
      phone: "CUSTOMER CONTACT",
      block: "CUSTOMER BLOCK",
      district: "CUSTOMER_DISTRICT",
      state: "CUSTOMER STATE",
      type: "CUSTOMER TYPE",
      firm: "FIRM NAME",
      stateHead: "STATE HEAD",
      rsmAsm: "RSM / ASM",
      soAso: "SO / ASO",
      meSe: "ME / SE",
    },
  },

  states: {
    ASSAM: { name: "Assam", iso: ["IN-AS"] },
    BIHAR: { name: "Bihar", iso: ["IN-BR"] },
    GUJARAT: { name: "Gujarat", iso: ["IN-GJ"] },
    HARYANA: { name: "Haryana", iso: ["IN-HR"] },
    JHARKHAND: { name: "Jharkhand", iso: ["IN-JH"] },
    "MADHYA PRADESH": { name: "Madhya Pradesh", iso: ["IN-MP"] },
    ODISHA: { name: "Odisha", iso: ["IN-OD", "IN-OR"] },
    PUNJAB: { name: "Punjab", iso: ["IN-PB"] },
    RAJASTHAN: { name: "Rajasthan", iso: ["IN-RJ"] },
    TRIPURA: { name: "Tripura", iso: ["IN-TR"] },
    "UTTAR PRADESH": { name: "Uttar Pradesh", iso: ["IN-UP"] },
    UTTARAKHAND: { name: "Uttarakhand", iso: ["IN-UK", "IN-UT"] },
    "WEST BENGAL": { name: "West Bengal", iso: ["IN-WB"] },
  },

  districts: {
    "ASSAM|BARPETA": same("Barpeta", 1791158),
    "ASSAM|BONGAIGAON": same("Bongaigaon", 1791154),
    "ASSAM|CACHAR": same("Cachar", 2025971),
    "ASSAM|DHUBRI": same("Dhubri", 2025887),
    "ASSAM|KAMRUP": same("Kamrup", 1791256),
    "ASSAM|KOKRAJHAR": same("Kokrajhar", 1789229),
    "ASSAM|MORIGAON": { district: "Marigaon", osmRelation: 2025921, kind: "spelling", note: "the map spells it Marigaon" },
    "ASSAM|NAGAON": same("Nagaon", 2025972),
    "ASSAM|SONITPUR": same("Sonitpur", 2026041),
    "BIHAR|AURANGABAD": same("Aurangabad", 1963166),
    "BIHAR|BEGUSARAI": same("Begusarai", 1963174),
    "BIHAR|BHAGALPUR": same("Bhagalpur", 1960212),
    "BIHAR|DARBHANGA": same("Darbhanga", 1568263),
    "BIHAR|GAYA": same("Gaya", 1963167),
    "BIHAR|GAYA - GT ROAD": { district: "Gaya", osmRelation: 1963167, kind: "sales-area", note: "a sales area along the GT Road, in Gaya district" },
    "BIHAR|JEHANABAD": same("Jehanabad", 1963165),
    "BIHAR|KAIMUR": same("Kaimur", 1963163),
    "BIHAR|KATIHAR": same("Katihar", 1791527),
    "BIHAR|KISHANGANJ": same("Kishanganj", 1790780),
    "BIHAR|MADHEPURA": same("Madhepura", 1960214),
    "BIHAR|MUZAFFARPUR": same("Muzaffarpur", 1960284),
    "BIHAR|NALANDA": same("Nalanda", 1963173),
    "BIHAR|NAWADA": same("Nawada", 1963176),
    "BIHAR|PATNA": same("Patna", 1960296),
    "BIHAR|PURBA CHAMPARAN": { district: "East Champaran", osmRelation: 1775673, kind: "spelling", note: "Purba Champaran is East Champaran" },
    "BIHAR|PURNEA": { district: "Purnia", osmRelation: 1960187, kind: "spelling", note: "the map spells it Purnia" },
    "BIHAR|ROHTAS": same("Rohtas", 1963164),
    "BIHAR|SAHARSA": same("Saharsa", 1568262),
    "BIHAR|SARAN": same("Saran", 1960276),
    "BIHAR|SHEOHAR": same("Sheohar", 1960150),
    "BIHAR|SITAMARHI": same("Sitamarhi", 1568265),
    "BIHAR|SIWAN": same("Siwan", 1960265),
    "BIHAR|SUPAUL": same("Supaul", 1568264),
    "BIHAR|VAISHALI": same("Vaishali", 1960289),
    "GUJARAT|BHAVNAGAR": same("Bhavnagar", 8259844),
    "HARYANA|AMBALA": same("Ambala", 1942687),
    "HARYANA|BHIWANI": same("Bhiwani", 1942977),
    "HARYANA|HISAR": same("Hisar", 1942921),
    "HARYANA|KAITHAL": same("Kaithal", 1942913),
    "HARYANA|KARNAL": same("Karnal", 1942858),
    "HARYANA|PANIPAT": same("Panipat", 1942866),
    "HARYANA|REWARI": same("Rewari", 1942991),
    "HARYANA|ROHTAK": same("Rohtak", 1942937),
    "HARYANA|SONIPAT": same("Sonipat", 1942904),
    "HARYANA|YAMUNANAGAR": same("Yamunanagar", 5385295),
    "JHARKHAND|CHATRA": same("Chatra", 1971807),
    "JHARKHAND|DUMKA": same("Dumka", 1972071),
    "JHARKHAND|GIRIDIH": same("Giridih", 1972052),
    "JHARKHAND|GUMLA": same("Gumla", 1972015),
    "JHARKHAND|HAZARIBAGH": same("Hazaribagh", 1972022),
    "JHARKHAND|KODERMA": { district: "Kodarma", osmRelation: 1971808, kind: "spelling", note: "the map spells it Kodarma" },
    "JHARKHAND|LOHARDAGA": same("Lohardaga", 1972016),
    "JHARKHAND|RAMGARH": same("Ramgarh", 9527598),
    "JHARKHAND|RANCHI": same("Ranchi", 1972023),
    "MADHYA PRADESH|BHOPAL": same("Bhopal", 1976080),
    "MADHYA PRADESH|INDORE": same("Indore", 1976160),
    "MADHYA PRADESH|MORENA": same("Morena", 1973951),
    "MADHYA PRADESH|RAISEN": same("Raisen", 1976221),
    "MADHYA PRADESH|RAJGARH": same("Rajgarh", 1976132),
    "MADHYA PRADESH|RATLAM": same("Ratlam", 1976133),
    "ODISHA|ANUGUL": { district: "Angul", osmRelation: 1984462, kind: "spelling", note: "the map spells it Angul" },
    "ODISHA|BALASORE": { district: "Baleshwar", osmRelation: 1984480, kind: "spelling", note: "Balasore is the older name of Baleshwar district" },
    "ODISHA|CUTTACK": same("Cuttack", 1984452),
    "ODISHA|JAJPUR": same("Jajpur", 1984464),
    "ODISHA|NAYAGARH": same("Nayagarh", 1984066),
    "PUNJAB|FATEHGARH SAHIB": same("Fatehgarh Sahib", 1948489),
    "PUNJAB|SAHIBZADA AJIT SINGH NAGAR": same("Sahibzada Ajit Singh Nagar", 9513166),
    "RAJASTHAN|ALWAR": same("Alwar", 1950060),
    "RAJASTHAN|BHARATPUR": same("Bharatpur", 1950061),
    "RAJASTHAN|CHURU": same("Churu", 1949098),
    "RAJASTHAN|DAUSA": same("Dausa", 1950072),
    "RAJASTHAN|JAIPUR": same("Jaipur", 1950062),
    "RAJASTHAN|JHUNJHUNU": same("Jhunjhunu", 1949106),
    "RAJASTHAN|SAWAI MADHOPUR": same("Sawai Madhopur", 1950075),
    "TRIPURA|NORTH TRIPURA": same("North Tripura", 2026469),
    "TRIPURA|SOUTH TRIPURA": same("South Tripura", 2026470),
    "TRIPURA|WEST TRIPURA": same("West Tripura", 2026460),
    "UTTAR PRADESH|AYODHYA": same("Ayodhya", 1959788),
    "UTTAR PRADESH|BIJNOR": same("Bijnor", 1958009),
    "UTTAR PRADESH|CHANDAULI": same("Chandauli", 1959911),
    "UTTAR PRADESH|CHITRAKOOT": same("Chitrakoot", 9538920),
    "UTTAR PRADESH|DEORIA": same("Deoria", 1959870),
    "UTTAR PRADESH|GHAZIPUR": same("Ghazipur", 1959871),
    "UTTAR PRADESH|GORAKHPUR": same("Gorakhpur", 1959872),
    "UTTAR PRADESH|KANPUR NAGAR": same("Kanpur Nagar", 1959036),
    "UTTAR PRADESH|KUSHINAGAR": same("Kushinagar", 1958983),
    "UTTAR PRADESH|MAHARAJGANJ": { district: "Mahrajganj", osmRelation: 1958984, kind: "spelling", note: "the map spells it Mahrajganj" },
    "UTTAR PRADESH|PRAYAGRAJ": same("Prayagraj", 1959819),
    "UTTAR PRADESH|SIDDHARTH NAGAR": { district: "Siddharthnagar", osmRelation: 1958967, kind: "spelling", note: "the map writes it Siddharthnagar" },
    "UTTAR PRADESH|VARANASI": same("Varanasi", 1959916),
    "UTTARAKHAND|HARIDWAR": same("Haridwar", 374978),
    "WEST BENGAL|DARJEELING": westBengal("Darjeeling", 1790779),
  },
};
