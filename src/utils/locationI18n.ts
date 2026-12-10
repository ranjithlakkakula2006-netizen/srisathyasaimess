export type LocationLanguage = 'en' | 'te' | 'hi';

export interface LocationTranslationStrings {
  languageLabel: string;
  gateTitle: string;
  gateSubtitle: string;
  enableLocationBtn: string;
  turnOnLocationBtn: string;
  retryLocationBtn: string;
  openLocationSettingsBtn: string;
  locationPromptTitle: string;
  locationPromptMessage: string;
  locationHonestNote: string;
  quickSettingsTitle: string;
  quickSettingsSteps: string[];
  browserSettingsNote: string;
  withinRadiusSuccess: string;
  outsideRadiusWithLimit: (maxKm: number) => string;
  browseMenuOnly: string;
  updateLocationBtn: string;
  popupTitlePrefix: string;
  popupTitleRestaurant: string;
  popupTitleSuffix: string;
  preciseLabel: string;
  approximateLabel: string;
  approximateNote: string;
  whileUsingSite: string;
  onlyThisTime: string;
  dontAllow: string;
  tryAgain: string;
  tryingToFind: string;
  locationEnabledToast: string;
  permissionDeniedTitle: string;
  permissionDeniedSteps: string;
  gpsOffTitle: string;
  gpsOffSteps: string;
  timeoutTitle: string;
  timeoutSteps: string;
  unavailableTitle: string;
  unavailableSteps: string;
  insecureTitle: string;
  insecureSteps: string;
  iframeBlockedTitle: string;
  iframeBlockedSteps: string;
  openDirectWebsiteBtn: string;
  turnOnToOrder: string;
  outsideRadiusMsg: string;
  outsideRadiusShort: string;
  recheckRadiusBtn: string;
  paymentRecheckFailed: string;
  deliverySummaryLabel: (distanceOneDec: string, charge: number, ratePerKm: number) => string;
}

