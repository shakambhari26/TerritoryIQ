/**
 * How each row of `WEST BENGAL RETAIL NETWORK DEALER LIST & PERFORMANCE.xlsx` lands on the globe. Read by
 * scripts/globe/build-network.mts (rules explained in network-config.ts). This file only says WHERE a dealer belongs
 * and WHO its primary-sales name is in the team sheet; it never adds, drops or changes a dealer.
 *
 * Evidence used, so every line can be checked:
 *   LGD    the official village / gram-panchayat to block mapping, data-source/village_gram_panchayat_mapping_west_bengal.xls
 *   team   where the dealer's primary-sales employee works in the area-mapping sheet (the sales lens)
 *   map    the OpenStreetMap block outline the sales lens already uses
 */

import type { NetworkConfig, PlaceAlias } from "./network-config.ts";

const spelling = (place: string): PlaceAlias => ({ place, kind: "spelling", note: "spelling differs between the dealer sheet and the map" });
const moved = (place: string, district: string, note: string): PlaceAlias => ({ place, district, kind: "moved", note });

export const DEALERS_CONFIG: NetworkConfig = {
  sheet: {
    file: "WEST BENGAL RETAIL NETWORK DEALER LIST & PERFORMANCE.xlsx",
    // EMPLOYEE_ is the sales person whose sales volume the month columns are.
    columns: { district: "DISTRICT", block: "BLOCK", name: "DEALER NAME", status: "STATUS", employee: "EMPLOYEE_", fy: "FY" },
    // One sales-volume column per month (APR, MAY, JUNE, JULY, AUGUST, SEPTEMBER, OCTOBER).
    monthHeader: /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*$/,
    blankHeaders: {
      N: { header: "NOVEMBER", note: "the column after OCTOBER has no header; the sheet's owner confirmed it is November (2026-11-24)" },
    },
  },

  places: {
    districts: {
      ALIPURDUAR: "Alipurduar",
      BANKURA: "Bankura",
      BIRBHUM: "Birbhum",
      COOCHBEHAR: "Cooch Behar",
      "DAKHIN DINAJPUR": "Dakshin Dinajpur",
      "EAST BURDWAN": "Purba Bardhaman",
      "EAST MIDNAPORE": "Purba Medinipur",
      HOOGHLY: "Hooghly",
      HOWRAH: "Howrah",
      JALPAIGURI: "Jalpaiguri",
      JHARGRAM: "Jhargram",
      MALDA: "Malda",
      MURSHIDABAD: "Murshidabad",
      NADIA: "Nadia",
      "NORTH 24 PARGANAS": "North 24 Parganas",
      PURULIYA: "Purulia",
      // SILIGURI is a sales region, not a district: its places are in Darjeeling, except Rajganj (moved below).
      SILIGURI: "Darjeeling",
      "SOUTH 24 PARGANAS": "South 24 Parganas",
      "UTTAR DINAJPUR": "Uttar Dinajpur",
      "WEST BURDWAN": "Paschim Bardhaman",
      "WEST MIDNAPORE": "Paschim Medinipur",
    },

    aliases: {
      // Spelling only: the same block, written differently.
      "ALIPURDUAR|MADARIHUT": spelling("Madarihat-Birpara"),
      "BANKURA|JAIPUR": spelling("Joypur"),
      "BANKURA|KOTOLPUR": spelling("Kotulpur"),
      "BANKURA|SHIMLAPAL": spelling("Simlapal"),
      "BIRBHUM|BOLPUR SANTINIKETAN": spelling("Bolpur-Sriniketan"),
      "BIRBHUM|KHOYRASOLE": spelling("Khoyrasol"),
      "BIRBHUM|LABHPUR": spelling("Labpur"),
      "BIRBHUM|MD. BAZAR": spelling("Mohammad Bazar"),
      "COOCHBEHAR|TOOFANGANJ 1": spelling("Tufanganj-I"),
      "DAKHIN DINAJPUR|BANSHIYARI": spelling("Bansihari"),
      "EAST BURDWAN|AUSHGRAM-1": spelling("Ausgram-I"),
      "EAST BURDWAN|AUSHGRAM-2": spelling("Ausgram-II"),
      "EAST BURDWAN|BARDHAMAN-2": spelling("Burdwan-II"),
      "EAST BURDWAN|MONGOLKOT": spelling("Mangalkote"),
      "EAST BURDWAN|MONTESWAR": spelling("Manteswar"),
      "HOOGHLY|CHANDITOLA - 1": spelling("Chanditala-I"),
      "HOOGHLY|HARIPAUL": spelling("Haripal"),
      "HOOGHLY|MAGRA-CHINSURAH": spelling("Chinsurah-Magra"),
      "HOOGHLY|POOLBA": spelling("Polba-Dadpur"),
      "HOOGHLY|SERAMPORE": spelling("Serampore-Uttarpara"),
      "HOOGHLY|TARAKESHWAR": spelling("Tarakeswar"),
      "HOWRAH|BALLY JAGACHA": spelling("Bally-Jagachha"),
      "MALDA|BAMONGOLA": spelling("Bamangola"),
      "MALDA|CHACHOL-1": spelling("Chanchal-I"),
      "MURSHIDABAD|BEHRAMPORE": spelling("Berhampore"),
      "MURSHIDABAD|BHOGOBANGOLA-1": spelling("Bhagawangola-I"),
      "NORTH 24 PARGANAS|BONGON": spelling("Bangaon"),
      "PURULIYA|BALRAMPUR": spelling("Balarampur"),
      "PURULIYA|COSIPORE": spelling("Kashipur"),
      "SOUTH 24 PARGANAS|MANDIRBAJAR": spelling("Mandirbazar"),
      "SOUTH 24 PARGANAS|THAKURPUKUR": spelling("Thakurpukur-Maheshtala"),
      "UTTAR DINAJPUR|GOALPOKHER-1": spelling("Goalpokhar-I"),
      "WEST BURDWAN|DURGAPUR-FARIDPUR": spelling("Faridpur-Durgapur"),
      "WEST MIDNAPORE|KESIWARY": spelling("Keshiari"),
      "WEST MIDNAPORE|MIDNAPUR SADAR": spelling("Medinipur Sadar"),
      "WEST MIDNAPORE|MOHONPUR": spelling("Mohanpur"),

      // Municipal corporations the map already has as places.
      "SILIGURI|SILIGURI MUNICIPALITY": { place: "Siliguri", kind: "municipal", note: "Siliguri Municipal Corporation is the map's Siliguri area" },
      "WEST BURDWAN|ASANSOL (M)": { place: "Asansol & Kulti", kind: "municipal", note: "Asansol and Kulti share one municipal-corporation outline" },
      "WEST BURDWAN|KULTI (M)": { place: "Asansol & Kulti", kind: "municipal", note: "Asansol and Kulti share one municipal-corporation outline" },
      "WEST BURDWAN|DURGAPUR MUNICIPALITY": { place: "Durgapur Municipal Corporation", kind: "municipal", note: "the map's Durgapur Municipal Corporation area" },

      // A village or town written where the block should be: placed in the block that LGD lists it under.
      "ALIPURDUAR|KAMAKHYAGURI": { place: "Kumargram", kind: "locality", note: "Kamakhyaguri is in Kumargram block (LGD: Kamakhyaguri-I and -II gram panchayats)" },
      "COOCHBEHAR|PUNDIBARI": { place: "Cooch Behar-II", kind: "locality", note: "Pundibari is in Cooch Behar-II block (LGD: Pundibari gram panchayat)" },
      "JALPAIGURI|GAIRKATA": { place: "Banarhat", kind: "locality", note: "Gairkata is in Banarhat block (LGD: Gairkata census town)" },

      // The block lies in another district than the sheet's DISTRICT column says (one block of that name in the state).
      "JALPAIGURI|MEKHLIGANJ": moved("Mekhliganj", "Cooch Behar", "Mekhliganj block is in Cooch Behar district"),
      "JALPAIGURI|HALDIBARI": moved("Haldibari", "Cooch Behar", "Haldibari block is in Cooch Behar district"),
      "SILIGURI|RAJGUNJ": moved("Rajganj", "Jalpaiguri", "Rajganj block is in Jalpaiguri district"),
      "NADIA|BAGDAH": moved("Bagdah", "North 24 Parganas", "Bagdah block is in North 24 Parganas district"),
      "WEST MIDNAPORE|SANKRAIL": moved("Sankrail", "Jhargram", "the West Midnapore Sankrail block is in Jhargram district since 2017"),
      "WEST MIDNAPORE|NAYAGRAM": moved("Nayagram", "Jhargram", "Nayagram block is in Jhargram district since 2017"),
      "WEST BURDWAN|GALSI": moved(
        "Galsi-I",
        "Purba Bardhaman",
        "Galsi-I and -II are Purba Bardhaman blocks; the dealer's primary-sales employee works Galsi-I in the team sheet, which also files West Burdwan's Galsi as Galsi-I",
      ),
    },

    towns: {
      "COOCHBEHAR|COOCHBEHAR MUNICIPALITY": { id: 1, name: "Cooch Behar town", district: "Cooch Behar", note: "municipal town: the map has no outline for it" },
      "JALPAIGURI|JALPAIGURI MUNICIPALITY": { id: 2, name: "Jalpaiguri town", district: "Jalpaiguri", note: "municipal town: the map has no outline for it" },
      "EAST BURDWAN|BARDHAMAN MUNICIPALITY": { id: 3, name: "Bardhaman town", district: "Purba Bardhaman", note: "municipal town: the map has no outline for it" },
      "EAST BURDWAN|KATWA-M": { id: 4, name: "Katwa town", district: "Purba Bardhaman", note: "municipal town (the sheet's Katwa-M): the map has no outline for it" },
      "MURSHIDABAD|JANGIPUR": { id: 5, name: "Jangipur town", district: "Murshidabad", note: "Jangipur is a municipal town, not a block: the map has no outline for it" },
      "SOUTH 24 PARGANAS|MAHESHTALA": { id: 6, name: "Maheshtala town", district: "South 24 Parganas", note: "municipal town: the map has no outline for it" },
      "SOUTH 24 PARGANAS|RAJPUR-SONARPUR": { id: 7, name: "Rajpur-Sonarpur town", district: "South 24 Parganas", note: "municipal town: the map has no outline for it" },
    },

    toConfirm: {
      "COOCHBEHAR|DINHATA": "the sheet says Dinhata with no number: Dinhata-I or Dinhata-II? (its primary-sales employee works both)",
      "HOOGHLY|GOGHAT": "the sheet says Goghat with no number: Goghat-I or Goghat-II? (its primary-sales employee works both)",
      "JALPAIGURI|RAIGANJ": "Raiganj is in Uttar Dinajpur, not Jalpaiguri. Probably Rajganj (Jalpaiguri), where its primary-sales employee works?",
    },
  },

  employees: {
    aliases: {
      "AMRITENDU PAUL": "Amritendu Pal",
      "JAYDEEP BHUNIA": "Joydeep Bhunia",
      "PRONOB DOLUI": "Pranab Dolui",
      "PUSHPENDU MONDAL": "Puspendu Mondal",
      "SANTANU SHOM": "Santanu Soam",
      "SOUMEN PAL": "Soumen Paul",
      "SOUMEN P": "Soumen Paul",
      "SUBHENDU MONDAL": "Subhendu Mandal",
      // Spelling: every block of this name's dealers is a block where the team has Prosenjit Chowdhury as Primary.
      "PRASENJIT CHOUDHURI": "Prosenjit Chowdhury",
      // Chatterjee is the anglicised Chattopadhyay: the dealers are in Thakurpukur-Maheshtala, Subir Chatterjee's (ASM)
      // block in the team sheet. Both sheet spellings are one person.
      "SUBIR CHATTOPADHYAY": "Subir Chatterjee",
      "SUBIR CHATTOPADHYA": "Subir Chatterjee",
    },
    placeholders: ["X", "-", "NA", "N/A"],
  },
};
