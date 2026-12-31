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

const CITY_PROVINCE: Record<string, (typeof PK_PROVINCES)[number]> = {};
const add = (province: (typeof PK_PROVINCES)[number], cities: string) => cities.split(",").forEach((c) => (CITY_PROVINCE[c.trim()] = province));
add("Punjab", "lahore,faisalabad,rawalpindi,multan,gujranwala,sialkot,bahawalpur,sargodha,sahiwal,gujrat,jhang,sheikhupura,rahim yar khan,kasur,okara,dera ghazi khan,d.g. khan,jhelum,chiniot,wah cantt,murree,attock,mianwali,vehari,khanewal,muzaffargarh,bahawalnagar,hafizabad,mandi bahauddin,narowal,pakpattan,toba tek singh,layyah,chakwal,taxila");
add("Sindh", "karachi,hyderabad,sukkur,larkana,nawabshah,mirpur khas,mirpurkhas,jacobabad,shikarpur,khairpur,dadu,thatta,badin,tando adam,umerkot");
add("Khyber Pakhtunkhwa", "peshawar,mardan,abbottabad,swat,mingora,kohat,dera ismail khan,d.i. khan,mansehra,nowshera,swabi,bannu,charsadda,haripur,chitral");
add("Balochistan", "quetta,gwadar,turbat,khuzdar,chaman,sibi,hub,zhob,loralai");
add("Islamabad Capital Territory", "islamabad");
add("Gilgit-Baltistan", "gilgit,skardu,hunza,chilas");
add("Azad Jammu and Kashmir", "muzaffarabad,mirpur,rawalakot,kotli,bagh,bhimber");

/** The province a well-known city lies in, so a form can fill it in for the user. Undefined when not known. */
export function provinceOfCity(city: string): (typeof PK_PROVINCES)[number] | undefined {
  return CITY_PROVINCE[city.trim().toLowerCase().replace(/\s+/g, " ")];
}
