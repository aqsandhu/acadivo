/**
 * @file src/modules/super-admin/platform.constants.ts
 * @description Platform-level constants: the platform tenant, Pakistani provinces and city codes.
 */

/** Code of the internal tenant that holds super-admin accounts (never listed as a school). */
export const PLATFORM_TENANT_CODE = "SYSTEM";

export const PK_PROVINCES = [
  "Punjab",
  "Sindh",
  "Khyber Pakhtunkhwa",
  "Balochistan",
  "Islamabad Capital Territory",
  "Gilgit-Baltistan",
  "Azad Jammu and Kashmir",
] as const;

/** Three-letter prefixes for school codes (IATA-style where one exists). */
export const PK_CITY_CODES: Record<string, string> = {
  lahore: "LHR",
  karachi: "KHI",
  islamabad: "ISB",
  rawalpindi: "RWP",
  faisalabad: "FSD",
  multan: "MUX",
  peshawar: "PEW",
  quetta: "UET",
  sialkot: "SKT",
  gujranwala: "GRW",
  hyderabad: "HDD",
  bahawalpur: "BHV",
  sargodha: "SGD",
  abbottabad: "ABT",
  sukkur: "SKZ",
  mardan: "MDN",
  gujrat: "GRT",
  sahiwal: "SWL",
  "rahim yar khan": "RYK",
  "dera ghazi khan": "DGK",
  "dera ismail khan": "DSK",
  sheikhupura: "SKP",
  jhang: "JNG",
  kasur: "KSR",
  okara: "OKR",
  mirpur: "MPR",
  muzaffarabad: "MFG",
  gilgit: "GIL",
  skardu: "KDU",
  gwadar: "GWD",
  turbat: "TUK",
  larkana: "LRK",
  nawabshah: "WNS",
  mingora: "MNG",
  swat: "SWT",
  kohat: "KHT",
  bannu: "BNP",
  chitral: "CJL",
  jhelum: "JLM",
  chakwal: "CKW",
  attock: "ATK",
  wah: "WAH",
  "wah cantt": "WAH",
  taxila: "TXL",
  murree: "MRE",
};

/** Map of role → user ID prefix (contract: ROLE-SCHOOLCODE-NNNN). */
export const ROLE_ID_PREFIX = {
  PRINCIPAL: "PRN",
  ADMIN: "ADM",
  TEACHER: "TCH",
  STUDENT: "STD",
  PARENT: "PRT",
} as const;

export const SCHOOL_ROLES = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"] as const;
export type SchoolRole = (typeof SCHOOL_ROLES)[number];

/** Built-in plans (PKR). Created on first use if the database has none for a tier. */
export const DEFAULT_PLANS = [
  {
    tier: "FREE" as const, name: "Free", sortOrder: 0, priceMonthly: 0, priceYearly: 0,
    maxStudents: 50, maxTeachers: 5, maxStorageMb: 512, smsQuotaMonthly: 0,
    description: "For trying Acadivo with one small school.",
    features: ["dashboards", "attendance", "homework", "noticeboard", "messaging"],
  },
  {
    tier: "BASIC" as const, name: "Basic", sortOrder: 1, priceMonthly: 2999, priceYearly: 29990,
    maxStudents: 300, maxTeachers: 25, maxStorageMb: 5120, smsQuotaMonthly: 500,
    description: "Small schools: all core features with SMS alerts.",
    features: ["dashboards", "attendance", "homework", "noticeboard", "messaging", "fees", "results", "sms_alerts"],
  },
  {
    tier: "STANDARD" as const, name: "Standard", sortOrder: 2, priceMonthly: 6999, priceYearly: 69990,
    maxStudents: 1000, maxTeachers: 75, maxStorageMb: 20480, smsQuotaMonthly: 2000,
    description: "Growing schools and colleges.",
    features: ["dashboards", "attendance", "homework", "noticeboard", "messaging", "fees", "results", "sms_alerts", "report_pdf", "analytics"],
  },
  {
    tier: "PREMIUM" as const, name: "Premium", sortOrder: 3, priceMonthly: 14999, priceYearly: 149990,
    maxStudents: 5000, maxTeachers: 300, maxStorageMb: 102400, smsQuotaMonthly: 10000,
    description: "Large colleges and universities with priority support.",
    features: ["dashboards", "attendance", "homework", "noticeboard", "messaging", "fees", "results", "sms_alerts", "report_pdf", "analytics", "priority_support", "custom_branding"],
  },
];

export const TIER_ORDER = { FREE: 0, BASIC: 1, STANDARD: 2, PREMIUM: 3 } as const;
