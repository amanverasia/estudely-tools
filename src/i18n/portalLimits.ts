import type { Pair } from './directory'

export const portalLimits: Record<string, Pair> = {
  'File size unit': ['फ़ाइल के आकार की इकाई', 'ફાઇલના કદનો એકમ'],
  'KB (1,024 bytes)': ['KB (१,०२४ बाइट)', 'KB (૧,૦૨૪ બાઇટ)'],
  'KB (1,000 bytes)': ['KB (१,००० बाइट)', 'KB (૧,૦૦૦ બાઇટ)'],
  'Fit both KB limits': ['KB की दोनों सीमाएँ मानें', 'KBની બંને મર્યાદા પાળો'],
  'Exact bytes': ['बाइट की सटीक संख्या', 'બાઇટની ચોક્કસ સંખ્યા'],
  'Maximum means': ['अधिकतम सीमा का मतलब', 'મહત્તમ મર્યાદાનો અર્થ'],
  'At most (≤)': ['इतना या इससे कम (≤)', 'આટલું કે તેનાથી ઓછું (≤)'],
  'Under (<)': ['इससे कम (<)', 'આનાથી ઓછું (<)'],
  'Effective limits': ['लागू सीमाएँ', 'લાગુ મર્યાદા'],
  'Minimum bytes': ['न्यूनतम बाइट', 'ઓછામાં ઓછી બાઇટ'],
  'Maximum bytes': ['अधिकतम बाइट', 'વધુમાં વધુ બાઇટ'],
  'Certificate PDF minimum bytes': ['प्रमाणपत्र PDF के न्यूनतम बाइट', 'પ્રમાણપત્ર PDFની લઘુતમ બાઇટ'],
  'Certificate PDF maximum bytes': ['प्रमाणपत्र PDF के अधिकतम बाइट', 'પ્રમાણપત્ર PDFની મહત્તમ બાઇટ'],
  'Proposed minimum bytes': ['सुझाए न्यूनतम बाइट', 'સૂચવેલી લઘુતમ બાઇટ'],
  'Proposed maximum bytes': ['सुझाए अधिकतम बाइट', 'સૂચવેલી મહત્તમ બાઇટ'],
  'Review size settings': ['आकार की सेटिंग जाँचें', 'કદનાં સેટિંગ તપાસો'],
  'Check the limits or select a different image. Run again to retry from the original.': [
    'सीमाएँ जाँचें या दूसरा चित्र चुनें। मूल चित्र से फिर कोशिश करने के लिए दोबारा चलाएँ।',
    'મર્યાદા તપાસો કે બીજું ચિત્ર પસંદ કરો. મૂળ ચિત્રથી ફરી પ્રયાસ કરવા ફરી ચલાવો.',
  ],
  'Enter both limits. Use 0 if there is no minimum.': [
    'दोनों सीमाएँ भरें। न्यूनतम सीमा न हो तो ० लिखें।', 'બંને મર્યાદા ભરો. લઘુતમ મર્યાદા ન હોય તો ૦ લખો.',
  ],
  'Use whole bytes up to 102400000. The maximum must be positive.': [
    '१०२४००००० तक पूरे बाइट लिखें। अधिकतम सीमा शून्य से बड़ी होनी चाहिए।',
    '૧૦૨૪૦૦૦૦૦ સુધી પૂર્ણ બાઇટ લખો. મહત્તમ મર્યાદા શૂન્યથી મોટી હોવી જોઈએ.',
  ],
  'Use whole KB up to 100000. The maximum must be positive.': [
    '१००००० तक पूरे KB लिखें। अधिकतम सीमा शून्य से बड़ी होनी चाहिए।',
    '૧૦૦૦૦૦ સુધી પૂર્ણ KB લખો. મહત્તમ મર્યાદા શૂન્યથી મોટી હોવી જોઈએ.',
  ],
  'Under 1 byte leaves no room for a file. Increase the maximum.': [
    '१ बाइट से कम में फ़ाइल नहीं बन सकती। अधिकतम सीमा बढ़ाएँ।', '૧ બાઇટથી ઓછામાં ફાઇલ બની શકતી નથી. મહત્તમ મર્યાદા વધારો.',
  ],
  'No overlap: the minimum at 1,024 bytes per KB exceeds the maximum at 1,000 bytes per KB. Check the limits or choose one unit.': [
    'दोनों शर्तें पूरी नहीं हो सकतीं। १,०२४ बाइट प्रति KB पर न्यूनतम आकार, १,००० बाइट प्रति KB पर अधिकतम से बड़ा है। सीमाएँ जाँचें या एक इकाई चुनें।',
    'બંને શરતો પૂરી થઈ શકતી નથી. ૧,૦૨૪ બાઇટ પ્રતિ KB પ્રમાણે લઘુતમ કદ ૧,૦૦૦ બાઇટ પ્રતિ KB પ્રમાણે મહત્તમ કરતાં મોટું છે. મર્યાદા તપાસો કે એક એકમ પસંદ કરો.',
  ],
  'For “Under”, the maximum must be greater than the minimum.': [
    '“इससे कम” के लिए अधिकतम सीमा न्यूनतम से बड़ी होनी चाहिए।', '“આનાથી ઓછું” માટે મહત્તમ મર્યાદા લઘુતમથી મોટી હોવી જોઈએ.',
  ],
  'The maximum must be at least the minimum. Use 0 if there is no minimum.': [
    'अधिकतम सीमा न्यूनतम से कम न हो। न्यूनतम सीमा न हो तो ० लिखें।', 'મહત્તમ મર્યાદા લઘુતમથી ઓછી ન હોય. લઘુતમ મર્યાદા ન હોય તો ૦ લખો.',
  ],
  'Label each part Photograph, Signature or Certificates. Use pixels, KB or bytes. “Under” excludes the limit. Review every suggestion against your form.': [
    'हर भाग पर अंग्रेज़ी में Photograph, Signature या Certificates लिखें। पिक्सेल, KB या बाइट दें। “Under” में सीमा शामिल नहीं है। हर सुझाव फ़ॉर्म से मिलाएँ।',
    'દરેક ભાગને અંગ્રેજીમાં Photograph, Signature કે Certificates નામ આપો. પિક્સેલ, KB કે બાઇટ વાપરો. “Under”માં મર્યાદા સામેલ નથી. દરેક સૂચન ફૉર્મ સાથે સરખાવો.',
  ],
  'Check the unit. If the form says only KB, it may mean 1,000 or 1,024 bytes. Choose Fit both to meet both limits.': [
    'इकाई जाँचें। सिर्फ़ KB लिखा हो तो मतलब १,००० या १,०२४ बाइट हो सकता है। दोनों के लिए “KB की दोनों सीमाएँ मानें” चुनें।',
    'એકમ તપાસો. ફક્ત KB લખ્યું હોય તો તેનો અર્થ ૧,૦૦૦ કે ૧,૦૨૪ બાઇટ હોઈ શકે. બંને માટે “KBની બંને મર્યાદા પાળો” પસંદ કરો.',
  ],
  'The current limit cannot be kept in whole KB. Enter both limits or use exact bytes.': [
    'मौजूदा सीमा पूरे KB में नहीं आ सकती। दोनों सीमाएँ भरें या बाइट की सटीक संख्या चुनें।',
    'હાલની મર્યાદા પૂર્ણ KBમાં રાખી શકાતી નથી. બંને મર્યાદા લખો કે બાઇટની ચોક્કસ સંખ્યા પસંદ કરો.',
  ],
  'Conflicting size units. Confirm the definition of KB and enter the limits manually.': [
    'आकार की इकाइयाँ मेल नहीं खातीं। KB का मतलब जाँचकर सीमाएँ खुद भरें।', 'કદના એકમો મળતા નથી. KBનો અર્થ તપાસીને મર્યાદા જાતે લખો.',
  ],
  'Contradictory size limits. Enter an ordered minimum and maximum.': [
    'आकार की सीमाएँ मेल नहीं खातीं। न्यूनतम और अधिकतम सही क्रम में भरें।', 'કદની મર્યાદા મળતી નથી. લઘુતમ અને મહત્તમ યોગ્ય ક્રમમાં લખો.',
  ],
  'Maximum size not specified. Confirm the limit.': ['अधिकतम आकार नहीं मिला। सीमा जाँचें।', 'મહત્તમ કદ આપ્યું નથી. મર્યાદા તપાસો.'],
  'Size cannot be entered exactly. Check the unit and use whole bytes within the editor limits.': [
    'यह आकार ठीक-ठीक नहीं लिखा जा सकता। इकाई जाँचें और दी गई सीमा में पूरे बाइट लिखें।',
    'આ કદ ચોક્કસ રીતે લખી શકાતું નથી. એકમ તપાસો અને આપેલી મર્યાદામાં પૂર્ણ બાઇટ લખો.',
  ],
  'Unclear number, unit or size. Use a range, minimum, maximum or “under”.': [
    'संख्या, इकाई या आकार स्पष्ट नहीं है। सीमा लिखें या “minimum”, “maximum” या “under” का इस्तेमाल करें।',
    'આંકડો, એકમ કે કદ સ્પષ્ટ નથી. મર્યાદા લખો કે “minimum”, “maximum” અથવા “under” વાપરો.',
  ],
  'Converted to exact bytes. Confirm the size unit against the original instructions.': [
    'बाइट की सटीक संख्या में बदला। इकाई मूल निर्देशों से मिलाएँ।', 'બાઇટની ચોક્કસ સંખ્યામાં ફેરવ્યું. એકમ મૂળ સૂચનાઓ સાથે સરખાવો.',
  ],
  'Kit settings changed. Preview the requirements again.': [
    'किट की सेटिंग बदली है। ज़रूरतें फिर देखें।', 'કિટનાં સેટિંગ બદલાયાં છે. જરૂરિયાતો ફરી જુઓ.',
  ],
  'Checks oriented pixel dimensions and actual bytes, not the filename.': [
    'नाम के बजाय सही दिशा में पिक्सेल का माप और असली बाइट जाँचता है।', 'નામને બદલે સાચી દિશામાં પિક્સેલનું માપ અને વાસ્તવિક બાઇટ તપાસે છે.',
  ],
  'JPEG quality can only change size so far. Check the actual bytes; images are never padded to meet a minimum.': [
    'JPEG की गुणवत्ता बदलकर आकार एक हद तक ही बदल सकता है। असली बाइट जाँचें। न्यूनतम आकार पाने के लिए अतिरिक्त डेटा नहीं जोड़ा जाता।',
    'JPEGની ગુણવત્તાથી કદ અમુક હદ સુધી જ બદલાય છે. ખરેખર કેટલી બાઇટ છે તે તપાસો. લઘુતમ કદ મેળવવા વધારાનો ડેટા ઉમેરાતો નથી.',
  ],
  'PNG and WebP are measured at the chosen dimensions without a quality search. WebP writing depends on the browser.': [
    'PNG और WebP को चुने माप पर गुणवत्ता बदले बिना मापते हैं। WebP सहेजने की सुविधा ब्राउज़र पर निर्भर है।',
    'PNG અને WebPને પસંદ કરેલા માપે ગુણવત્તા બદલ્યા વિના માપીએ છીએ. WebP સાચવવાની સુવિધા બ્રાઉઝર પર આધારિત છે.',
  ],
  'Uses the original and the requested dimensions. Cropping trims edges. JPEG tries the byte limit. Other formats use fixed quality. No padding is added to increase file size.': [
    'मूल फ़ाइल और दिए माप इस्तेमाल होते हैं। काटने पर किनारे हटते हैं। JPEG बाइट की सीमा पाने की कोशिश करता है। दूसरे प्रारूपों की गुणवत्ता तय है। आकार बढ़ाने के लिए अतिरिक्त डेटा नहीं जोड़ा जाता।',
    'મૂળ ફાઇલ અને આપેલું માપ વપરાય છે. કાપવાથી કિનારીઓ દૂર થાય છે. JPEG બાઇટ મર્યાદા પાળવાનો પ્રયત્ન કરે છે. બીજાં ફૉર્મેટની ગુણવત્તા નક્કી છે. કદ વધારવા વધારાનો ડેટા ઉમેરાતો નથી.',
  ],
  'Leave a limit blank to skip it. Choose the file size unit for each role. Image dimensions follow orientation. PDF sizes use the visible page after rotation (±0.5 mm). Set equal page limits for an exact count.': [
    'सीमा न हो तो खाली छोड़ें। हर भूमिका के लिए फ़ाइल के आकार की इकाई चुनें। चित्र का माप उसकी दिशा के अनुसार है। PDF में घुमाने के बाद दिखाई देने वाला पन्ना मापते हैं (±०.५ mm)। निश्चित संख्या के लिए पन्नों की दोनों सीमाएँ बराबर रखें।',
    'મર્યાદા ન હોય તો ખાલી રાખો. દરેક ભૂમિકા માટે ફાઇલના કદનો એકમ પસંદ કરો. ચિત્રનું માપ તેની દિશા પ્રમાણે છે. PDFમાં ફેરવ્યા પછી દેખાતું પાનું માપીએ છીએ (±૦.૫ mm). ચોક્કસ સંખ્યા માટે પાનાંની બંને મર્યાદા સરખી રાખો.',
  ],
}
