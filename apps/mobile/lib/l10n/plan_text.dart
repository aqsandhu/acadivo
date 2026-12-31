/// Plan descriptions and feature lines live in the database (the super admin can edit them) and
/// are written in English. The built-in texts the platform ships with are translated here (same
/// table as the website, apps/web/src/lib/planText.ts), so an Urdu screen shows Urdu (in the app's own words: «اے آئی», «ایس ایم ایس»); anything the
/// super admin wrote themselves is shown as written.
library;

const builtInPlanText = <String, String>{
  'Everything a school, college or university needs for daily work — free.': 'اسکول، کالج یا یونیورسٹی کے روزمرہ کام کی ہر چیز، مفت۔',
  'Adds the AI teaching assistant (basic AI), SMS alerts and online classes.': 'اے آئی تدریسی معاون (بنیادی اے آئی)، ایس ایم ایس اطلاعات اور آن لائن کلاسز شامل۔',
  'A better AI model for the teaching assistant, plus more SMS and storage.': 'تدریسی معاون کے لیے بہتر اے آئی ماڈل، مزید ایس ایم ایس اور اسٹوریج۔',
  'The best AI model for the teaching assistant, most SMS and storage, priority support.':
      'تدریسی معاون کے لیے بہترین اے آئی ماڈل، سب سے زیادہ ایس ایم ایس اور اسٹوریج، ترجیحی مدد۔',
  'All daily-work features': 'روزمرہ کام کی تمام سہولیات',
  'Unlimited students and teachers': 'لامحدود طلبہ اور اساتذہ',
  'Everything in Free': 'مفت پلان کی ہر چیز',
  'Everything in Basic': 'بنیادی پلان کی ہر چیز',
  'Everything in Standard': 'اسٹینڈرڈ پلان کی ہر چیز',
  'AI teaching assistant (Basic AI)': 'اے آئی تدریسی معاون (بنیادی اے آئی)',
  'AI teaching assistant (Standard AI)': 'اے آئی تدریسی معاون (اسٹینڈرڈ اے آئی)',
  'AI teaching assistant (Premium AI)': 'اے آئی تدریسی معاون (پریمیم اے آئی)',
  'Basic AI': 'بنیادی اے آئی',
  'Standard AI': 'اسٹینڈرڈ اے آئی',
  'Premium AI': 'پریمیم اے آئی',
  'SMS alerts': 'ایس ایم ایس اطلاعات',
  'Online classes': 'آن لائن کلاسز',
  'More SMS and storage': 'مزید ایس ایم ایس اور اسٹوریج',
  'Priority support': 'ترجیحی مدد',
  'Fee management': 'فیس کا انتظام',
  'Results': 'نتائج',
  'Reports': 'رپورٹس',
};

/// [text] in the app language when it is one of the built-in plan texts.
String planText(Object? text, String languageCode) {
  final s = '${text ?? ''}';
  return languageCode == 'ur' ? (builtInPlanText[s.trim()] ?? s) : s;
}
