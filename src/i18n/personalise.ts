import type { Pair } from './directory'

export const personalise: Record<string, Pair> = {
  'PDF background resolution': ['PDF पृष्ठभूमि का रिज़ॉल्यूशन', 'PDF પૃષ્ઠભૂમિનું રિઝોલ્યુશન'],
  'Image print width (mm)': ['छपाई में चित्र की चौड़ाई (mm)', 'છાપેલા ચિત્રની પહોળાઈ (mm)'],
  'Select one unprotected, single-page PDF or a browser-readable image above. Use a blank design: the visible background appears on every page.':
    ['ऊपर बिना पासवर्ड वाली एक पन्ने की PDF या ब्राउज़र में खुलने वाला चित्र चुनें। खाली डिज़ाइन लें, क्योंकि दिख रही पृष्ठभूमि हर पन्ने पर छपेगी।',
      'ઉપર પાસવર્ડ વિનાની એક પાનાની PDF કે બ્રાઉઝરમાં ખૂલે તેવું ચિત્ર પસંદ કરો. ખાલી ડિઝાઇન લો કારણ કે દેખાતી પૃષ્ઠભૂમિ દરેક પાને છપાશે.'],
  'Template: 16 MiB, 16.7 megapixels, 20–450 mm per side. Backgrounds become JPEG images on white; text uses device fonts and is not selectable.':
    ['टेम्पलेट: १६ MiB, १६.७ मेगापिक्सेल, हर भुजा २०–४५० mm। पृष्ठभूमि सफ़ेद आधार पर JPEG बनती है। पाठ इस डिवाइस के फ़ॉन्ट से बनता है और उसे चुना नहीं जा सकता।',
      'ટેમ્પ્લેટ: ૧૬ MiB, ૧૬.૭ મેગાપિક્સેલ, દરેક બાજુ ૨૦–૪૫૦ mm. પૃષ્ઠભૂમિ સફેદ આધાર પર JPEG બને છે. લખાણ માટે આ ઉપકરણના ફૉન્ટ વપરાય છે અને લખાણ પસંદ કરી શકાતું નથી.'],
  'Select CSV': ['CSV चुनें', 'CSV પસંદ કરો'],
  'Remove list': ['सूची हटाएँ', 'યાદી દૂર કરો'],
  'Select a CSV with headers.': ['शीर्षकों वाली CSV चुनें।', 'મથાળાંવાળી CSV પસંદ કરો.'],
  'UTF-8 CSV: 1 MiB, 24 columns, 100 data rows. Use unique headers. Map 1–6 single-line fields of 256 characters each. Limit: 32 MiB of PDFs per run.':
    ['UTF-8 CSV: १ MiB, २४ स्तंभ, डेटा की १०० पंक्तियाँ। अलग-अलग शीर्षक रखें। १–६ फ़ील्ड चुनें, हर फ़ील्ड में २५६ अक्षरों की एक पंक्ति। एक बार में PDF की कुल सीमा ३२ MiB है।',
      'UTF-8 CSV: ૧ MiB, ૨૪ કૉલમ, ડેટાની ૧૦૦ પંક્તિ. જુદાં જુદાં મથાળાં રાખો. ૧–૬ ફીલ્ડ પસંદ કરો, દરેકમાં ૨૫૬ અક્ષરની એક લીટી. એક વારની PDF મર્યાદા કુલ ૩૨ MiB છે.'],
  'Duplicate headers. Give each column a different name and select the CSV again.':
    ['शीर्षक दोहराए गए हैं। हर स्तंभ को अलग नाम दें और CSV फिर चुनें।', 'મથાળાં એકસરખાં છે. દરેક કૉલમને જુદું નામ આપો અને CSV ફરી પસંદ કરો.'],
  'Preparing template…': ['टेम्पलेट तैयार हो रहा है…', 'ટેમ્પ્લેટ તૈયાર થાય છે…'],
  'Reading list…': ['सूची पढ़ रहे हैं…', 'યાદી વંચાય છે…'],
  'Checking rows…': ['पंक्तियाँ जाँच रहे हैं…', 'પંક્તિઓ તપાસાય છે…'],
  'Text fields': ['पाठ के फ़ील्ड', 'લખાણનાં ફીલ્ડ'],
  'Add field': ['फ़ील्ड जोड़ें', 'ફીલ્ડ ઉમેરો'],
  'Remove field': ['फ़ील्ड हटाएँ', 'ફીલ્ડ દૂર કરો'],
  'CSV column': ['CSV का स्तंभ', 'CSVની કૉલમ'],
  'Left (mm)': ['बाएँ से (mm)', 'ડાબેથી (mm)'],
  'Baseline from top (mm)': ['ऊपर से आधार रेखा (mm)', 'ઉપરથી આધારરેખા (mm)'],
  'Field width (mm)': ['फ़ील्ड की चौड़ाई (mm)', 'ફીલ્ડની પહોળાઈ (mm)'],
  'Font size (pt)': ['फ़ॉन्ट का आकार (pt)', 'ફૉન્ટનું કદ (pt)'],
  'Text alignment': ['पाठ का संरेखण', 'લખાણની ગોઠવણી'],
  'Move selected field': ['चुना हुआ फ़ील्ड खिसकाएँ', 'પસંદ કરેલું ફીલ્ડ ખસેડો'],
  'Drag the guide or focus it and use the arrows to move 1 mm. Hold Shift for 5 mm. The guide does not print.':
    ['गाइड खींचें या उस पर फ़ोकस करके तीर से १ mm खिसकाएँ। ५ mm के लिए Shift दबाए रखें। गाइड नहीं छपेगी।',
      'માર્ગદર્શક રેખા ખેંચો અથવા તેના પર ફોકસ કરીને તીર વડે ૧ mm ખસેડો. ૫ mm માટે Shift દબાવી રાખો. માર્ગદર્શક રેખા છપાશે નહીં.'],
  'Row preview': ['पंक्ति का पूर्वावलोकन', 'પંક્તિનું પૂર્વદર્શન'],
  'Personalised page preview': ['तैयार पन्ने का पूर्वावलोकन', 'તૈયાર પાનાનું પૂર્વદર્શન'],
  'Preview area': ['पूर्वावलोकन क्षेत्र', 'પૂર્વદર્શન વિસ્તાર'],
  'Enlarge preview': ['पूर्वावलोकन बड़ा करें', 'પૂર્વદર્શન મોટું કરો'],
  'Fit page': ['पूरा पन्ना दिखाएँ', 'આખું પાનું બતાવો'],
  'Hide guide': ['गाइड छिपाएँ', 'માર્ગદર્શક રેખા છુપાવો'],
  'Show guide': ['गाइड दिखाएँ', 'માર્ગદર્શક રેખા બતાવો'],
  'Preview row': ['पंक्ति देखें', 'પંક્તિ જુઓ'],
  'Previous row': ['पिछली पंक्ति', 'અગાઉની પંક્તિ'],
  'Next row': ['अगली पंक्ति', 'આગળની પંક્તિ'],
  'Skip this row': ['यह पंक्ति छोड़ें', 'આ પંક્તિ છોડો'],
  'Next flagged row': ['अगली चिह्नित पंक्ति', 'આગળની ચિહ્નિત પંક્તિ'],
  'Missing value.': ['मान खाली है।', 'મૂલ્ય ખાલી છે.'],
  'Use one line without tabs or control characters.': ['एक पंक्ति में लिखें, टैब या नियंत्रण चिह्न न डालें।', 'એક લીટીમાં લખો, ટૅબ કે નિયંત્રણ ચિહ્નો ન મૂકો.'],
  'Text overflow. Widen the field, reduce the font size or shorten the value.':
    ['पाठ फ़ील्ड में नहीं समाया। चौड़ाई बढ़ाएँ, फ़ॉन्ट छोटा करें या पाठ घटाएँ।', 'લખાણ ફીલ્ડમાં સમાતું નથી. પહોળાઈ વધારો, ફૉન્ટ નાનો કરો અથવા લખાણ ટૂંકાવો.'],
  'A glyph may be unavailable. Check the device fonts or change the value.':
    ['किसी अक्षर का रूप शायद उपलब्ध नहीं है। डिवाइस के फ़ॉन्ट जाँचें या मान बदलें।', 'કોઈ અક્ષરનું રૂપ ઉપલબ્ધ ન પણ હોય. ઉપકરણના ફૉન્ટ તપાસો અથવા મૂલ્ય બદલો.'],
  'Text crosses the page edge. Move the baseline or reduce the size.':
    ['पाठ पन्ने से बाहर जाता है। आधार रेखा खिसकाएँ या आकार घटाएँ।', 'લખાણ પાનાની બહાર જાય છે. આધારરેખા ખસેડો અથવા કદ ઘટાડો.'],
  'Correct or skip the flagged rows before running.':
    ['चलाने से पहले चिह्नित पंक्तियाँ सुधारें या छोड़ें।', 'ચલાવતાં પહેલાં ચિહ્નિત પંક્તિઓ સુધારો અથવા છોડો.'],
  'PDF output': ['PDF परिणाम', 'PDF પરિણામ'],
  'Individual PDFs': ['अलग-अलग PDF', 'અલગ અલગ PDF'],
  'Combined PDF': ['एक संयुक्त PDF', 'એક સંયુક્ત PDF'],
  'Include the first field in file names': ['फ़ाइल नाम में पहला फ़ील्ड जोड़ें', 'ફાઇલના નામમાં પહેલું ફીલ્ડ ઉમેરો'],
  'File names start with the data row number. With multiple PDFs, choose Download all (.zip) in the results.':
    ['फ़ाइल नाम डेटा की पंक्ति संख्या से शुरू होते हैं। एक से अधिक PDF के लिए परिणाम में सभी डाउनलोड करें (.zip) चुनें।',
      'ફાઇલનાં નામ ડેટાની પંક્તિના ક્રમાંકથી શરૂ થાય છે. એકથી વધુ PDF માટે પરિણામમાં બધું ડાઉનલોડ કરો (.zip) પસંદ કરો.'],
  'First row': ['पहली पंक्ति', 'પહેલી પંક્તિ'],
  'Last row': ['अंतिम पंक्ति', 'છેલ્લી પંક્તિ'],
  'Just this row': ['केवल यह पंक्ति', 'ફક્ત આ પંક્તિ'],
  'All rows': ['सभी पंक्तियाँ', 'બધી પંક્તિઓ'],
  'Print one sample at actual size (100%). Turn off “Fit to page” and check the margins.':
    ['एक नमूना वास्तविक आकार (१००%) पर छापें। “Fit to page” बंद करें और हाशिए जाँचें।',
      'એક નમૂનો મૂળ કદ (૧૦૦%) પર છાપો. “Fit to page” બંધ કરો અને હાંસિયા તપાસો.'],
  'Row report': ['पंक्ति रिपोर्ट', 'પંક્તિનો અહેવાલ'],
  Skipped: ['छोड़ी गई', 'છોડેલી'],
  'Skipped · size limit': ['छोड़ी गई · आकार सीमा', 'છોડેલી · કદની મર્યાદા'],
  Failed: ['विफल', 'નિષ્ફળ'],
  'Outside range': ['सीमा के बाहर', 'મર્યાદાની બહાર'],
}
