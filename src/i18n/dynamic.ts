import type { Pair } from './directory'

// Only numeric captures of known UI messages are localized. Templates can
// reorder arguments; $1 is the first capture. Literal technical units stay put.
const patterns: [RegExp, ...Pair][] = [
  [/^([\d.]+) seconds$/, '$1 सेकंड', '$1 સેકન્ડ'],
  [/^Mono · ([\d.]+) s · 48 kHz$/, 'मोनो · $1 सेकंड · ४८ kHz', 'મોનો · $1 સેકન્ડ · ૪૮ kHz'],
  [/^Stereo · ([\d.]+) s · 48 kHz$/, 'स्टीरियो · $1 सेकंड · ४८ kHz', 'સ્ટીરિયો · $1 સેકન્ડ · ૪૮ kHz'],
  [/^Selection: ([\d.]+) s · ([\d,.\s]+) frames · ([\d.]+ [KMG]?B) WAV$/, 'चयन: $1 सेकंड · $2 फ़्रेम · $3 WAV', 'પસંદગી: $1 સેકન્ડ · $2 ફ્રેમ · $3 WAV'],
  [/^Search all (\d+) tools$/, 'सभी $1 टूल खोजें', 'બધાં $1 ટૂલ શોધો'],
  [/^What you can do with the (\d+) tools$/, '$1 टूल से क्या कर सकते हैं', '$1 ટૂલથી શું કરી શકાય'],
  [/^(\d+) tools? · all categories$/, '$1 टूल · सभी श्रेणियाँ', '$1 ટૂલ · બધા વિભાગો'],
  [/^(\d+) tools?$/, '$1 टूल', '$1 ટૂલ'],
  [/^More compatible tools \((\d+)\)$/, 'और उपयुक्त टूल ($1)', 'બીજાં યોગ્ય ટૂલ ($1)'],
  [/^\+ (\d+) more$/, '+ $1 और', '+ $1 વધુ'],
  [/^Merge these (\d+) PDFs$/, 'ये $1 PDF जोड़ें', 'આ $1 PDF જોડો'],
  [/^Make a PDF from (\d+) images?$/, '$1 चित्र से PDF बनाएँ', '$1 ચિત્રમાંથી PDF બનાવો'],
  [/^These tools run on each of the (\d+) files in turn:$/, 'ये टूल $1 फ़ाइलों पर बारी-बारी चलते हैं:', 'આ ટૂલ $1 ફાઇલો પર વારાફરતી ચાલે છે:'],
  [/^To make a PDF, select (\d+) images or fewer at a time\.$/, 'PDF बनाने के लिए एक बार में $1 या कम चित्र चुनें।', 'PDF બનાવવા એક વારમાં વધુમાં વધુ $1 ચિત્રો પસંદ કરો.'],
  [/^(\d+) files? skipped for PDF tools\. File tools use the full selection\.$/, 'PDF टूल के लिए छोड़ी फ़ाइलें: $1। फ़ाइल टूल पूरे चयन पर चलेंगे।', 'PDF ટૂલ માટે છોડેલી ફાઇલો: $1. ફાઇલ ટૂલ આખી પસંદગી વાપરશે.'],
  [/^Removed file (\d+)\.$/, 'फ़ाइल $1 हटा दी।', 'ફાઇલ $1 દૂર કરી.'],
  [/^Moved file (\d+) to position (\d+) of (\d+)\.$/, 'फ़ाइल $1 अब $3 में से स्थान $2 पर है।', 'ફાઇલ $1 હવે $3માંથી સ્થાને $2 છે.'],
  [/^[Ff]ile (\d+) of (\d+)$/, '$2 में से फ़ाइल $1', '$2માંથી ફાઇલ $1'],
  [/^File (\d+) of (\d+)…$/, '$2 में से फ़ाइल $1…', '$2માંથી ફાઇલ $1…'],
  [/^File (\d+)$/, 'फ़ाइल $1', 'ફાઇલ $1'],
  [/^Inspecting file (\d+) of (\d+)…$/, '$2 में से फ़ाइल $1 की जाँच कर रहे हैं…', '$2માંથી ફાઇલ $1 તપાસીએ છીએ…'],
  [/^Inspection complete\. (\d+) suggestions?\.$/, 'जाँच पूरी हुई। सुझाव: $1।', 'તપાસ પૂરી થઈ. સૂચનો: $1.'],
  [/^Workspace \((\d+)\)$/, 'कार्यक्षेत्र ($1)', 'કાર્યક્ષેત્ર ($1)'],
  [/^(\d+) selected$/, 'चयन: $1', 'પસંદગી: $1'],
  [/^File removed\. (\d+) selected$/, 'फ़ाइल हटा दी। चयन: $1', 'ફાઇલ દૂર કરી. પસંદગી: $1'],
  [/^(\d+) files · (\d+) MiB total$/, '$1 फ़ाइलें · कुल $2 MiB', '$1 ફાઇલો · કુલ $2 MiB'],
  [/^Include (\d+) original files? \(([\d.]+ [KMG]?B)\)$/, 'मूल फ़ाइलें भी रखें: $1 ($2)', 'મૂળ ફાઇલો પણ રાખો: $1 ($2)'],
  [/^([\d.]+ [KMG]?B) of (\d+) MiB · This tab only$/, '$2 MiB में से $1 · सिर्फ़ इस टैब में', '$2 MiBમાંથી $1 · ફક્ત આ ટૅબમાં'],
  [/^(\d+) of (\d+) files · ([\d.]+ [KMG]?B) of (\d+) MiB$/, '$2 में से $1 फ़ाइलें · $4 MiB में से $3', '$2માંથી $1 ફાઇલો · $4 MiBમાંથી $3'],
  [/^Not added\. Workspace limit: (\d+) files · (\d+) MiB total\. Choose fewer files, omit originals or remove kept files\.$/, 'नहीं जोड़ा। कार्यक्षेत्र की सीमा: $1 फ़ाइलें · कुल $2 MiB। कम फ़ाइलें चुनें, मूल फ़ाइलें छोड़ें या रखी फ़ाइलें हटाएँ।', 'ઉમેર્યું નથી. કાર્યક્ષેત્રની મર્યાદા: $1 ફાઇલો · કુલ $2 MiB. ઓછી ફાઇલો પસંદ કરો, મૂળ ફાઇલો છોડો કે રાખેલી ફાઇલો દૂર કરો.'],
  [/^1 file selected\.?$/, '१ फ़ाइल चुनी गई', '૧ ફાઇલ પસંદ કરી'],
  [/^(\d+) files selected\.?$/, '$1 फ़ाइलें चुनी गईं', '$1 ફાઇલો પસંદ કરી'],
  [/^(\d+) PDFs? selected\.$/, 'चुनी गई PDF: $1।', 'પસંદ કરેલી PDF: $1.'],
  [/^1 PDF selected, 1 page\.$/, '१ PDF चुनी गई, १ पन्ना।', '૧ PDF પસંદ કરી, ૧ પાનું.'],
  [/^1 PDF selected, (\d+) pages\.$/, '१ PDF चुनी गई, $1 पन्ने।', '૧ PDF પસંદ કરી, $1 પાનાં.'],
  [/^(\d+) images? selected\.$/, 'चुने गए चित्र: $1।', 'પસંદ કરેલાં ચિત્રો: $1.'],
  [/^(\d+) files? skipped \(not a PDF\)\.$/, 'PDF न होने से छोड़ी फ़ाइलें: $1।', 'PDF ન હોવાથી છોડેલી ફાઇલો: $1.'],
  [/^(\d+) files? skipped \(not an image\)\.$/, 'चित्र न होने से छोड़ी फ़ाइलें: $1।', 'ચિત્ર ન હોવાથી છોડેલી ફાઇલો: $1.'],
  [/^(\d+) files? skipped \(not a PDF or an image\)\.$/, 'PDF या चित्र न होने से छोड़ी फ़ाइलें: $1।', 'PDF કે ચિત્ર ન હોવાથી છોડેલી ફાઇલો: $1.'],
  [/^Select at least (\d+) files to begin\.$/, 'शुरू करने के लिए कम से कम $1 फ़ाइलें चुनें।', 'શરૂ કરવા ઓછામાં ઓછી $1 ફાઇલો પસંદ કરો.'],
  [/^Choose up to (\d+) files at a time\.$/, 'एक बार में ज़्यादा से ज़्यादा $1 फ़ाइलें चुनें।', 'એક વારમાં વધુમાં વધુ $1 ફાઇલો પસંદ કરો.'],
  [/^Choose exactly (\d+) files\.$/, 'ठीक $1 फ़ाइलें चुनें।', 'બરાબર $1 ફાઇલો પસંદ કરો.'],
  [/^(\d+) of (\d+) selected$/, '$2 में से $1 चुने गए', '$2માંથી $1 પસંદ કર્યાં'],
  [/^Done\. (\d+) files are ready to save\.$/, 'काम पूरा हुआ। $1 फ़ाइलें सहेजने के लिए तैयार हैं।', 'કામ પૂરું થયું. $1 ફાઇલો સાચવવા તૈયાર છે.'],
  [/^Reading file (\d+) of (\d+)…$/, '$2 में से फ़ाइल $1 पढ़ रहे हैं…', '$2માંથી ફાઇલ $1 વંચાય છે…'],
  [/^Checking file (\d+) of (\d+)…$/, '$2 में से फ़ाइल $1 जाँच रहे हैं…', '$2માંથી ફાઇલ $1 તપાસીએ છીએ…'],
  [/^Merging (\d+) files…$/, '$1 फ़ाइलें जोड़ रहे हैं…', '$1 ફાઇલો જોડીએ છીએ…'],
  [/^Merged (\d+) of (\d+) files…$/, '$2 में से $1 फ़ाइलें जोड़ीं…', '$2માંથી $1 ફાઇલો જોડી…'],
  [/^Splitting into (\d+) files…$/, '$1 फ़ाइलों में बाँट रहे हैं…', '$1 ફાઇલોમાં વહેંચીએ છીએ…'],
  [/^Wrote (\d+) of (\d+) files…$/, '$2 में से $1 फ़ाइलें लिखीं…', '$2માંથી $1 ફાઇલો લખી…'],
  [/^Saving the offline copy: (\d+)%$/, 'ऑफ़लाइन कॉपी सहेज रहे हैं: $1%', 'ઑફલાઇન નકલ સાચવીએ છીએ: $1%'],
  [/^(\d+) of (\d+)$/, '$2 में से $1', '$2માંથી $1'],
  [/^(\d+) of (\d+) pages selected$/, '$2 में से $1 पन्ने चुने', '$2માંથી $1 પાનાં પસંદ કર્યાં'],
  [/^Page (\d+) of (\d+)$/, '$2 में से पन्ना $1', '$2માંથી પાનું $1'],
  [/^Page (\d+)$/, 'पन्ना $1', 'પાનું $1'],
  [/^Recognised text, page (\d+)$/, 'पहचाना पाठ, पन्ना $1', 'ઓળખેલું લખાણ, પાનું $1'],
  [/^Move earlier: page (\d+)$/, 'पन्ना $1 पहले लाएँ', 'પાનું $1 આગળ લાવો'],
  [/^Move later: page (\d+)$/, 'पन्ना $1 बाद में रखें', 'પાનું $1 પાછળ મૂકો'],
  [/^1 page$/, '१ पन्ना', '૧ પાનું'],
  [/^(\d+) pages$/, '$1 पन्ने', '$1 પાનાં'],
  [/^(\d+) match(?:es)?$/, 'कुल मेल: $1', 'કુલ મેળ: $1'],
  [/^(\d+) matching pages?\.$/, 'मेल खाते पन्ने: $1।', 'મેળ ખાતાં પાનાં: $1.'],
  [/^Pages with (\d+) or more characters of selectable text usually need no OCR; reading them again can add duplicate search results\.$/, 'चुनने योग्य पाठ के $1 या अधिक अक्षर वाले पन्नों को आम तौर पर OCR की ज़रूरत नहीं है। फिर पढ़ने से खोज परिणाम दोहराए जा सकते हैं।', 'પસંદ કરી શકાય તેવા લખાણના $1 કે વધુ અક્ષરોવાળાં પાનાં માટે સામાન્ય રીતે OCR જરૂરી નથી. ફરી વાંચતાં શોધનાં પરિણામો બે વાર આવી શકે છે.'],
  [/^Filled in (\d+) fields?\.$/, 'भरे गए खाने: $1।', 'ભરેલાં ખાનાં: $1.'],
  [/^Imported (\d+) steps\. Review settings before Run\.$/, '$1 चरण आयात किए। चलाने से पहले सेटिंग जाँचें।', '$1 પગલાં આયાત કર્યાં. ચલાવતાં પહેલાં સેટિંગ તપાસો.'],
  [/^Array \((\d+)\)$/, 'ऐरे ($1)', 'ઍરે ($1)'],
  [/^Object \((\d+)\)$/, 'ऑब्जेक्ट ($1)', 'ઑબ્જેક્ટ ($1)'],
  [/^Preview of page (\d+)$/, 'पन्ना $1 का पूर्वावलोकन', 'પાના $1નું પૂર્વદર્શન'],
  [/^Page (\d+) of the original$/, 'मूल फ़ाइल का पन्ना $1', 'મૂળ ફાઇલનું પાનું $1'],
  [/^Page (\d+) of the result$/, 'परिणाम का पन्ना $1', 'પરિણામનું પાનું $1'],
  [/^Before, page (\d+)$/, 'पहले, पन्ना $1', 'પહેલાં, પાનું $1'],
  [/^After, page (\d+) only\. Nothing is saved until you press Run\.$/, 'बाद में, सिर्फ़ पन्ना $1। चलाएँ दबाने तक कुछ नहीं सहेजा जाता।', 'પછી, ફક્ત પાનું $1. ચલાવો દબાવો ત્યાં સુધી કંઈ સાચવાતું નથી.'],
  [/^Preview, page (\d+) only\. Nothing is saved until you press Run\.$/, 'सिर्फ़ पन्ना $1 की झलक। चलाएँ दबाने तक कुछ नहीं सहेजा जाता।', 'ફક્ત પાના $1ની ઝલક. ચલાવો દબાવો ત્યાં સુધી કંઈ સાચવાતું નથી.'],
  [/^Searching page (\d+) of (\d+)…$/, '$2 में से पन्ना $1 खोज रहे हैं…', '$2માંથી પાનું $1 શોધીએ છીએ…'],
  [/^Reading page (\d+)…$/, 'पन्ना $1 पढ़ रहे हैं…', 'પાનું $1 વંચાય છે…'],
  [/^Reading page (\d+) \((\d+)%\)…$/, 'पन्ना $1 पढ़ रहे हैं ($2%)…', 'પાનું $1 વંચાય છે ($2%)…'],
  [/^Reading page (\d+) \((\d+) of (\d+)\)…$/, 'पन्ना $1 पढ़ रहे हैं ($3 में से $2)…', 'પાનું $1 વંચાય છે ($3માંથી $2)…'],
  [/^Reading page (\d+) \((\d+) of (\d+)\) \((\d+)%\)…$/, 'पन्ना $1 पढ़ रहे हैं ($3 में से $2) ($4%)…', 'પાનું $1 વંચાય છે ($3માંથી $2) ($4%)…'],
  [/^Enter a page from 1 to (\d+)\.$/, '१ से $1 के बीच पन्ना लिखें।', '૧ થી $1 વચ્ચેનું પાનું લખો.'],
  [/^This PDF has (\d+) pages?\.$/, 'इस PDF में पन्ने: $1।', 'આ PDFનાં પાનાં: $1.'],
  [/^There is no page (\d+)\. Pages start at 1\.$/, 'पन्ना $1 नहीं है। पन्ने १ से शुरू होते हैं।', 'પાનું $1 નથી. પાનાં ૧થી શરૂ થાય છે.'],
  [/^Page (\d+) doesn't exist: this PDF only has (\d+) pages?\.$/, 'पन्ना $1 नहीं है। इस PDF में कुल पन्ने: $2।', 'પાનું $1 નથી. આ PDFમાં કુલ પાનાં: $2.'],
  [/^Can't split after page (\d+): this PDF has (\d+) pages\.$/, 'पन्ना $1 के बाद नहीं बाँट सकते। कुल पन्ने: $2।', 'પાના $1 પછી વહેંચી શકાતું નથી. કુલ પાનાં: $2.'],
  [/^That leaves the PDF in one piece\. This file has (\d+) pages; choose fewer than (\d+) pages per file\.$/, 'इससे PDF नहीं बँटेगी। कुल पन्ने: $1। हर फ़ाइल के लिए $2 से कम पन्ने चुनें।', 'આથી PDF વહેંચાશે નહીં. કુલ પાનાં: $1. દરેક ફાઇલ માટે $2 કરતાં ઓછાં પાનાં પસંદ કરો.'],
  [/^Reading image (\d+)…$/, 'चित्र $1 पढ़ रहे हैं…', 'ચિત્ર $1 વંચાય છે…'],
  [/^Preparing image (\d+) of (\d+)…$/, '$2 में से चित्र $1 बना रहे हैं…', '$2માંથી ચિત્ર $1 બનાવીએ છીએ…'],
  [/^Saving image (\d+) of (\d+)…$/, '$2 में से चित्र $1 सहेज रहे हैं…', '$2માંથી ચિત્ર $1 સાચવીએ છીએ…'],
  [/^Reading certificate (\d+) of (\d+)…$/, '$2 में से प्रमाणपत्र $1 पढ़ रहे हैं…', '$2માંથી પ્રમાણપત્ર $1 વંચાય છે…'],
  [/^(\d+) certificate images selected\. Choose (\d+) or fewer, or convert some to PDF first\.$/,
    'प्रमाणपत्रों के $1 चित्र चुने हैं। $2 या उससे कम चुनें या पहले कुछ चित्रों को PDF में बदलें।',
    'પ્રમાણપત્રોનાં $1 ચિત્રો પસંદ કર્યાં છે. $2 કે તેથી ઓછાં પસંદ કરો અથવા પહેલાં કેટલાંક ચિત્રોને PDFમાં ફેરવો.'],
  [/^Choose fewer copies\. This size fits (\d+) on one sheet\.$/, 'कम प्रतियाँ चुनें। एक शीट पर $1 आती हैं।', 'ઓછી નકલો પસંદ કરો. એક શીટ પર $1 આવે છે.'],
  [/^Horizontal ([\d.]+)%, vertical ([\d.]+)%\. Zoom ([\d.]+)%\.$/, 'आड़ा $1%, खड़ा $2%। ज़ूम $3%।', 'આડું $1%, ઊભું $2%. ઝૂમ $3%.'],
  [/^Date rule (\d+)$/, 'तारीख़ का नियम $1', 'તારીખનો નિયમ $1'],
  [/^Remove date rule (\d+)$/, 'तारीख़ का नियम $1 हटाएँ', 'તારીખનો નિયમ $1 દૂર કરો'],
  [/^Eligibility checklist · (\d+) passed · (\d+) failed · (\d+) missing · (\d+) invalid$/, 'पात्रता जाँच सूची · सही: $1 · गलत: $2 · ग़ायब: $3 · अमान्य: $4', 'લાયકાતની યાદી · યોગ્ય: $1 · અયોગ્ય: $2 · ખૂટે છે: $3 · અમાન્ય: $4'],
  [/^Attend the first class to reach ([\d.]+)%\.$/, '$1% तक पहुँचने के लिए पहली कक्षा में उपस्थित रहें।', '$1% સુધી પહોંચવા પહેલા વર્ગમાં હાજર રહો.'],
  [/^Attend 1 more class to reach ([\d.]+)%\.$/, '$1% तक पहुँचने के लिए एक और कक्षा में उपस्थित रहें।', '$1% સુધી પહોંચવા વધુ એક વર્ગમાં હાજર રહો.'],
  [/^Attend (\d+) consecutive classes to reach ([\d.]+)%\.$/, '$2% तक पहुँचने के लिए लगातार $1 कक्षाओं में उपस्थित रहें।', '$2% સુધી પહોંચવા સતત $1 વર્ગમાં હાજર રહો.'],
  [/^You can miss (\d+) more class(?:es)? and stay at or above ([\d.]+)%\.$/, '$1 और कक्षाएँ छोड़ने पर भी उपस्थिति कम से कम $2% रहेगी।', 'વધુ $1 વર્ગ છોડવા છતાં હાજરી ઓછામાં ઓછી $2% રહેશે.'],
  [/^the maximum magnitude after rounding is (₹[\d,.]+)\.$/, 'गोल करने के बाद राशि का अधिकतम परिमाण $1 है।', 'ગોળ કર્યા પછી રકમનું મહત્તમ પરિમાણ $1 છે.'],
  [/^Leading zeros are ignored\. Round to the nearest paisa, with halves away from zero\. Zero has no sign\. Maximum magnitude: (₹[\d,.]+) after rounding\.$/,
    'शुरू के शून्य नहीं गिनते। निकटतम पैसे में गोल करते हैं, आधा पैसा शून्य से दूर। शून्य पर कोई चिह्न नहीं है। गोल करने के बाद अधिकतम परिमाण: $1।',
    'શરૂઆતનાં શૂન્ય ગણતાં નથી. નજીકના પૈસે ગોળ કરીએ છીએ, અડધો પૈસો શૂન્યથી દૂર. શૂન્યને કોઈ ચિહ્ન નથી. ગોળ કર્યા પછી મહત્તમ પરિમાણ: $1.'],
  [/^Row (\d+), column (\d+)$/, 'पंक्ति $1, स्तंभ $2', 'પંક્તિ $1, કૉલમ $2'],
  [/^(\d+) data rows? × (\d+) columns?$/, 'पंक्तियाँ: $1 × स्तंभ: $2', 'પંક્તિઓ: $1 × કૉલમ: $2'],
  [/^ · (\d+) data rows · (\d+) columns$/, ' · पंक्तियाँ: $1 · स्तंभ: $2', ' · પંક્તિઓ: $1 · કૉલમ: $2'],
  [/^Preparing row (\d+)…$/, 'पंक्ति $1 तैयार कर रहे हैं…', 'પંક્તિ $1 તૈયાર કરીએ છીએ…'],
  [/^(\d+) skipped$/, 'छोड़ी गई: $1', 'છોડેલી: $1'],
  [/^(\d+) flagged$/, 'जाँचें: $1', 'તપાસો: $1'],
  [/^Rows: ([\d, ]+)$/, 'पंक्तियाँ: $1', 'પંક્તિઓ: $1'],
  [/^Field (\d+): keep the full width and baseline on the page and use 5–96 pt text\.$/,
    'फ़ील्ड $1: पूरी चौड़ाई और आधार रेखा पन्ने पर रखें और ५–९६ pt का पाठ चुनें।',
    'ફીલ્ડ $1: આખી પહોળાઈ અને આધારરેખા પાના પર રાખો અને ૫–૯૬ ptનું લખાણ પસંદ કરો.'],
  [/^([\d.]+ × [\d.]+ mm · \d+ ppi) · This image may look soft when printed\.$/,
    '$1 · छपाई में चित्र धुँधला दिख सकता है।', '$1 · છાપેલું ચિત્ર ઝાંખું દેખાઈ શકે છે.'],
  [/^Words: (\d+)$/, 'शब्द: $1', 'શબ્દો: $1'],
  [/^Characters: (\d+)$/, 'अक्षर: $1', 'અક્ષરો: $1'],
  [/^Characters without whitespace: (\d+)$/, 'खाली जगह छोड़कर अक्षर: $1', 'ખાલી જગ્યા સિવાયના અક્ષરો: $1'],
  [/^Sentences: (\d+)$/, 'वाक्य: $1', 'વાક્યો: $1'],
  [/^Lines: (\d+)$/, 'पंक्तियाँ: $1', 'પંક્તિઓ: $1'],
  [/^Paragraphs: (\d+)$/, 'अनुच्छेद: $1', 'ફકરા: $1'],
  [/^UTF-8 bytes: (\d+)$/, 'UTF-8 बाइट: $1', 'UTF-8 બાઇટ: $1'],
  [/^(: |)(\d+–\d+) bytes?$/, '$1$2 बाइट', '$1$2 બાઇટ'],
  [/^(: |)At least (\d+) bytes?$/, '$1कम से कम $2 बाइट', '$1ઓછામાં ઓછી $2 બાઇટ'],
  [/^(: |)At most (\d+) bytes?$/, '$1अधिकतम $2 बाइट', '$1વધુમાં વધુ $2 બાઇટ'],
  [/^(: |)Any size$/, '$1कोई भी आकार', '$1કોઈ પણ કદ'],
  [/^Expected: Any size$/, 'अपेक्षित: कोई भी आकार', 'અપેક્ષિત: કોઈ પણ કદ'],
  [/^Expected: At least (\d+) bytes?$/, 'अपेक्षित: कम से कम $1 बाइट', 'અપેક્ષિત: ઓછામાં ઓછી $1 બાઇટ'],
  [/^Expected: At most (\d+) bytes?$/, 'अपेक्षित: अधिकतम $1 बाइट', 'અપેક્ષિત: વધુમાં વધુ $1 બાઇટ'],
  [/^Expected: Under (\d+) bytes? \(at most (\d+) bytes?\)$/, 'अपेक्षित: $1 बाइट से कम (अधिकतम $2 बाइट)', 'અપેક્ષિત: $1 બાઇટથી ઓછી (વધુમાં વધુ $2 બાઇટ)'],
  [/^(\d+) bytes?$/, '$1 बाइट', '$1 બાઇટ'],
  [/^(\d+) bytes? · Below minimum by (\d+) bytes?$/, '$1 बाइट · न्यूनतम से $2 बाइट कम', '$1 બાઇટ · લઘુતમ કરતાં $2 બાઇટ ઓછી'],
  [/^(\d+) bytes? · Above maximum by (\d+) bytes?$/, '$1 बाइट · अधिकतम से $2 बाइट अधिक', '$1 બાઇટ · મહત્તમ કરતાં $2 બાઇટ વધુ'],
  [/^Within the (\d+)-byte limit\. Final PDF: (\d+) bytes\.$/, '$1 बाइट की सीमा में। अंतिम PDF: $2 बाइट।', '$1 બાઇટની મર્યાદામાં. અંતિમ PDF: $2 બાઇટ.'],
  [/^Over the (\d+)-byte limit by (\d+) bytes?\. Final PDF: (\d+) bytes\.$/, '$1 बाइट की सीमा से $2 बाइट अधिक। अंतिम PDF: $3 बाइट।', '$1 બાઇટની મર્યાદા કરતાં $2 બાઇટ વધુ. અંતિમ PDF: $3 બાઇટ.'],
  [/^Reading time: (\d+) min (\d+) sec at (\d+) words\/min$/, 'पढ़ने का समय: $1 मिनट $2 सेकंड ($3 शब्द/मिनट)', 'વાંચવાનો સમય: $1 મિનિટ $2 સેકન્ડ ($3 શબ્દો/મિનિટ)'],
]

function digits(text: string, i: number) {
  const alphabet = i ? '૦૧૨૩૪૫૬૭૮૯' : '०१२३४५६७८९'
  return text.replace(/\d/g, d => alphabet[Number(d)]!)
}

function part(text: string, i: 0 | 1) {
  for (const [pattern, hi, gu] of patterns) {
    const m = pattern.exec(text)
    if (m) return (i ? gu : hi).replace(/\$(\d+)/g, (_, n) => digits(m[Number(n)]!, i))
  }
  if (/^(?:\d+(?:\.\d+)? (?:[KMG]?B|px)|\d+%|\d+ × \d+ px)$/.test(text)) return digits(text, i)
}

export function dynamic(text: string, i: 0 | 1, lookup: (s: string) => string): string | undefined {
  const simple = part(text, i)
  if (simple) return simple
  const batch = /^(\d+) succeeded · (\d+) failed · (\d+) skipped\. (Print one sample .+)$/.exec(text)
  if (batch && lookup(batch[4]!) !== batch[4]) {
    const totals = i ? `સફળ: ${batch[1]} · નિષ્ફળ: ${batch[2]} · છોડેલી: ${batch[3]}.`
      : `सफल: ${batch[1]} · विफल: ${batch[2]} · छोड़ी गई: ${batch[3]}।`
    return `${digits(totals, i)} ${lookup(batch[4]!)}`
  }
  const schedule = /^(Repayment schedule|Loan [AB] repayment schedule) · (\d+) payments?$/.exec(text)
  if (schedule) return `${lookup(schedule[1]!)} · ${i ? 'હપ્તા' : 'किस्तें'}: ${digits(schedule[2]!, i)}`
  // Calculator errors contain only fixed field labels and validation copy.
  if (/^(?:Loan [AB]|Amount|Principal|Upfront fees|Initial investment|Contribution per period|Classes attended|Classes held|Planned presences|Planned absences|Target percentage): /.test(text)) {
    const fields = text.split(': ')
    const translated = fields.map(s => part(s, i) ?? lookup(s))
    if (translated.every((s, n) => s !== fields[n])) return translated.join(': ')
  }
  // Bounded structural patterns, not token-by-token translation of arbitrary
  // strings. A missing translation (including a new suffix) falls back intact.
  if (/^(?:\d+%|\d+ (?:of \d+ |files? )?selected|\d+(?:\.\d+)? [KMG]?B|Words: \d+|Original|Result|Photo|Signature|Certificates) · /.test(text)) {
    return text.split(' · ').map(s => part(s, i) ?? lookup(s)).join(' · ')
  }
  const summary = /^(Document checklist|Exam kit checklist) · Pass: (\d+) · Fail: (\d+) · Missing: (\d+) · Extra: (\d+) · Optional: (\d+)$/.exec(text)
  if (summary) return [lookup(summary[1]!), ...['Pass', 'Fail', 'Missing', 'Extra', 'Optional']
    .map((label, n) => `${lookup(label)}: ${digits(summary[n + 2]!, i)}`)].join(' · ')
  const role = /^(\d+) · ([\s\S]*) · (Required|Optional)$/.exec(text)
  if (role) return `${digits(role[1]!, i)} · ${role[2]} · ${lookup(role[3]!)}`
  if (text.startsWith('Assign file to ')) return `${text.slice(15)} ${i ? 'માટે ફાઇલ પસંદ કરો' : 'के लिए फ़ाइल चुनें'}`
  const file = /^(File \d+(?: of \d+)?): (.+)$/.exec(text)
  if (file) return `${part(file[1]!, i)}: ${part(file[2]!, i) ?? lookup(file[2]!)}`
  const step = /^Step (\d+) of (\d+): (.+)$/.exec(text)
  if (step) return `${digits(step[2]!, i)}${i ? 'માંથી પગલું' : ' में से चरण'} ${digits(step[1]!, i)}: ${lookup(step[3]!)}`
  const preset = /^(.+)\. (\d+) steps\.$/.exec(text)
  if (preset && lookup(preset[1]!) !== preset[1]) return `${lookup(preset[1]!)} · ${digits(preset[2]!, i)} ${i ? 'પગલાં' : 'चरण'}`
  const change = /^(Added|Moved) (.+) (?:as|at|to) step (\d+)(?: of (\d+))?\.$/.exec(text)
  if (change && lookup(change[2]!) !== change[2]) {
    const position = (change[4] ? digits(change[4], i) + (i ? 'માંથી ' : ' में से ') : '') + (i ? 'પગલું ' : 'चरण ') + digits(change[3]!, i)
    const action = change[1] === 'Added' ? (i ? 'ઉમેર્યું' : 'जोड़ा') : (i ? 'ખસેડ્યું' : 'खिसकाया')
    return `${lookup(change[2]!)}: ${action} · ${position}`
  }
  const removed = /^Removed (.+)\. (\d+) steps left\.$/.exec(text)
  if (removed && lookup(removed[1]!) !== removed[1]) return `${lookup(removed[1]!)} ${i ? 'કાઢ્યું. બાકી પગલાં' : 'हटाया। बचे चरण'}: ${digits(removed[2]!, i)}`
  const bound = /^Expected: (At least|At most|Under) (\d+) KB \((fit both|1 KB = 1,0(?:00|24) bytes)\) · (minimum|maximum) (\d+) bytes?$/.exec(text)
  if (bound) {
    const [, mode, amount, definition, edge, n] = bound
    const unit = definition === 'fit both' ? (i ? 'બંને મર્યાદા' : 'दोनों सीमाएँ') :
      definition!.replace('bytes', i ? 'બાઇટ' : 'बाइट')
    const inclusive = edge === 'minimum' ? (i ? 'લઘુતમ' : 'न्यूनतम') : (i ? 'મહત્તમ' : 'अधिकतम')
    const rule = mode === 'Under' ? `${amount} KB ${i ? 'કરતાં ઓછું' : 'से कम'}` : `${inclusive} ${amount} KB`
    return digits(`${i ? 'અપેક્ષિત' : 'अपेक्षित'}: ${rule} (${unit}) · ${inclusive} ${n} ${i ? 'બાઇટ' : 'बाइट'}`, i)
  }
  const size = /^(?:(First image|#\d+) · )?(?:(\d+ × \d+ px) · )?(?:(\d+) bytes → )?(?:(Photo|Signature): )?(\d+ × \d+ px) · (?:(Above maximum|Below minimum|Within range): )?([\d,]+) bytes?(?: \(([\d.]+) KB\) · requested (\d+–\d+) KB\.| · expected (\d+–\d+) bytes?\.)?$/.exec(text)
  if (size) {
    const [, first, original, before, role, dimensions, verdict, total, kb, requested, expected] = size
    const bytes = i ? 'બાઇટ' : 'बाइट'
    return digits((first ? `${lookup(first)} · ` : '') + (original ? `${original} · ` : '') +
      (before ? `${before} ${bytes} → ` : '') + (role ? `${lookup(role)}: ` : '') + `${dimensions} · ` +
      (verdict ? `${lookup(verdict)}: ` : '') + `${total} ${bytes}` +
      (kb ? ` (${kb} KB) · ${i ? 'માંગેલું કદ' : 'माँगा गया आकार'} ${requested} KB.` : '') +
      (expected ? ` · ${i ? 'અપેક્ષિત' : 'अपेक्षित'} ${expected} ${bytes}.` : ''), i)
  }
  const error = /^"([\s\S]+)" isn't a page (or range|number)\. Use numbers like (?:2 or 4-7|3, 7)\.$/.exec(text)
  if (error) return i ? `“${error[1]}” માન્ય નથી. ${error[2] === 'number' ? '૩, ૭' : '૨ કે ૪-૭'} જેવા નંબર આપો.`
    : `“${error[1]}” मान्य नहीं है। ${error[2] === 'number' ? '३, ७' : '२ या ४-७'} जैसे नंबर दें।`
  const firstOnly = /^These use just one file, ([\s\S]*):$/.exec(text)
  if (firstOnly) return i ? `આ ટૂલ ફક્ત આ ફાઇલ વાપરે છે: ${firstOnly[1]}` : `ये टूल सिर्फ़ इस फ़ाइल पर चलते हैं: ${firstOnly[1]}`
  const selection = /^(Reading cancelled\.|Removed file \d+\.|Moved file \d+ to position \d+ of \d+\.|Text ready\.) (.+)$/.exec(text)
  if (selection) return `${part(selection[1]!, i) ?? lookup(selection[1]!)} ${dynamic(selection[2]!, i, lookup) ?? selection[2]}`
}
