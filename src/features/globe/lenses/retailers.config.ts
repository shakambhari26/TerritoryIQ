/**
 * How each row of `WEST BENGAL RETAILER LIFTING MASTER.xlsx` (sheet "MASTER COPY": district, retailer firm, block,
 * dealer, tonnes lifted per month Apr–Nov 2026) lands on the globe. Read by scripts/globe/build-network.mts (rules
 * explained in network-config.ts). This file only says WHERE a retailer belongs; it never adds, drops or changes one.
 *
 * Not read, on purpose: PHONE NO (contact numbers never go on the map) and the "MASTER" sheet's PROPRIETOR NAME (the
 * same rows with owners' names; the build reads "MASTER COPY", which matches it row for row without them).
 *
 * Evidence used, so every line can be checked:
 *   LGD    the official village / gram-panchayat to block mapping, data-source/village_gram_panchayat_mapping_west_bengal.xls
 *   map    the OpenStreetMap block outline the sales lens already uses; "one block of that name in the state" means the
 *          map has exactly one place of that name, in the district the rule moves the row to
 *   dealer the same rule in dealers.config.ts, reviewed for the dealer sheet, which writes the same block the same way
 */

import { DEALERS_CONFIG } from "./dealers.config.ts";
import type { NetworkConfig, PlaceAlias } from "./network-config.ts";

const spelling = (place: string): PlaceAlias => ({ place, kind: "spelling", note: "spelling differs between the retailer sheet and the map" });
const moved = (place: string, district: string): PlaceAlias => ({
  place,
  district,
  kind: "moved",
  note: `${place} block is in ${district} district (one block of that name in the state)`,
});
const locality = (place: string, note: string): PlaceAlias => ({ place, kind: "locality", note });

/** Dealer rules for the same sheet spellings, shared so both lenses place a block the same way. */
const fromDealers = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, DEALERS_CONFIG.places.aliases[k]]));

