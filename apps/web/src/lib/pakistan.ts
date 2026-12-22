/** Pakistani provinces as the API stores them (packages/api super-admin/platform.constants.ts). */
export const PK_PROVINCES = [
  "Punjab",
  "Sindh",
  "Khyber Pakhtunkhwa",
  "Balochistan",
  "Islamabad Capital Territory",
  "Gilgit-Baltistan",
  "Azad Jammu and Kashmir",
] as const;

const PROVINCE_KEY: Record<string, string> = {
  Punjab: "PUNJAB",
  Sindh: "SINDH",
  "Khyber Pakhtunkhwa": "KPK",
  Balochistan: "BALOCHISTAN",
  "Islamabad Capital Territory": "ISLAMABAD",
  "Gilgit-Baltistan": "GB",
  "Azad Jammu and Kashmir": "AJK",
};

/** i18n key for a province name. */
export const provinceKey = (p: string) => `enums.province.${PROVINCE_KEY[p] ?? p}`;

/** Large cities, for quick targeting chips. */
export const PK_MAJOR_CITIES = ["Lahore", "Karachi", "Islamabad", "Rawalpindi", "Faisalabad", "Multan", "Peshawar", "Quetta", "Sialkot", "Gujranwala", "Hyderabad", "Bahawalpur"];
