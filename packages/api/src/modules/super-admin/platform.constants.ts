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

// Every role that belongs to an institute (drivers and alumni too): a broadcast with no role filter reaches all of them.
export const SCHOOL_ROLES = ["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER"] as const;
export type SchoolRole = (typeof SCHOOL_ROLES)[number];

const envInt = (name: string, def: number) => {
  const v = Number(process.env[name]);
  return Number.isInteger(v) && v > 0 ? v : def;
};

/**
 * Abuse ceilings, NOT plan limits: normal use of Acadivo is free with no practical student /
 * teacher limit on any tier. A super admin can still set a custom ceiling per plan or per school.
 */
export const ABUSE_MAX_STUDENTS = envInt("PLAN_ABUSE_MAX_STUDENTS", 100000);
export const ABUSE_MAX_TEACHERS = envInt("PLAN_ABUSE_MAX_TEACHERS", 10000);

const CORE_FEATURES = ["dashboards", "attendance", "homework", "noticeboard", "messaging", "fees", "results", "report_pdf", "qa", "timetable", "exams"];

/**
 * Built-in plans (PKR / month, approved by the owner). Created on first use if the database has
 * none for a tier. Every tier has every normal feature; paid tiers add the premium features
 * (teacher AI, SMS, online classes — see modules/billing/settings.ts) and differ by AI model quality.
 */
export const DEFAULT_PLANS = [
  {
    tier: "FREE" as const, name: "Free", sortOrder: 0, priceMonthly: 0, priceYearly: 0,
    maxStudents: ABUSE_MAX_STUDENTS, maxTeachers: ABUSE_MAX_TEACHERS, maxStorageMb: 5120, smsQuotaMonthly: 0,
    description: "Everything a school, college or university needs for daily work — free.",
    features: [...CORE_FEATURES],
  },
  {
    tier: "BASIC" as const, name: "Basic", sortOrder: 1, priceMonthly: 2999, priceYearly: 29990,
    maxStudents: ABUSE_MAX_STUDENTS, maxTeachers: ABUSE_MAX_TEACHERS, maxStorageMb: 20480, smsQuotaMonthly: 500,
    description: "Adds the AI teaching assistant (basic AI), SMS alerts and online classes.",
    features: [...CORE_FEATURES, "ai_teacher_basic", "sms_alerts", "online_classes"],
  },
  {
    tier: "STANDARD" as const, name: "Standard", sortOrder: 2, priceMonthly: 6999, priceYearly: 69990,
    maxStudents: ABUSE_MAX_STUDENTS, maxTeachers: ABUSE_MAX_TEACHERS, maxStorageMb: 51200, smsQuotaMonthly: 2000,
    description: "A better AI model for the teaching assistant, plus more SMS and storage.",
    features: [...CORE_FEATURES, "ai_teacher_standard", "sms_alerts", "online_classes", "analytics"],
  },
  {
    tier: "PREMIUM" as const, name: "Premium", sortOrder: 3, priceMonthly: 14999, priceYearly: 149990,
    maxStudents: ABUSE_MAX_STUDENTS, maxTeachers: ABUSE_MAX_TEACHERS, maxStorageMb: 204800, smsQuotaMonthly: 10000,
    description: "The best AI model for the teaching assistant, most SMS and storage, priority support.",
    features: [...CORE_FEATURES, "ai_teacher_premium", "sms_alerts", "online_classes", "analytics", "priority_support", "custom_branding"],
  },
];

export const TIER_ORDER = { FREE: 0, BASIC: 1, STANDARD: 2, PREMIUM: 3 } as const;