export const LOCATION_TRANSLATIONS: Record<LocationLanguage, LocationTranslationStrings> = {
  en: {
    languageLabel: 'EN',
    gateTitle: 'Enable Phone GPS Location',
    gateSubtitle:
      "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    enableLocationBtn: 'Enable Location',
    turnOnLocationBtn: 'Enable Location',
    retryLocationBtn: 'Retry Location',
    openLocationSettingsBtn: 'Open Location Settings',
    locationPromptTitle: 'Enable Phone GPS Location',
    locationPromptMessage:
      "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    locationHonestNote:
      'On Android web browsers, websites cannot flip your device Location toggle automatically. Turn ON Location in Quick Settings or phone Settings if it is off, then return here to auto-verify GPS.',
    quickSettingsTitle: 'How to turn ON Android Phone Location',
    quickSettingsSteps: [
      'Swipe down from the top of your Android screen to open Quick Settings.',
      'Tap the Location tile to turn it ON (highlighted active).',
      'Return to this page — GPS detection retries automatically, or tap Retry Location.',
    ],
    browserSettingsNote:
      'Android Chrome does not allow websites to launch System Settings directly. After turning ON Location in your phone Quick Settings, come back to this screen.',
    withinRadiusSuccess: 'Great! We deliver to your location.',
    outsideRadiusWithLimit: (_maxKm: number) => 'Great! We deliver to any distance.',
    browseMenuOnly: 'Close',
    updateLocationBtn: 'Update Location',
    popupTitlePrefix: 'Allow ',
    popupTitleRestaurant: 'Sri Sathya Sai Mess',
    popupTitleSuffix: " to access this device's location?",
    preciseLabel: 'Precise',
    approximateLabel: 'Approximate',
    approximateNote: 'Precise location is needed for accurate delivery distance verification.',
    whileUsingSite: 'While using the site',
    onlyThisTime: 'Only this time',
    dontAllow: 'Cancel',
    tryAgain: 'Retry Location',
    tryingToFind: 'Detecting your GPS location...',
    locationEnabledToast: 'Great! We deliver to your location.',
    permissionDeniedTitle: 'Browser Location Permission Blocked',
    permissionDeniedSteps:
      'Tap the lock or site-settings icon in Chrome address bar → Permissions → Location → Allow, then tap "Retry Location".',
    gpsOffTitle: 'Phone Location is OFF',
    gpsOffSteps:
      'Your phone location is turned OFF. Please turn ON Location in your Android phone settings.',
    timeoutTitle: 'Location Detection Timed Out',
    timeoutSteps:
      'GPS took too long to respond. Make sure your phone Location (GPS) is turned ON and Location Accuracy is enabled, then tap "Retry Location".',
    unavailableTitle: 'Location Currently Unavailable',
    unavailableSteps:
      'Unable to detect your coordinates right now. Ensure your phone Location (GPS) is ON, move near a window or open sky if indoors, and tap "Retry Location".',
    insecureTitle: 'HTTPS Required for Location',
    insecureSteps: 'Please open this website using HTTPS so your browser can access GPS location.',
    iframeBlockedTitle: 'Open Direct Website in Chrome',
    iframeBlockedSteps:
      'Browser permissions inside an embedded preview frame are blocking GPS access. Open the website directly in a normal Chrome tab to enable Location.',
    openDirectWebsiteBtn: 'Open in Chrome Tab',
    turnOnToOrder: "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    outsideRadiusMsg: 'Delivery available to any distance.',
    outsideRadiusShort: 'Delivery available to any distance.',
    recheckRadiusBtn: 'Retry Location',
    paymentRecheckFailed:
      'Your phone location is turned OFF. Please turn ON Location in your Android phone settings.',
    deliverySummaryLabel: (distanceOneDec, charge, ratePerKm) =>
      `Distance: ${distanceOneDec} km, Delivery charge: ₹${charge} (₹${ratePerKm}/km)`,
  },
  te: {
    languageLabel: 'తెలుగు',
    gateTitle: 'ఫోన్ GPS లొకేషన్ ఆన్ చేయండి',
    gateSubtitle:
      "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    enableLocationBtn: 'Enable Location',
    turnOnLocationBtn: 'Enable Location',
    retryLocationBtn: 'Retry Location',
    openLocationSettingsBtn: 'Open Location Settings',
    locationPromptTitle: 'ఫోన్ GPS లొకేషన్ ఆన్ చేయండి',
    locationPromptMessage:
      "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    locationHonestNote:
      'భద్రత కారణంగా Android బ్రౌజర్ వెబ్‌సైట్‌లు ఫోన్ Location బటన్‌ను నేరుగా ఆన్ చేయలేవు. మీ ఫోన్ Quick Settings లో Location ఆన్ చేసి ఈ పేజీకి తిరిగి రండి.',
    quickSettingsTitle: 'Android ఫోన్‌లో Location ఆన్ చేసే విధానం',
    quickSettingsSteps: [
      'మీ ఫోన్ స్క్రీన్ పై నుండి కిందికి స్వైప్ చేసి Quick Settings తెరవండి.',
      'Location బటన్ పై నొక్కి ON చేయండి.',
      'ఈ పేజీకి తిరిగి రండి — GPS ఆటోమేటిక్‌గా చెక్ అవుతుంది లేదా Retry Location నొక్కండి.',
    ],
    browserSettingsNote:
      'Android Chrome నుండి నేరుగా System Settings ఓపెన్ కాదు. ఫోన్ Quick Settings లో Location ON చేసి తిరిగి రండి.',
    withinRadiusSuccess: 'Great! We deliver to your location.',
    outsideRadiusWithLimit: (_maxKm: number) => 'Great! We deliver to any distance.',
    browseMenuOnly: 'మూసివేయండి',
    updateLocationBtn: 'లొకేషన్ అప్‌డేట్',
    popupTitlePrefix: '',
    popupTitleRestaurant: 'Sri Sathya Sai Mess',
    popupTitleSuffix: ' ఈ పరికర లొకేషన్‌ను యాక్సెస్ చేయడానికి అనుమతించాలా?',
    preciseLabel: 'ఖచ్చితమైన (Precise)',
    approximateLabel: 'సుమారు (Approximate)',
    approximateNote: 'ఖచ్చితమైన దూరం కోసం Precise లొకేషన్ అవసరం.',
    whileUsingSite: 'సైట్ ఉపయోగిస్తున్నప్పుడు',
    onlyThisTime: 'ఈ ఒక్కసారి మాత్రమే',
    dontAllow: 'రద్దు చేయండి',
    tryAgain: 'Retry Location',
    tryingToFind: 'మీ GPS లొకేషన్‌ను గుర్తిస్తున్నాము...',
    locationEnabledToast: 'Great! We deliver to your location.',
    permissionDeniedTitle: 'బ్రౌజర్ లొకేషన్ అనుమతి నిలిపివేయబడింది',
    permissionDeniedSteps:
      'అడ్రస్ బార్‌లోని లాక్ ఐకాన్ పై నొక్కండి → Permissions → Location → Allow ఎంచుకొని Retry Location నొక్కండి.',
    gpsOffTitle: 'ఫోన్ లొకేషన్ (GPS) ఆఫ్‌లో ఉంది',
    gpsOffSteps:
      'Your phone location is turned OFF. Please turn ON Location in your Android phone settings.',
    timeoutTitle: 'లొకేషన్ గుర్తింపు సమయం ముగిసింది',
    timeoutSteps:
      'GPS సిగ్నల్ ఆలస్యమైంది. ఫోన్ Location ఆన్ చేసి, Retry Location పై నొక్కండి.',
    unavailableTitle: 'లొకేషన్ అందుబాటులో లేదు',
    unavailableSteps:
      'మీ GPS కోఆర్డినేట్‌లు గుర్తించలేకపోయాము. ఫోన్ Location ఆన్ చేసి మళ్ళీ ప్రయత్నించండి.',
    insecureTitle: 'లొకేషన్ కోసం HTTPS అవసరం',
    insecureSteps: 'GPS లొకేషన్ కోసం దయచేసి ఈ వెబ్‌సైట్‌ను HTTPS ద్వారా తెరవండి.',
    iframeBlockedTitle: 'నేరుగా Chrome లో వెబ్‌సైట్ తెరవండి',
    iframeBlockedSteps:
      'ఈ ఎంబెడెడ్ ప్రివ్యూ ఫ్రేమ్‌లో GPS అనుమతి నిలిపివేయబడింది. లొకేషన్ ఆన్ చేయడానికి నేరుగా Chrome ట్యాబ్‌లో తెరవండి.',
    openDirectWebsiteBtn: 'Chrome ట్యాబ్‌లో తెరవండి',
    turnOnToOrder: "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    outsideRadiusMsg: 'Delivery available to any distance.',
    outsideRadiusShort: 'Delivery available to any distance.',
    recheckRadiusBtn: 'Retry Location',
    paymentRecheckFailed:
      'Your phone location is turned OFF. Please turn ON Location in your Android phone settings.',
    deliverySummaryLabel: (distanceOneDec, charge, ratePerKm) =>
      `దూరం: ${distanceOneDec} km, డెలివరీ ఛార్జ్: ₹${charge} (₹${ratePerKm}/km)`,
  },
  hi: {
    languageLabel: 'हिन्दी',
    gateTitle: 'फोन GPS लोकेशन चालू करें',
    gateSubtitle:
      "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    enableLocationBtn: 'Enable Location',
    turnOnLocationBtn: 'Enable Location',
    retryLocationBtn: 'Retry Location',
    openLocationSettingsBtn: 'Open Location Settings',
    locationPromptTitle: 'फोन GPS लोकेशन चालू करें',
    locationPromptMessage:
      "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    locationHonestNote:
      'सुरक्षा के कारण Android ब्राउज़र वेबसाइटें फोन का Location बटन सीधे चालू नहीं कर सकतीं। Quick Settings में Location चालू करके वापस आएं।',
    quickSettingsTitle: 'Android फोन में Location चालू करने का तरीका',
    quickSettingsSteps: [
      'अपने फोन की स्क्रीन के ऊपर से नीचे स्वाइप करके Quick Settings खोलें।',
      'Location बटन पर टैप करके इसे ON करें।',
      'इस पेज पर वापस आएं — GPS अपने आप चेक होगा या Retry Location दबाएं।',
    ],
    browserSettingsNote:
      'Android Chrome वेबसाइट को सीधे Phone Settings खोलने की अनुमति नहीं देता। Quick Settings से Location ON करके वापस आएं।',
    withinRadiusSuccess: 'Great! We deliver to your location.',
    outsideRadiusWithLimit: (_maxKm: number) => 'Great! We deliver to any distance.',
    browseMenuOnly: 'बंद करें',
    updateLocationBtn: 'लोकेशन अपडेट करें',
    popupTitlePrefix: 'क्या ',
    popupTitleRestaurant: 'Sri Sathya Sai Mess',
    popupTitleSuffix: ' को इस डिवाइस की लोकेशन का उपयोग करने की अनुमति दें?',
    preciseLabel: 'सटीक (Precise)',
    approximateLabel: 'अनुमानित (Approximate)',
    approximateNote: 'सटीक डिलीवरी दूरी के लिए Precise लोकेशन आवश्यक है।',
    whileUsingSite: 'साइट का उपयोग करते समय',
    onlyThisTime: 'केवल इस बार',
    dontAllow: 'रद्द करें',
    tryAgain: 'Retry Location',
    tryingToFind: 'आपकी GPS लोकेशन ढूंढी जा रही है...',
    locationEnabledToast: 'Great! We deliver to your location.',
    permissionDeniedTitle: 'ब्राउज़र लोकेशन अनुमति अवरुद्ध है',
    permissionDeniedSteps:
      'एड्रेस बार में लॉक आइकन पर टैप करें → Permissions → Location → Allow चुनें और Retry Location दबाएं।',
    gpsOffTitle: 'फोन की लोकेशन (GPS) बंद है',
    gpsOffSteps:
      'Your phone location is turned OFF. Please turn ON Location in your Android phone settings.',
    timeoutTitle: 'लोकेशन पहचानने में समय समाप्त हो गया',
    timeoutSteps:
      'GPS प्रतिक्रिया में अधिक समय लगा। कृपया फोन Location चालू करें और Retry Location दबाएं।',
    unavailableTitle: 'लोकेशन अभी उपलब्ध नहीं है',
    unavailableSteps:
      'आपकी GPS लोकेशन नहीं मिल सकी। कृपया सुनिश्चित करें कि फोन Location चालू है और Retry Location दबाएं।',
    insecureTitle: 'लोकेशन के लिए HTTPS आवश्यक है',
    insecureSteps: 'GPS लोकेशन एक्सेस करने के लिए कृपया इस वेबसाइट को HTTPS पर खोलें।',
    iframeBlockedTitle: 'सीधे Chrome टैब में वेबसाइट खोलें',
    iframeBlockedSteps:
      'एम्बेडेड प्रीव्यू फ़्रेम में ब्राउज़र द्वारा GPS लोकेशन ब्लॉक है। लोकेशन चालू करने के लिए इसे सीधे Chrome में खोलें।',
    openDirectWebsiteBtn: 'Chrome टैब में खोलें',
    turnOnToOrder: "Please enable your phone's GPS location to order food from Sri Sathya Sai Mess.",
    outsideRadiusMsg: 'Delivery available to any distance.',
    outsideRadiusShort: 'Delivery available to any distance.',
    recheckRadiusBtn: 'Retry Location',
    paymentRecheckFailed:
      'Your phone location is turned OFF. Please turn ON Location in your Android phone settings.',
    deliverySummaryLabel: (distanceOneDec, charge, ratePerKm) =>
      `दूरी: ${distanceOneDec} km, डिलीवरी शुल्क: ₹${charge} (₹${ratePerKm}/km)`,
  },
};