export const RETAILERS_CONFIG: NetworkConfig = {
  sheet: {
    file: "WEST BENGAL RETAILER LIFTING MASTER.xlsx",
    sheetName: "MASTER COPY",
    // Row 2 is the title, row 3 the column totals; the headers are on row 4.
    headerRow: 4,
    columns: { district: "DISTRICT", block: "BLOCK NAME", name: "RETAILER FIRM NAME", parent: "DEALER NAME" },
    // Apr-26 .. Nov-26: Excel stores these headers as dates. A blank cell is 0 tonnes.
    monthHeader: "excel-date",
    totalHeader: "APR-NOV",
    notRead: ["PHONE NO"],
  },

  places: {
    // The retailer sheet writes the districts exactly as the dealer sheet does.
    districts: DEALERS_CONFIG.places.districts,

    aliases: {
      ...fromDealers(
        "BIRBHUM|KHOYRASOLE",
        "BIRBHUM|LABHPUR",
        "EAST BURDWAN|AUSHGRAM-2",
        "EAST BURDWAN|MONTESWAR",
        "MALDA|BAMONGOLA",
        "MURSHIDABAD|BEHRAMPORE",
        "WEST BURDWAN|DURGAPUR-FARIDPUR",
        "WEST MIDNAPORE|MIDNAPUR SADAR",
        "JALPAIGURI|MEKHLIGANJ",
        "JALPAIGURI|HALDIBARI",
        "NADIA|BAGDAH",
      ),
      "WEST BURDWAN|GALSI": {
        ...DEALERS_CONFIG.places.aliases["WEST BURDWAN|GALSI"],
        note: "Galsi-I and -II are Purba Bardhaman blocks; the team sheet files West Burdwan's Galsi as Galsi-I (as the dealer rules do)",
      },

      // Spelling only: the same block, written differently.
      "BIRBHUM|BOLPUR": spelling("Bolpur-Sriniketan"),
      "BIRBHUM|MD BAZAR": spelling("Mohammad Bazar"),
      "DAKHIN DINAJPUR|BANSHIHARI": spelling("Bansihari"),
      "DAKHIN DINAJPUR|HILI": spelling("Hilli"),
      "DAKHIN DINAJPUR|HORIRAMPUR": spelling("Harirampur"),
      "DAKHIN DINAJPUR|KUSHMANDI": spelling("Kushmundi"),
      "EAST BURDWAN|MONGALKOT": spelling("Mangalkote"),
      "EAST MIDNAPORE|BHAGABANPUR 1": spelling("Bhagawanpur-I"),
      "EAST MIDNAPORE|DESHAPRAN": spelling("Deshapran (Contai-II)"),
      "HOOGHLY|CHINCHURA MOGRA": spelling("Chinsurah-Magra"),
      "HOOGHLY|CHINSURAH": spelling("Chinsurah-Magra"),
      "HOOGHLY|MOGRA CHUCHURA": spelling("Chinsurah-Magra"),
      "HOOGHLY|MOGRA, CHUCHURA": spelling("Chinsurah-Magra"),
      "HOOGHLY|POLBA": spelling("Polba-Dadpur"),
      "HOOGHLY|TARKESHWAR": spelling("Tarakeswar"),
      "HOWRAH|BALLY-JAGACHA": spelling("Bally-Jagachha"),
      "JALPAIGURI|JALAPIGURI SADAR": spelling("Jalpaiguri Sadar"),
      "MALDA|CHACHAL -I": spelling("Chanchal-I"),
      "MURSHIDABAD|BHAGWANGOLA I": spelling("Bhagawangola-I"),
      "MURSHIDABAD|BHAGWANGOLA II": spelling("Bhagawangola-II"),
      "MURSHIDABAD|NABOGRAM": spelling("Nabagram"),
      "MURSHIDABAD|NOWDA": spelling("Nawda"),
      "MURSHIDABAD|RANINGAR 1": spelling("Raninagar-I"),
      "NADIA|KRISHNANAGAR2": spelling("Krishnanagar-II"),
      "NADIA|TAHATTA 1": spelling("Tehatta-I"),
      "SOUTH 24 PARGANAS|JAYNGAR-I": spelling("Jaynagar-I"),
      "SOUTH 24 PARGANAS|Thakurpukur": spelling("Thakurpukur-Maheshtala"),
      "UTTAR DINAJPUR|GOALPOKHOR I": spelling("Goalpokhar-I"),
      "UTTAR DINAJPUR|GOALPOKHOR II": spelling("Goalpokhar-II"),
      "WEST MIDNAPORE|MIDNAPORE SADAR": spelling("Medinipur Sadar"),

      // Municipal corporations the map already has as places (the sheet's short forms).
      "WEST BURDWAN|AMC": { place: "Asansol & Kulti", kind: "municipal", note: "AMC is Asansol Municipal Corporation, the map's Asansol & Kulti area" },
      "WEST BURDWAN|DMC": { place: "Durgapur Municipal Corporation", kind: "municipal", note: "DMC is Durgapur Municipal Corporation" },

      // A village written where the block should be: placed in the block that LGD lists it under.
      "COOCHBEHAR|CHANGRABANDHA -1": locality("Mekhliganj", "Changrabandha is in Mekhliganj block (LGD: Changrabandha gram panchayat)"),
      "UTTAR DINAJPUR|JINGAON": locality("Kaliaganj", "Jingaon is in Kaliaganj block (LGD: Jingaon village, Malgaon gram panchayat; no other Jingaon in the state)"),

      // The block lies in another district than the sheet's DISTRICT column says.
      "ALIPURDUAR|BANARHAT": moved("Banarhat", "Jalpaiguri"),
      "DAKHIN DINAJPUR|BAMONGOLA": moved("Bamangola", "Malda"),
      "DAKHIN DINAJPUR|GAJOL": moved("Gazole", "Malda"),
      "DAKHIN DINAJPUR|HABIBPUR": moved("Habibpur", "Malda"),
      "DAKHIN DINAJPUR|KALIYAGANJ": moved("Kaliaganj", "Uttar Dinajpur"),
      "EAST MIDNAPORE|DANTAN 2": moved("Dantan-II", "Paschim Medinipur"),
      "EAST MIDNAPORE|DATAN 1": moved("Dantan-I", "Paschim Medinipur"),
      "EAST MIDNAPORE|DATAN 2": moved("Dantan-II", "Paschim Medinipur"),
      "EAST MIDNAPORE|MOHANPUR": moved("Mohanpur", "Paschim Medinipur"),
      "EAST MIDNAPORE|NARAYANGARH": moved("Narayangarh", "Paschim Medinipur"),
      "EAST MIDNAPORE|SABANG": moved("Sabang", "Paschim Medinipur"),
      "HOOGHLY|RAINA 2": moved("Raina-II", "Purba Bardhaman"),
      "HOOGHLY|UDAYNARAYANPUR": moved("Udaynarayanpur", "Howrah"),
      "HOWRAH|JANGIPARA": moved("Jangipara", "Hooghly"),
      "HOWRAH|KHANAKUL-2": moved("Khanakul-II", "Hooghly"),
      "NADIA|BANGAON": moved("Bangaon", "North 24 Parganas"),
      "NADIA|DOMKOL": moved("Domkal", "Murshidabad"),
      "NADIA|GAIGHATA": moved("Gaighata", "North 24 Parganas"),
      "SILIGURI|RAJGANJ": moved("Rajganj", "Jalpaiguri"),
      "SOUTH 24 PARGANAS|BIDHANNAGAR": moved("Bidhannagar", "North 24 Parganas"),
      "SOUTH 24 PARGANAS|MINAKHAN": moved("Minakhan", "North 24 Parganas"),
      "SOUTH 24 PARGANAS|RAJARHAT": moved("Rajarhat", "North 24 Parganas"),
    },

    // Municipal towns the map has no outline for. Numbers 101+ are this lens's own; a town both lenses have keeps the
    // dealer lens's number, so GT-6 is Maheshtala in both.
    towns: {
      "SOUTH 24 PARGANAS|MAHESHTALA MUNICIPALITY": { ...DEALERS_CONFIG.places.towns["SOUTH 24 PARGANAS|MAHESHTALA"] },
      "HOWRAH|ULUBERIA MC": { id: 101, name: "Uluberia town", district: "Howrah", note: "Uluberia municipality: the map has no outline for it" },
      "SOUTH 24 PARGANAS|JOYNAGAR MOZILPUR MUNICIPALITY": { id: 102, name: "Jaynagar Majilpur town", district: "South 24 Parganas", note: "Jaynagar Majilpur municipality: the map has no outline for it" },
      "SOUTH 24 PARGANAS|PUJALI MUNICIPALITY": { id: 103, name: "Pujali town", district: "South 24 Parganas", note: "Pujali municipality: the map has no outline for it" },
    },

    // Kept in the sheet's district (counted there), not on a block, until someone says which block.
    toConfirm: {
      "BIRBHUM|SURI": "the sheet says Suri with no number: Suri-I or Suri-II?",
      "BIRBHUM|MURSHIDABAD": "the block column names a district (Murshidabad), not a Birbhum block",
      "EAST MIDNAPORE|BHOGRAI": "Bhograi is a block of Balasore, Odisha, outside West Bengal",
      "EAST MIDNAPORE|ODISHA": "the block column says Odisha: a retailer outside West Bengal",
      "WEST MIDNAPORE|ODISHA": "the block column says Odisha: a retailer outside West Bengal",
      "HOWRAH|BALLY MC": "Bally municipality: the map has Bally-Jagachha block and Howrah Municipal Corporation; which one?",
      "MALDA|HAYAT ALI": "Hayat Ali is not a block, and LGD has no Malda village of that name",
      "MURSHIDABAD|JANGIPARA": "Jangipara is a Hooghly block; in Murshidabad probably Jangipur town? Not certain",
      "MURSHIDABAD|KARBALA": "Karbala is not a block, and LGD has no Murshidabad village of that name",
      "MURSHIDABAD|LALBAGH": "Lalbagh is a town (Murshidabad municipality), not a block; LGD does not list which block",
      "MURSHIDABAD|NAGAR": "Nagar is not a block; too many villages of that name to tell which",
      "NADIA|NAHATA": "Nahata is not a Nadia block; LGD's only Nahata is in Katwa-I (Purba Bardhaman)",
      "NADIA|RANAGAR 1": "Ranaghat-I (Nadia) or Raninagar-I (Murshidabad)?",
      "SOUTH 24 PARGANAS|KMC": "Kolkata Municipal Corporation: the sheet does not say which borough",
      "UTTAR DINAJPUR|HAMIT PUR": "Hamit Pur is not a block, and LGD has no Uttar Dinajpur village of that name",
      "UTTAR DINAJPUR|MAHARAJ": "Maharaj is not a block, and LGD has no Uttar Dinajpur village of that name",
      "UTTAR DINAJPUR|VENDABARI": "Vendabari is not a block, and LGD has no village of that name",
    },
  },

  // The retailer sheet names no sales person: its DEALER NAME column is kept as each retailer's dealer instead.
  employees: { aliases: {}, placeholders: [] },
};
